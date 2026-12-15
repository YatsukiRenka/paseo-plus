import assert from "node:assert/strict";
import test from "node:test";
import { createPiParser } from "../server/usage-pi.ts";

const usage = { input: 10, cacheRead: 6, cacheWrite: 4, output: 8 };

function message(id: string, role: string, fields: Record<string, unknown> = {}) {
  return { type: "message", id, message: { role, ...fields } };
}

test("Pi v3 按用户轮次和模型响应计数，缓存和推理各计一次，快照独立", () => {
  const parser = createPiParser();
  parser.line({ type: "session", version: 3, id: "session" });
  parser.line(message("u1", "user"));
  assert.equal(parser.snapshot(), null);
  parser.line(message("a1", "assistant", {
    usage: { ...usage, totalTokens: 28, cacheWrite1h: 2, reasoning: 5, imageOutput: 1 },
    durationMs: 200, stopReason: "toolUse", content: [{ type: "toolCall" }, { type: "toolCall" }],
  }));
  const first = parser.snapshot();
  parser.line(message("t1", "toolResult", { durationMs: 800 }));
  parser.line(message("a2", "assistant", { usage, durationMs: 300 }));
  parser.line(message("u2", "user"));
  parser.line(message("a3", "assistant", { usage }));
  assert.deepEqual(first, {
    turns: 1, steps: 1, input: 20, cached: 6, output: 8, timedOutput: 8, durationMs: 200, estimated: false,
    uncached: 10, cacheWrite: 4, timing: "response", modelMs: 200,
  });
  assert.deepEqual(parser.snapshot(), {
    turns: 2, steps: 3, input: 60, cached: 18, output: 24, timedOutput: 16, durationMs: 500, estimated: false,
    uncached: 30, cacheWrite: 12, timing: "response", modelMs: 500, toolMs: 800,
  });
  assert.equal(createPiParser().snapshot(), null);
});

test("Pi 仅在用户收到首个有效且未重复的模型响应时计一轮", () => {
  const parser = createPiParser();
  const first = { usage, responseId: "r1" };
  parser.line(message("u1", "user"));
  parser.line(message("a1", "assistant", first));
  const completed = parser.snapshot();
  assert.equal(completed?.turns, 1);
  assert.equal(completed?.steps, 1);

  parser.line(message("u2", "user"));
  parser.line(message("a2", "assistant", {
    stopReason: "aborted", usage: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  }));
  assert.deepEqual(parser.snapshot(), completed);

  parser.line(message("u3", "user"));
  parser.line(message("duplicate", "assistant", first));
  parser.line(message("t", "toolResult", { usage }));
  parser.line({ id: "b", type: "branch_summary", usage });
  assert.equal(parser.snapshot()?.turns, 1);
  parser.line(message("a3", "assistant", { usage, stopReason: "toolUse" }));
  assert.equal(parser.snapshot()?.turns, 2);
  parser.line(message("a4", "assistant", { usage }));
  assert.deepEqual(parser.snapshot(), {
    turns: 2, steps: 3, input: 100, cached: 30, output: 40, timedOutput: 0, durationMs: 0, estimated: false,
    uncached: 50, cacheWrite: 20,
  });
});

test("Pi 工具耗时独立于用量，重复条目只计一次，不推算首 Token 时间", () => {
  const parser = createPiParser();
  const result = message("t1", "toolResult", { toolCallId: "c1", durationMs: 4.5 });
  parser.line(result);
  parser.line(result);
  assert.equal(parser.snapshot(), null);
  parser.line(message("a", "assistant", { usage, thinkingDurationMs: 40 }));
  for (const [i, durationMs] of [undefined, null, "9", -1, NaN, Infinity].entries()) {
    parser.line(message("bad" + i, "toolResult", { durationMs }));
  }
  const withUsage = message("t2", "toolResult", { toolCallId: "c2", durationMs: 30, usage });
  parser.line(message("t2", "toolResult", { toolCallId: "c2", durationMs: 30 }));
  parser.line(withUsage);
  parser.line(withUsage);
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 1, input: 40, uncached: 20, cached: 12, cacheWrite: 8, output: 16,
    timedOutput: 0, durationMs: 0, estimated: false, toolMs: 34.5,
  });
});

