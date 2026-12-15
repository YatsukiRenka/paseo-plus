import assert from "node:assert/strict";
import test from "node:test";
import { createCodexParser } from "../server/usage-codex.ts";

function timestamp(ms: number) {
  return new Date(ms).toISOString();
}

function event(ms: number, type: string, fields = {}) {
  return { timestamp: timestamp(ms), type: "event_msg", payload: { type, ...fields } };
}

function tool(ms: number, type: string, call_id: string) {
  return { timestamp: timestamp(ms), type: "response_item", payload: { type, call_id } };
}

function usage(n = 1) {
  return {
    input_tokens: 100 * n, cached_input_tokens: 60 * n, output_tokens: 20 * n,
    reasoning_output_tokens: 8 * n, total_tokens: 120 * n,
  };
}

function record(ms: number, step: number, turn = "t1") {
  return {
    timestamp: timestamp(ms), type: "token_usage_record",
    payload: {
      thread_id: "thread", turn_id: turn, response_id: "r" + step,
      usage: usage(), turn_token_usage: usage(), thread_token_usage: usage(step),
    },
  };
}

function legacy(ms: number, step: number) {
  return event(ms, "token_count", { info: { total_token_usage: usage(step), last_token_usage: usage() } });
}

const untimed = {
  turns: 1, steps: 1, input: 100, cached: 60, uncached: 40, output: 20,
  timedOutput: 0, durationMs: 0, estimated: false,
};

const single = {
  ...untimed, timedOutput: 20, durationMs: 1000, estimated: true, timing: "turn",
};

test("新旧事件任一先到都只计一次，缓存与推理已包含在输入和输出中", () => {
  const current = record(1000, 1);
  const old = legacy(1000, 1);
  for (const pair of [[old, current], [current, old]]) {
    const parser = createCodexParser();
    parser.line(event(0, "task_started", { turn_id: "t1" }));
    parser.line(event(10, "item_completed", { turn_id: "t1", item: { type: "UserMessage" } }));
    parser.line(event(11, "user_message"));
    pair.forEach(parser.line);
    const before = parser.snapshot();
    assert.deepEqual(before, single);
    parser.line(legacy(2000, 1));
    parser.line({ ...current, payload: { ...current.payload, thread_token_usage: undefined } });
    parser.line(event(2500, "item_completed", { item: { type: "ToolCall" } }));
    assert.deepEqual(parser.snapshot(), single);
    parser.line(record(3000, 2));
    parser.line(legacy(3100, 2));
    parser.line(event(3200, "task_complete", { turn_id: "t1" }));
    assert.deepEqual(parser.snapshot(), {
      ...single, steps: 2, input: 200, cached: 120, uncached: 80, output: 40,
      timedOutput: 40, durationMs: 3000,
    });
    assert.deepEqual(before, single);
  }
});

test("旧版仅有用户消息时按轮估时，跳过重复累计值和轮间空闲", () => {
  const parser = createCodexParser();
  parser.line(event(1000, "user_message"));
  parser.line(legacy(2000, 1));
  parser.line(event(100000, "user_message"));
  parser.line(legacy(100500, 1));
  parser.line(legacy(102000, 2));
  assert.deepEqual(parser.snapshot(), {
    ...single, turns: 2, steps: 2, input: 200, cached: 120, uncached: 80, output: 40,
    timedOutput: 40, durationMs: 3000,
  });
});

test("同一毫秒的不同响应共享轮内耗时，下次用户消息隔开没有显式边界的轮次", () => {
  const parser = createCodexParser();
  parser.line(event(0, "user_message"));
  parser.line(record(1000, 1));
  parser.line(record(1000, 2));
  assert.deepEqual(parser.snapshot(), {
    ...single, steps: 2, input: 200, cached: 120, uncached: 80, output: 40, timedOutput: 40,
  });
  parser.line(event(50000, "user_message"));
  parser.line(record(50500, 3, "t2"));
  assert.deepEqual(parser.snapshot(), {
    ...single, turns: 2, steps: 3, input: 300, cached: 180, uncached: 120, output: 60,
    timedOutput: 60, durationMs: 1500,
  });
});

test("空请求和损坏的行不计数，只有可识别的用户轮次才计入", () => {
  const parser = createCodexParser();
  assert.equal(parser.snapshot(), null);
  for (const value of [null, [], {}, 42, event(0, "task_started"), event(1, "user_message"),
    event(2, "token_count", { info: null }), event(3, "token_count", { info: { last_token_usage: usage(0) } }),
    { type: "token_usage_record", payload: null }, event(4, "turn_aborted")]) parser.line(value);
  for (const input_tokens of [-1, 1.2, "3", NaN, Infinity, null]) {
    parser.line({ type: "token_usage_record", usage: { ...usage(), input_tokens } });
  }
  assert.equal(parser.snapshot(), null);
  parser.line(event(500, "task_started"));
  parser.line(event(510, "item_completed", { item: { type: "AgentMessage" } }));
  parser.line(record(1500, 1));
  assert.deepEqual(parser.snapshot(), { ...single, turns: null });
});

