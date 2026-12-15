import { createHash } from "node:crypto";
import { lstat, open, opendir, realpath, type FileHandle } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { UsageStats } from "../shared/usage.ts";

type Parser = { line(value: unknown): void; snapshot(): UsageStats | null };
type Provider = "pi" | "codex" | "claude";
export type Session = { provider: Provider; id: string; cwd: string; nativeHandle?: string };
type State = {
  parser: Parser;
  ino: bigint;
  dev: bigint;
  size: number;
  modified: bigint;
  offset: number;
  lines: number;
  fingerprint: string;
};

const chunkSize = 64 * 1024;
const maxLine = 8 * 1024 * 1024;
const rollout = /^rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-([\da-f-]{36})\.jsonl$/i;

function unavailable(error: unknown) {
  if (error instanceof Error && "syscall" in error) return null;
  throw error;
}

async function directory(path: string) {
  return (await lstat(path)).isDirectory() && await realpath(path) === path;
}

// Only descend through the three date components used by Codex.
async function scan(root: string, provider: "codex" | "claude") {
  const paths = new Map<string, string | null>();
  const pending = [root];
  let budget = 50000;
  for (const dir of pending) {
    if (!await directory(dir)) continue;
    const depth = dir === root ? 0 : relative(root, dir).split(sep).length;
    for await (const entry of await opendir(dir)) {
      if (--budget < 0) return null;
      const path = join(dir, entry.name);
      if (entry.isDirectory() && provider === "claude" && depth === 0) pending.push(path);
      if (entry.isDirectory() && provider === "codex" && depth < 3 &&
          (depth === 0 ? /^\d{4}$/ : /^\d\d$/).test(entry.name)) pending.push(path);
      if (!entry.isFile()) continue;
      const id = provider === "codex" ? rollout.exec(entry.name)?.[1]
        : depth === 1 && /^([\da-f-]{36})\.jsonl$/i.exec(entry.name)?.[1];
      if (!id) continue;
      const key = id.toLowerCase();
      paths.set(key, paths.has(key) ? null : path);
    }
  }
  return paths;
}

function createLookup(root: string, provider: "codex" | "claude") {
  let index: Promise<Map<string, string | null> | null> | undefined;
  let scanned = 0;
  const missedAt = new Map<string, number>();
  return async (id: string) => {
    const current = await index;
    const now = Date.now();
    const firstMiss = missedAt.get(id);
    // Only cache a miss for the full index lifetime once a scan has covered it.
    const confirmed = firstMiss !== undefined && firstMiss <= scanned;
    const ttl = current?.has(id) || confirmed ? 60000 : 1800;
    if (!index || now - scanned >= ttl) {
      scanned = Infinity;
      index = scan(root, provider).catch(unavailable).finally(() => { scanned = Date.now(); });
    }
    const path = (await index)?.get(id);
    if (path === undefined && firstMiss === undefined) {
      missedAt.set(id, now);
      if (missedAt.size > 10000) missedAt.delete(missedAt.keys().next().value!);
    }
    return path;
  };
}

