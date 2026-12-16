import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { UsageStats } from "../shared/usage.ts";
import { decodeUsage } from "./usage-protobuf.ts";
import { readSqliteUsage } from "./usage-sqlite.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Response = NonNullable<ReturnType<typeof decodeUsage>>;

function summarize(db: DatabaseSync): UsageStats | null {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name IN ('steps','gen_metadata')").all();
  if (tables.length !== 2) return null;
  const users = db.prepare("SELECT count(*) AS n FROM steps WHERE step_type=14").get();
  const responses = new Map<string | number, Response>();
  // A shared planner index needs an exact response ID to disambiguate it.
  const indexed = new Map<number, string | null>();
  let anonymous = -1;
  const generations = db.prepare("SELECT data FROM gen_metadata ORDER BY idx");
  for (const row of generations.iterate()) {
    const entry = decodeUsage(row.data);
    if (!entry) continue;
    const key = entry.id ?? entry.index ?? anonymous--;
    const previous = responses.get(key);
    if (previous) {
      entry.index ??= previous.index;
      entry.ttftMs ??= previous.ttftMs;
      entry.streamMs ??= previous.streamMs;
    }
    responses.set(key, entry);
    if (entry.index === undefined || !entry.id) continue;
    const id = indexed.get(entry.index);
    indexed.set(entry.index, id === undefined || id === entry.id ? entry.id : null);
  }
  for (const index of indexed.keys()) responses.delete(index);
  const planners = db.prepare("SELECT idx, metadata FROM steps WHERE step_type=15");
  for (const row of planners.iterate()) {
    if (typeof row.idx !== "number") continue;
    const entry = decodeUsage(row.metadata, row.idx);
    if (!entry) continue;
    const id = indexed.get(row.idx);
    const byId = entry.id ? responses.get(entry.id) : undefined;
    if (id === null && !byId) continue;
    if (id && entry.id && id !== entry.id) continue;
    const match = byId ?? responses.get(id ?? row.idx);
    if (!match) {
      responses.set(entry.id ?? row.idx, entry);
      continue;
    }
    if (entry.id && !match.id) {
      match.id = entry.id;
      responses.delete(row.idx);
      responses.set(entry.id, match);
    }
    match.plannerMs ??= entry.plannerMs;
  }
  if (!responses.size) return null;
  let input = 0, output = 0, cached = 0, uncached = 0, cacheWrite = 0;
  let modelMs = 0, waitMs = 0, waits = 0;
  const decode = { timedOutput: 0, durationMs: 0, estimated: false, timing: "decode" as const };
  const response = { timedOutput: 0, durationMs: 0, estimated: false };
  for (const entry of responses.values()) {
    input += entry.input;
    output += entry.output;
    cached += entry.cached;
    uncached += entry.uncached;
    cacheWrite += entry.cacheWrite;
    const { ttftMs, streamMs, plannerMs } = entry;
    if (ttftMs !== undefined) {
      waitMs += ttftMs;
      waits++;
    }
    const measured = ttftMs !== undefined && streamMs !== undefined ? ttftMs + streamMs : undefined;
    const ms = measured || plannerMs;
    if (ms) modelMs += ms;
    if (!entry.output) continue;
    if (streamMs) {
      decode.durationMs += streamMs;
      decode.timedOutput += entry.output;
    } else if (ms) {
      response.durationMs += ms;
      response.timedOutput += entry.output;
      response.estimated ||= !measured;
    }
  }
  if (!Number.isSafeInteger(input + output)) return null;
  const stats = {
    turns: Number(users?.n) || null, steps: responses.size, input, output, cached, uncached, cacheWrite,
    ...(modelMs && { modelMs }),
    ...(waits && { ttftMs: waitMs / waits, ttftScope: "step" as const }),
  };
  if (decode.durationMs) return { ...stats, ...decode };
  return { ...stats, ...response, ...(response.durationMs && { timing: "response" as const }) };
}

export async function readAntigravity(
  sessionId: string,
  root = join(homedir(), ".gemini", "antigravity-cli", "conversations"),
): Promise<UsageStats | null> {
  if (!uuid.test(sessionId)) return null;
  return readSqliteUsage(resolve(root, `${sessionId}.db`), sessionId, summarize);
}
