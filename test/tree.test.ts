import assert from "node:assert/strict";
import test from "node:test";
import { countByStatus } from "../shared/filter.ts";
import { buildTeamTree } from "../shared/tree.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter, TreeNode } from "../shared/types.ts";

const filter: TeamFilter = { query: "", status: "all", showBackground: false };
function workspace(id: string, parent?: string) {
  return {
    id, projectId: "p", projectDisplayName: "Indie", branch: id,
    parentWorkspace: parent ? { id: parent } : null, kind: parent ? "worktree" : "checkout",
  } as PluginWorkspaceSnapshot;
}
function agent(id: string, workspaceId = "main", fields: Partial<PluginAgentSnapshot> = {}) {
  return { id, title: id, workspaceId, status: "idle", metadata: {}, ...fields } as PluginAgentSnapshot;
}
function flatten(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}
function rows(nodes: TreeNode[]) {
  return flatten(nodes).filter(node => node.kind === "agent");
}

test("empty input and no matches produce no groups", () => {
  assert.deepEqual(buildTeamTree([], [], [], filter), []);
  assert.deepEqual(buildTeamTree([], [workspace("main")], [agent("A")], { ...filter, query: "xyz" }), []);
});

test("团队树与状态计数按同一配置标签搜索", () => {
  const agents = [agent("one"), agent("two")];
  const label = (item: PluginAgentSnapshot) => item.id === "one" ? "Architect · 替补模型" : "Architect (Fable)";
  for (const [query, expected] of [["替补模型", agents[0]], ["fable", agents[1]]] as const) {
    const search = { ...filter, query };
    const found = rows(buildTeamTree([], [], agents, search, label));
    assert.deepEqual(found.map(row => row.profileLabel), [label(expected)]);
    assert.equal(countByStatus(agents, search, [], label).all, 1);
  }
});

test("cross-workspace child belongs only to its parent even when visited first", () => {
  const workspaces = [workspace("main"), workspace("Feat/X", "main")];
  const agents = [agent("Child", "Feat/X", { parentAgentId: "Parent", status: "running",
    metadata: { "auto-profile.profileName": "Reviewer" } }), agent("Parent")];
  for (const query of ["", "cHiLd", "FEAT", "review"]) {
    const tree = buildTeamTree([], workspaces, agents, { ...filter, query });
    const [parent, child] = rows(tree);
    assert.equal(rows(tree).length, 2);
    assert.equal(parent.children[0], child);
    assert.equal(!!parent.contextOnly, !!query);
    assert.equal(child.profileLabel, "Reviewer");
    assert.equal(parent.profileLabel, null);
    assert.equal(tree[0].kind === "project" && tree[0].label, "Indie");
  }
  const result = rows(buildTeamTree([], workspaces, agents, { ...filter, status: "running" }));
  assert.deepEqual(result.map(row => !!row.contextOnly), [true, false]);
});

test("orphan sessions survive missing parents and workspace snapshots", () => {
  const agents = [agent("A", "main", { parentAgentId: "gone" }), agent("B", "gone")];
  const tree = buildTeamTree([], [workspace("main")], agents, filter);
  assert.deepEqual(rows(tree).map(row => row.agent.id), ["A", "B"]);
});

test("hidden background parent does not hide its foreground child", () => {
  const agents = [agent("A", "main", { background: true }), agent("B", "main", { parentAgentId: "A" })];
  const ws = [workspace("main")];
  assert.deepEqual(rows(buildTeamTree([], ws, agents, filter)).map(row => row.agent.id), ["B"]);
  assert.equal(rows(buildTeamTree([], ws, agents, { ...filter, showBackground: true })).length, 2);
});

test("own agents precede child workspaces and both groups keep their order", () => {
  const workspaces = [workspace("main"), workspace("a", "main"), workspace("b", "main")];
  const agents = [agent("B", "b"), agent("Z"), agent("A", "a"), agent("Y")];
  const tree = buildTeamTree([], workspaces, agents, filter);
  const children = tree[0].children[0].children;
  assert.deepEqual(children.map(node => node.kind), ["agent", "agent", "workspace", "workspace"]);
  assert.deepEqual(rows(tree).map(node => node.agent.id), ["Z", "Y", "B", "A"]);
});

test("worktrees nest below available parents and otherwise become roots", () => {
  const child = workspace("child", "main");
  const main = workspace("main");
  for (const workspaces of [[child], [child, { ...main, archivingAt: "2026-02-01" }], [child, main]]) {
    const tree = buildTeamTree([], workspaces, [agent("a", "child")], filter);
    const levels = flatten(tree).filter(node => node.kind === "workspace");
    assert.deepEqual(levels.map(node => node.ws.id), workspaces.includes(main) ? ["main", "child"] : ["child"]);
  }
});

test("cyclic workspace and session parents cannot duplicate or lose agents", () => {
  const ws = [workspace("a", "b"), workspace("b", "a")];
  const agents = [agent("x", "a", { parentAgentId: "y" }), agent("y", "b", { parentAgentId: "x" }), agent("z", "a")];
  const tree = buildTeamTree([], ws, agents, filter);
  assert.deepEqual(rows(tree).map(row => row.agent.id).sort(), ["x", "y", "z"]);
  assert.equal(flatten(tree).filter(node => node.kind === "workspace").length, 2);
});

test("workspace nesting stops at four levels without dropping descendants", () => {
  const ws = Array.from({ length: 7 }, (_, i) => workspace(String(i), String(i - 1)));
  const tree = buildTeamTree([], ws, ws.map(item => agent(item.id, item.id)), filter);
  const levels = flatten(tree).filter(node => node.kind === "workspace");
  assert.equal(Math.max(...levels.map(node => node.depth)), 3);
  assert.equal(rows(tree).length, ws.length);

  const filtered = buildTeamTree([], ws, [agent("target", "4")], filter);
  assert.ok(flatten(filtered).every(node => node.kind === "agent" || node.children.length > 0));
});
