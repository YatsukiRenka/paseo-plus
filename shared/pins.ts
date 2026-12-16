import type { PluginAgentSnapshot } from "./types.ts";

export function sessionKey(agent: Pick<PluginAgentSnapshot, "hostId" | "id">) {
  return JSON.stringify([agent.hostId, agent.id]);
}

export function togglePin(pins: ReadonlySet<string>, key: string) {
  const next = new Set(pins);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return [...next];
}
