import { profileLabel } from "./profiles.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusKey, StatusMark, TeamFilter } from "./types.ts";

export function ownMark(agent: PluginAgentSnapshot): StatusMark {
  const { requiresAttention, attentionReason, status, activity } = agent;
  if (status === "closed") return "closed";
  if (status === "error" || attentionReason === "error") return "error";
  if (activity === "permission" || (requiresAttention && attentionReason === "permission")) return "permission";
  if (status === "running" || status === "initializing") return status;
  if (activity === "waiting") return "waiting";
  return requiresAttention && attentionReason === "finished" ? "attention" : status;
}

export function statusKey(agent: PluginAgentSnapshot): StatusKey {
  const mark = ownMark(agent);
  return mark === "permission" ? "attention" : mark;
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
  const counts = { all: 0, running: 0, waiting: 0, attention: 0, idle: 0, error: 0, closed: 0, initializing: 0 };
  const matches = makeSearch(filter, workspaces, label);
  for (const agent of agents) {
    if (!matches(agent)) continue;
    counts.all++;
    counts[statusKey(agent)]++;
  }
  return counts;
}
