import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { createUsageIndex } from "../server/usage-index.ts";
import { createUsageFiles } from "../server/usage-files.ts";

const stats = { turns: 1, steps: 1, input: 10, output: 2, cached: 4, timedOutput: 0, durationMs: 0, estimated: false };
const plugin = (data: object) => "plugin:" + JSON.stringify({ version: 1, data });

function record(provider: string, sessionId: string, nativeHandle?: string, cwd = "fixture") {
  return { agent: { id: randomUUID(), provider, cwd, persistence: { provider, sessionId, nativeHandle } } };
}

function page(entries: ReturnType<typeof record>[], nextCursor: string | null = null) {
  return { entries, pageInfo: { nextCursor } };
}

test("SDK 分页记录映射到 Pi、Codex、Claude 实际文件与 Antigravity，返回顺序稳定且不泄露路径", async () => {
  const base = resolve(".temp", "usage-index");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(join(base, "case-"));
  const roots = { pi: join(root, "pi"), codex: join(root, "codex"), claude: join(root, "claude") };
  const date = join(roots.codex, "2026", "12", "14");
  const project = join(roots.claude, "fixture");
  for (const dir of [roots.pi, date, project]) await mkdir(dir, { recursive: true });
  const id = randomUUID();
  const pi = join(roots.pi, id + ".jsonl");
  const codex = join(date, "rollout-2026-12-14T01-23-45-" + id + ".jsonl");
  await writeFile(pi, JSON.stringify({ type: "session", id }) + "\n");
  await writeFile(codex, JSON.stringify({ type: "session_meta", payload: { id } }) + "\n");
  await writeFile(join(project, id + ".jsonl"), JSON.stringify({ sessionId: id }) + "\n");
  const entries = [record("pi", id, pi), record("codex", id, randomUUID()),
    record("claude", id), record("better-paseo-antigravity-main", plugin({ conversationId: id }))];
  const ids = entries.map(({ agent }) => agent.id).reverse();
  let pages = 0;
  const list = async (cursor?: string) => {
    pages++;
    return cursor === "second" ? page(entries.slice(2)) : page(entries.slice(0, 2), "second");
  };
  function parser(input: number) {
    return () => {
      let lines = 0;
      return { line() { lines++; }, snapshot: () => lines === 1 ? { ...stats, input } : null };
    };
  }
  const files = createUsageFiles(roots, { pi: parser(1), codex: parser(2), claude: parser(3) });
  const usage = createUsageIndex(files, async session => {
    assert.equal(session, id);
    return stats;
  });
  const results = await usage(ids, list);
  assert.deepEqual(results.map(r => r.agentId), ids);
  assert.deepEqual(results.map(r => r.stats?.input), [10, 3, 2, 1]);
  assert.equal(new Set(results.map(r => r.sessionKey)).size, 4);
  assert.ok(!JSON.stringify(results).includes(id));
  assert.ok(!JSON.stringify(results).includes("fixture"));
  assert.deepEqual(await usage(ids, list), results);
  assert.equal(pages, 2);
});

test("Antigravity 别名和两种 plugin 字段共享会话，合并并发读取", async () => {
  const id = randomUUID();
  const entries = [record("antigravity", id), record("better-paseo-antigravity", plugin({ sessionId: id })),
    record("better-paseo-antigravity-abc", plugin({ conversationId: id }))];
  let reads = 0;
  const usage = createUsageIndex(async () => assert.fail(), async session => {
    reads++;
    assert.equal(session, id);
    return stats;
  });
  const run = () => usage(entries.map(e => e.agent.id), async () => page(entries));
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(a, b);
  assert.equal(reads, 1);
  assert.equal(new Set(a.map(r => r.sessionKey)).size, 1);
  assert.match(a[0].sessionKey!, /^[a-f0-9]{64}$/);
});

test("OpenCode 只接受同名来源的直接会话 ID，保留大小写并合并并发读取", async () => {
  const id = "ses_0123456789AbCdEf0123456789";
  const other = id.toLowerCase();
  const mismatch = record("opencode", id);
  mismatch.agent.persistence.provider = "codex";
  const entries = [
    record("opencode", id, id), record("opencode", id), record("opencode", other), mismatch,
    record("opencode", id, other), record("opencode", "../" + id), record("opencode", id + "/db"),
    record("opencode", randomUUID()), record("opencode", plugin({ sessionId: id })),
    record("opencode", id.slice(1)), record("opencode", id + "0"), record("opencode", id.slice(0, -1)),
    record("opencode", id, "../" + id), record("codex", id), record("OpenCode", id),
  ];
  const reads: string[] = [];
  const usage = createUsageIndex(async () => assert.fail(), async () => assert.fail(), async session => {
    reads.push(session);
    return stats;
  });
  const ids = entries.map(e => e.agent.id);
  const run = () => usage(ids, async () => page(entries));
  const [a, b] = await Promise.all([run(), run()]);
  assert.deepEqual(a, b);
  assert.deepEqual(reads, [id, other]);
  assert.match(a[0].sessionKey!, /^[a-f0-9]{64}$/);
  assert.equal(a[0].sessionKey, a[1].sessionKey);
  assert.notEqual(a[0].sessionKey, a[2].sessionKey);
  assert.deepEqual(a.slice(3), ids.slice(3).map(agentId => ({ agentId, sessionKey: null, stats: null })));
});

test("非法 ID、未知来源、伪造 provider、错误版本及冲突字段均不读磁盘", async () => {
  const id = randomUUID();
  const mismatch = record("codex", id);
  mismatch.agent.persistence.provider = "pi";
  const entries = [record("other", id), mismatch, record("antigravity", "plugin:{"),
    record("better-paseo-antigravityX", id), record("pi", "../" + id),
    record("antigravity", plugin({ sessionId: id, conversationId: randomUUID() })),
    record("antigravity", plugin({ sessionId: id }).replace('"version":1', '"version":2'))];
  const usage = createUsageIndex(async () => assert.fail(), async () => assert.fail());
  assert.deepEqual(await usage([], async () => assert.fail()), []);
  const ids = [...entries.map(e => e.agent.id), randomUUID(), "../" + id];
  assert.deepEqual(await usage(ids, async () => page(entries)),
    ids.map(agentId => ({ agentId, sessionKey: null, stats: null })));
});

test("限制并发，缺失成员不影响其它结果，SDK 失败传给调用方", async () => {
  const entries = Array.from({ length: 20 }, () => record("codex", randomUUID()));
  const ids = entries.map(e => e.agent.id);
  let active = 0;
  let peak = 0;
  const usage = createUsageIndex(async target => {
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return target.id === entries[0].agent.persistence.sessionId ? null : stats;
  }, async () => assert.fail());
  const results = await usage(ids, async () => page(entries));
  assert.equal(results[0].stats, null);
  assert.equal(results.filter(r => r.stats).length, 19);
  assert.equal(peak, 4);
  const failure = createUsageIndex(async () => assert.fail(), async () => assert.fail());
  await assert.rejects(failure(ids, async () => { throw new Error("offline"); }), /offline/);
});
