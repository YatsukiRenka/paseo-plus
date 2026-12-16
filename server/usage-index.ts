import { createHash } from "node:crypto";
import type { UsageResult, UsageStats } from "../shared/usage.ts";
import type { Session } from "./usage-files.ts";
import { isOpenCodeSessionId, readOpenCode } from "./usage-opencode.ts";

type Agent = {
  id: string;
  provider: string;
  cwd: string;
  persistence: { provider: string; sessionId: string; nativeHandle?: string } | null;
};
type Page = { entries: { agent: Agent }[]; pageInfo: { nextCursor: string | null } };
type List = (cursor?: string) => Promise<Page>;
type Target = Session | { provider: "antigravity"; id: string } | { provider: "opencode"; id: string };
type Stats = Promise<UsageStats | null>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function providerOf(name: string) {
  if (name === "pi" || name === "codex" || name === "claude") return name;
  if (name === "antigravity" || /^better-paseo-antigravity(?:-.+)?$/.test(name)) return "antigravity";
}

function sessionId(raw: string) {
  if (typeof raw !== "string") return;
  if (uuid.test(raw)) return raw.toLowerCase();
  if (!raw.startsWith("plugin:") || raw.length > 4096) return;
  let value;
  try {
    value = JSON.parse(raw.slice(7));
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  if (value?.version !== 1) return;
  const { sessionId, conversationId } = value.data ?? {};
  if (sessionId !== undefined && conversationId !== undefined && sessionId !== conversationId) return;
  const id = sessionId ?? conversationId;
  if (typeof id === "string" && uuid.test(id)) return id.toLowerCase();
}

function identify({ provider: name, persistence, cwd }: Agent): Target | undefined {
  if (name === "opencode" && persistence?.provider === name) {
    const { sessionId: id, nativeHandle } = persistence;
    if (!isOpenCodeSessionId(id) || (nativeHandle !== undefined && nativeHandle !== id)) return;
    return { provider: name, id };
  }
  const provider = providerOf(name);
  if (!provider || !persistence || providerOf(persistence.provider) !== provider) return;
  const id = sessionId(persistence.sessionId);
  if (!id) return;
  if (provider === "antigravity") return { provider, id };
  return { provider, id, cwd, nativeHandle: persistence.nativeHandle };
}

// The host lists agents by cursor, without an ID filter. Share pages across simultaneous RPCs.
function directory() {
  async function fetchPage(list: List, cursor?: string) {
    const { entries, pageInfo } = await list(cursor);
    const targets = new Map(entries.map(({ agent }) => [agent.id, identify(agent)]));
    return { targets, next: pageInfo.nextCursor };
  }
  const pages = new Map<string | undefined, ReturnType<typeof fetchPage>>();
  return async (list: List, ids: Set<string>) => {
    const records = new Map<string, Target>();
    let cursor: string | undefined;
    for (let page = 0; page < 50 && ids.size; page++) {
      if (!pages.has(cursor)) pages.set(cursor, fetchPage(list, cursor));
      const { targets, next } = await pages.get(cursor)!;
      for (const id of ids) {
        if (!targets.has(id)) continue;
        ids.delete(id);
        const target = targets.get(id);
        if (target) records.set(id, target);
      }
      if (!next || next === cursor) break;
      cursor = next;
    }
    return records;
  };
}

export function createUsageIndex(
  files: (target: Session) => Stats,
  antigravity: (id: string) => Stats,
  opencode: (id: string) => Stats = readOpenCode,
) {
  let lookup = directory();
  let expires = 0;
  const pending = new Map<string, Stats>();
  const waiting: (() => void)[] = [];
  let active = 0;

  async function read(target: Target) {
    if (active < 4) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      if (target.provider === "opencode") return await opencode(target.id);
      if (target.provider === "antigravity") return await antigravity(target.id);
      return await files(target);
    } finally {
      const resume = waiting.shift();
      if (resume) resume();
      else active--;
    }
  }

  return async (agentIds: readonly string[], list: List): Promise<UsageResult[]> => {
    if (Date.now() >= expires) {
      lookup = directory();
      expires = Date.now() + 1800;
    }
    const records = await lookup(list, new Set(agentIds.filter(id => uuid.test(id))));
    return Promise.all(agentIds.map(async agentId => {
      const target = records.get(agentId);
      if (!target) return { agentId, sessionKey: null, stats: null };
      const sessionKey = createHash("sha256").update(target.provider + ":" + target.id).digest("hex");
      const key = target.provider === "pi" ? JSON.stringify([sessionKey, target.nativeHandle])
        : target.provider === "claude" ? JSON.stringify([sessionKey, target.cwd]) : sessionKey;
      if (!pending.has(key)) pending.set(key, read(target).finally(() => pending.delete(key)));
      const stats = await pending.get(key)!;
      return { agentId, sessionKey, stats };
    }));
  };
}
