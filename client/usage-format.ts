import { toReadings, type Readings, type UsageStats } from "../shared/usage.ts";

function compactTokens(value: number) {
  const rounded = Number(value.toPrecision(3));
  if (rounded >= 1_000_000) return `${rounded / 1_000_000}M`;
  if (rounded >= 1_000) return `${rounded / 1_000}K`;
  return String(rounded);
}

function spokenTokens(total: number | null) {
  if (total === null) return "未知";
  if (total < 10_000) return `${total} token`;
  return `${Number((total / 10_000).toPrecision(3))}万 token`;
}

export function formatUsage(r: Readings) {
  const { turns, steps, tps, total, cacheHitPct, estimated } = r;
  const turnsSteps = turns === null && steps === null ? "—" : `${turns ?? "—"}轮 ${steps ?? "—"}步`;
  const rate = tps?.toFixed(tps < 10 ? 1 : 0);
  const prefix = estimated ? "≈" : "";
  const speed = rate === undefined ? "—" : `${prefix}${rate} t/s`;
  const tokens = total === null ? "—" : compactTokens(total);
  let cache = "—";
  if (cacheHitPct !== null) {
    const percent = cacheHitPct === 100 ? 100 : Math.min(99, Math.round(cacheHitPct));
    cache = `${percent}%`;
  }
  const spokenRate = estimated ? "输出每秒约" : "输出每秒";
  const label = [
    `轮次${turns ?? "未知"}`, `步数${steps ?? "未知"}`,
    rate === undefined ? "输出速率未知" : `${spokenRate}${rate} token`,
    `累计${spokenTokens(total)}`, `缓存命中${cacheHitPct === null ? "未知" : cache}`,
  ].join("，");
  return { turnsSteps, speed, tokens, cache, label };
}

export type UsageSection = {
  title: string;
  headline: string;
  rows: { label: string; value: string }[];
};

const integer = new Intl.NumberFormat("en-US");

function duration(ms: number) {
  if (ms > 0 && ms < 1) return "<1毫秒";
  if (ms < 1000) return `${Math.round(ms)}毫秒`;
  const seconds = Math.round(ms) / 1000;
  if (seconds < 60) return `${seconds}秒`;
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  return `${hours ? `${hours}小时` : ""}${minutes}分${whole % 60}秒`;
}

function activitySection(stats: UsageStats, r: Readings): UsageSection | null {
  const { turns, steps, modelMs, toolMs, ttftMs, timing, ttftScope } = stats;
  const counts = [];
  if (turns !== null) counts.push(`${integer.format(turns)}轮`);
  if (steps !== null) counts.push(`${integer.format(steps)}步`);
  const rows: UsageSection["rows"] = [];
  const prefix = stats.estimated ? "≈" : "";
  if (modelMs != null) {
    rows.push({ label: "模型用时", value: prefix + duration(modelMs) });
  } else if (timing === "turn" && stats.durationMs > 0) {
    rows.push({ label: "轮次用时（含工具）", value: prefix + duration(stats.durationMs) });
  }
  if (toolMs != null) {
    rows.push({ label: "工具用时", value: (stats.toolEstimated ? "≈" : "") + duration(toolMs) });
  }
  if (ttftMs != null) {
    const scope = ttftScope === "turn" ? "（每轮）" : ttftScope === "step" ? "（每步）" : "";
    rows.push({ label: `首 Token 平均${scope}`, value: duration(ttftMs) });
  }
  if (r.tps !== null) {
    const label = timing === "decode" ? "解码速度" : timing === "turn" ? "轮均输出速度" : "平均输出速度";
    rows.push({ label, value: formatUsage(r).speed });
    if (stats.output !== null && stats.timedOutput < stats.output) {
      rows.push({ label: "计时输出", value: `${integer.format(stats.timedOutput)} / ${integer.format(stats.output)}` });
    }
  }
  if (!counts.length && !rows.length) return null;
  return { title: "会话统计", headline: counts.join(" "), rows };
}

function hitRate(percent: number) {
  const rounded = Number(percent.toFixed(2));
  if (rounded === 100 && percent < 100) return ">99.99%";
  if (rounded === 0 && percent > 0) return "<0.01%";
  return `${rounded}%`;
}

function tokenSection(stats: UsageStats, r: Readings): UsageSection | null {
  const { input, uncached, cached, cacheWrite, output } = stats;
  if (input === null || output === null) return null;
  const rows: UsageSection["rows"] = [];
  if (r.cacheHitPct !== null) rows.push({ label: "缓存命中率", value: hitRate(r.cacheHitPct) });
  rows.push({ label: "输入总量", value: integer.format(input) });
  if (uncached != null) rows.push({ label: "未缓存输入", value: integer.format(uncached) });
  if (cached !== null) rows.push({ label: "缓存读取", value: integer.format(cached) });
  if (cacheWrite) rows.push({ label: "缓存写入", value: integer.format(cacheWrite) });
  rows.push({ label: "输出", value: integer.format(output) });
  return { title: "Token 用量", headline: `${integer.format(input + output)} tokens`, rows };
}

export function usageDetails(stats: UsageStats | null) {
  if (!stats) return { activity: null, usage: null };
  const readings = toReadings(stats);
  return { activity: activitySection(stats, readings), usage: tokenSection(stats, readings) };
}
