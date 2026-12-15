import type { UsageStats } from "../shared/usage.ts";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function tokens(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readUsage(value: unknown) {
  if (!object(value)) return;
  const { input, output, cacheRead, cacheWrite } = value;
  if (!tokens(input) || !tokens(output) || !tokens(cacheRead) || !tokens(cacheWrite)) return;
  // Pi separates both cache buckets from input and already includes reasoning in output.
  const prompt = input + cacheRead + cacheWrite;
  if (prompt + output === 0 || !Number.isSafeInteger(prompt + output)) return;
  return { input: prompt, uncached: input, cached: cacheRead, cacheWrite, output };
}

export function createPiParser() {
  const entries = new Set<string>();
  const responses = new Set<string>();
  const timedTools = new Set<string>();
  let pendingTurn = false;
  let turns = 0;
  let steps = 0;
  let input = 0;
  let uncached = 0;
  let cached = 0;
  let cacheWrite = 0;
  let output = 0;
  let timedOutput = 0;
  let durationMs = 0;
  let toolMs: number | undefined;

  function line(value: unknown): void {
    if (!object(value) || !text(value.id) || entries.has(value.id)) return;
    const message = value.type === "message" && object(value.message) ? value.message : undefined;
    if (message?.role === "user") {
      entries.add(value.id);
      pendingTurn = true;
      return;
    }

    const assistant = message?.role === "assistant" ? message : undefined;
    const standalone = value.type === "usage" || value.type === "compaction" || value.type === "branch_summary";
    if (!standalone && !assistant && message?.role !== "toolResult") return;
    if (message?.role === "toolResult" && !timedTools.has(value.id)) {
      const elapsed = message.durationMs;
      if (typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed >= 0) {
        timedTools.add(value.id);
        toolMs = (toolMs ?? 0) + elapsed;
      }
    }
    const usage = readUsage(standalone ? value.usage : message?.usage);
    if (!usage) return;

    // Summary and tool usage can combine several calls. Only assistant messages time a response.
    if (assistant) {
      const { provider, responseId, durationMs: elapsed } = assistant;
      if (provider !== undefined && !text(provider)) return;
      if (text(responseId)) {
        const key = JSON.stringify([provider, responseId]);
        if (responses.has(key)) return;
        responses.add(key);
      }
      if (pendingTurn) {
        turns++;
        pendingTurn = false;
      }
      steps++;
      if (typeof elapsed === "number" && Number.isFinite(elapsed) && elapsed > 0) {
        timedOutput += usage.output;
        durationMs += elapsed;
      }
    }
    entries.add(value.id);
    input += usage.input;
    uncached += usage.uncached;
    cached += usage.cached;
    cacheWrite += usage.cacheWrite;
    output += usage.output;
  }

  function snapshot(): UsageStats | null {
    if (input + output === 0) return null;
    return {
      turns, steps, input, uncached, cached, cacheWrite, output, timedOutput, durationMs, estimated: false,
      ...(durationMs > 0 && { timing: "response" as const, modelMs: durationMs }),
      ...(toolMs !== undefined && { toolMs }),
    };
  }

  return { line, snapshot };
}
