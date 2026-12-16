import assert from "node:assert/strict";
import test from "node:test";
import { teamRows } from "../client/team-rows.ts";
import { buildHostsTree, buildTeamTree, selectedAgent } from "../shared/tree.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter, TreeNode } from "../shared/types.ts";
import { agentParentId, hiddenWorkspaceKeys, isHiddenWorkspace, sidebarHosts, type SidebarRow } from "../shared/visibility.ts";

const filter: TeamFilter = { query: "", status: "all", showBackground: false };
function ref<K extends string>(kind: K, hostId: string, id: string) {
  return { kind, hostId, id, key: `${hostId}:${kind}:${id}` };
}
function ws(id: string, hostId = "h1", extra: Partial<PluginWorkspaceSnapshot> = {}): PluginWorkspaceSnapshot {
  return {
    id, hostId, ref: ref("workspace", hostId, id), projectId: extra.projectId ?? "p",
    projectDisplayName: extra.projectId === "q" ? "Q" : "P", branch: id, name: id,
    kind: "checkout", parentWorkspace: null, parentAgent: null, background: false,
    indicator: "idle", status: "idle", ...extra,
  } as PluginWorkspaceSnapshot;
}
function agent(id: string, workspaceId: string, hostId = "h1", extra: Partial<PluginAgentSnapshot> = {}): PluginAgentSnapshot {
  return {
    id, hostId, workspaceId, ref: ref("agent", hostId, id), title: id, status: "idle",
    parentAgentId: null, parentAgent: null, background: false, metadata: {}, ...extra,
  } as PluginAgentSnapshot;
}
function flatten(nodes: TreeNode[]): TreeNode[] {
  return nodes.flatMap(node => [node, ...flatten(node.children)]);
}
function agentNodes(nodes: TreeNode[]) {
  return flatten(nodes).filter((node): node is Extract<TreeNode, { kind: "agent" }> => node.kind === "agent");
}
function flattenSidebar(rows: SidebarRow[]): SidebarRow[] {
  return rows.flatMap(row => [row, ...flattenSidebar(row.children)]);
}
function sidebarIds(rows: SidebarRow[]) {
  return flattenSidebar(rows).map(row => row.kind === "agent" ? "a:" + row.agent.id : "w:" + row.ws.id);
}

test("子代理专用目录、后台目录和空的代理创建目录隐藏，混合与普通空目录保留", () => {
  const workspaces = [
    ws("childOnly"), ws("mixed"), ws("empty"),
    ws("dedicated", "h1", { parentAgent: ref("agent", "h1", "owner") }),
    ws("background", "h1", { background: true }),
  ];
  const agents = [
    agent("child", "childOnly", "h1", { parentAgentId: "parent" }),
    agent("root", "mixed"), agent("nested", "mixed", "h1", { parentAgentId: "root" }),
  ];
  const hidden = hiddenWorkspaceKeys(workspaces, agents);
  assert.deepEqual(workspaces.filter(item => isHiddenWorkspace(hidden, item)).map(item => item.id),
    ["childOnly", "dedicated", "background"]);

  const groups = sidebarHosts([{ serverId: "h1", label: "主机一" }], workspaces, agents);
  assert.equal(groups[0].workspaces, 2);
  assert.equal(groups[0].projects[0].workspaces, 2);
  assert.deepEqual(groups[0].projects[0].rows.map(item => item.kind === "agent" ? item.agent.id : item.ws.id),
    ["child", "root", "empty"]);
  assert.ok(flattenSidebar(groups[0].projects[0].rows).every(item => item.kind !== "workspace" || item.ws.hostId === "h1"));
});

test("侧边栏按主机分区，重复工作区 ID 独立，空项目不出现", () => {
  const workspaces = [
    ws("main", "h1"), ws("main", "h2"),
    ws("child", "h1", { parentAgent: ref("agent", "h1", "owner") }),
    ws("other", "h2", { projectId: "q" }),
  ];
  const agents = [agent("a", "main", "h1"), agent("b", "main", "h2")];
  const groups = sidebarHosts([
    { serverId: "h1", label: "一" }, { serverId: "h2", label: "二" },
  ], workspaces, agents);
  assert.deepEqual(groups.map(host => host.id), ["h1", "h2"]);
  assert.deepEqual(groups[0].projects.map(project => [project.id, project.workspaces]), [["p", 1]]);
  assert.deepEqual(groups[1].projects.map(project => [project.id, project.workspaces]), [["p", 1], ["q", 1]]);
  assert.deepEqual(flattenSidebar(groups[0].projects[0].rows).map(item => item.kind === "agent" ? item.agent.id : item.ws.id), ["a"]);
  assert.deepEqual(flattenSidebar(groups[1].projects[1].rows).map(item => item.kind === "agent" ? item.agent.id : item.ws.id), ["other"]);
});

