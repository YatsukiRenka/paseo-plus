import type { PluginAgentSnapshot, PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type { LaunchRecord } from "../shared/match";
import type { UsageResult, UsageStats } from "../shared/usage";

export const host = { id: "preview", label: "演示主机" };
const params = new URLSearchParams(location.search);
export const scenario = params.get("case");

/**
 * The preview host's saved settings document. Settings scenarios start without one so the schema
 * defaults apply; every legacy scenario explicitly saves all-expanded values to keep its assertions.
 */
export const savedDisclosureSettings = scenario?.startsWith("settings")
  ? null
  : { collapseSubagents: false, collapseHosts: false, collapseProjects: false };
const dark = params.get("theme") === "dark";
export const theme: PluginTheme = {
  colors: dark ? {
    surface0: "#17181b", surface1: "#1e2024", surface2: "#2d3139", border: "#373b43",
    foreground: "#f4f5f7", foregroundMuted: "#a7afbd", accent: "#91b5ff", accentForeground: "#11213b",
    statusSuccess: "#62d5a6", statusWarning: "#f2bd62", statusDanger: "#fc888e",
  } : {
    surface0: "#ffffff", surface1: "#f6f7f9", surface2: "#e8eef9", border: "#dadee5",
    foreground: "#1c2431", foregroundMuted: "#586577", accent: "#225ac4", accentForeground: "#ffffff",
    statusSuccess: "#14764e", statusWarning: "#925800", statusDanger: "#c22f3e",
  },
  fontSize: { sm: 12, base: 14, lg: 16, xl: 20, "2xl": 24, "3xl": 28, "4xl": 32, content: 15, code: 13 },
};

const prompt = [
  "你是海图项目的界面设计师。", "先阅读设计稿和验收场景。", "核对列表与详情的层级。",
  "布局使用四像素间距。", "图标附带文字说明。", "短屏优先显示主要信息。",
  "保留键盘焦点和阅读顺序。", "验证浅色与深色对比度。", "检查空列表和错误提示。",
  "记录各尺寸下的布局结果。", "交付时附上验证截图。",
].join("\n");
export const profiles = [
  { id: "design", name: "界面设计", provider: "codex", model: "gpt-5", modeId: "default",
    thinkingOptionId: "high", options: { reasoningEffort: "high" }, notes: "海图项目 · 界面与交互", systemPrompt: prompt },
  { id: "review", name: "质量审查", provider: "claude", model: "sonnet", modeId: "plan", systemPrompt: "核对验收清单。" },
  { id: "docs", name: "文档编辑", provider: "codex", model: "gpt-5-mini", modeId: "default" },
];

const showRoles = scenario === "roles" || scenario === "roles-error" || scenario === "roles-late";
const architect = {
  id: "architect", name: "Architect", provider: "codex", model: "gpt-5-mini",
  modeId: "default", thinkingOptionId: "high", systemPrompt: "划分海图模块边界。",
};
const fable = { ...architect, id: "fable", name: "Architect (Fable)", model: "gpt-5" };
if (showRoles) {
  profiles.push(architect, fable, { ...profiles[1], id: "test", name: "测试执行" });
}

function ref<K extends string>(kind: K, id: string) {
  return { kind, id, hostId: host.id, key: `${host.id}:${kind}:${id}` };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
function workspace(id: string, name: string, branch: string, projectId: string,
  indicator: PluginWorkspaceSnapshot["indicator"], parent?: string): PluginWorkspaceSnapshot {
  return {
    id, ref: ref("workspace", id), name, branch, hostId: host.id, projectId, project: ref("project", projectId),
    projectDisplayName: projectId === "atlas" ? "海图工作室" : "航线手册", projectKind: "git",
    projectRootPath: `/demo/${projectId}`, directory: `/demo/${id}`, kind: parent ? "worktree" : "local_checkout",
    parentWorkspace: parent ? ref("workspace", parent) : null, parentAgent: null, status: indicator, indicator,
    background: false, labels: [], metadata: {}, indicatorLabel: null, pinnedAt: null, createdAt: ago(900),
    lastPromptAt: null, title: null, statusEnteredAt: null, archivingAt: null, diffStat: null,
  };
}
const main = workspace("main", "主工作区", "main", "atlas", "running");
const map = workspace("map", "地图面板", "feat/map", "atlas", "attention", main.id);
const guide = workspace("guide", "指南", "docs", "guide", "done", scenario?.startsWith("stats") ? main.id : undefined);
const archive = workspace("archive", "存档", "archive", "archive", "done");
export const workspaces = scenario === "host-empty" ? [] : [main, map, guide];
if (scenario === "stats-boundaries") workspaces.push(archive);

function agent(id: string, title: string, ws: PluginWorkspaceSnapshot, status: PluginAgentSnapshot["status"],
  minutes: number, profile?: typeof profiles[number], attentionReason: PluginAgentSnapshot["attentionReason"] = null,
  parentAgentId: string | null = null): PluginAgentSnapshot {
  return {
    id, ref: ref("agent", id), hostId: host.id, workspace: ws.ref, workspaceId: ws.id, cwd: ws.directory,
    title, status, attentionReason, requiresAttention: attentionReason !== null, parentAgentId,
    parentAgent: parentAgentId ? ref("agent", parentAgentId) : null, background: id === "helper", backgroundWork: { count: 0 },
    provider: profile?.provider ?? "codex", model: profile?.model ?? "gpt-5", currentModeId: profile?.modeId ?? "default",
    thinkingOptionId: profile?.thinkingOptionId ?? "high", createdAt: ago(720), updatedAt: ago(minutes),
    lastActivityAt: ago(minutes), labels: {}, metadata: profile ? {
      "auto-profile.profileId": profile.id, "auto-profile.profileName": profile.name,
    } : {},
  };
}

export const launches = new Map<string, LaunchRecord>();
function roleAgents() {
  const parent = agent("10000000-0000-4000-8000-000000000001", "布局设计", main, "running", 2, profiles[0]);
  function child(id: string, title: string, minutes: number, model: string, systemPrompt?: string) {
    const item = agent(id, title, main, "idle", minutes, undefined, null, parent.id);
    launches.set(id, {
      provider: item.provider, model, modeId: item.currentModeId ?? undefined,
      thinkingOptionId: item.thinkingOptionId ?? undefined, systemPrompt,
    });
    return { ...item, model };
  }
  const exact = child("10000000-0000-4000-8000-000000000002", "模块设计", 3, fable.model, fable.systemPrompt);
  if (scenario === "roles-late") exact.status = "initializing";
  return [
    parent,
    exact,
    child("10000000-0000-4000-8000-000000000003", "接口规划", 4, "gpt-5.1", architect.systemPrompt),
    child("10000000-0000-4000-8000-000000000004", "验收核对", 5, "gpt-5", profiles[1].systemPrompt),
    child("10000000-0000-4000-8000-000000000005", "导出预览", 6, "gpt-5"),
  ];
}

export const otherHost = { id: "second", label: "第二主机" };
export const hosts = scenario === "hosts"
  ? [
      { serverId: host.id, label: host.label, status: "online" as const },
      { serverId: otherHost.id, label: otherHost.label, status: "online" as const },
    ]
  : [{ serverId: host.id, label: host.label, status: "online" as const }];
const layout = { ...agent("20000000-0000-4000-8000-000000000001", "布局设计", main, "running", 2),
  provider: "antigravity", model: "gemini-3-pro" };
const audit = agent("20000000-0000-4000-8000-000000000002", "图例审查", map, "idle", 4, profiles[1], null, layout.id);
const colors = { ...agent("20000000-0000-4000-8000-000000000003", "配色校验", map, "idle", 7, undefined, null, audit.id),
  provider: "pi" };
const docs = agent("20000000-0000-4000-8000-000000000004", "使用说明", guide, "idle", 8, profiles[2], null, layout.id);
export const sessions = [layout, audit, colors, docs];
if (scenario === "stats-deep") {
  const nested = workspace("legend", "图例", "feat/legend", "atlas", "running", map.id);
  workspaces.push(nested);
  sessions[0] = { ...layout, workspace: nested.ref, workspaceId: nested.id, cwd: nested.directory };
}
const readings = new Map<string, UsageStats>([
  [layout.id, { turns: 12, steps: 38, input: 1000000, cached: 870000, uncached: 120000, cacheWrite: 10000,
    output: 240512, timedOutput: 4200, durationMs: 100000, timing: "decode", estimated: false,
    modelMs: 125000, ttftMs: 650, ttftScope: "step" }],
  [audit.id, { turns: 4, steps: 9, input: 200000, cached: 100000, uncached: 95000, cacheWrite: 5000,
    output: 12000, timedOutput: 1500, durationMs: 200000, timing: "response", estimated: true,
    modelMs: 200000, toolMs: 32000 }],
  [colors.id, { turns: 2, steps: 3, input: 50000, cached: 30000, uncached: 18000, cacheWrite: 2000,
    output: 8000, timedOutput: 1100, durationMs: 100000, timing: "response", estimated: false,
    modelMs: 100000, toolMs: 4500 }],
  [docs.id, { turns: 5, steps: 11, input: 36000, cached: 27000, uncached: 9000, output: 4500,
    timedOutput: 4500, durationMs: 150000, timing: "turn", estimated: true,
    ttftMs: 850, ttftScope: "turn", toolMs: 24000, toolEstimated: true }],
]);

const mirror = agent("20000000-0000-4000-8000-000000000005", "说明副本", guide, "idle", 9, profiles[2]);
if (scenario === "stats-boundaries") {
  const archived = agent("20000000-0000-4000-8000-000000000006", "归档校对", archive, "idle", 10);
  const missing = workspace("missing", "离线", "main", "missing", "done");
  const offline = agent("20000000-0000-4000-8000-000000000007", "离线检查", missing, "idle", 11, profiles[2], null, layout.id);
  const helper = agent("20000000-0000-4000-8000-000000000008", "后台索引", main, "running", 1, profiles[2]);
  sessions.push(mirror, archived, offline, { ...helper, background: true });
  readings.set(archived.id, readings.get(colors.id)!);
  readings.set(offline.id, readings.get(docs.id)!);
  readings.set(helper.id, readings.get(docs.id)!);
}

export function usageResult(hostId: string, agentId: string, refreshed: boolean): UsageResult {
  const source = hostId === otherHost.id && agentId === layout.id ? colors.id : agentId === mirror.id ? docs.id : agentId;
  const missing = scenario === "stats-unknown" || scenario === "stats-composer-unknown" ||
    (scenario === "stats-partial" && source === colors.id);
  const stats = missing ? null : readings.get(source);
  if (!stats) return { agentId, sessionKey: null, stats: null };
  return {
    agentId, sessionKey: hostId + "-" + source,
    stats: refreshed && source === layout.id ? { ...stats, turns: 13, steps: 40, output: 260512 } : stats,
  };
}

export const agents = scenario?.startsWith("stats") ? sessions : showRoles ? roleAgents() : scenario === "host-empty" ? [] : [
  agent("layout", "布局设计", main, "running", 2, profiles[0]),
  agent("audit", "图例审查", map, "idle", 4, profiles[1], "permission", "layout"),
  scenario === "settings"
    ? agent("colors", "配色校验", map, "idle", 7, undefined, null, "audit")
    : agent("colors", "配色校验", main, "idle", 7),
  agent("tiles", "瓦片加载", map, "running", 3, profiles[0]),
  agent("labels", "标注检查", map, "idle", 11, profiles[1], "finished"),
  agent("export", "导出预览", main, "error", 14),
  agent("docs", "使用说明", guide, "idle", 28, profiles[2]),
  agent("archive", "归档校对", guide, "closed", 86, profiles[2]),
  agent("helper", "后台索引", main, "running", 1),
];

if (scenario === "activity") {
  agents.splice(0, agents.length,
    agent("quiet", "素材整理", main, "idle", 18),
    agent("layout", "布局设计", main, "idle", 4, profiles[0]),
    agent("audit", "图例审查", map, "running", 1, profiles[1], null, "layout"),
    agent("map-owner", "地图校对", main, "idle", 9),
    agent("tiles", "瓦片加载", map, "running", 3, profiles[0], null, "map-owner"),
    agent("draft", "草稿同步", main, "idle", 5),
    agent("access", "目录授权", main, "idle", 6),
    agent("labels", "标注检查", main, "idle", 11, profiles[1], "finished"),
    agent("export", "导出预览", main, "error", 14),
    agent("archive", "归档校对", main, "closed", 86, profiles[2]),
  );
}

if (scenario === "hosts") {
  const sub = { ...workspace("sub", "子代理草稿", "feat/sub", "guide", "running", main.id), parentAgent: ref("agent", "layout") };
  const empty = { ...workspace("empty", "子代理空目录", "feat/empty", "atlas", "done", main.id), parentAgent: ref("agent", "layout") };
  const background = { ...workspace("bg", "后台工作区", "chore/bg", "atlas", "done"), background: true };
  const mixed = workspace("mixed", "混合目录", "feat/mixed", "atlas", "running", main.id);
  const idle = workspace("idle", "空闲工作区", "chore/idle", "atlas", "done");
  // An archived worktree that kept only its parent workspace: no session, so only the folder rule can hide it.
  const studio = { ...workspace("studio", "Studio core", "feat/studio", "core", "done", main.id),
    projectDisplayName: "core", title: "Studio core" };
  workspaces.push(sub, empty, background, mixed, idle, studio);
  agents.push(
    agent("30000000-0000-4000-8000-000000000001", "子代理草稿", sub, "idle", 3, undefined, null, "layout"),
    agent("30000000-0000-4000-8000-000000000002", "混合根会话", mixed, "idle", 5),
    agent("30000000-0000-4000-8000-000000000003", "混合子会话", mixed, "running", 2, undefined, null, "layout"),
  );

  const otherRef = <K extends string>(kind: K, id: string) =>
    ({ kind, id, hostId: otherHost.id, key: `${otherHost.id}:${kind}:${id}` });
  const otherWorkspace = (id: string, name: string, branch: string, projectId: string,
    indicator: PluginWorkspaceSnapshot["indicator"], parent?: string): PluginWorkspaceSnapshot => ({
    id, ref: otherRef("workspace", id), name, branch, hostId: otherHost.id, projectId, project: otherRef("project", projectId),
    projectDisplayName: "第二主机项目", projectKind: "git", projectRootPath: `/second/${projectId}`,
    directory: `/second/${id}`, kind: parent ? "worktree" : "local_checkout",
    parentWorkspace: parent ? otherRef("workspace", parent) : null, parentAgent: null, status: indicator, indicator,
    background: false, labels: [], metadata: {}, indicatorLabel: null, pinnedAt: null, createdAt: ago(600),
    lastPromptAt: null, title: null, statusEnteredAt: null, archivingAt: null, diffStat: null,
  });
  const otherMain = otherWorkspace("main", "第二主机工作区", "main", "atlas", "running");
  const otherSub = { ...otherWorkspace("sub", "第二主机子目录", "feat/sub", "atlas", "running", otherMain.id),
    parentAgent: otherRef("agent", "layout") };
  workspaces.push(otherMain, otherSub);
  const otherAgent = (id: string, title: string, ws: PluginWorkspaceSnapshot, status: PluginAgentSnapshot["status"],
    parentAgentId: string | null = null): PluginAgentSnapshot => ({
    id, ref: otherRef("agent", id), hostId: otherHost.id, workspace: ws.ref, workspaceId: ws.id, cwd: ws.directory,
    title, status, attentionReason: null, requiresAttention: false, parentAgentId,
    parentAgent: parentAgentId ? otherRef("agent", parentAgentId) : null, background: false, backgroundWork: { count: 0 },
    provider: "antigravity", model: "gemini-3-pro", currentModeId: "default", thinkingOptionId: "high",
    createdAt: ago(500), updatedAt: ago(4), lastActivityAt: ago(4), labels: {}, metadata: {},
  });
  agents.push(
    otherAgent("layout", "第二主机布局", otherMain, "running"),
    otherAgent("30000000-0000-4000-8000-000000000004", "第二主机子会话", otherSub, "idle", "layout"),
  );
}
