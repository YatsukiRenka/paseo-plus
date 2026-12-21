import { toReadings, type Readings, type UsageStats } from "../shared/usage.ts";
import { isZhLocale, resources } from "./translations-data.ts";

function compactTokens(value: number) {
  const rounded = Number(value.toPrecision(3));
  if (rounded >= 1_000_000) return `${rounded / 1_000_000}M`;
  if (rounded >= 1_000) return `${rounded / 1_000}K`;
  return String(rounded);
}

function copy(locale: string) {
  return isZhLocale(locale) ? resources["zh-CN"] : resources.en;
}

function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/{{-?\s*([^},\s]+)[^}]*}}/g, (_, name: string) => String(values[name]));
}

function spokenTokens(total: number | null, locale: string) {
  const { usage } = copy(locale);
  if (total === null) return usage.unknown;
  if (total < 10_000) return fill(usage.spokenTokensUnder, { total });
  const value = isZhLocale(locale)
    ? Number((total / 10_000).toPrecision(3))
    : total >= 1_000_000
      ? `${Number((total / 1_000_000).toPrecision(3))}M`
      : `${Number((total / 1_000).toPrecision(3))}K`;
  return fill(usage.spokenTokensLarge, { value });
}

export function formatUsage(r: Readings, locale = "zh-CN") {
  const { usage } = copy(locale);
  const { turns, steps, tps, total, cacheHitPct, estimated } = r;
  const turnsSteps = turns === null && steps === null
    ? "—"
    : fill(usage.turnsSteps, { turns: turns ?? "—", steps: steps ?? "—" });
  const rate = tps?.toFixed(tps < 10 ? 1 : 0);
  const prefix = estimated ? "≈" : "";
  const speed = rate === undefined ? "—" : `${prefix}${rate} t/s`;
  const tokens = total === null ? "—" : compactTokens(total);
  let cache = "—";
  if (cacheHitPct !== null) {
    const percent = cacheHitPct === 100 ? 100 : Math.min(99, Math.round(cacheHitPct));
    cache = `${percent}%`;
  }
  const rateLabel = rate === undefined
    ? usage.rateUnknown
    : fill(estimated ? usage.rateEstimated : usage.rateExact, { rate });
  const label = [
    fill(usage.turnsLabel, { value: turns ?? usage.unknown }),
    fill(usage.stepsLabel, { value: steps ?? usage.unknown }),
    rateLabel,
    fill(usage.totalLabel, { value: spokenTokens(total, locale) }),
    fill(usage.cacheHitLabel, { value: cacheHitPct === null ? usage.unknown : cache }),
  ].join(usage.labelSeparator);
  return { turnsSteps, speed, tokens, cache, label };
}

export type UsageSection = {
  title: string;
  headline: string;
  rows: { label: string; value: string }[];
};

const integer = new Intl.NumberFormat("en-US");

function duration(ms: number, locale: string) {
  const { usageDetail } = copy(locale);
  const { duration: d } = usageDetail;
  if (ms > 0 && ms < 1) return d.lessThanMillisecond;
  if (ms < 1000) return fill(d.milliseconds, { ms: Math.round(ms) });
  const seconds = Math.round(ms) / 1000;
  if (seconds < 60) return fill(d.seconds, { seconds });
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const sec = whole % 60;
  return hours
    ? fill(d.hoursMinutesSeconds, { hours, minutes, seconds: sec })
    : fill(d.minutesSeconds, { minutes, seconds: sec });
}

function activitySection(stats: UsageStats, r: Readings, locale: string): UsageSection | null {
  const { usageDetail: d } = copy(locale);
  const { turns, steps, modelMs, toolMs, ttftMs, timing, ttftScope } = stats;
  const counts = [];
  if (turns !== null) counts.push(fill(d.turnsCount, { value: integer.format(turns) }));
  if (steps !== null) counts.push(fill(d.stepsCount, { value: integer.format(steps) }));
  const rows: UsageSection["rows"] = [];
  const prefix = stats.estimated ? "≈" : "";
  if (modelMs != null) {
    rows.push({ label: d.modelTime, value: prefix + duration(modelMs, locale) });
  } else if (timing === "turn" && stats.durationMs > 0) {
    rows.push({ label: d.turnTime, value: prefix + duration(stats.durationMs, locale) });
  }
  if (toolMs != null) {
    rows.push({ label: d.toolTime, value: (stats.toolEstimated ? "≈" : "") + duration(toolMs, locale) });
  }
  if (ttftMs != null) {
    const scope = ttftScope === "turn" ? d.ttftPerTurn : ttftScope === "step" ? d.ttftPerStep : "";
    rows.push({ label: fill(d.ttftWithScope, { scope }), value: duration(ttftMs, locale) });
  }
  if (r.tps !== null) {
    const label = timing === "decode" ? d.decodeSpeed : timing === "turn" ? d.turnOutputSpeed : d.avgOutputSpeed;
    rows.push({ label, value: formatUsage(r, locale).speed });
    if (stats.output !== null && stats.timedOutput < stats.output) {
      rows.push({ label: d.timedOutput, value: `${integer.format(stats.timedOutput)} / ${integer.format(stats.output)}` });
    }
  }
  if (!counts.length && !rows.length) return null;
  return { title: d.activityTitle, headline: counts.join(d.countSeparator), rows };
}

function hitRate(percent: number) {
  const rounded = Number(percent.toFixed(2));
  if (rounded === 100 && percent < 100) return ">99.99%";
  if (rounded === 0 && percent > 0) return "<0.01%";
  return `${rounded}%`;
}

function tokenSection(stats: UsageStats, r: Readings, locale: string): UsageSection | null {
  const { usageDetail: d } = copy(locale);
  const { input, uncached, cached, cacheWrite, output } = stats;
  if (input === null || output === null) return null;
  const rows: UsageSection["rows"] = [];
  if (r.cacheHitPct !== null) rows.push({ label: d.cacheHitRate, value: hitRate(r.cacheHitPct) });
  rows.push({ label: d.inputTotal, value: integer.format(input) });
  if (uncached != null) rows.push({ label: d.uncachedInput, value: integer.format(uncached) });
  if (cached !== null) rows.push({ label: d.cacheRead, value: integer.format(cached) });
  if (cacheWrite) rows.push({ label: d.cacheWrite, value: integer.format(cacheWrite) });
  rows.push({ label: d.output, value: integer.format(output) });
  return { title: d.tokenTitle, headline: `${integer.format(input + output)} tokens`, rows };
}

export function usageDetails(stats: UsageStats | null, locale = "zh-CN") {
  if (!stats) return { activity: null, usage: null };
  const readings = toReadings(stats);
  return {
    activity: activitySection(stats, readings, locale),
    usage: tokenSection(stats, readings, locale),
  };
}