test("仅有 UserMessage 的轮次可计数，缺少响应时间时由对应的完成事件提供轮内耗时", () => {
  const parser = createCodexParser();
  parser.line(event(100, "task_started", { turn_id: "t1" }));
  parser.line(event(110, "item_completed", { turn_id: "t1", item: { type: "UserMessage" } }));
  parser.line({ type: "token_usage_record", ...record(0, 1).payload });
  assert.deepEqual(parser.snapshot(), untimed);
  parser.line(event(500, "task_complete", { turn_id: "other" }));
  parser.line(event(1300, "task_complete", { turn_id: "t1", duration_ms: 1000 }));
  assert.deepEqual(parser.snapshot(), single);
});

test("无有效计时的步数只累计用量，未知缓存不记为零", () => {
  const parser = createCodexParser();
  parser.line(event(0, "user_message"));
  parser.line(record(1000, 1));
  parser.line(event(1100, "task_complete"));
  parser.line(record(60000, 2, "t2"));
  parser.line(event(80000, "task_started", { turn_id: "t3" }));
  parser.line(event(80000, "user_message"));
  parser.line({ type: "token_usage_record", timestamp: timestamp(79000),
    payload: { turn_id: "t3", usage: { input_tokens: 5, output_tokens: 3 } } });
  assert.deepEqual(parser.snapshot(), {
    turns: 2, steps: 3, input: 205, cached: null, output: 43,
    timedOutput: 20, durationMs: 1000, estimated: true, timing: "turn",
  });
});

test("首 Token 按有有效读数的完成轮次求平均，多步和重复完成不加权", () => {
  const parser = createCodexParser();
  parser.line(event(0, "user_message"));
  parser.line(record(500, 1));
  parser.line(record(1000, 2));
  parser.line(event(1100, "task_complete", { turn_id: "other", time_to_first_token_ms: 800 }));
  parser.line(event(1200, "task_complete", { turn_id: "t1", time_to_first_token_ms: 101 }));
  parser.line(event(1200, "task_complete", { turn_id: "t1", time_to_first_token_ms: 101 }));
  parser.line(event(2000, "user_message"));
  parser.line(legacy(3000, 3));
  parser.line(event(3100, "task_complete", { time_to_first_token_ms: 0 }));
  parser.line(event(4000, "user_message"));
  parser.line(legacy(5000, 4));
  parser.line(event(5100, "task_complete"));
  assert.deepEqual(parser.snapshot(), {
    turns: 3, steps: 4, input: 400, cached: 240, uncached: 160, output: 80,
    timedOutput: 80, durationMs: 3000, estimated: true, timing: "turn",
    ttftMs: 50.5, ttftScope: "turn",
  });
});

test("中止、损坏的首 Token 和思考时长不提供首 Token 读数", () => {
  for (const time_to_first_token_ms of [-1, "50", null, Infinity, NaN, undefined, 50]) {
    const parser = createCodexParser();
    parser.line(event(0, "user_message"));
    parser.line(legacy(1000, 1));
    parser.line(event(1200, time_to_first_token_ms === 50 ? "turn_aborted" : "task_complete",
      { time_to_first_token_ms, thinking_duration_ms: 300 }));
    assert.deepEqual(parser.snapshot(), single);
  }
});

test("交错工具按 call_id 分别估时，忽略重复端点和 item_completed", () => {
  const parser = createCodexParser();
  parser.line(event(0, "user_message"));
  parser.line(record(1000, 1));
  const start = tool(1100, "function_call", "a");
  const end = tool(1700, "function_call_output", "a");
  parser.line(start);
  parser.line(tool(1200, "custom_tool_call", "b"));
  parser.line(event(1250, "item_completed", { item: { type: "ToolCall", call_id: "a" } }));
  assert.deepEqual(parser.snapshot(), single);
  parser.line(tool(1400, "custom_tool_call_output", "b"));
  assert.deepEqual(parser.snapshot(), { ...single, toolMs: 200, toolEstimated: true });
  parser.line(end);
  parser.line(start);
  parser.line(end);
  parser.line(event(1800, "task_complete"));
  assert.deepEqual(parser.snapshot(), { ...single, toolMs: 800, toolEstimated: true });
});

test("工具缺少端点、标识或有效时间，或调用类型不匹配时不估时", () => {
  const parser = createCodexParser();
  parser.line(event(0, "user_message"));
  parser.line(legacy(1000, 1));
  parser.line(tool(1100, "function_call", "a"));
  parser.line(tool(1200, "function_call_output", "b"));
  parser.line(tool(1300, "custom_tool_call_output", "a"));
  parser.line(tool(1000, "function_call_output", "a"));
  parser.line(tool(1400, "custom_tool_call", ""));
  parser.line(tool(1500, "custom_tool_call_output", ""));
  parser.line({ ...tool(1600, "function_call_output", "a"), timestamp: "invalid" });
  parser.line({ type: "response_item", payload: { type: "function_call", call_id: "c" } });
  parser.line(tool(1700, "function_call_output", "c"));
  assert.deepEqual(parser.snapshot(), single);
});
