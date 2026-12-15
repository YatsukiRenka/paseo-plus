import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { readAntigravity } from "../server/usage-antigravity.ts";

async function fixture() {
  const base = resolve(".temp", "agy-tests");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "db-"));
  const id = randomUUID();
  const path = join(root, `${id}.db`);
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE steps(idx INTEGER PRIMARY KEY, step_type INTEGER, metadata BLOB);
    CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)`);
  const insert = db.prepare("INSERT INTO gen_metadata(data) VALUES(?)");
  return { db, root, path, id, add: (...bytes: number[]) => insert.run(Buffer.from(bytes)), read: () => readAntigravity(id, root) };
}

function block(field: number, ...bytes: number[]) {
  return [field * 8 + 2, bytes.length, ...bytes];
}

const usage = block(4, 16, 100, 24, 30, 32, 10, 40, 50, 72, 12, ...block(11, 65));
const timed = block(1, ...usage, ...block(11, 8, 1), ...block(12, 8, 2));

test("活动 WAL 更新，按响应和 packed 索引去重，工具不计轮次", async () => {
  const { db, read, add } = await fixture();
  try {
    db.exec(`PRAGMA journal_mode=WAL; INSERT INTO steps VALUES(1,14,NULL),(2,15,X'4A021801'),(3,20,NULL)`);
    add(...timed, ...block(2, 2));
    add(...block(1, ...usage));
    const stats = {
      turns: 1, steps: 1, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 30,
      timedOutput: 30, durationMs: 2000, timing: "decode", estimated: false,
      modelMs: 3000, ttftMs: 1000, ttftScope: "step",
    };
    assert.deepEqual(await read(), stats);
    db.exec("INSERT INTO steps VALUES(4,14,NULL)");
    add(...block(1, ...block(4, 16, 5, 72, 3, 80, 2), ...block(11, 8, 3)), 16, 5);
    assert.deepEqual(await read(), { ...stats, turns: 2, steps: 2, input: 165, uncached: 105, output: 35, ttftMs: 2000 });
  } finally {
    db.close();
  }
});

test("跳过截断和空用量，主库更新后按 planner 同一步估时，静态库不创建旁文件", async () => {
  const { db, root, read, add } = await fixture();
  try {
    db.exec("PRAGMA journal_mode=WAL; INSERT INTO steps VALUES(1,14,NULL)");
    add(10, 8, 1);
    add(...block(1, ...block(4, 24, 0)));
    assert.equal(await read(), null);
    db.prepare("INSERT INTO steps VALUES(2,15,?)").run(Buffer.from([
      ...block(1, 8, 4), ...block(7, 8, 6), ...block(9, 16, 9, 24, 7),
    ]));
  } finally {
    db.close();
  }
  assert.deepEqual(await read(), {
    turns: 1, steps: 1, input: 9, uncached: 9, cacheWrite: 0, cached: 0, output: 7,
    timedOutput: 7, durationMs: 2000, modelMs: 2000, timing: "response", estimated: true,
  });
  assert.equal((await readdir(root)).length, 1);
});

test("同索引 planner 补齐缺失的响应时长，保留生成用量和首 Token 耗时", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...usage, ...block(11, 8, 1)), ...block(2, 2));
    db.prepare("INSERT INTO steps VALUES(2,15,?)").run(Buffer.from([
      ...block(1, 8, 2), ...block(7, 8, 7), ...block(9, 24, 7),
    ]));
    const stats = {
      turns: null, steps: 1, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 30,
      timedOutput: 30, durationMs: 5000, modelMs: 5000, timing: "response", estimated: true,
      ttftMs: 1000, ttftScope: "step",
    };
    assert.deepEqual(await read(), stats);
    add(...block(1, ...usage, ...block(12)));
    assert.deepEqual(await read(), { ...stats, durationMs: 1000, modelMs: 1000, estimated: false });
  } finally {
    db.close();
  }
});

test("仅凭响应 ID 补一次 planner 用时，解码速度只计有流时长的输出", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...usage));
    add(...block(1, ...block(4, 24, 6), ...block(11, 8, 1), ...block(12, 8, 2)), 16, 3);
    const planner = db.prepare("INSERT INTO steps(step_type, metadata) VALUES(15,?)");
    const data = Buffer.from([...block(1, 8, 1), ...block(7, 8, 5), ...block(9, 24, 7, ...block(11, 65))]);
    planner.run(data);
    planner.run(data);
    planner.run(Buffer.from([...block(1, 8, 1), ...block(7, 8, 9), ...block(9, 24, 6)]));
    assert.deepEqual(await read(), {
      turns: null, steps: 2, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 36,
      timedOutput: 6, durationMs: 2000, timing: "decode", estimated: false,
      modelMs: 7000, ttftMs: 1000, ttftScope: "step",
    });
  } finally {
    db.close();
  }
});

test("按索引关联 planner ID 后重复出现只补一次，保留其他步骤", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...block(4, 24, 6), ...block(11), ...block(12)), 16, 1);
    add(...block(1, ...block(4, 24, 4)), 16, 2);
    const planner = db.prepare("INSERT INTO steps(step_type, metadata) VALUES(15,?)");
    const data = Buffer.from([...block(1, 8, 1), ...block(7, 8, 5), ...block(9, 24, 6, ...block(11, 65))]);
    planner.run(data);
    planner.run(data);
    planner.run(data);
    assert.deepEqual(await read(), {
      turns: null, steps: 2, input: 0, uncached: 0, cacheWrite: 0, cached: 0, output: 10,
      timedOutput: 6, durationMs: 4000, modelMs: 4000, timing: "response", estimated: true,
      ttftMs: 0, ttftScope: "step",
    });
  } finally {
    db.close();
  }
});

test("同索引对应多个响应或 ID 冲突时不借用 planner 用时", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...usage), 16, 1);
    add(...block(1, ...block(4, 24, 6, ...block(11, 66))), 16, 1);
    add(...block(1, ...block(4, 24, 4, ...block(11, 67))), 16, 2);
    const planner = db.prepare("INSERT INTO steps(step_type, metadata) VALUES(15,?)");
    planner.run(Buffer.from([...block(1, 8, 1), ...block(7, 8, 5), ...block(9, 24, 6)]));
    planner.run(Buffer.from([...block(1, 8, 1), ...block(7, 8, 5), ...block(9, 24, 4, ...block(11, 68))]));
    assert.deepEqual(await read(), {
      turns: null, steps: 3, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 40,
      timedOutput: 0, durationMs: 0, estimated: false,
    });
  } finally {
    db.close();
  }
});

test("流式计时只配对同一步输出，模型用时含等待和独立 planner，重复响应只计一次", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...timed);
    add(...block(1, ...block(4, 24, 6), ...block(11, 8, 3), ...block(12, 8, 1)));
    add(...block(1, ...block(4, 24, 4), ...block(11, 8, 2), ...block(12)));
    const planner = db.prepare("INSERT INTO steps(step_type, metadata) VALUES(15,?)");
    planner.run(Buffer.from([...block(1, 8, 1), ...block(7, 8, 9), ...block(9, 24, 30, ...block(11, 65))]));
    planner.run(Buffer.from([...block(1, 8, 2), ...block(7, 8, 7), ...block(9, 24, 9, 32, 2, 40, 3)]));
    assert.deepEqual(await read(), {
      turns: null, steps: 4, input: 165, uncached: 100, cacheWrite: 12, cached: 53, output: 49,
      timedOutput: 36, durationMs: 3000, timing: "decode", estimated: false,
      modelMs: 14000, ttftMs: 2000, ttftScope: "step",
    });
  } finally {
    db.close();
  }
});

test("零流时长按完整响应计时，仅有首 Token 耗时不推算响应速度", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...usage, ...block(11, 8, 1)));
    const stats = {
      turns: null, steps: 1, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 30,
      timedOutput: 0, durationMs: 0, estimated: false, ttftMs: 1000, ttftScope: "step",
    };
    assert.deepEqual(await read(), stats);
    add(...block(1, ...usage, ...block(11, 8, 1), ...block(12)));
    assert.deepEqual(await read(), { ...stats, timedOutput: 30, durationMs: 1000, modelMs: 1000, timing: "response" });
  } finally {
    db.close();
  }
});

test("缺失等待时长仍能解码计速，不推算模型用时和首 Token 耗时", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...usage, ...block(12, 8, 2)));
    assert.deepEqual(await read(), {
      turns: null, steps: 1, input: 160, uncached: 100, cacheWrite: 10, cached: 50, output: 30,
      timedOutput: 30, durationMs: 2000, timing: "decode", estimated: false,
    });
  } finally {
    db.close();
  }
});

test("空输出不参与解码，倒序 planner 只计用量，响应速度保留有效估时", async () => {
  const { db, read, add } = await fixture();
  try {
    add(...block(1, ...block(4, 16, 5), ...block(12, 8, 9)));
    const planner = db.prepare("INSERT INTO steps(step_type, metadata) VALUES(15,?)");
    planner.run(Buffer.from([...block(1, 8, 4), ...block(7, 8, 2), ...block(9, 24, 7)]));
    planner.run(Buffer.from([...block(1, 8, 2), ...block(7, 8, 4), ...block(9, 24, 6)]));
    assert.deepEqual(await read(), {
      turns: null, steps: 3, input: 5, uncached: 5, cacheWrite: 0, cached: 0, output: 13,
      timedOutput: 6, durationMs: 2000, modelMs: 2000, timing: "response", estimated: true,
    });
  } finally {
    db.close();
  }
});

test("拒绝越界、损坏库、硬链接及不安全旁文件，缓存也须重新验证", async () => {
  const { db, path, root, read, id, add } = await fixture();
  try {
    add(...timed);
  } finally {
    db.close();
  }
  assert.ok(await read());
  assert.equal(await readAntigravity(`../${id}`, join(root, "nested")), null);
  const bad = randomUUID();
  const other = join(root, `${bad}.db`);
  assert.equal(await readAntigravity(bad, root), null);
  await writeFile(other, "broken");
  assert.equal(await readAntigravity(bad, root), null);
  await link(other, path + "-shm");
  assert.equal(await read(), null);
  const alias = randomUUID();
  await link(path, join(root, `${alias}.db`));
  assert.equal(await readAntigravity(alias, root), null);
});
