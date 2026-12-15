import type { PluginProjectSnapshot } from "@getpaseo/plugin";
import { makeSearch, profileName, statusKey } from "./filter.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter, TreeNode } from "./types.ts";

type AgentNode = Extract<TreeNode, { kind: "agent" }>;
type WorkspaceNode = Extract<TreeNode, { kind: "workspace" }>;
type ProjectNode = Extract<TreeNode, { kind: "project" }>;

function agentRoots(
  agents: readonly PluginAgentSnapshot[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  filter: TeamFilter,
  label: typeof profileName,
) {
  const byId = new Map(agents.map(agent => [agent.id, agent]));
  const matches = makeSearch(filter, workspaces, label);
  const nodes = new Map<string, AgentNode>();
  const roots: AgentNode[] = [];
  const visiting = new Set<string>();

  function attach(agent: PluginAgentSnapshot): AgentNode | undefined {
    if (visiting.has(agent.id)) return undefined;
    const existing = nodes.get(agent.id);
    if (existing) return existing;
    visiting.add(agent.id);
    const parent = agent.parentAgentId && byId.get(agent.parentAgentId);
    const ancestor = parent ? attach(parent) : undefined;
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
): TreeNode[] {
  const projects = new Map<string, ProjectNode>();
  const byId = new Map(workspaces.map(ws => [ws.id, ws]));
  const nodes = new Map<string, WorkspaceNode>();
  const visiting = new Set<string>();

  function project(id: string, label: string): ProjectNode {
    const existing = projects.get(id);
    if (existing) return existing;
    const node: ProjectNode = { kind: "project", id, label, children: [] };
    projects.set(id, node);
    return node;
  }

  function attach(ws: PluginWorkspaceSnapshot): WorkspaceNode {
    const existing = nodes.get(ws.id);
    if (existing) return existing;
    visiting.add(ws.id);
    const ref = ws.parentWorkspace;
    const parent = ref && !visiting.has(ref.id) && byId.get(ref.id);
    const ancestor = parent && !parent.archivingAt ? attach(parent) : undefined;
    visiting.delete(ws.id);
    const container = ancestor && ancestor.depth < 3
      ? ancestor
      : project(ws.projectId, ws.projectDisplayName);
    const depth = container.kind === "project" ? 0 : container.depth + 1;
    const node: WorkspaceNode = { kind: "workspace", ws, depth, children: [] };
    nodes.set(ws.id, node);
    container.children.push(node);
    return node;
  }

  const roots = agentRoots(agents, workspaces, filter, label);
  for (const node of roots) {
    const ws = byId.get(node.agent.workspaceId);
    if (ws) attach(ws);
  }
  for (const node of roots) {
    const container = nodes.get(node.agent.workspaceId) ?? project("", "工作区不可用");
    container.children.push(node);
  }
  function hasAgents(node: TreeNode): boolean {
    if (node.kind === "agent") return true;
    node.children = node.children.filter(hasAgents);
    if (node.kind === "workspace") {
      node.children.sort((a, b) => Number(b.kind === "agent") - Number(a.kind === "agent"));
    }
    return node.children.length > 0;
  }
  return [...projects.values()].filter(hasAgents);
}
