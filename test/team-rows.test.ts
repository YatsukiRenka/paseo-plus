import assert from "node:assert/strict";
import test from "node:test";
import { teamRows } from "../client/team-rows.ts";
import { selectedAgent } from "../shared/tree.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TreeNode } from "../shared/types.ts";

function agent(id: string, ...children: TreeNode[]): TreeNode {
  return { kind: "agent", agent: { id } as PluginAgentSnapshot, profileLabel: null, children };
}
const tree: TreeNode[] = [{
  kind: "project", id: "x", label: "X", children: [{
    kind: "workspace", ws: { id: "x" } as PluginWorkspaceSnapshot, depth: 0, children: [
      agent("x", agent("child", agent("leaf"))),
      { kind: "workspace", ws: { id: "branch" } as PluginWorkspaceSnapshot, depth: 1, children: [agent("other")] },
    ],
  }],
}];
const folded = (...closed: string[]) => (key: string) => closed.includes(key);
const keys = (...closed: string[]) => teamRows(tree, folded(...closed)).rows.map(row => row.key);

test("折叠只隐藏本层的后代，同 ID 的项目、工作区和智能体独立", () => {
  assert.deepEqual(teamRows([], () => false).rows, []);
  assert.deepEqual(keys(), ["p:x", "w:x", "a:x", "a:child", "a:leaf", "w:branch", "a:other"]);
  assert.deepEqual(keys("p:x"), ["p:x"]);
  assert.deepEqual(keys("w:x"), ["p:x", "w:x"]);
  assert.deepEqual(keys("a:x", "a:child"), ["p:x", "w:x", "a:x", "w:branch", "a:other"]);
  assert.deepEqual(keys("a:child", "w:branch"), ["p:x", "w:x", "a:x", "a:child", "w:branch"]);
});

test("折叠整个项目仍保留用量请求和已选后代", () => {
  const { visible, agentIds } = teamRows(tree, folded("p:x"));
  assert.deepEqual(agentIds, ["x", "child", "leaf", "other"]);
  const filter = { query: "", status: "all", showBackground: false } as const;
  assert.equal(selectedAgent(visible, [], { id: "leaf" }, filter)?.id, "leaf");
});
