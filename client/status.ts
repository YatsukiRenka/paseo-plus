import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ownMark } from "../shared/filter";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, StatusMark, TeamFilter } from "../shared/types";
import { DEFAULT_LOCALE, isZhLocale, resources } from "./translations-data.ts";

export const defaultFilter: TeamFilter = { query: "", status: "all", showBackground: false };
export const chips = ["all", "running", "waiting", "attention", "idle", "error", "closed"] as const;
export const labels = resources["zh-CN"].status.labels;

function pack(locale: string) {
  return isZhLocale(locale) ? resources["zh-CN"].status : resources.en.status;
}

export function statusLabels(locale = DEFAULT_LOCALE) {
  return pack(locale).labels;
}

function fill(template: string, values: Record<string, string | number>) {
  return template.replace(/{{-?\s*([^},\s]+)[^}]*}}/g, (_, name: string) => String(values[name]));
}

type Colors = PluginScreenProps["theme"]["colors"];

export function markStatus(mark: StatusMark, colors: Colors, locale = DEFAULT_LOCALE): {
  mark: StatusMark; text: string; color: string;
} {
  const status = pack(locale);
  const text: string = mark === "permission" ? status.permission
    : mark === "attention" ? status.attentionReview : status.labels[mark];
  const tones = {
    running: "#3082e8", initializing: "#3082e8", attention: "#119653",
    permission: colors.statusWarning, error: colors.statusDanger,
    idle: colors.foregroundMuted, closed: colors.foregroundMuted, waiting: colors.foregroundMuted,
  };
  return { mark, text, color: tones[mark] };
}

export function agentStatus(agent: PluginAgentSnapshot, colors: Colors, locale = DEFAULT_LOCALE) {
  return markStatus(ownMark(agent), colors, locale);
}

export function workspaceStatus({ indicator }: PluginWorkspaceSnapshot, colors: Colors, locale = DEFAULT_LOCALE) {
  const marks = { running: "running", failed: "error", needs_input: "permission",
    attention: "attention", waiting: "waiting", done: "idle" } as const;
  return { ...markStatus(marks[indicator], colors, locale), text: pack(locale).indicators[indicator] };
}

export function hostStatusLabel(status: string | undefined, locale = DEFAULT_LOCALE) {
  const host = pack(locale).host;
  if (status === "online") return host.online;
  if (status === "connecting") return host.connecting;
  if (status === "offline") return host.offline;
  if (status === "error") return host.error;
  return "";
}

export function relativeTime(value: string, now: number, locale = DEFAULT_LOCALE) {
  const relative = pack(locale).relativeTime;
  const minutes = Math.floor((now - Date.parse(value)) / 60000);
  if (!Number.isFinite(minutes)) return "—";
  if (minutes < 1) return relative.justNow;
  if (minutes < 60) return fill(relative.minutes, { minutes });
  if (minutes < 1440) return fill(relative.hours, { hours: Math.floor(minutes / 60) });
  return fill(relative.days, { days: Math.floor(minutes / 1440) });
}
