import { useRpc, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import {
  ackFingerprintAlertsRpc,
  cancelFingerprintRunRpc,
  getFingerprintHistoryRpc,
  refreshFingerprintBankRpc,
  startFingerprintRunRpc,
} from "../shared/fingerprint-rpc";
import type { BankStatus, DetectionRecord } from "../shared/fingerprint-schema";
import { Button } from "./agent-detail";
import { FingerprintHistory } from "./fingerprint-history";
import { FingerprintRunPane, type RunSubmission } from "./fingerprint-run";
import { FingerprintSettings } from "./fingerprint-settings";
import {
  buildRunTargetInput,
  externalSelection,
  FingerprintTargets,
  resolveSelection,
  selectionFromRun,
  selectionIdentity,
  selectionMatchesTarget,
  type ExternalDraft,
  type TargetSelection,
} from "./fingerprint-targets";
import { messages, type Translate } from "./translations";
import {
  errorMessage,
  runPhaseLabel,
  useFingerprintAlerts,
  useFingerprintStatus,
  useFingerprintTargets,
} from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];
type Tab = "run" | "history" | "settings";

function BankPill({ theme, bank, onPressSettings, t }: {
  theme: Theme;
  bank: BankStatus | null;
  onPressSettings(): void;
  t: Translate;
}) {
  const { colors, fontSize } = theme;
  const state = bank?.state ?? "loading";
  const label = state === "ready" ? t("fingerprint.bank.ready")
    : state === "loading" ? t("fingerprint.bank.loading")
      : state === "unloaded" ? t("fingerprint.bank.unloaded")
        : t("fingerprint.bank.unavailable");
  const color = state === "ready" ? colors.statusSuccess
    : state === "error" ? colors.statusDanger : colors.foregroundMuted;
  const content = (
    <View style={{
      flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 4,
      borderRadius: 12, backgroundColor: colors.surface2,
    }}>
      <Icon
        name={state === "ready" ? "CircleCheck" : state === "error" ? "CircleAlert" : "CircleQuestionMark"}
        size={14}
        color={color}
      />
      <Text testID="fingerprint-bank-pill" style={{ color, fontSize: fontSize?.sm ?? 12, fontWeight: "600" }}>
        {label}
      </Text>
    </View>
  );
  if (state === "error") {
    return (
      <Button
        theme={theme}
        accessibilityRole="button"
        accessibilityLabel={t("fingerprint.bank.unavailableAria")}
        onPress={onPressSettings}
        style={{ borderRadius: 12 }}
      >
        {content}
      </Button>
    );
  }
  return content;
}

function PhasePill({ theme, label }: { theme: Theme; label: string }) {
  const { colors, fontSize } = theme;
  return (
    <View style={{
      paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12, backgroundColor: colors.surface2,
    }}>
      <Text style={{ color: colors.accent, fontSize: fontSize?.sm ?? 12, fontWeight: "600", fontVariant: ["tabular-nums"] }}>
        {label}
      </Text>
    </View>
  );
}

