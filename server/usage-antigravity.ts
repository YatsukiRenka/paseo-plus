import { lstat, open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { UsageStats } from "../shared/usage.ts";
import { decodeUsage } from "./usage-protobuf.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const cache = new Map<string, { signature: string; stats: UsageStats | null }>();
type Response = NonNullable<ReturnType<typeof decodeUsage>>;

async function inspect(path: string) {
  const info = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return;
    throw error;
  });
  if (!info) return "";
  if (!info.isFile() || info.nlink !== 1n || relative(path, await realpath(path))) return null;
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

async function snapshot(root: string, file: string) {
  if (!(await lstat(root)).isDirectory() || relative(root, await realpath(root))) return;
  const [db, wal, shm, journal] = await Promise.all(["", "-wal", "-shm", "-journal"].map(s => inspect(file + s)));
  if (!db || wal === null || shm === null || journal !== "" || (wal && !shm)) return;
  if (!wal) return { signature: db, active: false };

  // Windows can defer WAL mtime updates, and checkpoints can reuse the same file size.
  const handle = await open(file + "-shm", "r");
  try {
    const header = Buffer.alloc(48);
    if ((await handle.read(header)).bytesRead !== header.length) return;
    return { signature: `${db}/${wal}/${header.toString("hex")}`, active: true };
  } finally {
    await handle.close();
  }
}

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
  const base = resolve(root);
  const file = join(base, `${sessionId}.db`);
  try {
    const state = await snapshot(base, file);
    if (!state) return null;
    const hit = cache.get(file);
    if (hit?.signature === state.signature) return hit.stats;
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
    if (!sqlite) return null;
    // A read-only connection can still create sidecars for a checkpointed WAL database.
    const uri = pathToFileURL(file).href + (state.active ? "?mode=ro" : "?immutable=1");
    const db = new sqlite.DatabaseSync(uri, { readOnly: true });
    let stats: UsageStats | null;
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
      stats = summarize(db);
    } finally {
      db.close();
    }
    if ((await snapshot(base, file))?.signature !== state.signature) return null;
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(file, { signature: state.signature, stats });
    return stats;
  } catch (error) {
    if (error instanceof Error && "syscall" in error) return null;
    if (error instanceof Error && "code" in error && error.code === "ERR_SQLITE_ERROR") return null;
    throw error;
  }
}