test("团队树按主机分区，折叠键包含主机，重复会话 ID 不串主机", () => {
  const workspaces = [ws("main", "h1"), ws("main", "h2")];
  const agents = [agent("same", "main", "h1"), agent("same", "main", "h2", { title: "第二" })];
  const hosts = [{ serverId: "h1", label: "一" }, { serverId: "h2", label: "二" }];
  const tree = buildHostsTree(hosts, workspaces, agents, filter);
  assert.deepEqual(tree.map(node => node.id), ["h1", "h2"]);
  assert.deepEqual(flatten(tree).filter(node => node.kind === "agent").map(node => node.agent.hostId), ["h1", "h2"]);

  const open = teamRows(tree, () => false);
  assert.deepEqual(open.rows.map(row => row.key), ["h:h1", "p:h1:p", "w:h1:main", "a:h1:same", "h:h2", "p:h2:p", "w:h2:main", "a:h2:same"]);
  const folded = teamRows(tree, key => key === "h:h1");
  assert.deepEqual(folded.rows.map(row => row.key), ["h:h1", "h:h2", "p:h2:p", "w:h2:main", "a:h2:same"]);
  assert.equal(selectedAgent(folded.visible, agents, { id: "same", hostId: "h2" }, filter)?.title, "第二");
});

test("专用隐藏目录的子会话跨项目跟随父级，父级缺失时只保留一次且不显示目录行", () => {
  const dedicated = ws("dedicated", "h1", { projectId: "q", parentAgent: ref("agent", "h1", "parent") });
  const agents = [agent("parent", "main"), agent("child", "dedicated", "h1", { parentAgentId: "parent" })];
  const tree = buildTeamTree([], [ws("main"), dedicated], agents, filter);
  const [project] = tree;
  assert.equal(project.kind === "project" && project.id, "p");
  assert.equal(agentNodes(tree).length, 2);
  assert.equal(agentNodes(tree)[0].children[0]?.kind === "agent" && agentNodes(tree)[0].children[0].agent.id, "child");

  const orphan = buildTeamTree([], [ws("main"), dedicated], [agent("child", "dedicated", "h1", { parentAgentId: "gone" })], filter);
  const rows = teamRows(orphan, () => false);
  assert.deepEqual(rows.rows.map(row => row.key), ["p:h1:q", "a:h1:child"]);
  assert.equal(agentNodes(orphan).length, 1);

  const stale = teamRows(orphan, key => key === "w:h1:dedicated");
  assert.deepEqual(stale.rows.map(row => row.key), ["p:h1:q", "a:h1:child"]);
  assert.equal(stale.rows.find(row => row.key === "a:h1:child")?.level, 0);
});

test("仅含子会话的隐藏目录在缺少 parentAgent 时不跨项目，子会话留在原项目且不显示目录行", () => {
  const childOnly = ws("childOnly", "h1", { projectId: "q" });
  const agents = [agent("parent", "main"), agent("child", "childOnly", "h1", { parentAgentId: "parent" })];
  const tree = buildTeamTree([], [ws("main"), childOnly], agents, filter);
  assert.deepEqual(tree.map(project => project.kind === "project" && project.id), ["p", "q"]);
  assert.deepEqual(agentNodes(tree).map(node => node.agent.id), ["parent", "child"]);
  const rows = teamRows(tree, () => false);
  assert.ok(!rows.rows.some(row => row.key === "w:h1:childOnly"));
  assert.deepEqual(rows.rows.map(row => row.key), ["p:h1:p", "w:h1:main", "a:h1:parent", "p:h1:q", "a:h1:child"]);
});