test("Pi 独立用量、压缩、分支摘要和工具用量不计入模型耗时，保留压缩前用量", () => {
  const parser = createPiParser();
  parser.line(message("u", "user"));
  parser.line(message("a", "assistant", { usage, durationMs: 125 }));
  parser.line({ id: "warm", type: "usage", kind: "cache_warm", usage });
  parser.line({ id: "c", type: "compaction", tokensBefore: 3000, usage });
  parser.line({ id: "b", type: "branch_summary", usage });
  parser.line(message("t", "toolResult", { usage, durationMs: 900, details: { usage } }));
  parser.line({ id: "other", type: "compaction", tokensBefore: 4000 });
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 1, input: 100, cached: 30, output: 40, timedOutput: 8, durationMs: 125, estimated: false,
    uncached: 50, cacheWrite: 20, timing: "response", modelMs: 125, toolMs: 900,
  });
});

test("Pi 条目和同一提供方的响应去重，相同用量的不同响应独立计数", () => {
  const parser = createPiParser();
  const fields = { usage, provider: "p1", responseId: "r", durationMs: 110 };
  for (let i = 0; i < 2; i++) {
    parser.line(message("u", "user"));
    parser.line(message("a", "assistant", { usage }));
    parser.line({ id: "b", type: "branch_summary", usage });
  }
  parser.line(message("a2", "assistant", fields));
  parser.line(message("a3", "assistant", fields));
  parser.line(message("a4", "assistant", { ...fields, provider: "p2" }));
  assert.deepEqual(parser.snapshot(), {
    turns: 1, steps: 3, input: 80, cached: 24, output: 32, timedOutput: 16, durationMs: 220, estimated: false,
    uncached: 40, cacheWrite: 16, timing: "response", modelMs: 220,
  });
});

test("Pi 忽略零用量中止，保留有真实用量的中止，空记录不占用响应 ID", () => {
  const parser = createPiParser();
  const empty = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const fields = { stopReason: "aborted", responseId: "r", durationMs: 50 };
  parser.line(message("a", "assistant", { ...fields, usage: empty }));
  assert.equal(parser.snapshot(), null);
  parser.line(message("a", "assistant", { ...fields, usage: { ...empty, cacheRead: 4, output: 1 } }));
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 1, input: 4, cached: 4, output: 1, timedOutput: 1, durationMs: 50, estimated: false,
    uncached: 0, cacheWrite: 0, timing: "response", modelMs: 50,
  });
});

test("Pi 仅以模型消息的正有限耗时配对输出，忽略其他时间字段", () => {
  const parser = createPiParser();
  const durations = [undefined, null, "42", 0, -2, Infinity, NaN, 12.5];
  for (const [i, durationMs] of durations.entries()) {
    const entry = message(String(i), "assistant", { usage, durationMs, timestamp: 1000 * i });
    parser.line({ ...entry, durationMs: 400, timestamp: "2026-01-01T00:00:00Z" });
  }
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 8, input: 160, cached: 48, output: 64, timedOutput: 8, durationMs: 12.5, estimated: false,
    uncached: 80, cacheWrite: 32, timing: "response", modelMs: 12.5,
  });
});

test("Pi 跳过未知类型、残缺消息和非法用量，后续有效条目可正常累加", () => {
  const parser = createPiParser();
  assert.equal(parser.snapshot(), null);
  const invalidEntries = [
    null, [], 1, {}, { type: "message", id: "m", message: null },
    message(" ", "assistant", { usage }),
    message("s", "system", { usage }),
    message("p", "assistant", { provider: [], responseId: "r", usage }),
    { id: "x", type: "custom_message", message: { role: "user" }, usage },
    { id: "z", type: "message", usage, message: { role: "assistant" } },
  ];
  for (const value of invalidEntries) parser.line(value);
  const invalidUsages = [
    null, {}, { totalTokens: 7 }, { input: 1, output: 2 },
    { ...usage, input: -1 }, { ...usage, output: 1.5 }, { ...usage, cacheRead: "1" },
    { ...usage, cacheWrite: NaN }, { ...usage, input: Number.MAX_SAFE_INTEGER },
  ];
  for (const bad of invalidUsages) {
    parser.line(message("a", "assistant", { usage: bad }));
  }
  assert.equal(parser.snapshot(), null);
  parser.line({ type: "usage", id: "a", usage });
  assert.deepEqual(parser.snapshot(), {
    turns: 0, steps: 0, input: 20, cached: 6, output: 8, timedOutput: 0, durationMs: 0, estimated: false,
    uncached: 10, cacheWrite: 4,
  });
});
