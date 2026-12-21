import type { PluginAgentSnapshot, PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";
import type {
  BankStatus,
  ChallengeLanguage,
  DetectionRecord,
  PaseoModelTarget,
  PresetView,
  ProfileTarget,
  RunView,
  SchedulerStatus,
  TargetSnapshot,
  VerdictCode,
} from "../shared/fingerprint-schema";
import type { LaunchRecord } from "../shared/match";
import type { UsageResult, UsageStats } from "../shared/usage";

const params = new URLSearchParams(location.search);
export const scenario = params.get("case");
export const previewEnglish = params.get("lang")?.toLowerCase().startsWith("en") ?? false;
export function fixtureText(zh: string, en: string): string {
  return previewEnglish ? en : zh;
}
export const host = { id: "preview", label: fixtureText("演示主机", "Demo Host") };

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

const prompt = fixtureText([
  "你是海图项目的界面设计师。", "先阅读设计稿和验收场景。", "核对列表与详情的层级。",
  "布局使用四像素间距。", "图标附带文字说明。", "短屏优先显示主要信息。",
  "保留键盘焦点和阅读顺序。", "验证浅色与深色对比度。", "检查空列表和错误提示。",
  "记录各尺寸下的布局结果。", "交付时附上验证截图。",
].join("\n"), [
  "You are the UI designer for the Atlas Studio project.", "Read the design spec and acceptance scenarios first.", "Verify the hierarchy between lists and details.",
  "Use four-pixel spacing for layouts.", "Pair every icon with a text label.", "Show primary information first on short screens.",
  "Preserve keyboard focus and reading order.", "Verify contrast in light and dark themes.", "Check empty lists and error messages.",
  "Record layout results at each size.", "Attach verification screenshots on delivery.",
].join("\n"));
export const profiles = [
  { id: "design", name: fixtureText("界面设计", "UI Designer"), provider: "codex", model: "gpt-5", modeId: "default",
    thinkingOptionId: "high", options: { reasoningEffort: "high" }, notes: fixtureText("海图项目 · 界面与交互", "Atlas Studio · UI & interaction"), systemPrompt: prompt },
  { id: "review", name: fixtureText("质量审查", "Quality Review"), provider: "claude", model: "sonnet", modeId: "plan", systemPrompt: fixtureText("核对验收清单。", "Verify the acceptance checklist.") },
  { id: "docs", name: fixtureText("文档编辑", "Doc Editor"), provider: "codex", model: "gpt-5-mini", modeId: "default" },
];

const showRoles = scenario === "roles" || scenario === "roles-error" || scenario === "roles-late";
const architect = {
  id: "architect", name: "Architect", provider: "codex", model: "gpt-5-mini",
  modeId: "default", thinkingOptionId: "high", systemPrompt: fixtureText("划分海图模块边界。", "Define module boundaries for the atlas app."),
};
const fable = { ...architect, id: "fable", name: "Architect (Fable)", model: "gpt-5" };
if (showRoles) {
  profiles.push(architect, fable, { ...profiles[1], id: "test", name: fixtureText("测试执行", "Test Runner") });
}

function ref<K extends string>(kind: K, id: string) {
  return { kind, id, hostId: host.id, key: `${host.id}:${kind}:${id}` };
}
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
function workspace(id: string, name: string, branch: string, projectId: string,
  indicator: PluginWorkspaceSnapshot["indicator"], parent?: string): PluginWorkspaceSnapshot {
  return {
    id, ref: ref("workspace", id), name, branch, hostId: host.id, projectId, project: ref("project", projectId),
    projectDisplayName: fixtureText(projectId === "atlas" ? "海图工作室" : "航线手册", projectId === "atlas" ? "Atlas Studio" : "Route Manual"), projectKind: "git",
    projectRootPath: `/demo/${projectId}`, directory: `/demo/${id}`, kind: parent ? "worktree" : "local_checkout",
    parentWorkspace: parent ? ref("workspace", parent) : null, parentAgent: null, status: indicator, indicator,
    background: false, labels: [], metadata: {}, indicatorLabel: null, pinnedAt: null, createdAt: ago(900),
    lastPromptAt: null, title: null, statusEnteredAt: null, archivingAt: null, diffStat: null,
  };
}
const main = workspace("main", fixtureText("主工作区", "Main Workspace"), "main", "atlas", "running");
const map = workspace("map", fixtureText("地图面板", "Map Panel"), "feat/map", "atlas", "attention", main.id);
const guide = workspace("guide", fixtureText("指南", "Guide"), "docs", "guide", "done", scenario?.startsWith("stats") ? main.id : undefined);
const archive = workspace("archive", fixtureText("存档", "Archive"), "archive", "archive", "done");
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
  const parent = agent("10000000-0000-4000-8000-000000000001", fixtureText("布局设计", "Layout Design"), main, "running", 2, profiles[0]);
  function child(id: string, title: string, minutes: number, model: string, systemPrompt?: string) {
    const item = agent(id, title, main, "idle", minutes, undefined, null, parent.id);
    launches.set(id, {
      provider: item.provider, model, modeId: item.currentModeId ?? undefined,
      thinkingOptionId: item.thinkingOptionId ?? undefined, systemPrompt,
    });
    return { ...item, model };
  }
  const exact = child("10000000-0000-4000-8000-000000000002", fixtureText("模块设计", "Module Design"), 3, fable.model, fable.systemPrompt);
  if (scenario === "roles-late") exact.status = "initializing";
  return [
    parent,
    exact,
    child("10000000-0000-4000-8000-000000000003", fixtureText("接口规划", "API Planning"), 4, "gpt-5.1", architect.systemPrompt),
    child("10000000-0000-4000-8000-000000000004", fixtureText("验收核对", "Acceptance Check"), 5, "gpt-5", profiles[1].systemPrompt),
    child("10000000-0000-4000-8000-000000000005", fixtureText("导出预览", "Export Preview"), 6, "gpt-5"),
  ];
}

