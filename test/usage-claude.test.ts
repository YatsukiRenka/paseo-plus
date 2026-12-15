import assert from "node:assert/strict";
import test from "node:test";
import { createClaudeParser } from "../server/usage-claude.ts";

function user(uuid: string, ms: number, content: unknown = "x") {
  return { type: "user", uuid, timestamp: new Date(ms).toISOString(), message: { role: "user", content } };
}

function assistant(id: string, usage: unknown, parentUuid?: string, ms?: number) {
  return {
    type: "assistant", uuid: id, parentUuid, timestamp: ms === undefined ? undefined : new Date(ms).toISOString(),
    message: { role: "assistant", id, usage },
  };
}

const usage = { input_tokens: 10, cache_read_input_tokens: 30, cache_creation_input_tokens: 5, output_tokens: 8 };

test("空会话、无响应、无标识、空用量和畸形记录均无统计", () => {
  const parser = createClaudeParser();
  assert.equal(parser.snapshot(), null);
  for (const line of [
    null, [], 0, {}, { type: "assistant", message: null }, user("u", 0), assistant(" ", usage),
    assistant("no-usage", undefined), assistant("abort", { input_tokens: 0, output_tokens: 0 }),
    assistant("partial", { input_tokens: 4 }), assistant("invalid", { ...usage, output_tokens: "7" }),
    assistant("bad-cache", { ...usage, cache_read_input_tokens: -1 }),
    assistant("bad-input", { ...usage, input_tokens: 0.1 }),
  ]) parser.line(line);
  assert.equal(parser.snapshot(), null);
});

test("只计真实用户轮次和主链响应，输入含缓存读写各一次，命中只含读取", () => {
  const parser = createClaudeParser();
  parser.line(user("a", 0));
  parser.line(user("b", 1, [{ type: "text", text: "x" }]));
  parser.line(user("c", 2, [{ type: "image" }]));
  parser.line(user("empty", 3, " "));
  parser.line(user("tool", 4, [{ type: "tool_result" }, { type: "text", text: "x" }]));
  for (const flag of ["isMeta", "isSidechain", "isApiErrorMessage"]) {
    parser.line({ ...user(flag, 5), [flag]: true });
    parser.line({ ...assistant(flag, usage), [flag]: true });
  }
  parser.line(assistant("m", { ...usage, cache_creation: { ephemeral_5m_input_tokens: 5 } }));
  assert.deepEqual(parser.snapshot(), {
    turns: 3, steps: 1, input: 45, cached: 30, output: 8, timedOutput: 0, durationMs: 0, estimated: false,
    uncached: 10, cacheWrite: 5,
  });
});

test("相同消息的分片沿父链从同一起点计时，只保留最近有效用量", () => {
  const parser = createClaudeParser();
  parser.line(user("u", 100));
  parser.line({ ...assistant("m", undefined, "u", 200), uuid: "first" });
  parser.line({ ...assistant("m", usage, "first", 600), uuid: "second" });
  const before = parser.snapshot();
  parser.line(assistant("m", { ...usage, input_tokens: 1, cache_read_input_tokens: 2, output_tokens: 6 }, "second", 1100));
  parser.line(assistant("m", { input_tokens: 0, output_tokens: 0 }, "m", 1200));
  parser.line(assistant("m", undefined));
  assert.deepEqual(before, {
    turns: 1, steps: 1, input: 45, cached: 30, output: 8, timedOutput: 8, durationMs: 500, estimated: true,
    uncached: 10, cacheWrite: 5, timing: "response", modelMs: 500,
  });
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 1, input: 8, cached: 2, output: 6, timedOutput: 6, durationMs: 1000, estimated: true,
    uncached: 1, cacheWrite: 5, timing: "response", modelMs: 1000,
  });
});

test("工具等待和整轮耗时不进入逐步估时，缺失或无效父时间只累计用量", () => {
  const parser = createClaudeParser();
  parser.line(user("u", 0));
  parser.line(assistant("a", usage, "u", 1000));
  parser.line({ ...user("result", 61000, [{ type: "tool_result" }]), parentUuid: "a" });
  parser.line(assistant("b", { ...usage, output_tokens: 4 }, "result", 63000));
  parser.line({ type: "system", subtype: "turn_duration", durationMs: 63000 });
  parser.line(assistant("c", usage, "missing", 64000));
  parser.line(assistant("d", usage, "result", 61000));
  parser.line(assistant("e", usage, "result", 60000));
  parser.line({ ...assistant("f", usage, "result"), timestamp: "invalid" });
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 6, input: 270, cached: 180, output: 44, timedOutput: 12, durationMs: 3000, estimated: true,
    uncached: 60, cacheWrite: 30, timing: "response", modelMs: 3000,
  });
});

