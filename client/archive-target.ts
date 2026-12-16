import { sessionKey } from "../shared/pins.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "../shared/types.ts";
import { agentParentId, type HostSummary } from "../shared/visibility.ts";

export interface AgentArchiveTarget {
  kind: "agent";
  agent: PluginAgentSnapshot;
  host: string;
  /** Non-null when `agent` is a root session and is the sole non-background session in its workspace (with no busy sessions in that workspace), so archiving it also archives the workspace. */
  workspace: PluginWorkspaceSnapshot | null;
}
export interface WorkspaceArchiveTarget {
  kind: "workspace";
  workspace: PluginWorkspaceSnapshot;
  host: string;
  sessionCount: number;
}
export type ArchiveTarget = AgentArchiveTarget | WorkspaceArchiveTarget;

/** Include hidden helpers and cross-project children, independent of disclosure state. */
function busyKeys(agents: readonly PluginAgentSnapshot[]) {
  const byKey = new Map(agents.map(agent => [sessionKey(agent), agent]));
  const busy = new Set<string>();
  for (const agent of agents) {
    if (agent.status !== "running" && agent.status !== "initializing" && !agent.activity &&
        agent.attentionReason !== "permission" && !agent.backgroundWork.count) continue;
    let current: PluginAgentSnapshot | undefined = agent;
    while (current && !busy.has(sessionKey(current))) {
      busy.add(sessionKey(current));
      const id = agentParentId(current);
      current = id ? byKey.get(sessionKey({ hostId: agent.hostId, id })) : undefined;
    }
  }
  return busy;
}

function onlineHosts(hosts: readonly HostSummary[]) {
  return new Map(hosts.filter(host => host.status === "online").map(host => [host.serverId, host.label]));
}

export function archiveTargets(
  hosts: readonly HostSummary[],
  agents: readonly PluginAgentSnapshot[],
  workspaces: readonly PluginWorkspaceSnapshot[] = [],
  activityReady?: ReadonlySet<string>,
) {
  const byKey = new Map(agents.map(agent => [sessionKey(agent), agent]));
  const online = onlineHosts(hosts);
  const busy = busyKeys(agents);

  return (target: PluginAgentSnapshot): AgentArchiveTarget | null => {
    const key = sessionKey(target);
    const current = byKey.get(key);
    const host = online.get(target.hostId);
    if (host === undefined || (activityReady && !activityReady.has(target.hostId)) || !current ||
        current.background || current.createdAt !== target.createdAt ||
        current.title !== target.title || busy.has(key)) return null;
    let workspace: PluginWorkspaceSnapshot | null = null;
    if (!agentParentId(current)) {
      const wsAgents = agents.filter(agent => agent.hostId === current.hostId && agent.workspaceId === current.workspaceId);
      const visibleInWs = wsAgents.filter(agent => !agent.background);
      if (visibleInWs.length === 1 && visibleInWs[0].id === current.id &&
          !wsAgents.some(agent => busy.has(sessionKey(agent)))) {
        workspace = workspaces.find(ws => ws.hostId === current.hostId && ws.id === current.workspaceId && !ws.archivingAt) ?? null;
      }
    }
    return { kind: "agent", agent: current, host, workspace };
  };
}

export function workspaceArchiveTargets(
  hosts: readonly HostSummary[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  activityReady?: ReadonlySet<string>,
) {
  const online = onlineHosts(hosts);
  const busy = busyKeys(agents);
  return (target: PluginWorkspaceSnapshot): WorkspaceArchiveTarget | null => {
    const host = online.get(target.hostId);
    if (host === undefined || (activityReady && !activityReady.has(target.hostId))) return null;
    const current = workspaces.find(ws => ws.hostId === target.hostId && ws.id === target.id &&
      !ws.archivingAt && ws.createdAt === target.createdAt &&
      (ws.title ?? ws.name) === (target.title ?? target.name));
    if (!current) return null;
    const wsAgents = agents.filter(agent => agent.hostId === current.hostId && agent.workspaceId === current.id);
    if (wsAgents.some(agent => busy.has(sessionKey(agent)))) return null;
    const sessionCount = wsAgents.filter(agent => !agent.background).length;
    if (sessionCount === 0) return null;
    return { kind: "workspace", workspace: current, host, sessionCount };
  };
}

export function canFollowUpArchiveWorkspace(
  hosts: readonly HostSummary[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  targetWorkspace: PluginWorkspaceSnapshot,
  archivedAgentId: string,
  activityReady?: ReadonlySet<string>,
): PluginWorkspaceSnapshot | null {
  const online = onlineHosts(hosts);
  if (online.get(targetWorkspace.hostId) === undefined) return null;
  if (activityReady && !activityReady.has(targetWorkspace.hostId)) return null;
  const current = workspaces.find(ws => ws.hostId === targetWorkspace.hostId && ws.id === targetWorkspace.id &&
    !ws.archivingAt && ws.createdAt === targetWorkspace.createdAt &&
    (ws.title ?? ws.name) === (targetWorkspace.title ?? targetWorkspace.name));
  if (!current) return null;
  const remaining = agents.filter(agent => agent.hostId === current.hostId &&
    agent.workspaceId === current.id && agent.id !== archivedAgentId);
  if (remaining.some(agent => !agent.background)) return null;
  const byKey = new Map(agents.map(agent => [sessionKey(agent), agent]));
  const busy = busyKeys(agents);
  if (busy.has(sessionKey({ hostId: current.hostId, id: archivedAgentId }))) return null;
  for (const agent of agents) {
    if (agent.hostId !== current.hostId || !busy.has(sessionKey(agent))) continue;
    if (agent.workspaceId === current.id) return null;
    let parentId = agentParentId(agent);
    const visited = new Set<string>();
    while (parentId && !visited.has(parentId)) {
      if (parentId === archivedAgentId) return null;
      visited.add(parentId);
      const parent = byKey.get(sessionKey({ hostId: current.hostId, id: parentId }));
      parentId = parent ? agentParentId(parent) : null;
    }
  }
  return current;
}
