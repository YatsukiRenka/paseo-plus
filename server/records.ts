import { lstat, open, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { LaunchRecord } from "../shared/match.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxBytes = 1024 * 1024;
const concurrency = 8;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function parseRecord(value: unknown, id: string): LaunchRecord | undefined {
  if (!object(value) || value.id !== id || !text(value.provider)) return;
  if (!object(value.labels) || !text(value.labels["paseo.parent-agent-id"])) return;
  if (!object(value.config)) return;
  const { model, modeId, thinkingOptionId, systemPrompt } = value.config;
  if (model !== undefined && !text(model)) return;
  if (modeId !== undefined && !text(modeId)) return;
  if (thinkingOptionId !== undefined && !text(thinkingOptionId)) return;
  if (systemPrompt !== undefined && typeof systemPrompt !== "string") return;
  return { provider: value.provider, model, modeId, thinkingOptionId, systemPrompt };
}

function unavailable(error: unknown) {
  if (error instanceof Error && "syscall" in error) return undefined;
  throw error;
}

async function listDirectory(path: string) {
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== path) return;
  return readdir(path);
}

async function findRecords(root: string, requested: Set<string>) {
  if (!(await lstat(root)).isDirectory()) return;
  const base = await realpath(root);
  const paths = new Map<string, string | null>();
  for (const entry of await readdir(base, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(base, entry.name);
    const names = await listDirectory(dir).catch(unavailable);
    if (!names) continue;
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      const id = name.slice(0, -5);
      if (requested.has(id)) paths.set(id, paths.has(id) ? null : join(dir, name));
    }
  }
  return paths;
}

async function readRecord(path: string, id: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > maxBytes || await realpath(path) !== path) return;
  const file = await open(path, "r");
  try {
    const current = await file.stat();
    if (current.dev !== info.dev || current.ino !== info.ino || current.size !== info.size) return;
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await file.read(buffer);
    if (bytesRead !== info.size) return;
    return parseRecord(JSON.parse(buffer.toString("utf8", 0, bytesRead)), id);
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  } finally {
    await file.close();
  }
}

export async function readLaunchRecords(root: string, agentIds: readonly string[]): Promise<Map<string, LaunchRecord>> {
  const records = new Map<string, LaunchRecord>();
  const requested = new Set(agentIds.filter(id => uuid.test(id)));
  if (!requested.size) return records;
  const paths = await findRecords(root, requested).catch(unavailable);
  if (!paths) return records;
  const entries = [...paths];
  for (let i = 0; i < entries.length; i += concurrency) {
    await Promise.all(entries.slice(i, i + concurrency).map(async ([id, path]) => {
      if (!path) return;
      const record = await readRecord(path, id).catch(unavailable);
      if (record) records.set(id, record);
    }));
  }
  return records;
}