export const otherHost = { id: "second", label: fixtureText("第二主机", "Secondary Host") };
export const hosts = scenario === "hosts"
  ? [
      { serverId: host.id, label: host.label, status: "online" as const },
      { serverId: otherHost.id, label: otherHost.label, status: "online" as const },
    ]
  : [{ serverId: host.id, label: host.label, status: "online" as const }];
const layout = { ...agent("20000000-0000-4000-8000-000000000001", fixtureText("布局设计", "Layout Design"), main, "running", 2),
  provider: "antigravity", model: "gemini-3-pro" };
const audit = agent("20000000-0000-4000-8000-000000000002", fixtureText("图例审查", "Legend Audit"), map, "idle", 4, profiles[1], null, layout.id);
const colors = { ...agent("20000000-0000-4000-8000-000000000003", fixtureText("配色校验", "Color Check"), map, "idle", 7, undefined, null, audit.id),
  provider: "pi" };
const docs = agent("20000000-0000-4000-8000-000000000004", fixtureText("使用说明", "Release Guide"), guide, "idle", 8, profiles[2], null, layout.id);
export const sessions = [layout, audit, colors, docs];
if (scenario === "stats-deep") {
  const nested = workspace("legend", fixtureText("图例", "Legend"), "feat/legend", "atlas", "running", map.id);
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

const mirror = agent("20000000-0000-4000-8000-000000000005", fixtureText("说明副本", "Guide Copy"), guide, "idle", 9, profiles[2]);
if (scenario === "stats-boundaries") {
  const archived = agent("20000000-0000-4000-8000-000000000006", fixtureText("归档校对", "Archive Review"), archive, "idle", 10);
  const missing = workspace("missing", fixtureText("离线", "Offline"), "main", "missing", "done");
  const offline = agent("20000000-0000-4000-8000-000000000007", fixtureText("离线检查", "Offline Check"), missing, "idle", 11, profiles[2], null, layout.id);
  const helper = agent("20000000-0000-4000-8000-000000000008", fixtureText("后台索引", "Background Index"), main, "running", 1, profiles[2]);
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
  agent("layout", fixtureText("布局设计", "Layout Design"), main, "running", 2, profiles[0]),
  agent("audit", fixtureText("图例审查", "Legend Audit"), map, "idle", 4, profiles[1], "permission", "layout"),
  scenario === "settings"
    ? agent("colors", fixtureText("配色校验", "Color Check"), map, "idle", 7, undefined, null, "audit")
    : agent("colors", fixtureText("配色校验", "Color Check"), main, "idle", 7),
  agent("tiles", fixtureText("瓦片加载", "Tile Loading"), map, "running", 3, profiles[0]),
  agent("labels", fixtureText("标注检查", "Label Check"), map, "idle", 11, profiles[1], "finished"),
  agent("export", fixtureText("导出预览", "Export Preview"), main, "error", 14),
  agent("docs", fixtureText("使用说明", "Release Guide"), guide, "idle", 28, profiles[2]),
  agent("archive", fixtureText("归档校对", "Archive Review"), guide, "closed", 86, profiles[2]),
  agent("helper", fixtureText("后台索引", "Background Index"), main, "running", 1),
];

if (scenario === "activity") {
  agents.splice(0, agents.length,
    agent("quiet", fixtureText("素材整理", "Asset Cleanup"), main, "idle", 18),
    agent("layout", fixtureText("布局设计", "Layout Design"), main, "idle", 4, profiles[0]),
    agent("audit", fixtureText("图例审查", "Legend Audit"), map, "running", 1, profiles[1], null, "layout"),
    agent("map-owner", fixtureText("地图校对", "Map Review"), main, "idle", 9),
    agent("tiles", fixtureText("瓦片加载", "Tile Loading"), map, "running", 3, profiles[0], null, "map-owner"),
    agent("draft", fixtureText("草稿同步", "Draft Sync"), main, "idle", 5),
    agent("access", fixtureText("目录授权", "Directory Access"), main, "idle", 6),
    agent("labels", fixtureText("标注检查", "Label Check"), main, "idle", 11, profiles[1], "finished"),
    agent("export", fixtureText("导出预览", "Export Preview"), main, "error", 14),
    agent("archive", fixtureText("归档校对", "Archive Review"), main, "closed", 86, profiles[2]),
  );
}

if (scenario === "hosts") {
  const sub = { ...workspace("sub", fixtureText("子代理草稿", "Subagent Draft"), "feat/sub", "guide", "running", main.id), parentAgent: ref("agent", "layout") };
  const empty = { ...workspace("empty", fixtureText("子代理空目录", "Subagent Empty"), "feat/empty", "atlas", "done", main.id), parentAgent: ref("agent", "layout") };
  const background = { ...workspace("bg", fixtureText("后台工作区", "Background Workspace"), "chore/bg", "atlas", "done"), background: true };
  const mixed = workspace("mixed", fixtureText("混合目录", "Mixed Folder"), "feat/mixed", "atlas", "running", main.id);
  const idle = workspace("idle", fixtureText("空闲工作区", "Idle Workspace"), "chore/idle", "atlas", "done");
  // An archived worktree that kept only its parent workspace: no session, so only the folder rule can hide it.
  const studio = { ...workspace("studio", "Studio core", "feat/studio", "core", "done", main.id),
    projectDisplayName: "core", title: "Studio core" };
  workspaces.push(sub, empty, background, mixed, idle, studio);
  agents.push(
    agent("30000000-0000-4000-8000-000000000001", fixtureText("子代理草稿", "Subagent Draft"), sub, "idle", 3, undefined, null, "layout"),
    agent("30000000-0000-4000-8000-000000000002", fixtureText("混合根会话", "Mixed Root Session"), mixed, "idle", 5),
    agent("30000000-0000-4000-8000-000000000003", fixtureText("混合子会话", "Mixed Subsession"), mixed, "running", 2, undefined, null, "layout"),
  );

  const otherRef = <K extends string>(kind: K, id: string) =>
    ({ kind, id, hostId: otherHost.id, key: `${otherHost.id}:${kind}:${id}` });
  const otherWorkspace = (id: string, name: string, branch: string, projectId: string,
    indicator: PluginWorkspaceSnapshot["indicator"], parent?: string): PluginWorkspaceSnapshot => ({
    id, ref: otherRef("workspace", id), name, branch, hostId: otherHost.id, projectId, project: otherRef("project", projectId),
    projectDisplayName: fixtureText("第二主机项目", "Secondary Host Project"), projectKind: "git", projectRootPath: `/second/${projectId}`,
    directory: `/second/${id}`, kind: parent ? "worktree" : "local_checkout",
    parentWorkspace: parent ? otherRef("workspace", parent) : null, parentAgent: null, status: indicator, indicator,
    background: false, labels: [], metadata: {}, indicatorLabel: null, pinnedAt: null, createdAt: ago(600),
    lastPromptAt: null, title: null, statusEnteredAt: null, archivingAt: null, diffStat: null,
  });
  const otherMain = otherWorkspace("main", fixtureText("第二主机工作区", "Secondary Host Workspace"), "main", "atlas", "running");
  const otherSub = { ...otherWorkspace("sub", fixtureText("第二主机子目录", "Secondary Host Subfolder"), "feat/sub", "atlas", "running", otherMain.id),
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
    otherAgent("layout", fixtureText("第二主机布局", "Secondary Host Layout"), otherMain, "running"),
    otherAgent("30000000-0000-4000-8000-000000000004", fixtureText("第二主机子会话", "Secondary Host Subsession"), otherSub, "idle", "layout"),
  );
}

// 模型指纹预览数据

const fpMinutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString();
const fpFixedDate = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute).toISOString();

