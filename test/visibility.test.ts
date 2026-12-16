import assert from "node:assert/strict";
import test from "node:test";
import { archiveTargets, canFollowUpArchiveWorkspace, workspaceArchiveTargets } from "../client/archive-target.ts";
import { teamRows } from "../client/team-rows.ts";
import { ownMark } from "../shared/filter.ts";
import { pinSettings } from "../shared/pin-settings.ts";
import { sessionKey, togglePin } from "../shared/pins.ts";
import { disclosureSettings } from "../shared/settings.ts";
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
    parentAgentId: null, parentAgent: null, background: false, backgroundWork: { count: 0 }, metadata: {}, ...extra,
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

test("子代理专用目录、后台目录、仅子会话目录与零会话空目录隐藏，混合目录保留", () => {
  const workspaces = [
    ws("childOnly"), ws("mixed"), ws("empty"),
    ws("dedicated", "h1", { parentAgent: ref("agent", "h1", "owner") }),
    ws("background", "h1", { background: true }),
    ws("helpers", "h1"),
  ];
  const agents = [
    agent("child", "childOnly", "h1", { parentAgentId: "parent" }),
    agent("root", "mixed"), agent("nested", "mixed", "h1", { parentAgentId: "root" }),
    agent("helper", "helpers", "h1", { background: true }),
  ];
  const hidden = hiddenWorkspaceKeys(workspaces, agents);
  assert.deepEqual(workspaces.filter(item => isHiddenWorkspace(hidden, item)).map(item => item.id),
    ["childOnly", "empty", "dedicated", "background", "helpers"]);

  const groups = sidebarHosts([{ serverId: "h1", label: "主机一" }], workspaces, agents);
  assert.equal(groups[0].workspaces, 1);
  assert.equal(groups[0].projects[0].workspaces, 1);
  assert.deepEqual(groups[0].projects[0].rows.map(item => item.kind === "agent" ? item.agent.id : item.ws.id),
    ["child", "root"]);
  assert.ok(flattenSidebar(groups[0].projects[0].rows).every(item => item.kind === "agent"));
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
  assert.deepEqual(groups[1].projects.map(project => [project.id, project.workspaces]), [["p", 1]]);
  assert.deepEqual(sidebarIds(groups[0].projects[0].rows), ["a:a"]);
  assert.deepEqual(sidebarIds(groups[1].projects[0].rows), ["a:b"]);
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

test("已归档子代理留下的跨项目空工作树与零会话空工作区全部隐藏", () => {
  const main = ws("main");
  const standalone = ws("scratch");
  const dispatched = Array.from({ length: 10 }, (_, index) => ws(`studio-${index}`, "h1", {
    projectId: `studio-${index}`,
    parentWorkspace: ref("workspace", "h1", "main"),
  }));
  const agents = [agent("layout", "main")];
  const hidden = hiddenWorkspaceKeys([main, standalone, ...dispatched], agents);
  assert.equal(dispatched.filter(item => isHiddenWorkspace(hidden, item)).length, 10);
  assert.equal(isHiddenWorkspace(hidden, standalone), true);

  const [host] = sidebarHosts([{ serverId: "h1", label: "一" }], [main, standalone, ...dispatched], agents);
  assert.deepEqual(host.projects.map(project => project.id), ["p"]);
  assert.deepEqual(sidebarIds(host.projects[0].rows), ["a:layout"]);
  assert.equal(host.workspaces, 1);
  assert.equal(host.projects[0].workspaces, 1);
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

test("折叠的活动树整体上浮，按整树最近时间稳定排序，安静后回到原位", () => {
  const hosts = [{ serverId: "h1", label: "一" }];
  const spaces = [ws("main")];
  const agents = [
    agent("quiet", "main"),
    agent("waiting", "main", "h1", { activity: "waiting", lastActivityAt: "2026-01-02" }),
    agent("other", "main"),
    agent("parent", "main", "h1", { lastActivityAt: "2026-01-01" }),
    agent("first", "main", "h1", { parentAgentId: "parent" }),
    agent("second", "main", "h1", { parentAgentId: "parent", status: "running", lastActivityAt: "2026-01-03" }),
    agent("start", "main", "h1", { status: "initializing", lastActivityAt: "2026-01-02" }),
  ];
  const project = sidebarHosts(hosts, spaces, agents)[0].projects[0];
  const expected = ["parent", "first", "second", "waiting", "start", "quiet", "other"];
  assert.deepEqual(sidebarIds(project.rows), expected.map(id => "a:" + id));
  const root = project.rows[0];
  assert.ok(root.kind === "agent");
  assert.equal(ownMark(root.agent), "idle");
  assert.equal(root.descendantMark, "running");
  assert.equal(root.count, 2);
  assert.equal(project.mark, "running");
  const tree = buildHostsTree(hosts, spaces, agents, filter);
  const folded = teamRows(tree, () => true);
  assert.deepEqual(folded.agentIds, expected);
  assert.equal(selectedAgent(folded.visible, agents, { id: "second", hostId: "h1" }, filter)?.id, "second");
  const matches = buildHostsTree(hosts, spaces, agents, { ...filter, status: "waiting" });
  assert.deepEqual(teamRows(matches, () => false).agentIds, ["waiting"]);
  const quiet = agents.map(item => ({ ...item, activity: undefined, status: "idle" as const }));
  assert.deepEqual(sidebarIds(sidebarHosts(hosts, spaces, quiet)[0].projects[0].rows), agents.map(item => "a:" + item.id));
  assert.deepEqual(teamRows(buildHostsTree(hosts, spaces, quiet, filter), () => true).agentIds, agents.map(item => item.id));
});

test("深层授权优先显示在子会话和项目摘要，等待状态只属于发起等待的父会话", () => {
  const agents = [
    agent("parent", "main", "h1", { activity: "waiting" }),
    agent("child", "main", "h1", { parentAgentId: "parent", status: "running" }),
    agent("leaf", "main", "h1", { parentAgentId: "child", activity: "permission" }),
  ];
  const project = sidebarHosts([{ serverId: "h1", label: "一" }], [ws("main")], agents)[0].projects[0];
  const root = project.rows[0];
  assert.ok(root.kind === "agent");
  assert.equal(root.descendantMark, "permission");
  assert.equal(project.mark, "permission");
  assert.deepEqual(agents.map(ownMark), ["waiting", "running", "permission"]);
});

test("置顶文档按设备独立保存，默认无置顶，切换两次恢复空集", () => {
  assert.notEqual(pinSettings.id, disclosureSettings.id);
  assert.equal(pinSettings.scope, "device");
  assert.deepEqual(pinSettings.schema.parse({}), { roots: [] });
  assert.throws(() => pinSettings.schema.parse({ roots: [null] }));
  const key = sessionKey(agent("a", "main"));
  const first = togglePin(new Set(), key);
  assert.deepEqual(first, [key]);
  assert.deepEqual(togglePin(new Set(first), key), []);
});

test("置顶整树排在活动树前，保留项目、子级和静态顺序，跨主机同 ID 独立", () => {
  const hosts = [{ serverId: "h1", label: "一" }, { serverId: "h2", label: "二" }];
  const spaces = [ws("main"), ws("other", "h1", { projectId: "q" }), ws("main", "h2")];
  const root = agent("root", "main");
  const agents = [
    agent("first", "main"), agent("active", "main", "h1", { status: "running" }),
    agent("last", "main"), root, agent("c1", "other", "h1", { parentAgentId: "root" }),
    agent("c2", "main", "h1", { parentAgentId: "root", activity: "permission" }),
    agent("other", "other"), agent("first", "main", "h2"), agent("root", "main", "h2"),
  ];
  const key = sessionKey(root);
  const pins = new Set([key, key, sessionKey(agents[4]), "stale"]);
  const [one, two] = sidebarHosts(hosts, spaces, agents, pins);
  const rows = one.projects[0].rows;
  assert.deepEqual(sidebarIds(rows), ["a:root", "a:c1", "a:c2", "a:active", "a:first", "a:last"]);
  assert.ok(rows[0].kind === "agent");
  assert.equal(rows[0].count, 2);
  assert.equal(rows[0].descendantMark, "permission");
  assert.deepEqual(sidebarIds(one.projects[1].rows), ["a:other"]);
  assert.deepEqual(sidebarIds(two.projects[0].rows), ["a:first", "a:root"]);
  const unpinned = sidebarHosts(hosts, spaces, agents, new Set(togglePin(pins, key)));
  assert.deepEqual(sidebarIds(unpinned[0].projects[0].rows), ["a:active", "a:first", "a:last", "a:root", "a:c1", "a:c2"]);
});

test("归档按主机和会话定位，重排不串行，子会话只选自身，断线或目标变化禁止确认", () => {
  const hosts = [{ serverId: "h1", label: "一", status: "online" }, { serverId: "h2", label: "二", status: "online" }];
  const root = agent("root", "main");
  const child = agent("child", "main", "h1", { parentAgentId: root.id, createdAt: "t1" });
  const other = agent("child", "main", "h2", { status: "running" });
  const reordered = archiveTargets(hosts, [other, child, root]);
  assert.deepEqual(reordered(child), { kind: "agent", agent: child, host: "一", workspace: null });
  assert.deepEqual(reordered(root), { kind: "agent", agent: root, host: "一", workspace: null });
  assert.equal(reordered(other), null);
  assert.equal(archiveTargets(hosts, [other, root])(child), null);
  assert.equal(archiveTargets([{ ...hosts[0], status: "offline" }], [child])(child), null);
  assert.equal(archiveTargets(hosts, [{ ...child, title: "另一标题" }])(child), null);
  assert.equal(archiveTargets(hosts, [{ ...child, createdAt: "t2" }])(child), null);
});

test("根会话是工作区唯一活跃会话时联动归档工作区，多会话、子会话或忙碌不联动", () => {
  const hosts = [{ serverId: "h1", label: "一", status: "online" }];
  const main = ws("main");
  const sole = agent("sole", "main");
  assert.deepEqual(archiveTargets(hosts, [sole], [main])(sole),
    { kind: "agent", agent: sole, host: "一", workspace: main });

  const runningHelper = agent("helper", "main", "h1", { background: true, status: "running" });
  assert.deepEqual(archiveTargets(hosts, [sole, runningHelper], [main])(sole),
    { kind: "agent", agent: sole, host: "一", workspace: null });
  const idleHelper = agent("helper", "main", "h1", { background: true });
  assert.deepEqual(archiveTargets(hosts, [sole, idleHelper], [main])(sole)?.workspace, main);

  const second = agent("second", "main");
  assert.equal(archiveTargets(hosts, [sole, second], [main])(sole)?.workspace, null);

  const map = ws("map");
  const child = agent("child", "map", "h1", { parentAgentId: sole.id });
  assert.equal(archiveTargets(hosts, [child], [map])(child)?.workspace, null);

  const archiving = ws("archiving", "h1", { archivingAt: "t" });
  const actor = agent("actor", "archiving");
  assert.equal(archiveTargets(hosts, [actor], [archiving])(actor)?.workspace, null);

  const missing = agent("missing", "gone");
  assert.equal(archiveTargets(hosts, [missing], [main])(missing)?.workspace, null);
});

test("工作区整体归档仅在主机在线、工作区一致且所有会话空闲时允许", () => {
  const hosts = [
    { serverId: "h1", label: "一", status: "online" },
    { serverId: "h2", label: "二", status: "online" },
  ];
  const guide = ws("guide");
  const agents = [
    agent("one", "guide", "h1", { status: "idle" }),
    agent("two", "guide", "h1", { status: "closed" }),
    agent("three", "guide", "h1", { status: "error" }),
    agent("helper", "guide", "h1", { background: true }),
  ];
  const allowed = workspaceArchiveTargets(hosts, [guide], agents);
  assert.deepEqual(allowed(guide), { kind: "workspace", workspace: guide, host: "一", sessionCount: 3 });
  assert.equal(allowed({ ...guide, id: "other" }), null);
  assert.equal(allowed({ ...guide, title: "改名" }), null);
  assert.equal(workspaceArchiveTargets([{ ...hosts[0], status: "offline" }], [guide], agents)(guide), null);

  const timed = ws("timed", "h1", { createdAt: "t1" });
  const timedAgent = agent("timed", "timed", "h1");
  assert.ok(workspaceArchiveTargets(hosts, [timed], [timedAgent])(timed));
  assert.equal(workspaceArchiveTargets(hosts, [timed], [timedAgent])({ ...timed, createdAt: "t2" }), null);
  const archiving = ws("guide", "h1", { archivingAt: "t" });
  assert.equal(workspaceArchiveTargets(hosts, [archiving], agents)(archiving), null);

  // Zero visible sessions (empty or background-only) cannot be archived as a workspace.
  const empty = ws("empty");
  assert.equal(workspaceArchiveTargets(hosts, [empty], [])(empty), null);
  const helpersOnly = [agent("only", "guide", "h1", { background: true })];
  assert.equal(workspaceArchiveTargets(hosts, [guide], helpersOnly)(guide), null);

  const states: Partial<PluginAgentSnapshot>[] = [
    { status: "running" }, { status: "initializing" }, { activity: "waiting" }, { activity: "permission" },
    { requiresAttention: true, attentionReason: "permission" }, { backgroundWork: { count: 1 } },
  ];
  const root = agent("root", "guide", "h1");
  const childWs = ws("child", "h1", { projectId: "q" });
  for (const state of states) {
    const label = JSON.stringify(state);
    assert.equal(workspaceArchiveTargets(hosts, [guide], [{ ...root, ...state }])(guide), null, label);
    const child = agent("child", "child", "h1", { parentAgentId: root.id, ...state });
    assert.equal(workspaceArchiveTargets(hosts, [guide, childWs], [root, child])(guide), null, `child ${label}`);
    const helper = agent("helper", "guide", "h1", { background: true, ...state });
    assert.equal(workspaceArchiveTargets(hosts, [guide], [root, helper])(guide), null, `helper ${label}`);
  }

  const otherGuide = ws("guide", "h2");
  const otherAgent = agent("other", "guide", "h2");
  assert.deepEqual(workspaceArchiveTargets(hosts, [guide, otherGuide], [...agents, otherAgent])(otherGuide),
    { kind: "workspace", workspace: otherGuide, host: "二", sessionCount: 1 });
});

test("确认前阻止运行、启动、等待、待授权以及隐藏深层后代活动", () => {
  const hosts = [{ serverId: "h1", label: "一", status: "online" }];
  const root = agent("root", "main");
  const helper = agent("helper", "sub", "h1", { background: true, parentAgentId: root.id });
  const states: Partial<PluginAgentSnapshot>[] = [
    { status: "running" }, { status: "initializing" }, { activity: "waiting" }, { activity: "permission" },
    { requiresAttention: true, attentionReason: "permission" }, { backgroundWork: { count: 1 } },
  ];
  for (const state of states) {
    const leaf = agent("leaf", "other", "h1", { ...state, background: true, parentAgentId: helper.id });
    assert.equal(archiveTargets(hosts, [{ ...root, ...state }])(root), null);
    assert.equal(archiveTargets(hosts, [root, helper, leaf])(root), null);
  }
  assert.deepEqual(archiveTargets(hosts, [root, helper])(root),
    { kind: "agent", agent: root, host: "一", workspace: null });
});

test("工作区联动归档在会话归档后重新校验，新会话或忙碌会话出现时放弃归档工作区", () => {
  const hosts = [{ serverId: "h1", label: "一", status: "online" as const }];
  const main = ws("main");
  const sole = agent("sole", "main");
  assert.equal(archiveTargets(hosts, [sole], [main])(sole)?.workspace, main);
  assert.deepEqual(canFollowUpArchiveWorkspace(hosts, [main], [], main, sole.id), main);

  const helper = agent("helper", "main", "h1", { background: true });
  assert.deepEqual(canFollowUpArchiveWorkspace(hosts, [main], [helper], main, sole.id), main);
  const busyHelper = agent("helper", "main", "h1", { background: true, status: "running" });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [busyHelper], main, sole.id), null);

  const second = agent("second", "main");
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [second], main, sole.id), null);
  const busySecond = agent("second", "main", "h1", { status: "running" });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [busySecond], main, sole.id), null);
  const child = agent("child", "main", "h1", { parentAgentId: sole.id });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [child], main, sole.id), null);

  const leaf = agent("leaf", "other", "h1", { background: true, parentAgentId: helper.id, status: "running" });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [helper, leaf], main, sole.id), null);

  const crossWs = ws("cross", "h1", { projectId: "q" });
  const crossBusy = agent("cross-busy", "cross", "h1", { parentAgentId: sole.id, status: "running" });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main, crossWs], [sole, crossBusy], main, sole.id), null,
    "归档会话仍在列表中时，跨工作区忙碌后代阻止工作区联动归档");
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main, crossWs], [crossBusy], main, sole.id), null,
    "归档会话已从列表移除时，跨工作区忙碌后代仍阻止工作区联动归档");

  const archiving = ws("main", "h1", { archivingAt: "t" });
  assert.equal(canFollowUpArchiveWorkspace(hosts, [archiving], [], main, sole.id), null);
  assert.equal(canFollowUpArchiveWorkspace([{ ...hosts[0], status: "offline" as const }], [main], [], main, sole.id), null);
});