test("所选主机失去匹配后回退到其他主机的首个匹配会话", () => {
  const workspaces = [ws("main", "h1"), ws("main", "h2")];
  const agents = [agent("alpha", "main", "h1"), agent("beta", "main", "h2")];
  const hosts = [{ serverId: "h1", label: "一" }, { serverId: "h2", label: "二" }];
  const searching = { ...filter, query: "alpha" };
  const tree = buildHostsTree(hosts, workspaces, agents, searching);
  const { visible } = teamRows(tree, () => false);
  assert.deepEqual(visible.map(node => node.agent.id), ["alpha"]);
  assert.equal(selectedAgent(visible, agents, { id: "beta", hostId: "h2" }, searching)?.id, "alpha");
});

test("子代理专用目录在筛选下仍跟随父级，混合目录保持项目边界", () => {
  const childOnly = ws("childOnly");
  const mixed = ws("mixed", "h1", { projectId: "q" });
  const agents = [
    agent("parent", "main"), agent("child", "childOnly", "h1", { parentAgentId: "parent" }),
    agent("root", "mixed"), agent("nested", "mixed", "h1", { parentAgentId: "root" }),
  ];
  const searching = buildTeamTree([], [ws("main"), childOnly, mixed], agents, { ...filter, query: "nested" });
  assert.deepEqual(flatten(searching).filter(node => node.kind === "agent").map(node => node.agent.id), ["root", "nested"]);
  assert.equal(searching[0].kind === "project" && searching[0].id, "q");
});

test("已归档子代理留下的跨项目空工作树全部隐藏，普通空工作区保留", () => {
  const main = ws("main");
  const standalone = ws("scratch");
  const dispatched = Array.from({ length: 10 }, (_, index) => ws(`studio-${index}`, "h1", {
    projectId: `studio-${index}`,
    parentWorkspace: ref("workspace", "h1", "main"),
  }));
  const agents = [agent("layout", "main")];
  const hidden = hiddenWorkspaceKeys([main, standalone, ...dispatched], agents);
  assert.equal(dispatched.filter(item => isHiddenWorkspace(hidden, item)).length, 10);
  assert.equal(isHiddenWorkspace(hidden, standalone), false);

  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main, standalone, ...dispatched], agents);
  assert.deepEqual(host.projects.map(project => project.id), ["p"]);
  assert.deepEqual(sidebarIds(host.projects[0].rows), ["a:layout", "w:scratch"]);
  assert.equal(host.workspaces, 2);
});

test("隐藏目录里的子会话跨项目只出现一次，子会话所在项目不生成空块", () => {
  const main = ws("main");
  const childWs = ws("dispatched", "h1", { projectId: "q", parentWorkspace: ref("workspace", "h1", "main") });
  const agents = [
    agent("layout", "main"),
    agent("child", "dispatched", "h1", { parentAgentId: "layout" }),
  ];
  const hidden = hiddenWorkspaceKeys([main, childWs], agents);
  assert.equal(isHiddenWorkspace(hidden, childWs), true);

  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main, childWs], agents);
  assert.deepEqual(host.projects.map(project => project.id), ["p"]);
  assert.deepEqual(sidebarIds(host.projects[0].rows), ["a:layout", "a:child"]);
  const layout = host.projects[0].rows[0];
  assert.equal(layout.kind === "agent" && layout.children[0].kind === "agent" && layout.children[0].agent.id, "child");
});

test("相同工作区 ID 在不同主机独立判断，主机二保留自己的空工作树", () => {
  const workspaces = [
    ws("main", "h1"), ws("main", "h2"),
    ws("studio", "h1", { parentWorkspace: ref("workspace", "h1", "main") }),
    ws("studio", "h2", { projectId: "q", parentWorkspace: ref("workspace", "h2", "main") }),
  ];
  const agents = [
    agent("layout", "main", "h1"),
    agent("layout", "main", "h2"),
    agent("studio-root", "studio", "h2"),
  ];
  const hidden = hiddenWorkspaceKeys(workspaces, agents);
  assert.equal(isHiddenWorkspace(hidden, workspaces[2]), true);
  assert.equal(isHiddenWorkspace(hidden, workspaces[3]), false);

  const groups = sidebarHosts([{ serverId: "h1", label: "一" }, { serverId: "h2", label: "二" }], workspaces, agents);
  assert.deepEqual(groups[0].projects.map(project => project.id), ["p"]);
  assert.deepEqual(sidebarIds(groups[0].projects[0].rows), ["a:layout"]);
  assert.deepEqual(groups[1].projects.map(project => project.id), ["p", "q"]);
  assert.deepEqual(sidebarIds(groups[1].projects[1].rows), ["a:studio-root"]);
});

