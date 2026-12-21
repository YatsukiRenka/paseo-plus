import { useRpc, type PluginScreenProps } from "@getpaseo/plugin/client";
import { copyText, Icon, Modal, ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { DetectionRecord, HistorySummary, VerdictCode } from "../shared/fingerprint-schema";
import {
  deleteFingerprintHistoryRpc,
  exportFingerprintHistoryRpc,
  getFingerprintHistoryRpc,
} from "../shared/fingerprint-rpc";
import { VERDICT_LABELS } from "../shared/fingerprint-verdict";
import { Button } from "./agent-detail";
import { FingerprintResult } from "./fingerprint-result";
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

function historyVerdictTitle(summary: HistorySummary): string {
  if (summary.status === "failed") return "失败";
  if (summary.verdict) return VERDICT_LABELS[summary.verdict];
  return "已完成";
}

function FilterDropdown({ theme, compact, options, value, onChange }: {
  theme: Theme;
  compact: boolean;
  options: { value: string; label: string }[];
  value: string;
  onChange(value: string): void;
}) {
  const { colors, fontSize } = theme;
  const [open, setOpen] = useState(false);
  const current = options.find(option => option.value === value)?.label ?? "全部目标";
  const minHeight = compact ? 44 : 36;
  return (
    <View style={{ flex: compact ? undefined : 1, width: compact ? "100%" : undefined, minWidth: compact ? 0 : 220, gap: 4, alignItems: "stretch" }}>
      <Button
        theme={theme}
        testID="fingerprint-history-filter"
        accessibilityRole="button"
        accessibilityLabel={`筛选目标：${current}`}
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
          {`筛选目标：${current}`}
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

function HistoryRow({ theme, compact, summary, selected, onSelect, onDelete }: {
  theme: Theme;
  compact: boolean;
  summary: HistorySummary;
  selected: boolean;
  onSelect(): void;
  onDelete(): void;
}) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const titleColor = historyVerdictColor(theme, summary);
  const minHeight = compact ? 44 : 36;
  const detailLine = summary.status === "failed"
    ? `检测失败 · ${relativeAgo(summary.createdAt)}`
    : summary.predictionName
      ? `匹配 ${summary.predictionName}${summary.probability !== null ? ` (${formatPercent(summary.probability)})` : ""} · ${relativeAgo(summary.createdAt)}`
      : relativeAgo(summary.createdAt);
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
          <Text style={{ color: titleColor, fontSize: base, fontWeight: "600" }}>{historyVerdictTitle(summary)}</Text>
          {summary.verdictChanged ? (
            <View style={{
              backgroundColor: selected ? colors.surface1 : colors.surface2,
              borderWidth: 1,
              borderColor: colors.border,
              borderRadius: 12,
              paddingHorizontal: 6,
              paddingVertical: 2,
            }}>
              <Text style={{ color: colors.statusWarning, fontSize: small, fontWeight: "600" }}>判定变更</Text>
            </View>
          ) : null}
        </View>
        <Text style={{ color: colors.foreground, fontSize: small }}>
          {`${summary.target.label} · ${triggerLabel(summary.trigger)}`}
        </Text>
        <Text style={{ color: colors.foregroundMuted, fontSize: small, fontVariant: ["tabular-nums"] }}>
          {detailLine}
        </Text>
      </Button>
      <Button
        theme={theme}
        testID={`fingerprint-history-delete-${summary.id}`}
        accessibilityRole="button"
        accessibilityLabel={`删除记录 ${summary.target.label}`}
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

function MetaBlock({ theme, record }: { theme: Theme; record: DetectionRecord }) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const style = { color: colors.foreground, fontSize: base };
  const effort = record.options.effort ? `思考 ${record.options.effort}` : "默认思考";
  return (
    <View style={{ gap: 4 }}>
      <Text style={style}>{`目标：${record.target.label}（${targetKindLabel(record.target.kind)}）`}</Text>
      <Text style={style}>
        {`时间：${formatDateTime(record.createdAt)} · ${triggerLabel(record.trigger)} · ${record.options.count} 轮 · ${effort}`}
      </Text>
      <Text style={style}>
        {`参考库版本：${formatDate(record.bankBuiltAt)} · 告警：${alertNotificationLabel(record.alert)}`}
      </Text>
    </View>
  );
}

export function FingerprintHistory({ theme, compact }: { theme: Theme; compact: boolean }) {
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
  const targetOptions = [{ value: "all", label: "全部目标" }];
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
        setExportStatus({ text: `已导出 ${result.fileName}`, tone: "normal" });
      } else {
        await copyText(result.json);
        setExportStatus({ text: "已复制到剪贴板", tone: "normal" });
      }
    } catch (error) {
      setExportStatus({ text: `导出失败：${errorMessage(error)}`, tone: "error" });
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
          onChange={value => {
            setFilterKey(value);
            setSelectedId(null);
          }}
        />
        <View style={{ flexDirection: "row", gap: 8, width: compact ? "100%" : undefined }}>
          <ToolbarButton
            theme={theme}
            testID="fingerprint-export"
            label="导出 JSON"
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
            label="清空历史"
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
            历史文件曾损坏，已隔离备份并从空列表恢复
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
        <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>{`操作失败：${actionError}`}</Text>
      ) : null}
      {history.error && history.loaded ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text accessibilityRole="alert" style={{ flex: 1, color: colors.statusDanger, fontSize: small }}>
            {`无法读取历史记录：${errorMessage(history.error)}`}
          </Text>
          <Button theme={theme} onPress={() => { void history.retry(); }}
            style={{ minHeight: 32, paddingHorizontal: 10, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: small }}>重试</Text>
          </Button>
        </View>
      ) : null}
    </View>
  );

  const emptyBox = (
    <View style={{ flex: 1, minHeight: 200, alignItems: "center", justifyContent: "center", padding: 24, gap: 8 }}>
      {loading ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: base }}>正在加载历史记录…</Text>
      ) : history.error && !history.loaded ? (
        <>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: base, textAlign: "center" }}>
            {`无法读取历史记录：${errorMessage(history.error)}`}
          </Text>
          <Button theme={theme} onPress={() => { void history.retry(); }}
            style={{ minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>重试</Text>
          </Button>
        </>
      ) : filterKey !== "all" && records.length > 0 ? (
        <>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>该目标暂无历史记录。</Text>
          <Button theme={theme} onPress={() => { setFilterKey("all"); setSelectedId(null); }}
            style={{ minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>查看全部</Text>
          </Button>
        </>
      ) : (
        <Text style={{ color: colors.foregroundMuted, fontSize: base, textAlign: "center" }}>
          暂无检测历史。完成一次检测后记录将自动保存在此处。
        </Text>
      )}
    </View>
  );

  const detailContent = (() => {
    if (!effectiveDetailId) {
      return (
        <View style={{ padding: 24, alignItems: "center" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>从左侧选择一条历史记录查看详情。</Text>
        </View>
      );
    }
    if (detailState.loading || detailState.id !== effectiveDetailId) {
      return (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 16 }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>正在读取历史记录…</Text>
        </View>
      );
    }
    if (detailState.error) {
      return (
        <View style={{ padding: 16, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: base }}>
            {`无法读取历史记录详情：${errorMessage(detailState.error)}`}
          </Text>
          <Button theme={theme} onPress={() => setDetailAttempt(value => value + 1)}
            style={{ alignSelf: "flex-start", minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}>
            <Text style={{ color: colors.foreground, fontSize: base }}>重试</Text>
          </Button>
        </View>
      );
    }
    const record = detailState.record;
    if (!record) {
      return (
        <View style={{ padding: 24, alignItems: "center" }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base }}>记录不存在或已删除。</Text>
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
              accessibilityLabel="返回历史列表"
              onPress={() => setSelectedId(null)}
              style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 8, borderRadius: 8 }}
            >
              <Icon name="ArrowLeft" size={16} color={colors.foreground} />
              <Text style={{ color: colors.foreground, fontSize: base }}>返回历史列表</Text>
            </Button>
            <Button
              theme={theme}
              testID="fingerprint-history-detail-delete"
              accessibilityRole="button"
              accessibilityLabel="删除当前记录"
              onPress={() => { void removeRecord(record.id); }}
              style={{
                flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, paddingHorizontal: 12,
                borderRadius: 8, borderWidth: 1, borderColor: colors.statusDanger,
              }}
            >
              <Icon name="Trash2" size={16} color={colors.statusDanger} />
              <Text style={{ color: colors.statusDanger, fontSize: base }}>删除</Text>
            </Button>
          </View>
        ) : null}
        <FingerprintResult theme={theme} compact={compact} record={record} header={<MetaBlock theme={theme} record={record} />} />
      </View>
    );
  })();

  const confirmModal = confirmOpen ? (
    <Modal title="清空检测历史" open onOpenChange={open => { if (!open) setConfirmOpen(false); }}>
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: colors.foreground, fontSize: base }}>
          {`将删除全部 ${records.length} 条检测记录，此操作不可撤销。`}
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
            <Text style={{ color: colors.foreground, fontSize: base }}>取消</Text>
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
              {clearing ? "正在清空…" : "确认清空"}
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
