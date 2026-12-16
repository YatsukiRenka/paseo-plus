import { promoteRoots, urgentMark } from "./activity.ts";
import { ownMark } from "./filter.ts";
import { sessionKey } from "./pins.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusMark } from "./types";

export interface HostSummary {
  readonly serverId: string;
  readonly label: string;
  readonly status?: string;
}

export function workspaceKey(hostId: string | undefined, id: string) {
  return `${hostId ?? ""}:${id}`;
}

/** The parent an agent records, including the legacy label older hosts wrote. */
export function agentParentId(agent: PluginAgentSnapshot): string | null {
  const ref = agent.parentAgent;
  const refParent = ref && (!ref.hostId || ref.hostId === agent.hostId) ? ref.id : null;
  const legacy = agent.labels?.["paseo.parent-agent-id"];
  // A legacy label names an id, so a foreign host can hold the same id; only trust it on its own host.
  const legacyServer = agent.labels?.["paseo.parent-server-id"];
  const legacyParent = legacy && (!legacyServer || legacyServer === agent.hostId) ? legacy : null;
  const parent = agent.parentAgentId ?? refParent ?? legacyParent;
  return parent && parent !== agent.id ? parent : null;
}

function refOnHost(ref: { hostId?: string } | null, hostId: string) {
  return !!ref && (!ref.hostId || ref.hostId === hostId);
}

/**
 * Workspaces the sidebar and team list treat as folders rather than sessions.
 * Evidence comes from the unfiltered snapshots, so search and status filters never change it.
 */
export function hiddenWorkspaceKeys(
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
) {
  const members = new Map<string, PluginAgentSnapshot[]>();
  for (const agent of agents) {
    const key = workspaceKey(agent.hostId, agent.workspaceId);
    const list = members.get(key);
    if (list) list.push(agent);
    else members.set(key, [agent]);
  }
  const hidden = new Set<string>();
  for (const ws of workspaces) {
    const own = members.get(workspaceKey(ws.hostId, ws.id)) ?? [];
    if (ws.background) hidden.add(workspaceKey(ws.hostId, ws.id));
    // A dedicated folder an agent created and left empty belongs to that agent, not the sidebar.
    // Hosts also record only the parent workspace once every child agent has been archived, so a
    // dispatched worktree with no session and a parent workspace is still a subagent folder.
    else if (own.length === 0 && (refOnHost(ws.parentAgent, ws.hostId) || refOnHost(ws.parentWorkspace, ws.hostId))) {
      hidden.add(workspaceKey(ws.hostId, ws.id));
    }
    // Every session in the folder is a child session: the folder exists only for subagents.
    else if (own.length > 0 && own.every(agent => !!agentParentId(agent))) hidden.add(workspaceKey(ws.hostId, ws.id));
  }
  return hidden;
}

export function isHiddenWorkspace(hidden: ReadonlySet<string>, ws: PluginWorkspaceSnapshot) {
  return hidden.has(workspaceKey(ws.hostId, ws.id));
}

export interface SidebarAgentRow {
  kind: "agent";
  agent: PluginAgentSnapshot;
  children: SidebarRow[];
  /** Sessions nested under this row, at any depth. */
  count: number;
  descendantMark?: StatusMark;
}
export interface SidebarWorkspaceRow {
  kind: "workspace";
  ws: PluginWorkspaceSnapshot;
  children: SidebarRow[];
  count: number;
}
export type SidebarRow = SidebarAgentRow | SidebarWorkspaceRow;

export interface SidebarProject {
  id: string;
  hostId: string;
  label: string;
  project: PluginWorkspaceSnapshot["project"] | null;
  /** Visible workspaces of this project, hidden subagent folders excluded. */
  workspaces: number;
  rows: SidebarRow[];
  mark?: StatusMark;
}
export interface SidebarHost {
  id: string;
  label: string;
  status?: string;
  workspaces: number;
  projects: SidebarProject[];
}

function summarize(row: SidebarRow): StatusMark | undefined {
  if (row.kind === "workspace") return;
  for (const child of row.children) {
    row.descendantMark = urgentMark(row.descendantMark, summarize(child));
    row.count += 1 + child.count;
  }
  return urgentMark(row.descendantMark, ownMark(row.agent));
}

