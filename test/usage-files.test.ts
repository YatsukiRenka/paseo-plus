import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { appendFile, link, mkdir, mkdtemp, rename, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { createUsageFiles, type Session } from "../server/usage-files.ts";

const row = (value: unknown) => JSON.stringify(value) + "\n";

async function fixture() {
  const base = resolve(".temp", "usage-files");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "case-"));
  const roots = { pi: join(root, "sessions"), codex: join(root, "codex"), claude: join(root, "projects") };
  const cwd = join(root, "work.dir");
  const id = randomUUID();
  const pi = join(roots.pi, "--project--");
  const codex = join(roots.codex, "2026", "12", "14");
  const claude = join(roots.claude, cwd.replace(/[^a-zA-Z0-9]/g, "-"));
  for (const path of [pi, codex, claude]) await mkdir(path, { recursive: true });
  const path = join(pi, id + ".jsonl");
  const target: Session = { provider: "pi", id, cwd, nativeHandle: path };
  const seen: unknown[] = [];
  function parser() {
    let steps = 0;
    return {
      line(value: unknown) {
        seen.push(value);
        if (value && typeof value === "object" && "step" in value) steps++;
      },
      snapshot: () => steps ? { steps, turns: null, input: null, output: null, cached: null,
        timedOutput: 0, durationMs: 0, estimated: false } : null,
    };
  }
  const load = () => createUsageFiles(roots, { pi: parser, codex: parser, claude: parser });
  const header = row({ type: "session", id });
  return { root, roots, path, target, id, codex, claude, header, seen, load, read: load() };
}

test("Pi 增量读取只处理完整行，跳过损坏行，保留跨写入和跨块的 UTF-8", async () => {
  const { read, target, path, seen, header } = await fixture();
  const split = Buffer.from(row({ step: "中文" }));
  const cut = split.indexOf("中") + 1;
  await writeFile(path, header + "bad\n" + row({ step: 1 }));
  await appendFile(path, split.subarray(0, cut));
  assert.equal((await read(target))?.steps, 1);
  assert.equal((await read(target))?.steps, 1);
  assert.equal(seen.length, 2);
  await appendFile(path, split.subarray(cut));
  await appendFile(path, row({ step: "甲".repeat(40000) }));
  assert.equal((await read(target))?.steps, 3);
  assert.deepEqual(seen[2], { step: "中文" });
  assert.equal(seen.length, 4);
});

test("截断、原地改写增长和同名轮转使缓存失效，头部 ID 不符时拒绝", async () => {
  const { read, target, path, header } = await fixture();
  await writeFile(path, header + row({ step: 1 }) + row({ step: 2 }));
  assert.equal((await read(target))?.steps, 2);
  await writeFile(path, header);
  assert.equal(await read(target), null);
  await appendFile(path, row({ step: 3 }));
  assert.equal((await read(target))?.steps, 1);
  await writeFile(path, header + row({ step: "longer" }));
  assert.equal((await read(target))?.steps, 1);
  await rename(path, path + ".old");
  await writeFile(path, row({ type: "session", id: randomUUID() }) + row({ step: 1 }));
  assert.equal(await read(target), null);
  await writeFile(path, row({ step: 1 }));
  assert.equal(await read(target), null);
});

test("Pi 拒绝相对路径、越界、路径穿越、硬链接及目录链接", async () => {
  const { read, target, path, root, roots, header } = await fixture();
  const outside = join(root, "outside");
  await mkdir(outside);
  const source = join(outside, "test.jsonl");
  await writeFile(source, header + row({ step: 1 }));
  await link(source, path);
  assert.equal(await read(target), null);
  const alias = join(roots.pi, "alias");
  await symlink(outside, alias, process.platform === "win32" ? "junction" : "dir");
  await writeFile(join(outside, "other.jsonl"), header + row({ step: 2 }));
  for (const nativeHandle of [undefined, "test.jsonl", join(outside, "other.jsonl"),
    roots.pi + "/../outside/other.jsonl", join(alias, "other.jsonl")]) {
    assert.equal(await read({ ...target, nativeHandle }), null);
  }
});

test("Codex 仅匹配精确 rollout 与 session_meta，重复路径不猜测", async () => {
  const { id, target, codex, load } = await fixture();
  const session: Session = { ...target, provider: "codex" };
  const file = join(codex, "rollout-2026-12-14T01-23-45-" + id + ".jsonl");
  const log = row({ type: "session_meta", payload: { id } }) + row({ step: 1 });
  await writeFile(join(codex, "other-" + id + ".jsonl"), log);
  assert.equal(await load()(session), null);
  await writeFile(file, log.replace(id, randomUUID()));
  const read = load();
  assert.equal(await read(session), null);
  await writeFile(file, log);
  assert.equal((await read(session))?.steps, 1);
  await writeFile(file.replace("01-23", "02-23"), log);
  assert.equal(await load()(session), null);
});

test("Codex 轮询复用缺失结果，新 ID 可刷新共享索引，过期后重查", async t => {
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const { read, codex, target } = await fixture();
  const missing: Session = { ...target, provider: "codex" };
  const active = { ...missing, id: randomUUID() };
  const fresh = { ...missing, id: randomUUID() };
  const late = { ...missing, id: randomUUID() };
  async function publish({ id }: Session) {
    await writeFile(join(codex, "rollout-2026-12-14T01-23-45-" + id + ".jsonl"),
      row({ type: "session_meta", payload: { id } }) + row({ step: 1 }));
  }

  await publish(active);
  assert.equal(await read(missing), null);
  // A directory rescan would expose this file to the next poll.
  await publish(missing);
  for (let poll = 0; poll < 3; poll++) {
    now += 2000;
    assert.equal((await read(active))?.steps, 1);
    assert.equal(await read(missing), null);
  }
  await publish(fresh);
  assert.equal((await read(fresh))?.steps, 1);
  assert.equal((await read(missing))?.steps, 1);

  now += 1000;
  await publish(late);
  assert.equal(await read(late), null);
  now += 2000;
  assert.equal((await read(late))?.steps, 1);

  const delayed = { ...missing, id: randomUUID() };
  now += 2000;
  assert.equal(await read(delayed), null);
  await publish(delayed);
  now += 60000;
  assert.equal((await read(delayed))?.steps, 1);
});

test("Claude 优先编码 cwd，唯一目录可回查，拒绝歧义和跨会话行", async () => {
  const { id, target, claude, roots, load } = await fixture();
  const session: Session = { ...target, provider: "claude" };
  const path = join(claude, id + ".jsonl");
  const log = row({ step: 1, sessionId: id });
  await writeFile(path, log);
  const other = { ...session, cwd: "elsewhere" };
  assert.equal((await load()(other))?.steps, 1);
  const second = join(roots.claude, "second");
  await mkdir(second);
  await writeFile(join(second, id + ".jsonl"), log);
  assert.equal(await load()(other), null);
  const read = load();
  assert.equal((await read(session))?.steps, 1);
  await appendFile(path, row({ sessionId: randomUUID(), step: 2 }));
  assert.equal(await read(session), null);
});

test("超长行不能发布半份结果，修复文件后可读", async () => {
  const { read, path, target, header } = await fixture();
  await writeFile(path, header + row({ step: 1 }) + "x".repeat(8 * 1024 * 1024 + 1));
  assert.equal(await read(target), null);
  await writeFile(path, header + row({ step: 1 }));
  assert.equal((await read(target))?.steps, 1);
});