async function locate(session: Session, root: string, lookup: Record<"codex" | "claude", ReturnType<typeof createLookup>>) {
  const { provider, id, nativeHandle, cwd } = session;
  if (provider === "pi") {
    if (typeof nativeHandle !== "string" || !isAbsolute(nativeHandle) || !nativeHandle.endsWith(".jsonl")) return;
    if (nativeHandle.includes("\0") || nativeHandle.split(/[\\/]/).includes("..")) return;
    const path = resolve(nativeHandle);
    const sub = relative(root, path);
    if (isAbsolute(sub) || sub.startsWith(".." + sep) || sub === ".." || sub.includes(":")) return;
    return await directory(dirname(path)) ? path : undefined;
  }
  if (provider === "claude" && cwd) {
    const path = join(root, cwd.replace(/[^a-zA-Z0-9]/g, "-"), id + ".jsonl");
    try {
      if (!await directory(dirname(path))) return;
      await lstat(path);
      return path;
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  return lookup[provider](id);
}

function matches(value: unknown, { provider, id }: Session, first: boolean) {
  if (provider === "claude") {
    return !(value && typeof value === "object" && "sessionId" in value && value.sessionId !== id);
  }
  if (!value || typeof value !== "object" || !("type" in value)) return !first;
  if (provider === "pi") return value.type === "session" ? "id" in value && value.id === id : !first;
  if (value.type !== "session_meta") return !first;
  const payload = "payload" in value && value.payload;
  return !!payload && typeof payload === "object" && "id" in payload && payload.id === id;
}

function consume(state: State, bytes: Buffer, session: Session) {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return true;
    throw error;
  }
  if (!matches(value, session, state.lines === 0) || ++state.lines > 200000) return false;
  state.parser.line(value);
  return true;
}

// Keep the offset at a newline. A split UTF-8 sequence is read again on the next append.
async function append(file: FileHandle, state: State, session: Session, end: number) {
  const buffer = Buffer.allocUnsafe(chunkSize);
  let pos = state.offset;
  let parts: Buffer[] = [];
  while (pos < end) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(chunkSize, end - pos), pos);
    if (!bytesRead) return false;
    const chunk = buffer.subarray(0, bytesRead);
    let start = 0;
    for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, start)) {
      if (pos + i - state.offset > maxLine) return false;
      const line = chunk.subarray(start, i);
      if (!consume(state, parts.length ? Buffer.concat([...parts, line]) : line, session)) return false;
      parts = [];
      start = i + 1;
      state.offset = pos + start;
    }
    pos += bytesRead;
    if (pos - state.offset > maxLine) return false;
    if (start < bytesRead) parts.push(Buffer.from(chunk.subarray(start)));
  }
  return true;
}

// Detect truncate-and-regrow on the same inode without retaining transcript bytes.
async function fingerprint(file: FileHandle, size: number) {
  const hash = createHash("sha256");
  const length = Math.min(size, 4096);
  const bytes = Buffer.allocUnsafe(length);
  for (const start of size > length ? [0, size - length] : [0]) {
    if ((await file.read(bytes, 0, length, start)).bytesRead !== length) return;
    hash.update(bytes);
  }
  return hash.digest("hex");
}

async function read(path: string, session: Session, factory: () => Parser, cache: Map<string, State>) {
  const info = await lstat(path, { bigint: true });
  if (!info.isFile() || info.nlink !== 1n || await realpath(path) !== path) return null;
  const file = await open(path, "r");
  try {
    const stat = await file.stat({ bigint: true });
    if (info.ino !== stat.ino || info.dev !== stat.dev || stat.nlink !== 1n || !stat.isFile()) return null;
    const size = Number(stat.size);
    const key = session.provider + ":" + session.id + ":" + path;
    let state = cache.get(key);
    cache.delete(key);
    if (state && (state.ino !== stat.ino || state.dev !== stat.dev || size < state.size ||
        (size === state.size && state.modified !== stat.mtimeNs))) state = undefined;
    if (state && size === state.size) {
      cache.set(key, state);
      return state.parser.snapshot();
    }
    if (state && state.fingerprint !== await fingerprint(file, state.size)) state = undefined;
    state ??= { parser: factory(), ino: stat.ino, dev: stat.dev, size: 0, modified: 0n,
      offset: 0, lines: 0, fingerprint: "" };
    if (!await append(file, state, session, size)) return null;
    const signature = await fingerprint(file, size);
    const after = await file.stat({ bigint: true });
    if (!signature || after.size !== stat.size || after.mtimeNs !== stat.mtimeNs || after.nlink !== 1n) return null;
    state.fingerprint = signature;
    state.size = size;
    state.modified = stat.mtimeNs;
    cache.set(key, state);
    if (cache.size > 256) cache.delete(cache.keys().next().value!);
    return state.parser.snapshot();
  } finally {
    await file.close();
  }
}

export function createUsageFiles(roots: Record<Provider, string>, parsers: Record<Provider, () => Parser>) {
  const cache = new Map<string, State>();
  const lookup = { codex: createLookup(roots.codex, "codex"), claude: createLookup(roots.claude, "claude") };
  async function load(session: Session) {
    const root = roots[session.provider];
    if (!await directory(root)) return null;
    const path = await locate(session, root, lookup);
    return path ? read(path, session, parsers[session.provider], cache) : null;
  }
  return (session: Session) => load(session).catch(unavailable);
}
