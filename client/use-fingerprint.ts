import { useRpc, useSubscription, useTranslation } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  listFingerprintHistoryRpc,
  listFingerprintTargetsRpc,
  watchFingerprintAlertsSubscription,
  watchFingerprintStatusSubscription,
} from "../shared/fingerprint-rpc";
import type {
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
import { messages, type Translate } from "./translations";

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

export function relativeAgo(iso: string, t: Translate, now = Date.now()): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "—";
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return t("fingerprint.relativeTime.justNow");
  if (minutes < 60) return t("fingerprint.relativeTime.minutes", { minutes });
  if (minutes < 1440) return t("fingerprint.relativeTime.hours", { hours: Math.floor(minutes / 60) });
  return t("fingerprint.relativeTime.days", { days: Math.floor(minutes / 1440) });
}

export function languageLabel(language: ChallengeLanguage, t: Translate): string {
  switch (language) {
    case "zh": return t("fingerprint.languages.zh");
    case "en": return t("fingerprint.languages.en");
    case "ja": return t("fingerprint.languages.ja");
    case "ko": return t("fingerprint.languages.ko");
    case "fr": return t("fingerprint.languages.fr");
    default: return t("fingerprint.languages.unknown");
  }
}

export function sampleStateLabel(state: SampleState, t: Translate): string {
  switch (state) {
    case "queued": return t("fingerprint.sampleStates.queued");
    case "waiting": return t("fingerprint.sampleStates.waiting");
    case "streaming": return t("fingerprint.sampleStates.streaming");
    case "complete": return t("fingerprint.sampleStates.complete");
    case "truncated": return t("fingerprint.sampleStates.truncated");
    case "failed": return t("fingerprint.sampleStates.failed");
    case "cancelled": return t("fingerprint.sampleStates.cancelled");
  }
}

export function targetKindLabel(kind: TargetSnapshot["kind"], t: Translate): string {
  switch (kind) {
    case "paseo":
      return t("fingerprint.targetKinds.paseo");
    case "profile":
      return t("fingerprint.targetKinds.profile");
    case "preset":
      return t("fingerprint.targetKinds.preset");
    case "external":
      return t("fingerprint.targetKinds.external");
  }
}

export function triggerLabel(trigger: "manual" | "scheduled", t: Translate): string {
  return trigger === "scheduled" ? t("fingerprint.triggers.scheduled") : t("fingerprint.triggers.manual");
}

export function alertNotificationLabel(alert: DetectionRecord["alert"], t: Translate): string {
  if (!alert.raised || !alert.notification) return t("fingerprint.alerts.none");
  switch (alert.notification) {
    case "sent": return t("fingerprint.alerts.sent");
    case "suppressed": return t("fingerprint.alerts.suppressed");
    case "deduplicated": return t("fingerprint.alerts.deduplicated");
    case "rate_limited": return t("fingerprint.alerts.rate_limited");
    case "muted": return t("fingerprint.alerts.muted");
    case "failed": return t("fingerprint.alerts.failed");
  }
}

export function verdictLabel(code: VerdictCode | null | undefined, t: Translate): string {
  if (!code) return "—";
  switch (code) {
    case "match": return t("fingerprint.verdicts.match");
    case "same_family_downgrade": return t("fingerprint.verdicts.same_family_downgrade");
    case "cross_family_substitution": return t("fingerprint.verdicts.cross_family_substitution");
    case "out_of_bank": return t("fingerprint.verdicts.out_of_bank");
    case "insufficient_evidence": return t("fingerprint.verdicts.insufficient_evidence");
    case "not_model": return t("fingerprint.verdicts.not_model");
  }
}

export function runPhaseLabel(run: StatusEvent["active"], queuedCount: number, t: Translate): string | null {
  if (!run) return queuedCount > 0 ? t("fingerprint.phases.queuedCount", { count: queuedCount }) : null;
  let label: string;
  if (run.state === "queued") label = t("fingerprint.phases.queued");
  else if (run.phase === "resolving") label = t("fingerprint.phases.resolving");
  else if (run.phase === "bank") label = t("fingerprint.phases.bank");
  else if (run.phase === "probing") label = t("fingerprint.phases.probing");
  else if (run.phase === "sampling") {
    const done = run.samples.filter(sample =>
      sample.state === "streaming" || sample.state === "complete" || sample.state === "truncated" ||
      sample.state === "failed" || sample.state === "cancelled").length;
    const total = run.options.count || run.samples.length || 1;
    label = t("fingerprint.phases.samplingProgress", { done: Math.min(done, total), total });
  } else if (run.phase === "scoring") label = t("fingerprint.phases.scoring");
  else label = t("fingerprint.phases.sampling");
  if (queuedCount > 0) label += t("fingerprint.phases.queuedSuffix", { count: queuedCount });
  return label;
}

type SnapshotState<T> = { data?: T; error: Error | null };

export function useFingerprintStatus() {
  const { t } = useTranslation(messages);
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
    : subscription.status === "closed" ? new Error(t("fingerprint.errors.statusClosed")) : null;
  return { data: snapshot.data, error: subscriptionError ?? snapshot.error, retry };
}

export function useFingerprintAlerts() {
  const { t } = useTranslation(messages);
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
    : subscription.status === "closed" ? new Error(t("fingerprint.errors.alertsClosed")) : null;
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
