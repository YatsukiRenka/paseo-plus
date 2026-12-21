import assert from "node:assert/strict";
import test from "node:test";
import { formatUsage, usageDetails } from "../client/usage-format.ts";
import { usageRpc } from "../shared/usage-rpc.ts";
import type { UsageStats } from "../shared/usage.ts";

const stats: UsageStats = {
  turns: 12, steps: 38, input: 1_000_000, cached: 870_000, uncached: 100_000,
  cacheWrite: 30_000, output: 240_000, timedOutput: 48_210, durationMs: 100_000,
  timing: "decode", estimated: false, modelMs: 192_000, toolMs: 1_250,
  toolEstimated: true, ttftMs: 312.5, ttftScope: "step",
};

test("输入分项只计一次，总量、计时输出精确到个位，模型时间与解码分母独立", () => {
  assert.deepEqual(usageDetails(stats), {
    activity: {
      title: "会话统计", headline: "12轮 38步",
      rows: [
        { label: "模型用时", value: "3分12秒" },
        { label: "工具用时", value: "≈1.25秒" },
        { label: "首 Token 平均（每步）", value: "313毫秒" },
        { label: "解码速度", value: "482 t/s" },
        { label: "计时输出", value: "48,210 / 240,000" },
      ],
    },
    usage: {
      title: "Token 用量", headline: "1,240,000 tokens",
      rows: [
        { label: "缓存命中率", value: "87%" },
        { label: "输入总量", value: "1,000,000" },
        { label: "未缓存输入", value: "100,000" },
        { label: "缓存读取", value: "870,000" },
        { label: "缓存写入", value: "30,000" },
        { label: "输出", value: "240,000" },
      ],
    },
  });
});

test("轮次耗时含工具，估算标记独立，完整计时不重复列出输出", () => {
  const { activity } = usageDetails({
    ...stats, timing: "turn", modelMs: null, estimated: true, toolEstimated: false,
    ttftScope: "turn", timedOutput: 240_000,
  });
  assert.deepEqual(activity?.rows, [
    { label: "轮次用时（含工具）", value: "≈1分40秒" },
    { label: "工具用时", value: "1.25秒" },
    { label: "首 Token 平均（每轮）", value: "313毫秒" },
    { label: "轮均输出速度", value: "≈2400 t/s" },
  ]);
});

test("响应估算不推测首 Token 或工具耗时", () => {
  const { activity } = usageDetails({
    ...stats, timing: "response", modelMs: 100_000, estimated: true,
    toolMs: null, ttftMs: null, timedOutput: 240_000,
  });
  assert.deepEqual(activity?.rows, [
    { label: "模型用时", value: "≈1分40秒" },
    { label: "平均输出速度", value: "≈2400 t/s" },
  ]);
});

test("未知数据不生成空面板、缓存推算或虚假零值，已知零与缺失可区分", () => {
  const empty: UsageStats = {
    turns: null, steps: null, input: null, cached: null, output: null,
    timedOutput: 0, durationMs: 0, estimated: false,
  };
  assert.deepEqual(usageDetails(null), { activity: null, usage: null });
  assert.deepEqual(usageDetails(empty), { activity: null, usage: null });
  assert.equal(usageDetails({ ...empty, input: 1 }).usage, null);
  assert.deepEqual(usageDetails({ ...empty, steps: 0, input: 0, output: 0, cacheWrite: 0 }), {
    activity: { title: "会话统计", headline: "0步", rows: [] },
    usage: {
      title: "Token 用量", headline: "0 tokens",
      rows: [{ label: "输入总量", value: "0" }, { label: "输出", value: "0" }],
    },
  });
});

test("命中率保留有效小数，接近边界时不显示为零或全命中", () => {
  for (const [cached, rate] of [
    [0, "0%"], [1, "<0.01%"], [876_543, "87.65%"], [999_900, "99.99%"],
    [999_999, ">99.99%"], [1_000_000, "100%"],
  ] as const) {
    const { usage } = usageDetails({ ...stats, cached, uncached: null, cacheWrite: null });
    assert.deepEqual(usage?.rows[0], { label: "缓存命中率", value: rate });
  }
});

test("英文用量格式与详情使用自然英文术语且不含中文字符", () => {
  const sample = { turns: 12, steps: 38, total: 1_238_123, tps: 41.8, cacheHitPct: 86.9, estimated: false, known: 1, of: 1 };
  assert.deepEqual(formatUsage(sample, "en"), {
    turnsSteps: "12 turns · 38 steps", speed: "42 t/s", tokens: "1.24M", cache: "87%",
    label: "Turns 12, Steps 38, Output 42 tokens/s, Total 1.24M tokens, Cache hit 87%",
  });
  const missing = formatUsage({ turns: null, steps: null, total: null, tps: null, cacheHitPct: null, estimated: false, known: 0, of: 1 }, "en");
  assert.deepEqual(missing, {
    turnsSteps: "—", speed: "—", tokens: "—", cache: "—",
    label: "Turns unknown, Steps unknown, Output rate unknown, Total unknown, Cache hit unknown",
  });
  assert.doesNotMatch(JSON.stringify([formatUsage(sample, "en"), missing]), /[\u4e00-\u9fff]/);

  const english = usageDetails(stats, "en");
  assert.deepEqual(english, {
    activity: {
      title: "Activity", headline: "12 turns, 38 steps",
      rows: [
        { label: "Model time", value: "3m 12s" },
        { label: "Tool time", value: "≈1.25 s" },
        { label: "Avg. time to first token (per step)", value: "313 ms" },
        { label: "Decode speed", value: "482 t/s" },
        { label: "Timed output", value: "48,210 / 240,000" },
      ],
    },
    usage: {
      title: "Token Usage", headline: "1,240,000 tokens",
      rows: [
        { label: "Cache hit rate", value: "87%" },
        { label: "Total input", value: "1,000,000" },
        { label: "Uncached input", value: "100,000" },
        { label: "Cache read", value: "870,000" },
        { label: "Cache write", value: "30,000" },
        { label: "Output", value: "240,000" },
      ],
    },
  });
  assert.doesNotMatch(JSON.stringify(english), /[\u4e00-\u9fff]/);
});

test("team.usage 保留可选统计和显式空值，拒绝非法计数、耗时和计时口径", () => {
  const result = { agentId: "12345678-1234-4123-8123-123456789abc", sessionKey: null, stats };
  const missing = { ...stats, uncached: null, cacheWrite: null, modelMs: null, toolMs: null, ttftMs: null };
  const response = { results: [result, { ...result, stats: missing }] };
  assert.deepEqual(usageRpc.output.parse(response), response);
  for (const bad of [
    { uncached: -1 }, { cacheWrite: 0.5 }, { modelMs: Infinity }, { toolMs: -1 },
    { ttftMs: -1 }, { timing: "tool" }, { ttftScope: "session" }, { toolEstimated: 1 },
  ]) {
    const results = [{ ...result, stats: { ...stats, ...bad } }];
    assert.ok(!usageRpc.output.safeParse({ results }).success);
  }
});