test("实测耗时优先，替换最后一个估时步骤时清除估算标记", () => {
  const parser = createClaudeParser();
  parser.line(user("u", 0));
  parser.line({ ...assistant("a", usage, "u", 1500), durationMs: 300 });
  parser.line({ ...assistant("b", usage, "u", 2000), durationMs: -2 });
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 2, input: 90, cached: 60, output: 16, timedOutput: 16, durationMs: 2300, estimated: true,
    uncached: 20, cacheWrite: 10, timing: "response", modelMs: 2300,
  });
  parser.line({ ...assistant("b", { ...usage, output_tokens: 2 }), duration_ms: 500 });
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 2, input: 90, cached: 60, output: 10, timedOutput: 10, durationMs: 800, estimated: false,
    uncached: 20, cacheWrite: 10, timing: "response", modelMs: 800,
  });
});

test("缓存写入缺失时不报部分合计，替换消息时同步更新读写和未缓存输入", () => {
  const parser = createClaudeParser();
  parser.line(assistant("a", usage));
  parser.line(assistant("b", { input_tokens: 2, output_tokens: 1 }));
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 2, input: 47, uncached: 12, cached: null, output: 9,
    timedOutput: 0, durationMs: 0, estimated: false,
  });
  parser.line(assistant("b", { ...usage, cache_creation_input_tokens: 0 }));
  parser.line(assistant("a", { ...usage, cache_creation_input_tokens: 2 }));
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 2, input: 82, uncached: 20, cached: 60, cacheWrite: 2, output: 16,
    timedOutput: 0, durationMs: 0, estimated: false,
  });
});

test("cost-state 取最近有效累计值，不改变逐步配对速率，新增用量后失效", () => {
  const parser = createClaudeParser();
  parser.line(user("u", 0));
  parser.line(assistant("a", usage, "u", 300));
  parser.line({ type: "cost-state", totalAPIDuration: 245, totalToolDuration: 50 });
  parser.line(assistant("b", usage));
  const partial = parser.snapshot();
  assert.deepEqual(partial, {
    turns: 1, steps: 2, input: 90, uncached: 20, cached: 60, cacheWrite: 10, output: 16,
    timedOutput: 8, durationMs: 300, estimated: true, timing: "response", modelMs: 300,
  });
  parser.line({ type: "cost-state", totalAPIDuration: 450, totalToolDuration: 75 });
  parser.line({ type: "cost-state", totalAPIDuration: 500, totalToolDuration: 100 });
  parser.line({ type: "cost-state", totalAPIDuration: Infinity, totalToolDuration: -1 });
  parser.line({ type: "cost-state", isSidechain: true, totalAPIDuration: 999 });
  parser.line(assistant("b", usage));
  assert.deepEqual(parser.snapshot(), { ...partial, modelMs: 500, toolMs: 100 });
  parser.line(assistant("b", { ...usage, output_tokens: 11 }));
  assert.deepEqual(parser.snapshot(), { ...partial, output: 19 });
});

test("会话计时缺字段时不推算速率或首 Token 时间，明确的工具零耗时有效", () => {
  const parser = createClaudeParser();
  parser.line({ type: "cost-state", totalAPIDuration: 200 });
  assert.equal(parser.snapshot(), null);
  parser.line({ ...assistant("a", usage), thinkingDurationMs: 80 });
  const stats = parser.snapshot();
  parser.line({ type: "cost-state", totalAPIDuration: "400", totalToolDuration: 0 });
  assert.deepEqual(parser.snapshot(), { ...stats, toolMs: 0 });
  parser.line({ type: "cost-state", totalAPIDuration: 450 });
  assert.deepEqual(parser.snapshot(), { ...stats, modelMs: 450 });
});

test("缺少缓存读取时命中未知，补齐显式零值后可区分未命中", () => {
  const parser = createClaudeParser();
  const counts = { input_tokens: 2, output_tokens: 5 };
  parser.line(assistant("m", counts));
  assert.equal(parser.snapshot()?.cached, null);
  parser.line(assistant("m", { ...counts, cache_read_input_tokens: 0 }));
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 1, input: 2, cached: 0, output: 5, timedOutput: 0, durationMs: 0, estimated: false,
    uncached: 2,
  });
});
