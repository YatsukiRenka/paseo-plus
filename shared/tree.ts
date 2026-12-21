import type { PluginProjectSnapshot } from "@getpaseo/plugin";
import { promoteRoots } from "./activity.ts";
import { makeSearch, profileName, statusKey } from "./filter.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter, TreeNode } from "./types.ts";
import { hiddenWorkspaceKeys, isHiddenWorkspace, type HostSummary } from "./visibility.ts";

type AgentNode = Extract<TreeNode, { kind: "agent" }>;
type WorkspaceNode = Extract<TreeNode, { kind: "workspace" }>;
type ProjectNode = Extract<TreeNode, { kind: "project" }>;
type HostNode = Extract<TreeNode, { kind: "host" }>;

export function selectedAgent(
  visible: readonly AgentNode[],
  agents: readonly PluginAgentSnapshot[],
  selected: { id: string; hostId?: string; linkedFrom?: TeamFilter } | undefined,
  filter: TeamFilter,
) {
  const inHost = (agent: PluginAgentSnapshot) => selected?.hostId === undefined || agent.hostId === selected.hostId;
  const row = visible.find(node => node.agent.id === selected?.id && inHost(node.agent));
  if (row) return row.agent;
  // A parent opened from details can be outside the filtered project tree.
  if (selected?.linkedFrom === filter) {
    const parent = agents.find(agent => agent.id === selected.id && inHost(agent));
    if (parent) return parent;
  }
  return visible.find(node => !node.contextOnly && inHost(node.agent))?.agent
    ?? visible.find(node => !node.contextOnly)?.agent;
}

function agentRoots(
  agents: readonly PluginAgentSnapshot[],
  workspaces: ReadonlyMap<string, PluginWorkspaceSnapshot>,
  filter: TeamFilter,
  label: typeof profileName,
  matches: ReturnType<typeof makeSearch>,
  hidden: ReadonlySet<string>,
) {
  const byId = new Map(agents.map(agent => [agent.id, agent]));
  const projectId = (agent: PluginAgentSnapshot) => workspaces.get(agent.workspaceId)?.projectId;
  const nodes = new Map<string, AgentNode>();
  const roots: AgentNode[] = [];
  const visiting = new Set<string>();

  function attach(agent: PluginAgentSnapshot): AgentNode | undefined {
    if (visiting.has(agent.id)) return undefined;
    const existing = nodes.get(agent.id);
    if (existing) return existing;
    visiting.add(agent.id);
    const parent = agent.parentAgentId && byId.get(agent.parentAgentId);
    const ws = workspaces.get(agent.workspaceId);
    // Hidden folders follow their parent across project boundaries; ordinary folders
    // keep the existing project-scoped nesting.
    const crossProject = !!ws && isHiddenWorkspace(hidden, ws)
      && !!(ws.parentAgent || ws.background);
    const ancestor = parent && (crossProject || projectId(parent) === projectId(agent)) ? attach(parent) : undefined;
    visiting.delete(agent.id);
    if (agent.background && !filter.showBackground) return ancestor;

    const node: AgentNode = {
      kind: "agent", agent, profileLabel: label(agent), contextOnly: true, children: [],
    };
    nodes.set(agent.id, node);
    (ancestor?.children ?? roots).push(node);
    return node;
  }

  for (const agent of byId.values()) {
    if (!matches(agent) || (filter.status !== "all" && statusKey(agent) !== filter.status)) continue;
    const node = attach(agent);
    if (node) node.contextOnly = false;
  }
  return roots;
}

export function buildTeamTree(
  _projects: readonly PluginProjectSnapshot[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  filter: TeamFilter,
  label = profileName,
  unavailableWorkspaceLabel = "工作区不可用",
): ProjectNode[] {
  const projects = new Map<string, ProjectNode>();
  const byId = new Map(workspaces.map(ws => [ws.id, ws]));
  const nodes = new Map<string, WorkspaceNode>();
  const visiting = new Set<string>();
  const hidden = hiddenWorkspaceKeys(workspaces, agents);

  function project(hostId: string | undefined, id: string, label: string): ProjectNode {
    const existing = projects.get(id);
    if (existing) return existing;
    const node: ProjectNode = { kind: "project", id, hostId, label, children: [] };
    projects.set(id, node);
    return node;
  }

  function attach(ws: PluginWorkspaceSnapshot): WorkspaceNode {
    const existing = nodes.get(ws.id);
    if (existing) return existing;
    visiting.add(ws.id);
    const ref = ws.parentWorkspace;
    const parent = ref && !visiting.has(ref.id) && byId.get(ref.id);
    const ancestor = parent && parent.projectId === ws.projectId && !parent.archivingAt ? attach(parent) : undefined;
    visiting.delete(ws.id);
    const container = ancestor && ancestor.depth < 3
      ? ancestor
      : project(ws.hostId, ws.projectId, ws.projectDisplayName);
    const depth = container.kind === "project" ? 0 : container.depth + 1;
    const node: WorkspaceNode = { kind: "workspace", ws, depth, hidden: isHiddenWorkspace(hidden, ws), children: [] };
    nodes.set(ws.id, node);
    container.children.push(node);
    return node;
  }

  const roots = agentRoots(agents, byId, filter, label, makeSearch(filter, workspaces, label), hidden);
  for (const node of roots) {
    const ws = byId.get(node.agent.workspaceId);
    if (ws) attach(ws);
  }
  for (const node of roots) {
    const container = nodes.get(node.agent.workspaceId) ?? project(node.agent.hostId, "", unavailableWorkspaceLabel);
    container.children.push(node);
  }
  function hasAgents(node: TreeNode): boolean {
    if (node.kind === "agent") return true;
    node.children = node.children.filter(hasAgents);
    if (node.kind === "workspace") {
      node.children.sort((a, b) => Number(b.kind === "agent") - Number(a.kind === "agent"));
    }
    node.children = promoteRoots(node.children);
    return node.children.length > 0;
  }
  return [...projects.values()].filter(hasAgents);
}

/** Partition snapshots by host before building one tree per host, so duplicate IDs never mix. */
export function buildHostsTree(
  hosts: readonly HostSummary[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  filter: TeamFilter,
  label: (agent: PluginAgentSnapshot) => string | null = profileName,
  unavailableWorkspaceLabel = "工作区不可用",
): HostNode[] {
  return hosts.map(host => {
    const hostWorkspaces = workspaces.filter(ws => ws.hostId === host.serverId);
    const hostAgents = agents.filter(agent => agent.hostId === host.serverId);
    return {
      kind: "host", id: host.serverId, label: host.label, status: host.status,
      children: buildTeamTree([], hostWorkspaces, hostAgents, filter, label, unavailableWorkspaceLabel),
    };
  });
}