test("旧版 parent-agent-id 标签参与隐藏和缩进判断", () => {
  const main = ws("main");
  const childWs = ws("dispatched", "h1", { projectId: "q" });
  const child = agent("child", "dispatched", "h1", { labels: { "paseo.parent-agent-id": "layout" } });
  assert.equal(agentParentId(child), "layout");

  const hidden = hiddenWorkspaceKeys([main, childWs], [agent("layout", "main"), child]);
  assert.equal(isHiddenWorkspace(hidden, childWs), true);
  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main, childWs], [agent("layout", "main"), child]);
  assert.deepEqual(host.projects.map(project => project.id), ["p"]);
  assert.deepEqual(sidebarIds(host.projects[0].rows), ["a:layout", "a:child"]);
});

test("旧版父级标签指向其他主机时，不按同 ID 挂到本机会话", () => {
  const child = agent("child", "main", "h2", { labels: {
    "paseo.parent-agent-id": "layout", "paseo.parent-server-id": "h1",
  } });
  assert.equal(agentParentId(child), null);

  const local = agent("local", "main", "h2", { labels: {
    "paseo.parent-agent-id": "layout", "paseo.parent-server-id": "h2",
  } });
  assert.equal(agentParentId(local), "layout");

  const [host] = sidebarHosts([{ serverId: "h2", label: "二" }], [ws("main", "h2")],
    [agent("layout", "main", "h2"), child]);
  assert.deepEqual(host.projects[0].rows.map(row => row.kind === "agent" ? row.agent.id : row.ws.id),
    ["layout", "child"]);
  assert.equal(host.projects[0].rows[0].kind === "agent" && host.projects[0].rows[0].children.length, 0);
});

test("父级缺失的孤儿和循环父链在侧边栏各出现一次", () => {
  const orphanWs = ws("orphan-ws", "h1", { projectId: "q", parentAgent: ref("agent", "h1", "gone") });
  const orphan = agent("orphan", "orphan-ws", "h1", { parentAgentId: "gone" });
  const [orphanHost] = sidebarHosts([{ serverId: "h1", label: "一" }], [orphanWs], [orphan]);
  assert.deepEqual(orphanHost.projects.map(project => project.id), ["q"]);
  assert.deepEqual(sidebarIds(orphanHost.projects[0].rows), ["a:orphan"]);

  const cyclic = [
    agent("a", "main", "h1", { parentAgentId: "b" }),
    agent("b", "main", "h1", { parentAgentId: "a" }),
  ];
  const [cycleHost] = sidebarHosts([{ serverId: "h1", label: "一" }], [ws("main")], cyclic);
  const ids = sidebarIds(cycleHost.projects[0].rows);
  assert.deepEqual([...ids].sort(), ["a:a", "a:b"]);
  assert.equal(new Set(ids).size, 2);
});

test("侧边栏计数按嵌套会话汇总，项目只统计可见工作区", () => {
  const main = ws("main");
  const map = ws("map", "h1", { projectId: "q" });
  const agents = [
    agent("layout", "main"),
    agent("audit", "map", "h1", { parentAgentId: "layout" }),
    agent("colors", "map", "h1", { parentAgentId: "layout" }),
    agent("nested", "main", "h1", { parentAgentId: "audit" }),
    agent("map-root", "map"),
  ];
  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main, map], agents);
  assert.equal(host.workspaces, 2);
  assert.deepEqual(host.projects.map(project => [project.id, project.workspaces]), [["p", 1], ["q", 1]]);
  const layout = host.projects[0].rows[0];
  assert.equal(layout.kind === "agent" && layout.count, 3);
  assert.equal(layout.kind === "agent" && layout.children[0].kind === "agent" && layout.children[0].agent.id, "audit");
  assert.equal(layout.kind === "agent" && layout.children[0].children[0].kind === "agent"
    && layout.children[0].children[0].agent.id, "nested");
});

test("后台辅助会话不出现在侧栏，其前台子会话上移到可见根", () => {
  const main = ws("main");
  const agents = [
    agent("visible", "main"),
    agent("helper", "main", "h1", { background: true }),
    agent("child", "main", "h1", { parentAgentId: "helper" }),
  ];
  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main], agents);
  assert.deepEqual(sidebarIds(host.projects[0].rows), ["a:visible", "a:child"]);
});