export const fingerprintPromptZh = "请写出 100 个 1 到 100 之间的互不相同的整数，用逗号分隔，不要添加解释或标题。";
export const fingerprintPromptEn = "Write 100 distinct integers between 1 and 100, separated by commas. Do not include explanations or headings.";
export const fingerprintPromptJa = "1 から 100 までの異なる整数を 100 個、カンマ区切りで書いてください。説明や見出しは不要です。";
export const fingerprintPromptKo = "1부터 100까지의 서로 다른 정수 100개를 쉼표로 구분해 쓰세요. 설명이나 제목은 넣지 마세요.";
export const fingerprintPromptFr = "Écrivez 100 entiers distincts entre 1 et 100, séparés par des virgules. N'ajoutez aucune explication.";

function fpNumbers(seed: number): number[] {
  const values: number[] = [];
  for (let index = 0; index < 100; index += 1) {
    values.push(((index * 37 + seed * 11) % 100) + 1);
  }
  return values;
}

function fpSample(index: number, language: ChallengeLanguage, prompt: string, seed: number, overrides: Partial<{
  state: DetectionRecord["samples"][number]["state"];
  count: number;
  first_byte_ms: number | null;
  duration_ms: number | null;
  response_model: string | null;
  error: string | null;
  raw_text: string;
  parsed: number[];
}> = {}): DetectionRecord["samples"][number] {
  const parsed = fpNumbers(seed);
  return {
    index,
    state: "complete",
    count: 100,
    expected_count: 100,
    first_byte_ms: [420, 510, 490][index] ?? 460,
    duration_ms: [1800, 2100, 1900][index] ?? 1800,
    response_model: "gpt-4o-2024-11-20",
    error: null,
    language,
    prompt,
    raw_text: parsed.join(", "),
    parsed,
    ...overrides,
  };
}

