import type { TreeNode } from "./types.ts";
import { sumReadings, type UsageResult } from "./usage.ts";

export function projectReadings(
  project: Extract<TreeNode, { kind: "project" }>,
  results: ReadonlyMap<string, UsageResult>,
) {
  const members: UsageResult[] = [];
  function visit(node: TreeNode) {
    if (node.kind === "agent" && !node.contextOnly) {
      const agentId = node.agent.id;
      members.push(results.get(agentId) ?? { agentId, sessionKey: null, stats: null });
    }
    node.children.forEach(visit);
  }
  visit(project);
  return sumReadings(members);
}
