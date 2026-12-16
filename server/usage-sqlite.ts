import { lstat, open, realpath } from "node:fs/promises";
import { dirname, relative } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { UsageStats } from "../shared/usage.ts";

const cache = new Map<string, { signature: string; stats: UsageStats | null }>();

async function inspect(path: string) {
  const info = await lstat(path, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return;
    throw error;
  });
  if (!info) return "";
  if (!info.isFile() || info.nlink !== 1n || relative(path, await realpath(path))) return null;
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

async function snapshot(file: string) {
  const root = dirname(file);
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

export async function readSqliteUsage(
  file: string,
  sessionId: string,
  summarize: (db: DatabaseSync, id: string) => UsageStats | null,
): Promise<UsageStats | null> {
  try {
    const state = await snapshot(file);
    if (!state) return null;
    const key = file + "\0" + sessionId;
    const hit = cache.get(key);
    if (hit?.signature === state.signature) return hit.stats;
    const sqlite = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite") | undefined;
    if (!sqlite) return null;
    // A read-only connection can still create sidecars for a checkpointed WAL database.
    const uri = pathToFileURL(file).href + (state.active ? "?mode=ro" : "?immutable=1");
    const db = new sqlite.DatabaseSync(uri, { readOnly: true });
    let stats: UsageStats | null;
    try {
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN");
      stats = summarize(db, sessionId);
    } finally {
      db.close();
    }
    if ((await snapshot(file))?.signature !== state.signature) return null;
    if (cache.size >= 200) cache.delete(cache.keys().next().value!);
    cache.set(key, { signature: state.signature, stats });
    return stats;
  } catch (error) {
    if (error instanceof Error && "syscall" in error) return null;
    if (error instanceof Error && "code" in error && error.code === "ERR_SQLITE_ERROR") return null;
    throw error;
  }
}