/**
 * Host -> project -> session tree. Parentage alone indents rows, so a session in another project
 * sits under its parent and its own project emits no block. Hidden folders never become rows, and
 * a project with nothing to show is dropped. Orphans and cycles surface once as project roots.
 */
export function sidebarHosts(
  hosts: readonly HostSummary[],
  workspaces: readonly PluginWorkspaceSnapshot[],
  agents: readonly PluginAgentSnapshot[],
  pins: ReadonlySet<string> = new Set(),
): SidebarHost[] {
  return hosts.map(host => {
    const hostWorkspaces = workspaces.filter(ws => ws.hostId === host.serverId);
    const hostAgents = agents.filter(agent => agent.hostId === host.serverId);
    const hidden = hiddenWorkspaceKeys(hostWorkspaces, hostAgents);
    const visible = hostWorkspaces.filter(ws => !isHiddenWorkspace(hidden, ws));
    const wsById = new Map(hostWorkspaces.map(ws => [ws.id, ws]));
    const byId = new Map(hostAgents.map(agent => [agent.id, agent]));

    const parentOf = new Map<string, string>();
    for (const agent of hostAgents) {
      const parent = agentParentId(agent);
      if (parent && byId.has(parent)) parentOf.set(agent.id, parent);
    }
    // Cut cycles at the agent that closes them, so every agent stays reachable exactly once.
    for (const agent of hostAgents) {
      const seen = new Set([agent.id]);
      let current = parentOf.get(agent.id);
      while (current) {
        if (seen.has(current)) {
          parentOf.delete(agent.id);
          break;
        }
        seen.add(current);
        current = parentOf.get(current);
      }
    }

    const nodes = new Map<string, SidebarAgentRow>(
      hostAgents.filter(agent => !agent.background)
        .map(agent => [agent.id, { kind: "agent", agent, children: [], count: 0 }]),
    );
    // A background helper is hidden from lists, so its children climb to the nearest shown parent.
    function shownParent(agent: PluginAgentSnapshot): string | null {
      let current = parentOf.get(agent.id);
      const seen = new Set<string>();
      while (current && !seen.has(current)) {
        const parent = byId.get(current);
        if (parent && !parent.background) return current;
        seen.add(current);
        current = parentOf.get(current);
      }
      return null;
    }
    const roots: SidebarRow[] = [];
    for (const node of nodes.values()) {
      const parent = shownParent(node.agent);
      const container = parent ? nodes.get(parent) : undefined;
      (container?.children ?? roots).push(node);
    }
    // A visible workspace with no session of its own stays an openable row; one whose sessions all
    // belong under parents elsewhere appears only through those sessions.
    const occupied = new Set(hostAgents.map(agent => agent.workspaceId));
    for (const ws of visible) {
      if (!occupied.has(ws.id)) roots.push({ kind: "workspace", ws, children: [], count: 0 });
    }

    const projects = new Map<string, SidebarProject>();
    for (const row of roots) {
      const ws = row.kind === "agent" ? wsById.get(row.agent.workspaceId) : row.ws;
      const id = ws?.projectId ?? "";
      let project = projects.get(id);
      if (!project) {
        project = {
          id, hostId: host.serverId, label: ws?.projectDisplayName ?? "工作区不可用",
          project: ws?.project ?? null, workspaces: 0, rows: [],
        };
        projects.set(id, project);
      }
      project.rows.push(row);
      project.mark = urgentMark(project.mark, summarize(row));
    }
    for (const project of projects.values()) {
      const pinned: SidebarRow[] = [];
      const remaining: SidebarRow[] = [];
      for (const row of project.rows) {
        if (row.kind === "agent" && pins.has(sessionKey(row.agent))) pinned.push(row);
        else remaining.push(row);
      }
      project.rows = [...pinned, ...promoteRoots(remaining)];
      project.workspaces = visible.filter(ws => ws.projectId === project.id).length;
    }
    return {
      id: host.serverId, label: host.label, status: host.status,
      workspaces: visible.length, projects: [...projects.values()],
    };
  });
}
