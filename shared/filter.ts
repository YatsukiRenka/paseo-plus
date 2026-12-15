import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusKey, TeamFilter } from "./types.ts";

export function statusKey(agent: PluginAgentSnapshot): StatusKey {
  const { requiresAttention, attentionReason, status } = agent;
  if (requiresAttention && (attentionReason === "permission" || attentionReason === "finished")) {
    return "attention";
  }
  return status;
}

export function profileName(agent: PluginAgentSnapshot): string | null {
  const name = agent.metadata["auto-profile.profileName"];
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

export function makeSearch(filter: TeamFilter, workspaces: readonly PluginWorkspaceSnapshot[]) {
  const query = filter.query.trim().toLowerCase();
  const branches = new Map(workspaces.map(ws => [ws.id, ws.branch]));
  return (agent: PluginAgentSnapshot) => {
    if (!filter.showBackground && agent.background) return false;
    if (!query) return true;
    return [agent.title, branches.get(agent.workspaceId), profileName(agent)]
      .some(value => value?.toLowerCase().includes(query));
  };
}

export function countByStatus(
  agents: readonly PluginAgentSnapshot[],
  filter: TeamFilter,
  workspaces: readonly PluginWorkspaceSnapshot[] = [],
): Record<StatusKey | "all", number> {
  const counts = { all: 0, running: 0, attention: 0, idle: 0, error: 0, closed: 0, initializing: 0 };
  const matches = makeSearch(filter, workspaces);
  for (const agent of agents) {
    if (!matches(agent)) continue;
    counts.all++;
    counts[statusKey(agent)]++;
  }
  return counts;
}