function fpProgress(sample: DetectionRecord["samples"][number]): NonNullable<RunView["samples"]>[number] {
  return {
    index: sample.index,
    state: sample.state,
    count: sample.count,
    expected_count: sample.expected_count,
    first_byte_ms: sample.first_byte_ms,
    duration_ms: sample.duration_ms,
    response_model: sample.response_model,
    error: sample.error,
    language: sample.language,
    prompt: sample.prompt,
  };
}

export const fingerprintModels: PaseoModelTarget[] = [
  {
    key: "paseo:claude/claude-sonnet-4-5",
    provider: "claude",
    providerLabel: "claude",
    providerStatus: "ready",
    enabled: true,
    model: "claude-sonnet-4-5",
    modelLabel: "Claude Sonnet 4.5",
    aliases: ["claude-sonnet-4-5-latest"],
    thinkingOptions: [
      { id: "low", label: fixtureText("低", "Low"), isDefault: false },
      { id: "high", label: fixtureText("高", "High"), isDefault: true },
    ],
    lowThinkingId: "low",
  },
  {
    key: "paseo:claude/claude-opus-4-1",
    provider: "claude",
    providerLabel: "claude",
    providerStatus: "ready",
    enabled: true,
    model: "claude-opus-4-1",
    modelLabel: "Claude Opus 4.1",
    aliases: [],
    thinkingOptions: [{ id: "high", label: fixtureText("高", "High"), isDefault: true }],
    lowThinkingId: null,
  },
  {
    key: "paseo:codex/gpt-5",
    provider: "codex",
    providerLabel: "codex",
    providerStatus: "loading",
    enabled: true,
    model: "gpt-5",
    modelLabel: "GPT-5",
    aliases: [],
    thinkingOptions: [
      { id: "low", label: fixtureText("低", "Low"), isDefault: false },
      { id: "high", label: fixtureText("高", "High"), isDefault: true },
    ],
    lowThinkingId: "low",
  },
];

export const fingerprintProfiles: ProfileTarget[] = [
  {
    key: "profile:design",
    profileId: "design",
    name: fixtureText("界面设计", "UI Designer"),
    provider: "codex",
    model: "gpt-5",
    resolvedModel: "gpt-5",
    thinkingOptionId: "high",
    error: null,
  },
  {
    key: "profile:review",
    profileId: "review",
    name: fixtureText("质量审查", "Quality Review"),
    provider: "claude",
    model: "sonnet",
    resolvedModel: "claude-sonnet-4-5",
    thinkingOptionId: null,
    error: null,
  },
  {
    key: "profile:docs",
    profileId: "docs",
    name: fixtureText("文档编辑", "Doc Editor"),
    provider: "codex",
    model: "gpt-5-mini",
    resolvedModel: "gpt-5-mini",
    thinkingOptionId: null,
    error: null,
  },
];

export const fingerprintPresets: PresetView[] = [
  {
    id: "official",
    key: "preset:official",
    name: fixtureText("官方生产 API", "Official Production API"),
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4o",
    api: "auto",
    detectedApi: "responses",
    claimedModel: "gpt-4o",
    effort: "",
    secret: { kind: "env", name: "OPENAI_API_KEY" },
    updatedAt: fpMinutesAgo(180),
  },
  {
    id: "local",
    key: "preset:local",
    name: fixtureText("本地网关", "Local Gateway"),
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "qwen-max",
    api: "chat_completions",
    detectedApi: null,
    claimedModel: "",
    effort: "",
    secret: { kind: "dpapi" },
    updatedAt: fpMinutesAgo(300),
  },
];

