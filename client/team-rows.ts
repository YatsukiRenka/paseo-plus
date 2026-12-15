import type { TreeNode } from "../shared/types";

type TeamRow = { node: TreeNode; key: string; level: number; childAgent: boolean; expanded: boolean };

export function teamRows(tree: TreeNode[], collapsed: ReadonlySet<string>) {
  const rows: TeamRow[] = [];
  const visible: Extract<TreeNode, { kind: "agent" }>[] = [];

  function visit(node: TreeNode, level: number, childAgent: boolean, shown: boolean) {
    const key = node.kind === "project" ? "p:" + node.id
      : node.kind === "workspace" ? "w:" + node.ws.id : "a:" + node.agent.id;
    const expanded = !collapsed.has(key);
    if (shown) rows.push({ node, key, level, childAgent, expanded });
    // Selection and usage include the entire filtered tree, even under closed folders.
    if (node.kind === "agent") visible.push(node);
    for (const child of node.children) {
      visit(child, node.kind === "project" ? 0 : level + 1, node.kind === "agent", shown && expanded);
    }
  }

  for (const node of tree) visit(node, 0, false, true);
  return { rows, visible, agentIds: visible.map(node => node.agent.id) };
}
