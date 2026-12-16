import { agentDisclosureKey, hostDisclosureKey, projectDisclosureKey, workspaceDisclosureKey } from "../shared/disclosure.ts";
import type { TreeNode } from "../shared/types";

type TeamRow = { node: TreeNode; key: string; level: number; childAgent: boolean; expanded: boolean };

export function rowKey(node: TreeNode) {
  return node.kind === "host" ? hostDisclosureKey(node.id)
    : node.kind === "project" ? projectDisclosureKey(node.hostId, node.id)
      : node.kind === "workspace" ? workspaceDisclosureKey(node.ws.hostId, node.ws.id)
        : agentDisclosureKey(node.agent.hostId, node.agent.id);
}

export function teamRows(tree: TreeNode[], collapsed: (key: string) => boolean) {
  const rows: TeamRow[] = [];
  const visible: Extract<TreeNode, { kind: "agent" }>[] = [];

  function visit(node: TreeNode, level: number, childAgent: boolean, shown: boolean) {
    const key = rowKey(node);
    // A hidden folder keeps its sessions reachable without emitting its own row.
    const hiddenRow = node.kind === "workspace" && !!node.hidden;
    const expanded = hiddenRow || !collapsed(key);
    if (shown && !hiddenRow) rows.push({ node, key, level, childAgent, expanded });
    // Selection and usage include the entire filtered tree, even under closed folders.
    if (node.kind === "agent") visible.push(node);
    for (const child of node.children) {
      const childLevel = node.kind === "agent" ? level + 1
        : node.kind === "workspace" ? (hiddenRow ? level : level + 1) : 0;
      visit(child, childLevel, node.kind === "agent", shown && expanded);
    }
  }

  for (const node of tree) visit(node, 0, false, true);
  return { rows, visible, agentIds: visible.map(node => node.agent.id) };
}