export function fingerprintTargetsSnapshot() {
  return {
    models: fingerprintModels.map(model => ({ ...model, aliases: [...model.aliases], thinkingOptions: model.thinkingOptions.map(option => ({ ...option })) })),
    profiles: fingerprintProfiles.map(profile => ({ ...profile })),
    presets: fingerprintPresets.map(preset => ({ ...preset, secret: { ...preset.secret } })),
    providersLoading: false,
    error: null,
    capabilities: { dpapi: true },
  };
}

export const fingerprintSettingsValues = {
  favorites: ["paseo:claude/claude-sonnet-4-5", "preset:official"],
  bankMode: "online" as const,
  bankOfflineDir: "/path/to/bank",
  bankAutoUpdate: true,
  scheduleEnabled: true,
  scheduleIntervalHours: 24 as const,
  scheduleTargetKeys: ["paseo:claude/claude-sonnet-4-5", "preset:official", "preset:old-preset"],
  alertsMuted: true,
  alertVerdicts: ["same_family_downgrade", "cross_family_substitution"] as ("same_family_downgrade" | "cross_family_substitution" | "not_model")[],
};

export const fingerprintBankReady: BankStatus = {
  state: "ready",
  mode: "online",
  sourceKind: "cache",
  builtAt: fpFixedDate(2026, 12, 1, 12, 0),
  cacheUpdatedAt: fpFixedDate(2026, 12, 20, 18, 0),
  offlineDir: "/path/to/bank",
  autoUpdate: true,
  refreshing: false,
  error: null,
  sources: ["remote", "mirror", "cache"],
};

export const fingerprintBankError: BankStatus = {
  ...fingerprintBankReady,
  state: "error",
  sourceKind: null,
  builtAt: null,
  cacheUpdatedAt: null,
  error: fixtureText("在线加载参考库失败，且未配置离线目录", "Failed to load the reference bank online and no offline directory is configured"),
};

export const fingerprintScheduler: SchedulerStatus = {
  enabled: true,
  intervalHours: 24,
  running: false,
  waitingForHost: false,
  nextDueAt: new Date(Date.now() + 24 * 3600 * 1000).toISOString(),
  targets: [
    {
      key: "paseo:claude/claude-sonnet-4-5",
      label: "claude / claude-sonnet-4-5",
      missing: false,
      lastRunAt: fpMinutesAgo(5),
      lastVerdict: "cross_family_substitution",
    },
    {
      key: "preset:official",
      label: fixtureText("官方生产 API", "Official Production API"),
      missing: false,
      lastRunAt: fpMinutesAgo(120),
      lastVerdict: "match",
    },
    {
      key: "preset:old-preset",
      label: null,
      missing: true,
      lastRunAt: null,
      lastVerdict: null,
    },
  ],
};

export const fingerprintPaseoTarget: TargetSnapshot = {
  key: "paseo:claude/claude-sonnet-4-5",
  kind: "paseo",
  label: "claude / claude-sonnet-4-5",
  provider: "claude",
  model: "claude-sonnet-4-5",
  claimedModel: "claude-sonnet-4-5",
  endpoint: null,
  api: null,
};

const fpPresetTarget: TargetSnapshot = {
  key: "preset:official",
  kind: "preset",
  label: fixtureText("官方生产 API", "Official Production API"),
  provider: null,
  model: "gpt-4o",
  claimedModel: "gpt-4o",
  endpoint: "https://api.openai.com/v1",
  api: "responses",
};

const fpProfileTarget: TargetSnapshot = {
  key: "profile:design",
  kind: "profile",
  label: fixtureText("界面设计", "UI Designer"),
  provider: "codex",
  model: "gpt-5",
  claimedModel: "gpt-5",
  endpoint: null,
  api: null,
};

