import assert from "node:assert/strict";
import test from "node:test";
import { formatUsage } from "../client/usage-format.ts";
import { sumReadings, toReadings } from "../shared/usage.ts";
import type { UsageStats } from "../shared/usage.ts";
import { usageRpc } from "../shared/usage-rpc.ts";

const stats: UsageStats = {
  turns: 2, steps: 6, input: 300, cached: 240, output: 100,
  timedOutput: 60, durationMs: 2000, estimated: false,
};

test("单会话累计只计一次输入和输出，速率只计有耗时的输出", () => {
  assert.deepEqual(toReadings(stats), {
    turns: 2, steps: 6, total: 400, cacheHitPct: 80, tps: 30, estimated: false, known: 1, of: 1,
  });
});

test("团队按总耗时和对应输入加权，重复会话优先使用有数据的记录，缺失按成员计", () => {
  const second = { ...stats, input: 100, cached: 0, timedOutput: 20, durationMs: 500, estimated: true };
  assert.deepEqual(sumReadings([
    { agentId: "a", sessionKey: "one", stats: null },
    { agentId: "b", sessionKey: "one", stats },
    { agentId: "c", sessionKey: "one", stats },
    { agentId: "d", sessionKey: "two", stats: second },
    { agentId: "one", sessionKey: null, stats: null },
    { agentId: "one", sessionKey: null, stats: null },
    { agentId: "e", sessionKey: null, stats: null },
  ]), { turns: 4, steps: 12, total: 600, cacheHitPct: 60, tps: 32, estimated: true, known: 2, of: 4 });
});

test("不跨会话拼接未知字段，无计时样本不影响速率与估算标记", () => {
  const first = { ...stats, input: null, turns: null, durationMs: 0, estimated: true };
  const second = { ...stats, output: null, steps: null, timedOutput: 0, durationMs: 0 };
  assert.deepEqual(sumReadings([
    { agentId: "a", sessionKey: "a", stats: first },
    { agentId: "b", sessionKey: "b", stats: second },
  ]), { turns: 2, steps: 6, total: null, cacheHitPct: 80, tps: null, estimated: false, known: 2, of: 2 });
  const result = sumReadings([
    { agentId: "a", sessionKey: "a", stats },
    { agentId: "b", sessionKey: "b", stats: { ...stats, cached: null, durationMs: 0 } },
  ]);
  assert.equal(result.total, 800);
  assert.equal(result.cacheHitPct, 80);
  assert.equal(result.tps, 30);
});

test("空列表、缺失、零分母及已知未命中可区分", () => {
  const missing = toReadings(null);
  assert.deepEqual(missing, {
    turns: null, steps: null, total: null, tps: null, cacheHitPct: null, estimated: false, known: 0, of: 1,
  });
  assert.deepEqual(sumReadings([]), { ...missing, of: 0 });
  assert.equal(toReadings({ ...stats, input: 0 }).cacheHitPct, null);
  assert.equal(toReadings({ ...stats, cached: null }).cacheHitPct, null);
  assert.equal(toReadings({ ...stats, cached: 0 }).cacheHitPct, 0);
  assert.equal(toReadings({ ...stats, cached: 301 }).cacheHitPct, 100);
  assert.deepEqual(formatUsage(missing), {
    turnsSteps: "—", speed: "—", tokens: "—", cache: "—",
    label: "轮次未知，步数未知，输出速率未知，累计未知，缓存命中未知",
  });
});

test("格式与读屏文案统一，速率保留小数，非全命中不能显示 100%", () => {
  const sample = { ...toReadings(stats), turns: 12, steps: 38, total: 1_238_123, tps: 41.8, cacheHitPct: 86.9 };
  assert.deepEqual(formatUsage(sample), {
    turnsSteps: "12轮 38步", speed: "42 t/s", tokens: "1.24M", cache: "87%",
    label: "轮次12，步数38，输出每秒42 token，累计124万 token，缓存命中87%",
  });
  const partial = formatUsage({ ...sample, turns: null, total: 12_345, tps: 3, estimated: true, cacheHitPct: 99.99 });
  assert.equal(partial.turnsSteps, "—轮 38步");
  assert.equal(partial.speed, "≈3.0 t/s");
  assert.equal(partial.cache, "99%");
  assert.equal(partial.tokens, "12.3K");
  assert.match(partial.label, /轮次未知，步数38，输出每秒约3.0 token/);
  assert.equal(formatUsage({ ...sample, cacheHitPct: 100 }).cache, "100%");
  assert.equal(formatUsage({ ...sample, total: 999_999 }).tokens, "1M");
  assert.equal(formatUsage({ ...sample, total: 999 }).tokens, "999");
});

test("team.usage 限制 UUID 和批量，拒绝非法计数，响应只保留标识和统计", () => {
  const agentId = "12345678-1234-4123-8123-123456789abc";
  const { name, input, output } = usageRpc;
  assert.equal(name, "team.usage");
  assert.ok(input.safeParse({ agentIds: Array(200).fill(agentId) }).success);
  assert.ok(!input.safeParse({ agentIds: Array(201).fill(agentId) }).success);
  assert.ok(!input.safeParse({ agentIds: ["invalid"] }).success);
  const result = { agentId, sessionKey: "opaque", stats };
  const missing = { agentId, sessionKey: null, stats: null };
  const extra = { ...result, path: "unused", stats: { ...stats, text: "unused" } };
  assert.deepEqual(output.parse({ results: [extra, missing] }), { results: [result, missing] });
  for (const bad of [{ steps: -1 }, { input: 1.5 }, { durationMs: Infinity }]) {
    assert.ok(!output.safeParse({ results: [{ ...result, stats: { ...stats, ...bad } }] }).success);
  }
});
