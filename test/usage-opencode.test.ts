import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { createUsageIndex } from "../server/usage-index.ts";
import { readOpenCode } from "../server/usage-opencode.ts";
import { sumReadings, toReadings } from "../shared/usage.ts";

const id = "ses_0123456789AbCdEf0123456789";
const other = id.toLowerCase();
const tokens = { input: 10, output: 15, reasoning: 5, cache: { read: 30, write: 1 } };

async function fixture() {
  const base = resolve(".temp", "usage-opencode");
  await mkdir(base, { recursive: true });
  const home = await mkdtemp(join(base, "db-"));
  const root = join(home, "opencode");
  await mkdir(root);
  const path = join(root, "opencode.db");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE session_v2(id TEXT PRIMARY KEY, tokens_input INTEGER, tokens_output INTEGER,
      tokens_reasoning INTEGER, tokens_cache_read INTEGER, tokens_cache_write INTEGER);
    CREATE TABLE session_message(session_id TEXT, type TEXT, seq INTEGER, data TEXT, PRIMARY KEY(session_id,seq));
    CREATE TABLE session_part(session_id TEXT, message_id TEXT, ordinal INTEGER, type TEXT, data TEXT,
      PRIMARY KEY(session_id,message_id,ordinal))`);
  const session = db.prepare("INSERT INTO session_v2 VALUES(?,?,?,?,?,?)");
  const message = db.prepare("INSERT INTO session_message VALUES(?,?,?,?)");
  const part = db.prepare("INSERT INTO session_part VALUES(?, 'msg', ?, ?, ?)");
  let seq = 0;
  return {
    db, path, home, root, session,
    read: (key = id) => readOpenCode(key, root),
    message: (type: string, data: object, key = id) => message.run(key, type, ++seq, JSON.stringify(data)),
    tool: (ran: number, completed: number, key = id, type = "tool") =>
      part.run(key, ++seq, type, JSON.stringify({ time: { ran, completed } })),
  };
}

test("team.usage 混合会话按 ID 去重，累计量保留压缩历史，工具调用按流结束计速", async () => {
  const { db, home, session, message, tool } = await fixture();
  const previous = process.env.XDG_DATA_HOME;
  try {
    process.env.XDG_DATA_HOME = home;
    session.run(id, 60, 80, 20, 120, 20);
    session.run(other, 1, 2, 0, 0, 0);
    for (const type of ["user", "system", "idle", "synthetic", "compaction", "user"]) message(type, {});
    message("assistant", { tokens, finish: "tool-calls", time: { created: 100, firstToken: 200, streamed: 700, completed: 1700 } });
    message("assistant", { tokens, time: { created: 2000, firstToken: 2300, streamed: 2800, completed: 2900 } });
    message("assistant", { tokens, time: { created: 3000, completed: 4000 } });
    message("assistant", { error: {}, time: { created: 4000, firstToken: 4200, streamed: 4800 } });
    message("user", {}, other);
    tool(800, 1200);
    tool(700, 1000);
    tool(850, 900);
    tool(1400, 1600);
    tool(2000, 1800);
    tool(1, 9000, other);
    tool(1, 9000, id, "text");
    const entries = [id, id, other, randomUUID()].map((sessionId, i) => {
      const provider = i === 3 ? "codex" : "opencode";
      return { agent: { id: randomUUID(), provider, cwd: "fixture", persistence: { provider, sessionId, nativeHandle: sessionId } } };
    });
    const usage = createUsageIndex(async target => {
      assert.equal(target.provider, "codex");
      return null;
    }, async () => assert.fail());
    const read = () => usage(entries.map(e => e.agent.id), async () => ({ entries, pageInfo: { nextCursor: null } }));
    const results = await read();
    assert.deepEqual(results[0].stats, {
      input: 200, uncached: 60, cached: 120, cacheWrite: 20, output: 100, turns: 2, steps: 3,
      timedOutput: 40, durationMs: 1000, estimated: false, timing: "decode", modelMs: 1400,
      ttftMs: 200, ttftScope: "step", toolMs: 700,
    });
    assert.equal(toReadings(results[0].stats).cacheHitPct, 60);
    assert.equal(results[2].stats?.turns, 1);
    assert.deepEqual(sumReadings(results), {
      turns: 3, steps: 3, total: 303, tps: 40, cacheHitPct: 12000 / 201, estimated: false, known: 2, of: 3,
    });
    assert.ok(!JSON.stringify(results).includes(id));
    assert.deepEqual(await read(), results);
    db.prepare("UPDATE session_v2 SET tokens_output = 90 WHERE id = ?").run(id);
    message("user", {});
    const updated = await read();
    assert.equal(updated[0].stats?.output, 110);
    assert.equal(updated[1].stats?.turns, 3);
    assert.deepEqual(updated[2], results[2]);
  } finally {
    if (previous === undefined) delete process.env.XDG_DATA_HOME;
    else process.env.XDG_DATA_HOME = previous;
    db.close();
  }
});

test("空会话和非法累计值返回 null，缺失或无效计时不推算速度，静态库不创建旁文件", async () => {
  const { db, session, message, read, root } = await fixture();
  try {
    assert.equal(await read(), null);
    session.run(id, 0, 0, 0, 0, 0);
    assert.equal(await read(), null);
    const update = db.prepare("UPDATE session_v2 SET tokens_input = ?, tokens_output = 20 WHERE id = ?");
    for (const bad of [-1, null, "bad", 0.5, Infinity, Number.MAX_SAFE_INTEGER, 9223372036854775807n]) {
      update.run(bad, id);
      assert.equal(await read(), null);
    }
    update.run(100, id);
    message("assistant", { tokens, time: { created: 30, firstToken: 20, streamed: 10, completed: 100 } });
    message("assistant", { tokens: { ...tokens, output: -1 } });
    db.prepare("INSERT INTO session_message VALUES(?, 'assistant', 20, '{')").run(id);
  } finally {
    db.close();
  }
  assert.deepEqual(await read(), {
    input: 100, output: 20, uncached: 100, cached: 0, cacheWrite: 0, turns: 0, steps: 1,
    timedOutput: 0, durationMs: 0, estimated: false,
  });
  assert.deepEqual(await readdir(root), ["opencode.db"]);
});

test("首 Token、模型和解码分别按同一步可用的时间戳计时", async () => {
  const { db, session, message, read } = await fixture();
  try {
    session.run(id, 30, 45, 15, 90, 3);
    message("assistant", { tokens, time: { firstToken: 200, streamed: 700, completed: 900 } });
    message("assistant", { tokens, time: { created: 1000, firstToken: 1100, completed: 1400 } });
    message("assistant", { tokens, time: { created: 2000, streamed: 2800, completed: 3100 } });
    const stats = await read();
    assert.equal(stats?.timedOutput, 20);
    assert.equal(stats?.durationMs, 500);
    assert.equal(stats?.modelMs, 800);
    assert.equal(stats?.ttftMs, 100);
    assert.equal(stats?.toolMs, undefined);
  } finally {
    db.close();
  }
});

test("拒绝路径、损坏或缺失的数据库和不安全旁文件，缓存命中前检查链接", async () => {
  const { db, session, read, path, home } = await fixture();
  try {
    session.run(id, 1, 0, 0, 0, 0);
  } finally {
    db.close();
  }
  assert.ok(await read());
  assert.equal(await read("../" + id), null);
  assert.equal(await readOpenCode(id, home), null);
  const bad = join(home, "opencode.db");
  await writeFile(bad, "broken");
  assert.equal(await readOpenCode(id, home), null);
  await writeFile(path + "-wal", "broken");
  assert.equal(await read(), null);
  assert.deepEqual((await readdir(join(home, "opencode"))).sort(), ["opencode.db", "opencode.db-wal"]);
  await link(bad, path + "-shm");
  assert.equal(await read(), null);
});