const fpCrossTop: NonNullable<DetectionRecord["analysis"]>["top"] = [
  { model: "gpt-4o", display_name: "GPT-4o", family: "openai", family_name: "OpenAI", score: 0.94, probability: 0.914 },
  { model: "gpt-4o-mini", display_name: "GPT-4o mini", family: "openai", family_name: "OpenAI", score: 0.71, probability: 0.052 },
  { model: "gpt-4.1", display_name: "GPT-4.1", family: "openai", family_name: "OpenAI", score: 0.63, probability: 0.014 },
  { model: "o4-mini", display_name: "o4-mini", family: "openai", family_name: "OpenAI", score: 0.58, probability: 0.008 },
  { model: "claude-haiku-4-5", display_name: "Claude Haiku 4.5", family: "anthropic", family_name: "Anthropic", score: 0.44, probability: 0.005 },
  { model: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", family: "anthropic", family_name: "Anthropic", score: 0.32, probability: 0.004 },
  { model: "gemini-2.5-pro", display_name: "Gemini 2.5 Pro", family: "google", family_name: "Google", score: 0.28, probability: 0.002 },
  { model: "llama-4-maverick", display_name: "Llama 4 Maverick", family: "meta", family_name: "Meta", score: 0.24, probability: 0.0005 },
  { model: "deepseek-v3", display_name: "DeepSeek V3", family: "deepseek", family_name: "DeepSeek", score: 0.18, probability: 0.0003 },
  { model: "mistral-large", display_name: "Mistral Large", family: "mistral", family_name: "Mistral", score: 0.12, probability: 0.0002 },
];

const fpCrossSamples = previewEnglish
  ? [
      fpSample(0, "en", fingerprintPromptEn, 3),
      fpSample(1, "fr", fingerprintPromptFr, 7),
      fpSample(2, "en", fingerprintPromptEn, 11),
    ]
  : [
      fpSample(0, "zh", fingerprintPromptZh, 3),
      fpSample(1, "en", fingerprintPromptEn, 7),
      fpSample(2, "ja", fingerprintPromptJa, 11),
    ];

export const fingerprintCrossRecord: DetectionRecord = {
  id: "rec-cross",
  version: 1,
  trigger: "scheduled",
  createdAt: fpMinutesAgo(5),
  finishedAt: fpMinutesAgo(5),
  target: fingerprintPaseoTarget,
  options: { count: 3, effort: "", stream: true, timeoutSec: 300 },
  status: "completed",
  error: null,
  bankBuiltAt: fpFixedDate(2026, 12, 1, 12, 0),
  samples: fpCrossSamples,
  analysis: {
    decision: "scored",
    prediction: "gpt-4o",
    prediction_name: "GPT-4o",
    family_prediction: "openai",
    family_prediction_name: "OpenAI",
    probability: 0.914,
    probability_status: "reference_calibrated",
    used_outputs: 3,
    diagnostics: [
      { index: 0, parsed_numbers: 100, minimum_numbers: 100, accepted: true, raw_out_of_range_count: 0 },
      { index: 1, parsed_numbers: 100, minimum_numbers: 100, accepted: true, raw_out_of_range_count: 0 },
      { index: 2, parsed_numbers: 100, minimum_numbers: 100, accepted: true, raw_out_of_range_count: 0 },
    ],
    sequence: { autocorrelation: 0.18, small_step_share: 0.72, model_like: true },
    evidence: {
      label: fixtureText("统计匹配", "Statistical match"),
      reason: fixtureText("与参考分布相近", "Close to reference distribution"),
      method: "dubias-closed-set",
    },
    top: fpCrossTop,
  },
  verdict: {
    code: "cross_family_substitution",
    reason: "cross_family",
    claimed: "claude-sonnet-4-5",
    claimedEntry: { model: "claude-sonnet-4-5", display_name: "Claude Sonnet 4.5", family: "anthropic", family_name: "Anthropic" },
    top: { model: "gpt-4o", display_name: "GPT-4o", family: "openai", family_name: "OpenAI", probability: 0.914 },
    responseModels: ["gpt-4o-2024-11-20"],
    responseModelMismatch: true,
  },
  comparison: {
    previousId: "rec-old",
    previousAt: fpMinutesAgo(1440),
    previousVerdict: "match",
    previousPrediction: "claude-sonnet-4-5",
    verdictChanged: true,
    predictionChanged: true,
  },
  alert: { raised: true, notification: "sent" },
};

const fpMatchTop = fpCrossTop.map(entry =>
  entry.model === "gpt-4o" ? { ...entry, score: 0.97, probability: 0.962 } : entry);

export const fingerprintMatchRecord: DetectionRecord = {
  ...fingerprintCrossRecord,
  id: "rec-match",
  trigger: "manual",
  createdAt: fpMinutesAgo(120),
  finishedAt: fpMinutesAgo(120),
  target: fpPresetTarget,
  options: { count: 3, effort: "", stream: true, timeoutSec: 120 },
  analysis: {
    ...fingerprintCrossRecord.analysis!,
    prediction: "gpt-4o",
    prediction_name: "GPT-4o",
    probability: 0.962,
    top: fpMatchTop,
  },
  verdict: {
    code: "match",
    reason: "top_matches_claimed",
    claimed: "gpt-4o",
    claimedEntry: { model: "gpt-4o", display_name: "GPT-4o", family: "openai", family_name: "OpenAI" },
    top: { model: "gpt-4o", display_name: "GPT-4o", family: "openai", family_name: "OpenAI", probability: 0.962 },
    responseModels: ["gpt-4o"],
    responseModelMismatch: false,
  },
  comparison: null,
  alert: { raised: false, notification: null },
};

export const fingerprintFailedRecord: DetectionRecord = {
  ...fingerprintCrossRecord,
  id: "rec-failed",
  trigger: "manual",
  createdAt: fpMinutesAgo(1440),
  finishedAt: fpMinutesAgo(1440),
  target: fpProfileTarget,
  options: { count: 3, effort: "", stream: true, timeoutSec: 300 },
  status: "failed",
  error: fixtureText("连接超时", "Connection timed out"),
  samples: [fpSample(0, previewEnglish ? "en" : "zh", previewEnglish ? fingerprintPromptEn : fingerprintPromptZh, 5, {
    state: "failed",
    count: 0,
    first_byte_ms: null,
    duration_ms: null,
    response_model: null,
    error: fixtureText("连接超时", "Connection timed out"),
    raw_text: "",
    parsed: [],
  })],
  analysis: null,
  verdict: null,
  comparison: null,
  alert: { raised: false, notification: null },
};

export const fingerprintRecords: DetectionRecord[] = [
  fingerprintCrossRecord,
  fingerprintMatchRecord,
  fingerprintFailedRecord,
];

export const fingerprintRunningView: RunView = {
  runId: "run-running",
  trigger: "manual",
  target: fingerprintPaseoTarget,
  options: { count: 3, effort: "", stream: true, timeoutSec: 300 },
  state: "running",
  phase: "sampling",
  queuedAt: fpMinutesAgo(0.2),
  startedAt: fpMinutesAgo(0.15),
  finishedAt: null,
  samples: previewEnglish
    ? [
        {
          index: 0, state: "complete", count: 100, expected_count: 100, first_byte_ms: 420, duration_ms: 1800,
          response_model: "gpt-4o", error: null, language: "en", prompt: fingerprintPromptEn,
        },
        {
          index: 1, state: "streaming", count: 48, expected_count: 100, first_byte_ms: 510, duration_ms: null,
          response_model: null, error: null, language: "fr", prompt: fingerprintPromptFr,
        },
        {
          index: 2, state: "waiting", count: 0, expected_count: 100, first_byte_ms: null, duration_ms: null,
          response_model: null, error: null, language: "en", prompt: fingerprintPromptEn,
        },
      ]
    : [
        {
          index: 0, state: "complete", count: 100, expected_count: 100, first_byte_ms: 420, duration_ms: 1800,
          response_model: "gpt-4o", error: null, language: "zh", prompt: fingerprintPromptZh,
        },
        {
          index: 1, state: "streaming", count: 48, expected_count: 100, first_byte_ms: 510, duration_ms: null,
          response_model: null, error: null, language: "en", prompt: fingerprintPromptEn,
        },
        {
          index: 2, state: "waiting", count: 0, expected_count: 100, first_byte_ms: null, duration_ms: null,
          response_model: null, error: null, language: "ja", prompt: fingerprintPromptJa,
        },
      ],
  recordId: null,
  verdict: null,
  error: null,
};

export const fingerprintResultView: RunView = {
  runId: "run-result",
  trigger: "scheduled",
  target: fingerprintPaseoTarget,
  options: { count: 3, effort: "", stream: true, timeoutSec: 300 },
  state: "completed",
  phase: null,
  queuedAt: fpMinutesAgo(5),
  startedAt: fpMinutesAgo(5),
  finishedAt: fpMinutesAgo(5),
  samples: fpCrossSamples.map(fpProgress),
  recordId: "rec-cross",
  verdict: "cross_family_substitution",
  error: null,
};

function fpTargetEntity(target: TargetSnapshot) {
  const claimed = target.claimedModel || target.model;
  const family = claimed.toLowerCase().includes("gpt")
    ? { family: "openai", family_name: "OpenAI" }
    : claimed.toLowerCase().includes("claude")
      ? { family: "anthropic", family_name: "Anthropic" }
      : { family: "custom", family_name: "Custom" };
  const display = claimed === "gpt-4o" ? "GPT-4o"
    : claimed === "claude-sonnet-4-5" ? "Claude Sonnet 4.5"
      : claimed;
  return { model: claimed, display_name: display, ...family };
}

export function fingerprintRecordForVerdict(
  code: VerdictCode,
  target: TargetSnapshot,
  options: DetectionRecord["options"],
  trigger: "manual" | "scheduled",
): DetectionRecord {
  const base: DetectionRecord = JSON.parse(JSON.stringify(fingerprintCrossRecord));
  const id = `rec-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const claimed = fpTargetEntity(target);
  const created = new Date().toISOString();
  const topFor = (entry: ReturnType<typeof fpTargetEntity>, score: number, probability: number) => ({
    ...entry,
    score,
    probability,
  });
  let verdict = base.verdict!;
  let analysis = base.analysis!;
  if (code === "match") {
    const top = topFor(claimed, 0.97, 0.952);
    analysis = {
      ...analysis,
      decision: "scored",
      prediction: claimed.model,
      prediction_name: claimed.display_name,
      family_prediction: claimed.family,
      family_prediction_name: claimed.family_name,
      probability: 0.952,
      probability_status: "reference_calibrated",
      top: [top, ...fpCrossTop.filter(entry => entry.model !== claimed.model)].slice(0, 10),
    };
    verdict = {
      code,
      reason: "top_matches_claimed",
      claimed: claimed.model,
      claimedEntry: claimed,
      top: { ...top },
      responseModels: [claimed.model],
      responseModelMismatch: false,
    };
  } else if (code === "same_family_downgrade") {
    const other = claimed.family === "anthropic"
      ? { model: "claude-haiku-4-5", display_name: "Claude Haiku 4.5", family: "anthropic", family_name: "Anthropic" }
      : { model: "gpt-4o-mini", display_name: "GPT-4o mini", family: claimed.family, family_name: claimed.family_name };
    const top = topFor(other, 0.74, 0.73);
    analysis = {
      ...analysis,
      decision: "scored",
      prediction: other.model,
      prediction_name: other.display_name,
      family_prediction: other.family,
      family_prediction_name: other.family_name,
      probability: 0.73,
      probability_status: "reference_calibrated",
      top: [top, ...fpCrossTop.filter(entry => entry.model !== other.model)].slice(0, 10),
    };
    verdict = {
      code,
      reason: "same_family_other_model",
      claimed: claimed.model,
      claimedEntry: claimed,
      top: { ...top },
      responseModels: [claimed.model],
      responseModelMismatch: false,
    };
  } else if (code === "out_of_bank") {
    const top = topFor({ model: "gpt-4o", display_name: "GPT-4o", family: "openai", family_name: "OpenAI" }, 0.66, 0.6);
    analysis = {
      ...analysis,
      decision: "scored",
      prediction: "gpt-4o",
      prediction_name: "GPT-4o",
      family_prediction: "openai",
      family_prediction_name: "OpenAI",
      probability: 0.6,
      probability_status: "reference_calibrated",
      top: fpCrossTop,
    };
    verdict = {
      code,
      reason: "claimed_not_in_bank",
      claimed: claimed.model,
      claimedEntry: null,
      top: { ...top },
      responseModels: [],
      responseModelMismatch: false,
    };
  } else if (code === "insufficient_evidence") {
    const top = topFor(claimed, 0.5, 0.34);
    analysis = {
      ...analysis,
      decision: "scored",
      prediction: claimed.model,
      prediction_name: claimed.display_name,
      family_prediction: claimed.family,
      family_prediction_name: claimed.family_name,
      probability: null,
      probability_status: "unavailable",
      top: fpCrossTop.map(entry => ({ ...entry, probability: entry.model === claimed.model ? 0.34 : entry.probability })),
    };
    verdict = {
      code,
      reason: "uncalibrated",
      claimed: claimed.model,
      claimedEntry: claimed,
      top: { model: top.model, display_name: top.display_name, family: top.family, family_name: top.family_name, probability: null },
      responseModels: [],
      responseModelMismatch: false,
    };
  } else if (code === "not_model") {
    analysis = {
      ...analysis,
      decision: "not_model",
      prediction: "",
      prediction_name: "",
      family_prediction: "",
      family_prediction_name: "",
      probability: null,
      probability_status: "unavailable",
      sequence: { autocorrelation: 0.91, small_step_share: 0.08, model_like: false },
      top: [],
    };
    verdict = {
      code,
      reason: "non_model_sequence",
      claimed: claimed.model,
      claimedEntry: claimed,
      top: null,
      responseModels: [],
      responseModelMismatch: false,
    };
  } else {
    verdict = { ...base.verdict!, code: "cross_family_substitution", reason: "cross_family", claimed: claimed.model };
    analysis = { ...base.analysis!, probability: 0.914 };
  }
  return {
    ...base,
    id,
    trigger,
    createdAt: created,
    finishedAt: created,
    target: { ...target },
    options: { ...options },
    status: "completed",
    error: null,
    samples: code === "not_model"
      ? base.samples.map(sample => ({ ...sample, parsed: [], count: 0, raw_text: fixtureText("抱歉，我无法完成该请求。", "Sorry, I can't complete that request.") }))
      : base.samples,
    analysis,
    verdict,
    comparison: null,
    alert: { raised: false, notification: null },
  };
}
