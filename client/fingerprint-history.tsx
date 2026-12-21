import { useRpc, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { DetectionRecord, HistorySummary, VerdictCode } from "../shared/fingerprint-schema";
import {
  deleteFingerprintHistoryRpc,
  exportFingerprintHistoryRpc,
  getFingerprintHistoryRpc,
} from "../shared/fingerprint-rpc";
import { Button } from "./agent-detail";
import { FingerprintResult } from "./fingerprint-result";
import { messages, type Translate } from "./translations";
import {
  alertNotificationLabel,
  errorMessage,
  formatDate,
  formatDateTime,
  formatPercent,
  relativeAgo,
  targetKindLabel,
  triggerLabel,
  useFingerprintHistory,
  verdictLabel,
} from "./use-fingerprint";
import { downloadJson } from "./web";

type Theme = PluginScreenProps["theme"];

function historyVerdictColor(theme: Theme, summary: HistorySummary): string {
  if (summary.status === "failed") return theme.colors.statusDanger;
  if (!summary.verdict) return theme.colors.foregroundMuted;
  const tones: Record<VerdictCode, string> = {
    match: theme.colors.statusSuccess,
    same_family_downgrade: theme.colors.statusWarning,
    cross_family_substitution: theme.colors.statusDanger,
    out_of_bank: theme.colors.foregroundMuted,
    insufficient_evidence: theme.colors.foregroundMuted,
    not_model: theme.colors.statusDanger,
  };
  return tones[summary.verdict];
}

function historyVerdictTitle(summary: HistorySummary, t: Translate): string {
  if (summary.status === "failed") return t("fingerprint.history.failed");
  if (summary.verdict) return verdictLabel(summary.verdict, t);
  return t("fingerprint.history.completed");
}

function FilterDropdown({ theme, compact, options, value, onChange, t }: {
  theme: Theme;
  compact: boolean;
  options: { value: string; label: string }[];
  value: string;
  onChange(value: string): void;
  t: Translate;
}) {
  const { colors, fontSize } = theme;
  const [open, setOpen] = useState(false);
  const current = options.find(option => option.value === value)?.label ?? t("fingerprint.history.allTargets");
  const minHeight = compact ? 44 : 36;
  return (
    <View style={{ flex: compact ? undefined : 1, width: compact ? "100%" : undefined, minWidth: compact ? 0 : 220, gap: 4, alignItems: "stretch" }}>
      <Button
        theme={theme}
        testID="fingerprint-history-filter"
        accessibilityRole="button"
        accessibilityLabel={t("fingerprint.history.filterAria", { current })}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        onPress={() => setOpen(value => !value)}
        style={{
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight,
          paddingHorizontal: 12,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface1,
        }}
      >
        <Text style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize?.sm ?? 12 }}>
          {t("fingerprint.history.filterLabel", { current })}
        </Text>
        <Icon name={open ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
      </Button>
      {open ? (
        <View style={{
          backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 8,
          overflow: "hidden",
        }}>
          {options.map(option => {
            const active = option.value === value;
            return (
              <Button
                key={option.value}
                theme={theme}
                testID={`fingerprint-history-filter-${option.value}`}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => { onChange(option.value); setOpen(false); }}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 8, minHeight,
                  paddingHorizontal: 12, borderRadius: 0,
                  backgroundColor: active ? colors.surface2 : colors.surface1,
                }}
              >
                <Text style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>
                  {option.label}
                </Text>
                {active ? <Icon name="Check" size={14} color={colors.accent} /> : null}
              </Button>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

function ToolbarButton({ theme, label, icon, tone, testID, disabled, onPress, grow, minHeight }: {
  theme: Theme;
  label: string;
  icon: string;
  tone: "normal" | "danger";
  testID?: string;
  disabled?: boolean;
  onPress(): void;
  grow?: boolean;
  minHeight: number;
}) {
  const { colors, fontSize } = theme;
  const color = tone === "danger" ? colors.statusDanger : colors.foreground;
  const border = tone === "danger" ? colors.statusDanger : colors.border;
  return (
    <Button
      theme={theme}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: grow ? 1 : undefined,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        minHeight,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: border,
        backgroundColor: colors.surface1,
      }}
    >
      <Icon name={icon} size={16} color={color} />
      <Text style={{ color, fontSize: fontSize?.sm ?? 12 }}>{label}</Text>
    </Button>
  );
}

function HistoryRow({ theme, compact, summary, selected, onSelect, onDelete, t }: {
  theme: Theme;
  compact: boolean;
  summary: HistorySummary;
  selected: boolean;
  onSelect(): void;
  onDelete(): void;
  t: Translate;
}) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const titleColor = historyVerdictColor(theme, summary);
  const minHeight = compact ? 44 : 36;
  const ago = relativeAgo(summary.createdAt, t);
  const detailLine = summary.status === "failed"
    ? t("fingerprint.history.failedLine", { ago })
    : summary.predictionName
      ? summary.probability !== null
        ? t("fingerprint.history.matchLineWithProbability", { name: summary.predictionName, percent: formatPercent(summary.probability), ago })
        : t("fingerprint.history.matchLine", { name: summary.predictionName, ago })
      : ago;
  return (
    <View style={{
      flexDirection: "row", alignItems: "flex-start", gap: 4, borderBottomWidth: 1, borderColor: colors.border,
      backgroundColor: selected ? colors.surface2 : "transparent",
    }}>
      <Button
        theme={theme}
        testID={`fingerprint-history-item-${summary.id}`}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={onSelect}
        style={{
          flex: 1,
          minWidth: 0,
          minHeight,
          padding: 12,
          gap: 4,
          borderRadius: 0,
          backgroundColor: "transparent",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
          <Text style={{ color: titleColor, fontSize: base, fontWeight: "600" }}>{historyVerdictTitle(summary, t)}</Text>
          {summary.verdictChanged ? (
            <View style={{
              backgroundColor: selected ? colors.surface1 : colors.surface2,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 12,
              paddingHorizontal: 6,
              paddingVertical: 2,
            }}>
              <Text style={{ color: colors.statusWarning, fontSize: small, fontWeight: "600" }}>{t("fingerprint.history.verdictChanged")}</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ color: colors.foreground, fontSize: small }}>
          {`${summary.target.label} · ${triggerLabel(summary.trigger, t)}`}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: small, fontVariant: ["tabular-nums"] }}>
          {detailLine}
        </Text>
      </Button>
      <Button
        theme={theme}
        testID={`fingerprint-history-delete-${summary.id}`}
        accessibilityRole="button"
        accessibilityLabel={t("fingerprint.history.deleteRecordAria", { label: summary.target.label })}
        onPress={onDelete}
        style={{
          minWidth: compact ? 44 : 36, minHeight: compact ? 44 : 36,
          alignItems: "center", justifyContent: "center", borderRadius: 8,
        }}
      >
        <Icon name="Trash2" size={16} color={colors.statusDanger} />
      </Button>
    </View>
  );
}

function MetaBlock({ theme, record, t }: { theme: Theme; record: DetectionRecord; t: Translate }) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const style = { color: colors.foreground, fontSize: base };
  const effort = record.options.effort
    ? t("fingerprint.history.effortWithValue", { effort: record.options.effort })
    : t("fingerprint.history.defaultEffort");
  return (
    <View style={{ gap: 4 }}>
      <Text style={style}>{t("fingerprint.history.targetLine", { label: record.target.label, kind: targetKindLabel(record.target.kind, t) })}</Text>
      <Text style={style}>
        {t("fingerprint.history.timeLine", {
          time: formatDateTime(record.createdAt),
          trigger: triggerLabel(record.trigger, t),
          count: record.options.count,
          effort,
        })}
      </Text>
      <Text style={style}>
        {t("fingerprint.history.bankLine", {
          date: formatDate(record.bankBuiltAt),
          alert: alertNotificationLabel(record.alert, t),
        })}
      </Text>
    </View>
  );
}

export function FingerprintHistory({ theme, compact }: { theme: Theme; compact: boolean }) {
  const { t } = useTranslation(messages);
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const history = useFingerprintHistory();
  const getHistory = useRpc(getFingerprintHistoryRpc);
  const deleteHistory = useRpc(deleteFingerprintHistoryRpc);
  const exportHistory = useRpc(exportFingerprintHistoryRpc);
  const [filterKey, setFilterKey] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [detailState, setDetailState] = useState<{
    id?: string;
    record?: DetectionRecord | null;
    loading: boolean;
    error: Error | null;
  }>({ loading: false, error: null });
  const detailRequest = useRef(0);
  const [exportStatus, setExportStatus] = useState<{ text: string; tone: "normal" | "error" } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  const records = history.records;
  const filtered = filterKey === "all" ? records : records.filter(record => record.target.key === filterKey);
  const targetOptions = [{ value: "all", label: t("fingerprint.history.allTargets") }];
  const seen = new Set<string>();
  for (const record of records) {
    if (seen.has(record.target.key)) continue;
    seen.add(record.target.key);
    targetOptions.push({ value: record.target.key, label: record.target.label });
  }
  const effectiveDetailId = compact
    ? selectedId
    : selectedId && filtered.some(record => record.id === selectedId)
      ? selectedId
      : filtered[0]?.id ?? null;

  useEffect(() => {
    if (!effectiveDetailId) {
      setDetailState({ loading: false, error: null });
      return;
    }
    const current = ++detailRequest.current;
    setDetailState({ id: effectiveDetailId, loading: true, error: null });
    void getHistory({ id: effectiveDetailId }).then(record => {
      if (current !== detailRequest.current) return;
      setDetailState({ id: effectiveDetailId, record, loading: false, error: null });
    }, error => {
      if (current !== detailRequest.current) return;
      setDetailState({ id: effectiveDetailId, loading: false, error: error instanceof Error ? error : new Error(String(error)) });
    });
  }, [effectiveDetailId, detailAttempt, getHistory]);

  const hasRecords = history.loaded && records.length > 0;
  const loading = history.loading && !history.loaded;

  async function removeRecord(id: string) {
    setActionError(null);
    try {
      await deleteHistory({ ids: [id] });
      if (selectedId === id) setSelectedId(null);
      await history.reload();
    } catch (error) {
      setActionError(errorMessage(error));
    }
  }

  async function clearAll() {
    if (clearing) return;
    setClearing(true);
    setActionError(null);
    try {
      await deleteHistory({ all: true });
      setConfirmOpen(false);
      setSelectedId(null);
      await history.reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setClearing(false);
    }
  }

  async function doExport() {
    setExportStatus(null);
    try {
      const result = await exportHistory({});
      if (downloadJson(result.fileName, result.json)) {
        setExportStatus({ text: t("fingerprint.history.exported", { fileName: result.fileName }), tone: "normal" });
      } else {
        await copyText(result.json);
        setExportStatus({ text: t("fingerprint.history.copied"), tone: "normal" });
      }
    } catch (error) {
      setExportStatus({ text: t("fingerprint.history.exportFailed", { error: errorMessage(error) }), tone: "error" });
    }
  }

  const topBar = (
    <View style={{ width: "100%", gap: 8, alignItems: "stretch" }}>
      <View style={compact ? {
        width: "100%", flexDirection: "column", alignItems: "stretch", gap: 8,
      } : {
        width: "100%", flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8,
      }}>
        <FilterDropdown
          theme={theme}
          compact={compact}
          options={targetOptions}
          value={filterKey}
          t={t}
          onChange={value => {
            setFilterKey(value);
            setSelectedId(null);
          }}
        />
        <View style={{ flexDirection: "row", gap: 8, width: compact ? "100%" : undefined }}>
          <ToolbarButton
            theme={theme}
            testID="fingerprint-export"
            label={t("fingerprint.history.exportJson")}
            icon="Download"
            tone="normal"
            grow={compact}
            minHeight={compact ? 44 : 36}
            disabled={records.length === 0}
            onPress={() => { void doExport(); }}
          />
          <ToolbarButton
            theme={theme}
            testID="fingerprint-history-clear"
            label={t("fingerprint.history.clearHistory")}
            icon="Trash2"
            tone="danger"
            grow={compact}
            minHeight={compact ? 44 : 36}
            disabled={records.length === 0}
            onPress={() => { setActionError(null); setConfirmOpen(true); }}
          />
        </View>
      </View>
      {history.warning ? (
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 6 }}>
          <Icon name="TriangleAlert" size={16} color={colors.statusWarning} />
          <Text style={{ flex: 1, color: colors.statusWarning, fontSize: small }}>
            {t("fingerprint.history.corruptWarning")}
          </Text>
        </View>
      ) : null}
      {exportStatus ? (
        <Text
          testID="fingerprint-export-message"
          style={{ color: exportStatus.tone === "error" ? colors.statusDanger : colors.foregroundMuted, fontSize: small }}
        >
          {exportStatus.text}
        </Text>
      ) : null}
      {actionError ? (
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>
          {t("fingerprint.history.actionFailed", { error: actionError })}
        </Text>
      ) : null}
      {history.error && history.loaded ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text accessibilityRole="alert" style={{ flex: 1, color: colors.statusDanger, fontSize: small }}>
            {t("fingerprint.history.loadFailed", { error: errorMessage(history.error) })}
          </Text>
          <Button theme={theme} onPress={() => { void history.retry(); }}
            style={{ minHeight: 32, paddingHorizontal: 10, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: small }}>{t("common.retry")}</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );

  const emptyBox = (
    <View style={{ flex: 1, minHeight: 200, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 }}>
      {loading ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.history.loading")}</Text>
      ) : history.error && !history.loaded ? (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: base, textAlign: "center" }}>
            {t("fingerprint.history.loadFailed", { error: errorMessage(history.error) })}
          </Text>
          <Button theme={theme} onPress={() => { void history.retry(); }}
            style={{ minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("common.retry")}</Text>
          </Button>
        </>
      ) : filterKey !== "all" && records.length > 0 ? (
        <>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.history.targetEmpty")}</Text>
          <Button theme={theme} onPress={() => { setFilterKey("all"); setSelectedId(null); }}
            style={{ minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("fingerprint.history.viewAll")}</Text>
          </Button>
        </>
      ) : (
        <Text style={{ color: colors.foregroundMuted, fontSize: base, textAlign: "center" }}>
          {t("fingerprint.history.empty")}
        </Text>
      )}
    </View>
  );

  const detailContent = (() => {
    if (!effectiveDetailId) {
      return (
        <View style={{ padding: 24, alignItems: "center" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.history.selectRecord")}</Text>
        </View>
      );
    }
    if (detailState.loading || detailState.id !== effectiveDetailId) {
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 16 }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.history.loadingRecord")}</Text>
        </View>
      );
    }
    if (detailState.error) {
      return (
        <View style={{ padding: 16, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: base }}>
            {t("fingerprint.history.loadDetailFailed", { error: errorMessage(detailState.error) })}
          </Text>
          <Button theme={theme} onPress={() => setDetailAttempt(value => value + 1)}
            style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("common.retry")}</Text>
          </Button>
        </View>
      );
    }
    const record = detailState.record;
    if (!record) {
      return (
        <View style={{ padding: 24, alignItems: "center" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.history.recordMissing")}</Text>
        </View>
      );
    }
    return (
      <View style={{ padding: 16, gap: 12 }}>
        {compact ? (
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Button
              theme={theme}
              testID="fingerprint-history-back"
              accessibilityRole="button"
              accessibilityLabel={t("fingerprint.history.backToListAria")}
              onPress={() => setSelectedId(null)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <Icon name="ArrowLeft" size={16} color={colors.foreground} />
              <Text style={{ color: colors.foreground, fontSize: base }}>{t("fingerprint.history.backToList")}</Text>
            </Button>
            <Button
              theme={theme}
              testID="fingerprint-history-detail-delete"
              accessibilityRole="button"
              accessibilityLabel={t("fingerprint.history.deleteCurrentAria")}
              onPress={() => { void removeRecord(record.id); }}
              style={{
                flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 12,
                borderRadius: 8, borderWidth: 1, borderColor: colors.statusDanger,
              }}
            >
              <Icon name="Trash2" size={16} color={colors.statusDanger} />
              <Text style={{ color: colors.statusDanger, fontSize: base }}>{t("fingerprint.history.delete")}</Text>
            </Button>
          </View>
        ) : null}
        <FingerprintResult theme={theme} compact={compact} record={record} header={<MetaBlock theme={theme} record={record} t={t} />} />
      </View>
    );
  })();

  const confirmModal = confirmOpen ? (
    <Modal title={t("fingerprint.history.clearTitle")} open onOpenChange={open => { if (!open) setConfirmOpen(false); }}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: colors.foreground, fontSize: base }}>
          {t("fingerprint.history.clearConfirm", { count: records.length })}
        </Text>
        {actionError ? (
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>{actionError}</Text>
        ) : null}
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 }}>
          <Button
            theme={theme}
            onPress={() => setConfirmOpen(false)}
            style={{ minHeight: compact ? 44 : 36, paddingHorizontal: 14, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}
          >
            <Text style={{ color: colors.foreground, fontSize: base }}>{t("common.cancel")}</Text>
          </Button>
          <Button
            theme={theme}
            testID="fingerprint-history-clear-confirm"
            disabled={clearing}
            onPress={() => { void clearAll(); }}
            style={{
              minHeight: compact ? 44 : 36, paddingHorizontal: 14, justifyContent: "center", borderRadius: 8,
              borderWidth: 1, borderColor: colors.statusDanger, backgroundColor: colors.surface1,
            }}
          >
            <Text style={{ color: colors.statusDanger, fontSize: base, fontWeight: "600" }}>
              {clearing ? t("fingerprint.history.clearing") : t("fingerprint.history.clearConfirmButton")}
            </Text>
          </Button>
        </View>
      </Modal.Content>
    </Modal>
  ) : null;

  if (compact) {
    const showingDetail = selectedId !== null && hasRecords;
    return (
      <View testID="fingerprint-history" style={{ flex: 1, minHeight: 0, gap: 12 }}>
        {showingDetail ? (
          <View style={{
            flex: 1, minHeight: 0, backgroundColor: colors.surface1, borderColor: colors.border,
            borderWidth: 1, borderRadius: 12, overflow: "hidden",
          }}>
            <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>{detailContent}</ScrollView>
          </View>
        ) : (
          <>
            {topBar}
            {!hasRecords ? emptyBox : (
              <View style={{
                flex: 1, minHeight: 0, backgroundColor: colors.surface1, borderColor: colors.border,
                borderWidth: 1, borderRadius: 12, overflow: "hidden",
              }}>
                {filtered.length === 0 ? (
                  emptyBox
                ) : (
                  <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
                    {filtered.map(summary => (
                      <HistoryRow
                        key={summary.id}
                        theme={theme}
                        compact={compact}
                        summary={summary}
                        selected={selectedId === summary.id}
                        onSelect={() => setSelectedId(summary.id)}
                        onDelete={() => { void removeRecord(summary.id); }}
                        t={t}
                      />
                    ))}
                  </ScrollView>
                )}
              </View>
            )}
          </>
        )}
        {confirmModal}
      </View>
    );
  }

  return (
    <View testID="fingerprint-history" style={{ flex: 1, minHeight: 0, gap: 12 }}>
      {topBar}
      {!hasRecords ? emptyBox : filtered.length === 0 ? emptyBox : (
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: 16 }}>
          <View style={{
            flex: 1, minWidth: 320, maxWidth: 420, backgroundColor: colors.surface1, borderColor: colors.border,
            borderWidth: 1, borderRadius: 12, overflow: "hidden",
          }}>
            <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
              {filtered.map(summary => (
                <HistoryRow
                  key={summary.id}
                  theme={theme}
                  compact={compact}
                  summary={summary}
                  selected={effectiveDetailId === summary.id}
                  onSelect={() => setSelectedId(summary.id)}
                  onDelete={() => { void removeRecord(summary.id); }}
                  t={t}
                />
              ))}
            </ScrollView>
          </View>
          <View style={{
            flex: 2, minWidth: 0, backgroundColor: colors.surface1, borderColor: colors.border,
            borderWidth: 1, borderRadius: 12, overflow: "hidden",
          }}>
            <ScrollView contentContainerStyle={{ paddingBottom: 16 }}>{detailContent}</ScrollView>
          </View>
        </View>
      )}
      {confirmModal}
    </View>
  );
}
