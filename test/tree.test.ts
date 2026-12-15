import assert from "node:assert/strict";
import test from "node:test";
import { countByStatus } from "../shared/filter.ts";
import { projectReadings } from "../shared/project-usage.ts";
import { buildTeamTree, selectedAgent } from "../shared/tree.ts";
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

test("同名项目按工作区归属分组，跨项目工作树和子会话各自成为根", () => {
  const ws = [workspace("main"), { ...workspace("fork", "main"), projectId: "q" }];
  const agents = [
    agent("child", "fork", { parentAgentId: "parent", status: "running" }),
    agent("local", "fork"), agent("parent"),
  ];
  const tree = buildTeamTree([], ws, agents, filter);
  assert.deepEqual(tree.map(project => rows([project]).map(row => row.agent.id)), [["child", "local"], ["parent"]]);
  const fork = tree[0].children[0];
  assert.ok(fork.kind === "workspace" && fork.ws.id === "fork" && fork.depth === 0);

  const running = { ...filter, status: "running" } as const;
  const selected = buildTeamTree([], ws, agents, running);
  assert.equal(selected.length, 1);
  assert.ok(selected[0].kind === "project" && selected[0].id === "q");
  assert.deepEqual(rows(selected).map(row => row.agent.id), ["child"]);
  assert.equal(rows(selected)[0].agent.parentAgentId, "parent");
  const link = { id: "parent", linkedFrom: running };
  assert.equal(selectedAgent(rows(tree), agents, { id: "parent" }, filter)?.id, "parent");
  assert.equal(selectedAgent(rows(selected), agents, link, running)?.id, "parent");
  assert.equal(selectedAgent(rows(selected), agents, link, { ...running, query: "child" })?.id, "child");
  assert.equal(selectedAgent(rows(selected), [agents[0]], link, running)?.id, "child");
});

test("工作区缺失时父子会话不借用对方的项目", () => {
  const agents = [
    agent("one"), agent("two", "gone", { parentAgentId: "one" }),
    agent("three", "main", { parentAgentId: "two" }),
  ];
  const tree = buildTeamTree([], [workspace("main")], agents, filter);
  assert.deepEqual(tree.map(project => rows([project]).map(row => row.agent.id)), [["one", "three"], ["two"]]);
  assert.ok(tree[1].kind === "project" && tree[1].label === "工作区不可用");
});

test("项目汇总仅计入匹配成员，按会话去重并保留部分覆盖", () => {
  const ws = [workspace("main"), workspace("feature", "main"), { ...workspace("other"), projectId: "q" }];
  const agents = [
    agent("parent"),
    agent("match", "feature", { parentAgentId: "parent", status: "running" }),
    agent("match-copy", "main", { status: "running" }),
    agent("match-missing", "main", { status: "running" }),
    agent("other-title", "main", { status: "running" }),
    agent("match-idle"), agent("match-bg", "main", { background: true, status: "running" }),
    agent("match-other", "other", { parentAgentId: "match", status: "running" }),
  ];
  const results = new Map(agents.filter(a => a.id !== "match-missing").map(({ id }) => [id, {
    agentId: id, sessionKey: id === "match-copy" ? "match" : id,
    stats: { turns: 1, steps: 2, input: id === "match-other" ? 80 : 10, cached: 5, output: 2,
      timedOutput: 2, durationMs: 1000, estimated: false },
  }]));
  const search = { ...filter, query: "match", status: "running" } as const;
  const [first, second] = buildTeamTree([], ws, agents, search);
  assert.equal(rows([first])[0].contextOnly, true);
  const { known, of, total } = projectReadings(first, results);
  assert.deepEqual({ known, of, total }, { known: 1, of: 2, total: 12 });
  assert.equal(projectReadings(second, results).total, 82);
  assert.equal(projectReadings(first, new Map()).total, null);
  const [withBackground] = buildTeamTree([], ws, agents, { ...search, showBackground: true });
  assert.equal(projectReadings(withBackground, results).total, 24);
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
