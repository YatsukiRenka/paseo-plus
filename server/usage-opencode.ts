import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { UsageStats } from "../shared/usage.ts";
import { readSqliteUsage } from "./usage-sqlite.ts";

export function isOpenCodeSessionId(id: unknown): id is string {
  return typeof id === "string" && /^ses_[A-Za-z0-9]{26}$/.test(id);
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function totals(db: DatabaseSync, id: string) {
  const query = db.prepare(`SELECT tokens_input, tokens_output, tokens_reasoning,
    tokens_cache_read, tokens_cache_write FROM session_v2 WHERE id = ? COLLATE BINARY`);
  query.setReadBigInts(true);
  const row = query.get(id);
  if (!row) return null;
  const values = [row.tokens_input, row.tokens_output, row.tokens_reasoning, row.tokens_cache_read, row.tokens_cache_write]
    .map(value => typeof value === "bigint" ? Number(value) : value);
  if (!values.every(count)) return null;
  const [uncached, generated, reasoning, cached, cacheWrite] = values;
  const input = uncached + cached + cacheWrite;
  const output = generated + reasoning;
  if (!count(input + output) || input + output === 0) return null;
  return { input, output, uncached, cached, cacheWrite };
}

function toolTime(db: DatabaseSync, id: string) {
  const tools = db.prepare(`SELECT json_extract(data, '$.time.ran', '$.time.completed') AS span
    FROM session_part WHERE session_id = ? COLLATE BINARY AND type = 'tool' AND json_valid(data)
    ORDER BY json_extract(data, '$.time.ran')`);
  let end = 0, ms = 0;
  for (const { span } of tools.iterate(id)) {
    const [ran, completed] = JSON.parse(span as string);
    if (!count(ran) || !count(completed) || completed <= ran) continue;
    // Parallel tools contribute wall time only once.
    ms += Math.max(0, completed - Math.max(ran, end));
    end = Math.max(end, completed);
  }
  return ms;
}

function summarize(db: DatabaseSync, id: string): UsageStats | null {
  const tables = db.prepare(`SELECT name FROM sqlite_schema WHERE type = 'table'
    AND name IN ('session_v2', 'session_message', 'session_part')`).all();
  if (tables.length !== 3) return null;
  const usage = totals(db, id);
  if (!usage) return null;

  // Session counters include compacted history. Only pair surviving steps with their own timings.
  const users = db.prepare(`SELECT count(*) AS n FROM session_message
    WHERE session_id = ? COLLATE BINARY AND type = 'user'`).get(id)!;
  const messages = db.prepare(`SELECT json_extract(data, '$.tokens', '$.time') AS metrics
    FROM session_message WHERE session_id = ? COLLATE BINARY AND type = 'assistant' AND json_valid(data)`);
  let steps = 0, modelMs = 0, waitMs = 0, waits = 0, timedOutput = 0, durationMs = 0;
  for (const { metrics } of messages.iterate(id)) {
    const [tokens, time] = JSON.parse(metrics as string);
    if (!tokens) continue;
    const { input, output, reasoning, cache } = tokens;
    const counters = [input, output, reasoning, cache?.read, cache?.write];
    if (!counters.every(count) || !counters.some(Boolean) || !count(output + reasoning)) continue;
    steps++;
    const { created, firstToken, streamed } = time ?? {};
    if (count(created) && count(streamed) && streamed > created) modelMs += streamed - created;
    if (!count(firstToken) || (count(created) && firstToken < created) || (count(streamed) && firstToken > streamed)) continue;
    if (count(created)) {
      waitMs += firstToken - created;
      waits++;
    }
    if (count(streamed) && streamed > firstToken && output + reasoning > 0) {
      durationMs += streamed - firstToken;
      timedOutput += output + reasoning;
    }
  }
  if (![users.n, modelMs, waitMs, durationMs, timedOutput].every(count)) return null;
  const toolMs = toolTime(db, id);
  return {
    ...usage, turns: Number(users.n), steps, timedOutput, durationMs, estimated: false,
    ...(durationMs && { timing: "decode" as const }),
    ...(modelMs && { modelMs }),
    ...(waits && { ttftMs: waitMs / waits, ttftScope: "step" as const }),
    ...(toolMs && { toolMs }),
  };
}

export async function readOpenCode(
  sessionId: string,
  root = join(process.env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "opencode"),
): Promise<UsageStats | null> {
  if (!isOpenCodeSessionId(sessionId)) return null;
  return readSqliteUsage(resolve(root, "opencode.db"), sessionId, summarize);
}
