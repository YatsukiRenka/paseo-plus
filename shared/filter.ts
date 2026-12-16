import { profileLabel } from "./profiles.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusKey, TeamFilter } from "./types.ts";

export function statusKey(agent: PluginAgentSnapshot): StatusKey {
  const { requiresAttention, attentionReason, status } = agent;
  if (requiresAttention && (attentionReason === "permission" || attentionReason === "finished")) {
    return "attention";
  }
  return status;
}

export function profileName(agent: PluginAgentSnapshot): string | null {
  return profileLabel(agent, []);
}

export function makeSearch(filter: TeamFilter, workspaces: readonly PluginWorkspaceSnapshot[], label = profileName) {
  const query = filter.query.trim().toLowerCase();
  const branches = new Map(workspaces.map(ws => [`${ws.hostId}:${ws.id}`, ws.branch]));
  return (agent: PluginAgentSnapshot) => {
    if (!filter.showBackground && agent.background) return false;
    if (!query) return true;
    return [agent.title, branches.get(`${agent.hostId}:${agent.workspaceId}`), label(agent)]
      .some(value => value?.toLowerCase().includes(query));
  };
}

export function countByStatus(
  agents: readonly PluginAgentSnapshot[],
  filter: TeamFilter,
  workspaces: readonly PluginWorkspaceSnapshot[] = [],
  label = profileName,
): Record<StatusKey | "all", number> {
  const counts = { all: 0, running: 0, attention: 0, idle: 0, error: 0, closed: 0, initializing: 0 };
  const matches = makeSearch(filter, workspaces, label);
  for (const agent of agents) {
    if (!matches(agent)) continue;
    counts.all++;
    counts[statusKey(agent)]++;
  }
  return counts;
}
