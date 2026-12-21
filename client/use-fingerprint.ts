import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  listFingerprintHistoryRpc,
  listFingerprintTargetsRpc,
  watchFingerprintAlertsSubscription,
  watchFingerprintStatusSubscription,
} from "../shared/fingerprint-rpc";
import type {
  AlertNotification,
  AlertsEvent,
  ChallengeLanguage,
  DetectionRecord,
  HistorySummary,
  RunOptions,
  SampleState,
  StatusEvent,
  TargetSnapshot,
  TargetsResult,
  VerdictCode,
} from "../shared/fingerprint-schema";
import { VERDICT_LABELS } from "../shared/fingerprint-verdict";

export type FingerprintRunOptions = RunOptions;

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatPercent(probability: number | null | undefined): string {
  if (probability === null || probability === undefined || !Number.isFinite(probability)) return "—";
  return `${(probability * 100).toFixed(1)}%`;
}

export function formatScore(score: number | null | undefined): string {
  if (score === null || score === undefined || !Number.isFinite(score)) return "—";
  return score.toFixed(2);
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "—";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function relativeAgo(iso: string, now = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return "刚刚";
  if (minutes < 60) return `${minutes}分前`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}小时前`;
  return `${Math.floor(minutes / 1440)}天前`;
}

export const LANGUAGE_LABELS: Record<ChallengeLanguage, string> = {
  zh: "中文",
  en: "英文",
  ja: "日文",
  ko: "韩文",
  fr: "法文",
  unknown: "未知",
};

export function languageLabel(language: ChallengeLanguage): string {
  return LANGUAGE_LABELS[language] ?? "未知";
}

export const SAMPLE_STATE_LABELS: Record<SampleState, string> = {
  queued: "排队中",
  waiting: "等待响应",
  streaming: "接收中",
  complete: "已完成",
  truncated: "已截断",
  failed: "失败",
  cancelled: "已取消",
};

export function sampleStateLabel(state: SampleState): string {
  return SAMPLE_STATE_LABELS[state] ?? state;
}

export function targetKindLabel(kind: TargetSnapshot["kind"]): string {
  switch (kind) {
    case "paseo":
      return "Paseo 模型";
    case "profile":
      return "配置文件";
    case "preset":
      return "外部预设";
    case "external":
      return "一次性外部 API";
  }
}

export function triggerLabel(trigger: "manual" | "scheduled"): string {
  return trigger === "scheduled" ? "定时" : "手动";
}

const ALERT_LABELS: Record<AlertNotification, string> = {
  sent: "已发送",
  suppressed: "已抑制",
  deduplicated: "已去重",
  rate_limited: "已限流",
  muted: "已静音",
  failed: "发送失败",
};

export function alertNotificationLabel(alert: DetectionRecord["alert"]): string {
  if (!alert.raised) return "无";
  return alert.notification ? ALERT_LABELS[alert.notification] : "无";
}

export function verdictLabel(code: VerdictCode | null | undefined): string {
  return code ? VERDICT_LABELS[code] : "—";
}

export function runPhaseLabel(run: StatusEvent["active"], queuedCount: number): string | null {
  if (!run) return queuedCount > 0 ? `排队 ${queuedCount}` : null;
  let label: string;
  if (run.state === "queued") label = "排队中";
  else if (run.phase === "resolving") label = "解析目标中…";
  else if (run.phase === "bank") label = "加载参考库…";
  else if (run.phase === "probing") label = "探测接口协议…";
  else if (run.phase === "sampling") {
    const done = run.samples.filter(sample =>
      sample.state === "streaming" || sample.state === "complete" || sample.state === "truncated" ||
      sample.state === "failed" || sample.state === "cancelled").length;
    const total = run.options.count || run.samples.length || 1;
    label = `采样中 ${Math.min(done, total)}/${total}`;
  } else if (run.phase === "scoring") label = "计算指纹中…";
  else label = "采样中";
  if (queuedCount > 0) label += ` · 排队 ${queuedCount}`;
  return label;
}

type SnapshotState<T> = { data?: T; error: Error | null };

export function useFingerprintStatus() {
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<SnapshotState<StatusEvent>>({ error: null });
  const input = { retry: attempt } as unknown as Record<string, never>;
  const subscription = useSubscription(watchFingerprintStatusSubscription, input, (event) => {
    setSnapshot({ data: event, error: null });
  });
  const retry = useCallback(() => {
    setSnapshot(previous => ({ ...previous, error: null }));
    setAttempt(value => value + 1);
  }, []);
  const subscriptionError = subscription.status === "error"
    ? subscription.error
    : subscription.status === "closed" ? new Error("状态订阅已关闭") : null;
  return { data: snapshot.data, error: subscriptionError ?? snapshot.error, retry };
}

export function useFingerprintAlerts() {
  const [attempt, setAttempt] = useState(0);
  const [snapshot, setSnapshot] = useState<{
    data?: AlertsEvent;
    error: Error | null;
    seq: number;
  }>({ error: null, seq: 0 });
  const input = { retry: attempt } as unknown as Record<string, never>;
  const subscription = useSubscription(watchFingerprintAlertsSubscription, input, (event) => {
    setSnapshot(previous => ({ data: event, error: null, seq: previous.seq + 1 }));
  });
  const retry = useCallback(() => {
    setSnapshot(previous => ({ ...previous, error: null }));
    setAttempt(value => value + 1);
  }, []);
  const subscriptionError = subscription.status === "error"
    ? subscription.error
    : subscription.status === "closed" ? new Error("提醒订阅已关闭") : null;
  return { data: snapshot.data, error: subscriptionError ?? snapshot.error, retry, seq: snapshot.seq };
}

export function useFingerprintTargets() {
  const list = useRpc(listFingerprintTargetsRpc);
  const request = useRef(0);
  const [state, setState] = useState<{ data?: TargetsResult; loading: boolean; error: Error | null }>({
    loading: true,
    error: null,
  });
  const load = useCallback((refresh: boolean) => {
    const current = ++request.current;
    setState(previous => ({ data: previous.data, loading: true, error: null }));
    void list(refresh ? { refresh: true } : {}).then(result => {
      if (current !== request.current) return;
      setState({ data: result, loading: false, error: null });
    }, error => {
      if (current !== request.current) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      setState(previous => ({ data: previous.data, loading: false, error: failure }));
    });
  }, [list]);
  useEffect(() => {
    load(false);
  }, [load]);
  const reload = useCallback(() => load(false), [load]);
  const refresh = useCallback(() => load(true), [load]);
  const retry = reload;
  return {
    data: state.data,
    loading: state.loading,
    error: state.error,
    reload,
    refresh,
    retry,
  };
}

export function useFingerprintHistory() {
  const list = useRpc(listFingerprintHistoryRpc);
  const request = useRef(0);
  const [state, setState] = useState<{
    records?: HistorySummary[];
    warning: string | null;
    loading: boolean;
    error: Error | null;
  }>({ warning: null, loading: true, error: null });
  const load = useCallback(async (): Promise<void> => {
    const current = ++request.current;
    setState(previous => ({ ...previous, loading: true, error: null }));
    try {
      const result = await list({});
      if (current !== request.current) return;
      setState({ records: result.records, warning: result.warning, loading: false, error: null });
    } catch (error) {
      if (current !== request.current) return;
      const failure = error instanceof Error ? error : new Error(String(error));
      setState(previous => ({ ...previous, loading: false, error: failure }));
    }
  }, [list]);
  useEffect(() => {
    load();
  }, [load]);
  return {
    records: state.records ?? [],
    loaded: state.records !== undefined,
    warning: state.warning,
    loading: state.loading,
    error: state.error,
    retry: load,
    reload: load,
  };
}