function FingerprintWorkbench(screen: PluginScreenProps) {
  const { theme, host, layout } = screen;
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const title = { color: colors.foreground, fontSize: fontSize?.lg ?? 16, fontWeight: "600" as const };
  const [narrow, setNarrow] = useState(false);
  const compact = layout.compact || narrow;
  const [tab, setTab] = useState<Tab>("run");
  const [selected, setSelected] = useState<TargetSelection | null>(null);
  const [externalDraft, setExternalDraft] = useState<ExternalDraft>({
    baseUrl: "",
    model: "",
    api: "auto",
    apiKey: "",
    claimedModel: "",
  });
  const [externalActive, setExternalActive] = useState(false);
  const [externalExpanded, setExternalExpanded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [bankRefreshError, setBankRefreshError] = useState<string | null>(null);
  const [ackError, setAckError] = useState<string | null>(null);
  const [record, setRecord] = useState<DetectionRecord | null>(null);
  const [recordLoading, setRecordLoading] = useState(false);
  const [recordError, setRecordError] = useState<Error | null>(null);
  const [recordAttempt, setRecordAttempt] = useState(0);

  const statusState = useFingerprintStatus();
  const alerts = useFingerprintAlerts();
  const targets = useFingerprintTargets();
  const ack = useRpc(ackFingerprintAlertsRpc);
  const startRun = useRpc(startFingerprintRunRpc);
  const cancelRun = useRpc(cancelFingerprintRunRpc);
  const refreshBank = useRpc(refreshFingerprintBankRpc);
  const getRecord = useRpc(getFingerprintHistoryRpc);
  const status = statusState.data ?? null;
  const activeRun = status?.active ?? null;
  const queuedRuns = status?.queued ?? [];
  const lastFinished = status?.lastFinished ?? null;
  const bank = status?.bank ?? null;

  const [ackAttempt, setAckAttempt] = useState(0);
  const acknowledgedUnread = useRef<number | null>(null);
  const handledAlertSeq = useRef(0);
  const latestAlert = useRef<{ seq: number; unread: number }>({ seq: 0, unread: 0 });
  const ackInFlight = useRef(false);
  useEffect(() => {
    const unread = alerts.data?.unread;
    const seq = alerts.seq;
    if (unread === undefined) return;
    latestAlert.current = { seq, unread };
    if (unread <= 0) return;
    if (seq <= handledAlertSeq.current) return;
    if (ackInFlight.current) return;
    ackInFlight.current = true;
    const startedSeq = seq;
    void ack({}).then(() => {
      ackInFlight.current = false;
      handledAlertSeq.current = Math.max(handledAlertSeq.current, startedSeq);
      acknowledgedUnread.current = Math.max(acknowledgedUnread.current ?? 0, unread);
      setAckError(null);
      const latest = latestAlert.current;
      if (latest.seq > handledAlertSeq.current && latest.unread > 0) {
        setAckAttempt(value => value + 1);
      }
    }, error => {
      ackInFlight.current = false;
      setAckError(errorMessage(error));
    });
  }, [alerts.data?.unread, alerts.seq, ack, ackAttempt]);

  const activeRunId = useRef<string | null>(null);
  const fetchedKey = useRef<string | null>(null);
  useEffect(() => {
    if (activeRun && (activeRun.state === "running" || activeRun.state === "queued")) {
      if (activeRunId.current !== activeRun.runId) {
        activeRunId.current = activeRun.runId;
        fetchedKey.current = null;
        setRecord(null);
        setRecordError(null);
        setRecordLoading(false);
        setRunError(null);
      }
    }
  }, [activeRun?.runId, activeRun?.state]);

  const explicitSelection = externalActive
    ? externalSelection(externalDraft)
    : resolveSelection(selected, targets.data);
  const explicitIdentity = selectionIdentity(explicitSelection);
  useEffect(() => {
    fetchedKey.current = null;
    setRecord(null);
    setRecordError(null);
    setRecordLoading(false);
  }, [explicitIdentity]);

  const recordId = lastFinished?.recordId ?? null;
  const lastFinishedMatchesExplicit =
    !explicitSelection || (lastFinished !== null && selectionMatchesTarget(explicitSelection, lastFinished.target));
  useEffect(() => {
    if (activeRun && (activeRun.state === "running" || activeRun.state === "queued")) return;
    if (!recordId || !lastFinishedMatchesExplicit) return;
    const key = `${recordId}:${recordAttempt}`;
    if (fetchedKey.current === key) return;
    fetchedKey.current = key;
    let cancelled = false;
    setRecordLoading(true);
    setRecordError(null);
    void getRecord({ id: recordId }).then(result => {
      if (cancelled) return;
      setRecordLoading(false);
      if (result) setRecord(result);
      else setRecordError(new Error(t("fingerprint.errors.recordMissing")));
    }, error => {
      if (cancelled) return;
      setRecordLoading(false);
      setRecordError(error instanceof Error ? error : new Error(String(error)));
    });
    return () => { cancelled = true; };
  }, [
    activeRun?.runId,
    activeRun?.state,
    recordId,
    recordAttempt,
    getRecord,
    explicitIdentity,
    lastFinishedMatchesExplicit,
  ]);

  const runSelection = useMemo(
    () => selectionFromRun(activeRun, targets.data) ?? selectionFromRun(lastFinished, targets.data),
    [activeRun, lastFinished, targets.data],
  );
  const effectiveSelection = explicitSelection ?? runSelection;
  const effectiveKey = effectiveSelection && effectiveSelection.kind !== "external" ? effectiveSelection.key : null;

  function handleSelect(selection: TargetSelection) {
    setSelected(selection);
    setExternalActive(false);
    setRunError(null);
  }

  function handleExternalChange(patch: Partial<ExternalDraft>) {
    setExternalDraft(previous => ({ ...previous, ...patch }));
    setExternalActive(true);
    setRunError(null);
  }

  async function handleStart(submission: RunSubmission) {
    if (!effectiveSelection || starting) return;
    const built = buildRunTargetInput(
      effectiveSelection,
      effectiveSelection.kind === "external" ? undefined : submission.claimedModel,
      t,
    );
    if ("error" in built) {
      setRunError(built.error);
      return;
    }
    setStarting(true);
    setRunError(null);
    try {
      await startRun({ target: built.input, options: submission.options });
      if (effectiveSelection.kind === "external") {
        setExternalDraft(previous => ({ ...previous, apiKey: "" }));
      }
    } catch (error) {
      setRunError(errorMessage(error));
    } finally {
      setStarting(false);
    }
  }

  async function handleCancel(runId: string) {
    setRunError(null);
    try {
      const result = await cancelRun({ runId });
      if (!result.ok) setRunError(t("fingerprint.errors.cancelRunFailed"));
    } catch (error) {
      setRunError(errorMessage(error));
    }
  }

  async function handleRefreshBank() {
    setBankRefreshError(null);
    try {
      await refreshBank({});
    } catch (error) {
      setBankRefreshError(errorMessage(error));
    }
  }

  const phaseText = runPhaseLabel(activeRun, queuedRuns.length, t);
  const connectionErrors: string[] = [];
  if (statusState.error) connectionErrors.push(t("fingerprint.errors.statusDisconnected", { error: errorMessage(statusState.error) }));
  if (alerts.error) connectionErrors.push(t("fingerprint.errors.alertsDisconnected", { error: errorMessage(alerts.error) }));
  if (ackError) connectionErrors.push(t("fingerprint.errors.ackFailed", { error: ackError }));
  const statusError = connectionErrors.length > 0 ? connectionErrors.join(t("fingerprint.errors.separator")) : null;
  const minHeight = compact ? 44 : 36;
  const tabItems: { id: Tab; label: string }[] = [
    { id: "run", label: t("fingerprint.tabs.check") },
    { id: "history", label: t("fingerprint.tabs.history") },
    { id: "settings", label: t("fingerprint.tabs.settings") },
  ];
  const tabBar = (
    <View style={{
      flexDirection: "row",
      gap: 4,
      padding: 4,
      borderRadius: 8,
      backgroundColor: colors.surface2,
      ...(compact ? { width: "100%" as const } : { alignSelf: "flex-end" as const }),
    }}>
      {tabItems.map(item => {
        const active = tab === item.id;
        return (
          <Button
            key={item.id}
            theme={theme}
            testID={`fingerprint-tab-${item.id}`}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: active }}
            onPress={() => setTab(item.id)}
            style={{
              flex: compact ? 1 : undefined,
              minHeight: compact ? 36 : 28,
              paddingHorizontal: 14,
              justifyContent: "center",
              alignItems: "center",
              borderRadius: 6,
              backgroundColor: active ? colors.surface1 : colors.surface2,
              borderWidth: active ? 1 : 0,
              borderColor: colors.border,
            }}
          >
            <Text style={{
              color: active ? colors.foreground : colors.foregroundMuted,
              fontSize: base,
              fontWeight: active ? "600" : "400",
            }}>
              {item.label}
            </Text>
          </Button>
        );
      })}
    </View>
  );
  const header = compact ? (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text accessibilityRole="header" style={title}>{t("fingerprint.title")}</Text>
        <BankPill theme={theme} bank={bank} onPressSettings={() => setTab("settings")} t={t} />
        {phaseText ? <PhasePill theme={theme} label={phaseText} /> : null}
      </View>
      {tabBar}
    </View>
  ) : (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <Text accessibilityRole="header" style={title}>{t("fingerprint.title")}</Text>
        <BankPill theme={theme} bank={bank} onPressSettings={() => setTab("settings")} t={t} />
        {phaseText ? <PhasePill theme={theme} label={phaseText} /> : null}
      </View>
      {tabBar}
    </View>
  );

  const targetsPanel = (
    <FingerprintTargets
      theme={theme}
      compact={compact}
      hostId={host.id}
      targets={targets}
      selectionKey={effectiveKey}
      selection={effectiveSelection}
      onSelect={handleSelect}
      external={{ draft: externalDraft, active: externalActive, expanded: externalExpanded }}
      onExternalToggle={() => setExternalExpanded(value => !value)}
      onExternalChange={handleExternalChange}
    />
  );
  const runPane = (
    <FingerprintRunPane
      theme={theme}
      compact={compact}
      selection={effectiveSelection}
      bank={bank}
      activeRun={activeRun}
      queuedCount={queuedRuns.length}
      lastFinished={lastFinished}
      record={record}
      recordLoading={recordLoading}
      recordError={recordError}
      onRetryRecord={() => setRecordAttempt(value => value + 1)}
      runError={runError}
      starting={starting}
      bankRefreshError={bankRefreshError}
      onStart={submission => { void handleStart(submission); }}
      onCancel={runId => { void handleCancel(runId); }}
      onUpdateExternal={handleExternalChange}
      onGoSettings={() => setTab("settings")}
      onRefreshBank={() => { void handleRefreshBank(); }}
    />
  );

  return (
    <View
      testID="fingerprint-screen"
      onLayout={event => setNarrow(event.nativeEvent.layout.width < 880)}
      style={{
        flex: 1,
        minHeight: 0,
        backgroundColor: colors.surface0,
        padding: compact ? 12 : 24,
        gap: compact ? 12 : 16,
      }}
    >
      {statusError ? (
        <View
          accessibilityRole="alert"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            padding: 8,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: colors.statusDanger,
            backgroundColor: colors.surface1,
          }}
        >
          <Text accessibilityRole="alert" style={{ flex: 1, minWidth: 160, color: colors.statusDanger, fontSize: small }}>
            {statusError}
          </Text>
          <Button
            theme={theme}
            testID="fingerprint-status-retry"
            accessibilityRole="button"
            accessibilityLabel={t("common.retry")}
            onPress={() => {
              setAckError(null);
              statusState.retry();
              alerts.retry();
              setAckAttempt(value => value + 1);
            }}
            style={{
              minHeight,
              paddingHorizontal: 12,
              justifyContent: "center",
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.statusDanger,
              backgroundColor: colors.surface2,
            }}
          >
            <Text style={{ color: colors.statusDanger, fontSize: base }}>{t("common.retry")}</Text>
          </Button>
        </View>
      ) : null}
      {header}
      {tab === "run" ? (
        compact ? (
          <ScrollView
            style={{ flex: 1, minHeight: 0 }}
            contentContainerStyle={{ paddingBottom: 24 }}
            keyboardShouldPersistTaps="handled"
          >
            <View style={{ gap: 12 }}>
              {targetsPanel}
              {runPane}
            </View>
          </ScrollView>
        ) : (
          <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: 16 }}>
            <ScrollView
              style={{
                flex: 1,
                minWidth: 320,
                maxWidth: 380,
                minHeight: 0,
                backgroundColor: colors.surface1,
                borderColor: colors.border,
                borderWidth: 1,
                borderRadius: 12,
              }}
              contentContainerStyle={{ padding: 12 }}
              keyboardShouldPersistTaps="handled"
            >
              {targetsPanel}
            </ScrollView>
            <ScrollView
              style={{ flex: 2, minWidth: 0, minHeight: 0 }}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
            >
              {runPane}
            </ScrollView>
          </View>
        )
      ) : null}
      {tab === "history" ? <FingerprintHistory theme={theme} compact={compact} /> : null}
      {tab === "settings" ? (
        <FingerprintSettings theme={theme} compact={compact} status={status} targets={targets.data} />
      ) : null}
    </View>
  );
}

export function FingerprintScreen(props: PluginScreenProps) {
  return <FingerprintWorkbench key={props.host.id} {...props} />;
}
