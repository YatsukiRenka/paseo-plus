import { ownMark } from "./filter.ts";
import type { DirectoryActivity, PluginAgentSnapshot, StatusMark, TreeNode } from "./types.ts";
import type { SidebarRow } from "./visibility.ts";

export function directoryActivity(agent: {
  pendingPermissions: readonly unknown[];
  waitingOn?: number;
  backgroundWork?: { runningCount?: number; count: number } | null;
}): DirectoryActivity | undefined {
  if (agent.pendingPermissions.length) return "permission";
  const waiting = agent.waitingOn ?? agent.backgroundWork?.runningCount ?? agent.backgroundWork?.count ?? 0;
  return waiting > 0 ? "waiting" : undefined;
}

export type HostActivity = ReadonlyMap<string, DirectoryActivity>;

export function enrichAgents(agents: readonly PluginAgentSnapshot[], hosts: ReadonlyMap<string, HostActivity>) {
  return agents.map(agent => {
    const activity = hosts.get(agent.hostId)?.get(agent.id);
    return activity ? { ...agent, activity } : agent;
  });
}

const priority: Record<StatusMark, number> = {
  permission: 5, error: 4, running: 3, initializing: 3, waiting: 2, attention: 1, idle: 0, closed: 0,
};

export function urgentMark(a?: StatusMark, b?: StatusMark) {
  return b && priority[b] > (a ? priority[a] : 0) ? b : a;
}

type Row = TreeNode | SidebarRow;

export function subtreeActivity(row: Row) {
  let mark: StatusMark | undefined;
  let active = false;
  let latest = 0;
  function visit(node: Row) {
    if (node.kind === "agent") {
      const own = ownMark(node.agent);
      mark = urgentMark(mark, own);
      active ||= own === "waiting" || node.agent.status === "running" || node.agent.status === "initializing";
      latest = Math.max(latest, Date.parse(node.agent.lastActivityAt) || 0);
    }
    for (const child of node.children) visit(child);
  }
  visit(row);
  return { mark, active, latest };
}

/** Only sibling sessions move. Workspace slots and every child list stay intact. */
export function promoteRoots<T extends Row>(rows: T[]) {
  const ranked = rows.filter(row => row.kind === "agent").map(row => ({ row, ...subtreeActivity(row) }));
  ranked.sort((a, b) => Number(b.active) - Number(a.active) || (a.active ? b.latest - a.latest : 0));
  let index = 0;
  return rows.map(row => row.kind === "agent" ? ranked[index++].row : row);
}
