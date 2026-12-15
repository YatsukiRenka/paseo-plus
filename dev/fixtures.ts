import type { PluginAgentSnapshot, PluginTheme, PluginWorkspaceSnapshot } from "@getpaseo/plugin";

export const host = { id: "preview", label: "演示主机" };
const params = new URLSearchParams(location.search);
export const scenario = params.get("case");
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
const guide = workspace("guide", "指南", "docs", "guide", "done");
export const workspaces = scenario === "host-empty" ? [] : [main, map, guide];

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
export const agents = scenario === "host-empty" ? [] : [
  agent("layout", "布局设计", main, "running", 2, profiles[0]),
  agent("audit", "图例审查", map, "idle", 4, profiles[1], "permission", "layout"),
  agent("colors", "配色校验", main, "idle", 7),
  agent("tiles", "瓦片加载", map, "running", 3, profiles[0]),
  agent("labels", "标注检查", map, "idle", 11, profiles[1], "finished"),
  agent("export", "导出预览", main, "error", 14),
  agent("docs", "使用说明", guide, "idle", 28, profiles[2]),
  agent("archive", "归档校对", guide, "closed", 86, profiles[2]),
  agent("helper", "后台索引", main, "running", 1),
];