test("活动目录未就绪时阻止会话、工作区与联动工作区归档", () => {
  const hosts = [{ serverId: "h1", label: "一", status: "online" as const }];
  const main = ws("main");
  const sole = agent("sole", "main");
  const ready = new Set(["h1"]);
  const notReady = new Set<string>();
  const otherReady = new Set(["h2"]);

  assert.equal(archiveTargets(hosts, [sole], [main], notReady)(sole), null);
  assert.equal(archiveTargets(hosts, [sole], [main], otherReady)(sole), null);
  assert.deepEqual(archiveTargets(hosts, [sole], [main], ready)(sole),
    { kind: "agent", agent: sole, host: "一", workspace: main });

  assert.equal(workspaceArchiveTargets(hosts, [main], [sole], notReady)(main), null);
  assert.equal(workspaceArchiveTargets(hosts, [main], [sole], otherReady)(main), null);
  assert.deepEqual(workspaceArchiveTargets(hosts, [main], [sole], ready)(main),
    { kind: "workspace", workspace: main, host: "一", sessionCount: 1 });

  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [], main, sole.id, notReady), null);
  assert.equal(canFollowUpArchiveWorkspace(hosts, [main], [], main, sole.id, otherReady), null);
  assert.deepEqual(canFollowUpArchiveWorkspace(hosts, [main], [], main, sole.id, ready), main);
  assert.deepEqual(canFollowUpArchiveWorkspace(hosts, [main], [], main, sole.id), main);
});
