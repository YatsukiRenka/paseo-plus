import type { UsageStats } from "../shared/usage.ts";

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function totalTokens(value: unknown) {
  if (!object(value)) return;
  if (count(value.total_tokens)) return value.total_tokens;
  if (count(value.input_tokens) && count(value.output_tokens)) return value.input_tokens + value.output_tokens;
}

function newTurn(id?: string, start = NaN) {
  return { id, start, user: false, used: false, output: 0, timedOutput: 0, durationMs: 0 };
}

export function createCodexParser() {
  const responses = new Set<string>();
  const totals = new Set<number>();
  const calls = new Map<string, { type: string; start: number } | null>();
  const ttftTurns = new Set<string>();
  let toolMs: number | null = null;
  let ttftTotal = 0;
  let ttftCount = 0;
  let turns = 0;
  let steps = 0;
  let input = 0;
  let cached: number | null = 0;
  let output = 0;
  let timedOutput = 0;
  let durationMs = 0;
  let turn = newTurn();

  function finish(next = newTurn()) {
    timedOutput += turn.timedOutput;
    durationMs += turn.durationMs;
    turn = next;
  }

  function timeTurn(ms: number) {
    if (turn.output > turn.timedOutput && ms > 0 && ms >= turn.durationMs) {
      turn.timedOutput = turn.output;
      turn.durationMs = ms;
    }
  }

  function tool(data: Record<string, unknown>, at: number) {
    const { type, call_id: id } = data;
    if (typeof id !== "string" || !id || !Number.isFinite(at)) return;
    if (type === "function_call" || type === "custom_tool_call") {
      if (!calls.has(id)) calls.set(id, { type, start: at });
      return;
    }
    const call = calls.get(id);
    if (!call || type !== call.type + "_output" || at < call.start) return;
    toolMs = (toolMs ?? 0) + (at - call.start);
    calls.set(id, null);
  }

  function firstToken(id: string | undefined, ms: unknown) {
    if (!count(ms)) return;
    if (id !== undefined) {
      if (ttftTurns.has(id)) return;
      ttftTurns.add(id);
    } else if (!turn.used && !turn.user && !Number.isFinite(turn.start)) return;
    ttftTotal += ms;
    ttftCount++;
  }

  function line(value: unknown) {
    if (!object(value)) return;
    const record = value.type === "token_usage_record";
    if (!record && value.type !== "event_msg" && value.type !== "response_item") return;
    const data = record && value.payload === undefined ? value : value.payload;
    if (!object(data)) return;
    const at = typeof value.timestamp === "string" ? Date.parse(value.timestamp) : NaN;
    if (value.type === "response_item") return tool(data, at);
    const id = typeof data.turn_id === "string" ? data.turn_id : undefined;
    const differentTurn = id !== undefined && turn.id !== undefined && turn.id !== id;

    if (!record && data.type === "task_started") return finish(newTurn(id, at));
    if (!record && (data.type === "task_complete" || data.type === "turn_aborted")) {
      if (differentTurn) return;
      if (data.type === "task_complete") firstToken(id ?? turn.id, data.time_to_first_token_ms);
      if (!turn.durationMs || turn.output > turn.timedOutput) {
        timeTurn(count(data.duration_ms) && data.duration_ms > 0 ? data.duration_ms : at - turn.start);
      }
      return finish();
    }
    if (!record && (data.type === "user_message" ||
      (data.type === "item_completed" && object(data.item) && data.item.type === "UserMessage"))) {
      if (differentTurn || (turn.used && id === undefined)) finish(newTurn(id, at));
      turn.id ??= id;
      if (!Number.isFinite(turn.start)) turn.start = at;
      turn.user = true;
      return;
    }

    const info = record ? data : data.info;
    if (!object(info) || (!record && data.type !== "token_count")) return;
    const usage = record ? info.usage : info.last_token_usage;
    if (!object(usage)) return;
    const { input_tokens: sent, cached_input_tokens: read, output_tokens: received } = usage;
    if (!count(sent) || !count(received) || sent + received === 0) return;

    // 两种事件共享线程累计值，旧事件可能先到，此时也要记住随后出现的响应 ID。
    const total = totalTokens(record ? info.thread_token_usage : info.total_token_usage);
    const response = typeof data.response_id === "string" && data.response_id;
    const seen = (response && responses.has(response)) || (total !== undefined && totals.has(total));
    if (response) responses.add(response);
    if (total !== undefined) totals.add(total);
    if (seen) return;

    if (differentTurn) finish(newTurn(id));
    turn.id ??= id;
    if (turn.user && !turn.used) turns++;
    turn.used = true;
    steps++;
    input += sent;
    cached = cached !== null && count(read) && read <= sent ? cached + read : null;
    output += received;
    turn.output += received;
    timeTurn(at - turn.start);
  }

  function snapshot(): UsageStats | null {
    if (!steps) return null;
    const ms = durationMs + turn.durationMs;
    return {
      turns: turns || null, steps, input, cached, output,
      timedOutput: timedOutput + turn.timedOutput, durationMs: ms, estimated: ms > 0,
      ...(cached !== null && { uncached: input - cached }),
      ...(ms > 0 && { timing: "turn" as const }),
      ...(ttftCount > 0 && { ttftMs: ttftTotal / ttftCount, ttftScope: "turn" as const }),
      ...(toolMs !== null && { toolMs, toolEstimated: true }),
    };
  }

  return { line, snapshot };
}
