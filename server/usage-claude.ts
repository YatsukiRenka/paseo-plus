import type { UsageStats } from "../shared/usage.ts";

type Parent = { end: number; id?: string; start?: number };
type Step = {
  input: number;
  uncached: number;
  cached: number | null;
  cacheWrite: number | undefined;
  output: number;
  durationMs: number;
  estimated: boolean;
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function userContent(content: unknown) {
  if (!Array.isArray(content)) return text(content);
  if (content.some(block => object(block) && block.type === "tool_result")) return false;
  return content.some(block => object(block) && (
    (block.type === "text" && text(block.text)) || block.type === "image" || block.type === "document"
  ));
}

function tokens(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function readUsage(value: unknown) {
  if (!object(value)) return;
  const { input_tokens: base, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write } = value;
  if (!tokens(base) || !tokens(output)) return;
  if (read != null && !tokens(read)) return;
  if (write != null && !tokens(write)) return;
  const input = base + (read ?? 0) + (write ?? 0);
  if (!Number.isSafeInteger(input) || (input === 0 && output === 0)) return;
  return { input, uncached: base, cached: read ?? null, cacheWrite: write ?? undefined, output };
}

function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

export function createClaudeParser() {
  const parents = new Map<string, Parent>();
  const steps = new Map<string, Step>();
  let turns = 0;
  let input = 0;
  let uncached = 0;
  let cached = 0;
  let unknownCache = 0;
  let cacheWrite = 0;
  let unknownWrite = 0;
  let output = 0;
  let timedOutput = 0;
  let durationMs = 0;
  let estimates = 0;
  let apiMs: number | undefined;
  let toolMs: number | undefined;

  function apply(step: Step, sign: 1 | -1) {
    input += sign * step.input;
    uncached += sign * step.uncached;
    if (step.cached === null) unknownCache += sign;
    else cached += sign * step.cached;
    if (step.cacheWrite === undefined) unknownWrite += sign;
    else cacheWrite += sign * step.cacheWrite;
    output += sign * step.output;
    if (step.durationMs > 0) timedOutput += sign * step.output;
    durationMs += sign * step.durationMs;
    if (step.estimated) estimates += sign;
  }

  function line(value: unknown) {
    if (!object(value) || value.isSidechain || value.isApiErrorMessage) return;
    if (value.type === "cost-state") {
      const { totalAPIDuration, totalToolDuration } = value;
      const api = positive(totalAPIDuration) ? totalAPIDuration : undefined;
      const tool = totalToolDuration === 0 || positive(totalToolDuration) ? totalToolDuration : undefined;
      if (api !== undefined || tool !== undefined) {
        apiMs = api;
        toolMs = tool;
      }
      return;
    }
    if (!object(value.message)) return;
    const { message, uuid, parentUuid } = value;
    const end = text(value.timestamp) ? Date.parse(value.timestamp) : NaN;
    if (value.type === "user") {
      // 工具结果标记等待结束，可作为下一步起点。
      if (text(uuid) && Number.isFinite(end)) parents.set(uuid, { end });
      if (!value.isMeta && userContent(message.content)) turns++;
      return;
    }
    if (value.type !== "assistant" || value.isMeta || !text(message.id)) return;
    const parent = text(parentUuid) ? parents.get(parentUuid) : undefined;
    // 同一响应的多个内容块可能依次互为父节点。
    const start = parent?.id === message.id ? parent.start : parent?.end;
    if (text(uuid)) parents.set(uuid, { id: message.id, start, end });
    const usage = readUsage(message.usage);
    if (!usage) return;

    const previous = steps.get(message.id);
    const measured = [value.durationMs, value.duration_ms, message.duration_ms].find(positive);
    const actual = measured ?? (previous && !previous.estimated ? previous.durationMs : 0);
    const elapsed = start !== undefined && end > start ? end - start : 0;
    const step = { ...usage, durationMs: actual || elapsed, estimated: !actual && elapsed > 0 };
    // 会话累计耗时只覆盖快照之前的用量，速率始终按配对的步骤计算。
    if (!previous || previous.input !== step.input || previous.output !== step.output) {
      apiMs = undefined;
      toolMs = undefined;
    }
    if (previous) apply(previous, -1);
    steps.set(message.id, step);
    apply(step, 1);
  }

  function snapshot(): UsageStats | null {
    if (!steps.size) return null;
    const modelMs = apiMs ?? durationMs;
    return {
      turns, steps: steps.size, input, uncached, cached: unknownCache ? null : cached, output,
      ...(!unknownWrite && { cacheWrite }),
      timedOutput, durationMs, estimated: estimates > 0,
      ...(durationMs > 0 && { timing: "response" as const }),
      ...(modelMs > 0 && { modelMs }),
      ...(toolMs !== undefined && { toolMs }),
    };
  }

  return { line, snapshot };
}
