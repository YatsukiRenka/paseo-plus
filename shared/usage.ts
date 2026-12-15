export type UsageStats = {
  turns: number | null;
  steps: number | null;
  input: number | null;
  cached: number | null;
  uncached?: number | null;
  cacheWrite?: number | null;
  output: number | null;
  timedOutput: number;
  durationMs: number;
  estimated: boolean;
  modelMs?: number | null;
  toolMs?: number | null;
  ttftMs?: number | null;
  timing?: "decode" | "response" | "turn";
  ttftScope?: "step" | "turn";
  toolEstimated?: boolean;
};

export type UsageResult = {
  agentId: string;
  sessionKey: string | null;
  stats: UsageStats | null;
};

export type Readings = {
  turns: number | null;
  steps: number | null;
  tps: number | null;
  total: number | null;
  cacheHitPct: number | null;
  estimated: boolean;
  known: number;
  of: number;
};

function aggregate(sessions: Iterable<UsageStats | null>): Readings {
  let turns: number | null = null;
  let steps: number | null = null;
  let total: number | null = null;
  let timedOutput = 0, durationMs = 0, cached = 0, cacheInput = 0;
  let estimated = false, known = 0, of = 0;
  for (const stats of sessions) {
    of++;
    if (!stats) continue;
    known++;
    if (stats.turns !== null) turns = (turns ?? 0) + stats.turns;
    if (stats.steps !== null) steps = (steps ?? 0) + stats.steps;
    if (stats.input !== null && stats.output !== null) {
      total = (total ?? 0) + stats.input + stats.output;
    }
    if (stats.input !== null && stats.input > 0 && stats.cached !== null) {
      cacheInput += stats.input;
      cached += stats.cached;
    }
    if (stats.durationMs > 0) {
      timedOutput += stats.timedOutput;
      durationMs += stats.durationMs;
      estimated ||= stats.estimated;
    }
  }
  return {
    turns, steps, total, estimated, known, of,
    tps: durationMs > 0 ? 1000 * timedOutput / durationMs : null,
    cacheHitPct: cacheInput > 0 ? Math.min(100, 100 * cached / cacheInput) : null,
  };
}

export function toReadings(stats: UsageStats | null): Readings {
  return aggregate([stats]);
}

export function sumReadings(results: readonly UsageResult[]): Readings {
  const sessions = new Map<string, UsageStats | null>();
  for (const { agentId, sessionKey, stats } of results) {
    const key = sessionKey === null ? `agent:${agentId}` : `session:${sessionKey}`;
    sessions.set(key, sessions.get(key) ?? stats);
  }
  return aggregate(sessions.values());
}
