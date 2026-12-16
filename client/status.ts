import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { statusKey } from "../shared/filter";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter } from "../shared/types";

export const defaultFilter: TeamFilter = { query: "", status: "all", showBackground: false };
export const chips = ["all", "running", "attention", "idle", "error", "closed"] as const;
export const labels = {
  all: "全部", running: "运行中", attention: "待处理", idle: "空闲", error: "出错", closed: "已关闭", initializing: "启动中",
};

const indicators = {
  needs_input: "待输入", failed: "出错", running: "运行中", waiting: "等待中", attention: "待处理", done: "已完成",
};

type Colors = PluginScreenProps["theme"]["colors"];

export function agentStatus(agent: PluginAgentSnapshot, colors: Colors) {
  const key = statusKey(agent);
  if (key === "attention") {
    return { text: agent.attentionReason === "permission" ? "待授权" : "待查看", color: colors.statusWarning };
  }
  const color = key === "running" ? colors.statusSuccess : key === "error" ? colors.statusDanger : colors.foregroundMuted;
  return { text: labels[key], color };
}

export function workspaceStatus({ indicator }: PluginWorkspaceSnapshot, colors: Colors) {
  const tones = {
    running: colors.statusSuccess, failed: colors.statusDanger, needs_input: colors.statusWarning,
    attention: colors.statusWarning, waiting: colors.foregroundMuted, done: colors.foregroundMuted,
  };
  return { text: indicators[indicator], color: tones[indicator] };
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
