import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ownMark } from "../shared/filter";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusMark, TeamFilter } from "../shared/types";

export const defaultFilter: TeamFilter = { query: "", status: "all", showBackground: false };
export const chips = ["all", "running", "waiting", "attention", "idle", "error", "closed"] as const;
export const labels = {
  all: "全部", running: "运行中", waiting: "等待中", attention: "待处理", idle: "空闲", error: "出错", closed: "已关闭", initializing: "启动中",
};

const indicators = {
  needs_input: "待输入", failed: "出错", running: "运行中", waiting: "等待中", attention: "待处理", done: "已完成",
};

type Colors = PluginScreenProps["theme"]["colors"];

export function markStatus(mark: StatusMark, colors: Colors) {
  const text = mark === "permission" ? "待授权" : mark === "attention" ? "待查看" : labels[mark];
  const tones = {
    running: "#3082e8", initializing: "#3082e8", attention: "#119653",
    permission: colors.statusWarning, error: colors.statusDanger,
    idle: colors.foregroundMuted, closed: colors.foregroundMuted, waiting: colors.foregroundMuted,
  };
  return { mark, text, color: tones[mark] };
}

export function agentStatus(agent: PluginAgentSnapshot, colors: Colors) {
  return markStatus(ownMark(agent), colors);
}

export function workspaceStatus({ indicator }: PluginWorkspaceSnapshot, colors: Colors) {
  const marks = { running: "running", failed: "error", needs_input: "permission",
    attention: "attention", waiting: "waiting", done: "idle" } as const;
  return { ...markStatus(marks[indicator], colors), text: indicators[indicator] };
}

export function hostStatusLabel(status: string | undefined) {
  if (status === "online") return "在线";
  if (status === "connecting") return "连接中";
  if (status === "offline") return "离线";
  if (status === "error") return "连接出错";
  return "";
}

export function relativeTime(value: string, now: number) {
  const minutes = Math.floor((now - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return "—";
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return minutes + "分";
  if (minutes < 1440) return Math.floor(minutes / 60) + "小时";
  return Math.floor(minutes / 1440) + "天";
}
