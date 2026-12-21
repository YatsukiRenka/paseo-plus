import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type {
  BankStatus,
  DetectionRecord,
  RunOptions,
  RunView,
  SampleProgress,
} from "../shared/fingerprint-schema";
import { Button } from "./agent-detail";
import {
  FingerprintDisclaimer,
  FingerprintResult,
} from "./fingerprint-result";
import {
  ApiChoiceRow,
  selectionClaimedModel,
  selectionKindLabel,
  selectionMatchesTarget,
  selectionTitle,
  TextField,
  type ExternalDraft,
  type TargetSelection,
} from "./fingerprint-targets";
import {
  errorMessage,
  formatDuration,
  languageLabel,
  sampleStateLabel,
} from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];

export interface RunSubmission {
  options: RunOptions;
  claimedModel: string;
}

function OptionButton({ theme, active, disabled, label, onPress, minHeight, testID }: {
  theme: Theme;
  active: boolean;
  disabled?: boolean;
  label: string;
  onPress(): void;
  minHeight: number;
  testID?: string;
}) {
  const { colors, fontSize } = theme;
  return (
    <Button
      theme={theme}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight,
        paddingHorizontal: 10,
        justifyContent: "center",
        alignItems: "center",
        borderRadius: 8,
        backgroundColor: active ? colors.accent : colors.surface2,
      }}
    >
      <Text style={{
        color: active ? colors.accentForeground : colors.foreground,
        fontSize: fontSize?.sm ?? 12,
        fontWeight: active ? "600" : "400",
      }}>
        {label}
      </Text>
    </Button>
  );
}

function SegmentGroup({ theme, options, value, onChange, compact }: {
  theme: Theme;
  options: { value: string; label: string; disabled?: boolean }[];
  value: string;
  onChange(value: string): void;
  compact: boolean;
}) {
  const { colors, fontSize } = theme;
  const minHeight = compact ? 36 : 28;
  return (
    <View style={{ flexDirection: "row", gap: 4, padding: 4, borderRadius: 8, backgroundColor: colors.surface2 }}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Button
            key={option.value || "default"}
            theme={theme}
            accessibilityRole="button"
            accessibilityLabel={option.label}
            accessibilityState={{ selected: active, disabled: !!option.disabled }}
            disabled={option.disabled}
            onPress={() => onChange(option.value)}
            style={{
              minHeight,
              paddingHorizontal: 12,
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
              fontSize: fontSize?.sm ?? 12,
              fontWeight: active ? "600" : "400",
            }}>
              {option.label}
            </Text>
          </Button>
        );
      })}
    </View>
  );
}

function SampleProgressCard({ theme, compact, sample, flex }: {
  theme: Theme;
  compact: boolean;
  sample: SampleProgress;
  flex: boolean;
}) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const state = sample.state;
  const tone = state === "complete" ? colors.statusSuccess
    : state === "truncated" ? colors.statusWarning
      : state === "failed" ? colors.statusDanger
        : state === "streaming" || state === "waiting" ? colors.accent
          : colors.foregroundMuted;
  let indicator;
  if (state === "waiting" || state === "streaming") {
    indicator = <ActivityIndicator size="small" color={colors.accent} />;
  } else {
    const iconName = state === "queued" ? "Hourglass"
      : state === "complete" ? "CircleCheck"
        : state === "truncated" ? "TriangleAlert"
          : state === "failed" ? "CircleX" : "Ban";
    indicator = <Icon name={iconName} size={16} color={tone} />;
  }
  const showCount = state !== "queued";
  return (
    <View
      testID={`fingerprint-sample-${sample.index}`}
      style={{
        flex: flex && !compact ? 1 : undefined,
        minWidth: 0,
        backgroundColor: colors.surface1,
        borderColor: colors.border,
        borderWidth: 1,
        borderRadius: 12,
        padding: 12,
        gap: 6,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {indicator}
        <Text style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: base, fontWeight: "600" }}>
          {`样本 ${sample.index + 1} · ${languageLabel(sample.language)}`}
        </Text>
        <Text style={{ color: tone, fontSize: small, fontWeight: "600" }}>
          {sampleStateLabel(state)}
        </Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        {showCount ? (
          <Text style={{ color: colors.foreground, fontSize: small, fontVariant: ["tabular-nums"] }}>
            {`${sample.count}/${sample.expected_count}`}
          </Text>
        ) : null}
        {sample.first_byte_ms !== null && (state === "streaming" || state === "complete" || state === "truncated") ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: small, fontVariant: ["tabular-nums"] }}>
            {`TTFB ${sample.first_byte_ms}ms`}
          </Text>
        ) : null}
        {sample.duration_ms !== null && (state === "complete" || state === "truncated") ? (
          <Text style={{ color: colors.foregroundMuted, fontSize: small, fontVariant: ["tabular-nums"] }}>
            {formatDuration(sample.duration_ms)}
          </Text>
        ) : null}
      </View>
      {state === "waiting" && !sample.first_byte_ms ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: small }}>等待响应…</Text>
      ) : null}
      {(state === "complete" || state === "truncated") ? (
        <Text style={{ color: colors.foregroundMuted, fontSize: small }}>
          {`模型：${sample.response_model ?? "—"}`}
        </Text>
      ) : null}
      {state === "truncated" ? (
        <Text style={{ color: colors.statusWarning, fontSize: small }}>超出预期数字个数，已截断。</Text>
      ) : null}
      {state === "failed" ? (
        <Text style={{ color: colors.statusDanger, fontSize: small }}>{`错误：${sample.error ?? "未知错误"}`}</Text>
      ) : null}
    </View>
  );
}

export function FingerprintRunPane({
  theme, compact, selection, bank, activeRun, queuedCount, lastFinished, record, recordLoading, recordError,
  onRetryRecord, runError, starting, bankRefreshError, onStart, onCancel, onUpdateExternal, onGoSettings,
  onRefreshBank,
}: {
  theme: Theme;
  compact: boolean;
  selection: TargetSelection | null;
  bank: BankStatus | null;
  activeRun: RunView | null;
  queuedCount: number;
  lastFinished: RunView | null;
  record: DetectionRecord | null;
  recordLoading: boolean;
  recordError: Error | null;
  onRetryRecord(): void;
  runError: string | null;
  starting: boolean;
  bankRefreshError: string | null;
  onStart(submission: RunSubmission): void;
  onCancel(runId: string): void;
  onUpdateExternal(patch: Partial<ExternalDraft>): void;
  onGoSettings(): void;
  onRefreshBank(): void;
}) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const body = { color: colors.foreground, fontSize: base };
  const caption = { color: colors.foregroundMuted, fontSize: small };
  const minHeight = compact ? 44 : 36;
  const [count, setCount] = useState<1 | 3>(3);
  const [effort, setEffort] = useState("");
  const [stream, setStream] = useState(true);
  const [advanced, setAdvanced] = useState(false);
  const [timeoutText, setTimeoutText] = useState("");
  const [claimedText, setClaimedText] = useState("");
  const [startError, setStartError] = useState<string | null>(null);

  const lowUnavailable = selection?.kind === "paseo" && selection.lowThinkingId === null;
  const lowBlocked = effort === "low" && lowUnavailable;
  const timeoutPlaceholder = selection?.kind === "paseo" || selection?.kind === "profile" ? "默认 300 秒" : "默认 120 秒";
  const active = activeRun && (activeRun.state === "running" || activeRun.state === "queued") ? activeRun : null;
  const activeMatchesSelection = !!active && (!selection || selectionMatchesTarget(selection, active.target));
  const finishedCandidate = !active && lastFinished && lastFinished.state !== "completed" ? lastFinished : null;
  const finishedMatchesSelection =
    !!finishedCandidate && (!selection || selectionMatchesTarget(selection, finishedCandidate.target));
  const progressRun = active && activeMatchesSelection
    ? active
    : finishedMatchesSelection
      ? finishedCandidate
      : null;
  const samples = progressRun?.samples ?? [];
  const finishedError =
    !active && lastFinished?.state === "failed" && (!selection || selectionMatchesTarget(selection, lastFinished.target))
      ? lastFinished.error ?? "未知错误"
      : null;
  const displayError = startError ?? runError ?? finishedError;

  function submit() {
    if (!selection || starting || active || lowBlocked) return;
    const trimmedTimeout = timeoutText.trim();
    let timeoutSec: number | undefined;
    if (trimmedTimeout) {
      if (!/^\d+$/.test(trimmedTimeout)) {
        setStartError("超时必须为 10–1800 秒的整数");
        return;
      }
      const value = Number(trimmedTimeout);
      if (!Number.isInteger(value) || value < 10 || value > 1800) {
        setStartError("超时必须为 10–1800 秒的整数");
        return;
      }
      timeoutSec = value;
    }
    if (effort.trim().length > 32) {
      setStartError("思考强度最长 32 个字符");
      return;
    }
    setStartError(null);
    const options: RunOptions = {
      count,
      effort: effort.trim(),
      stream,
      ...(timeoutSec !== undefined ? { timeoutSec } : {}),
    };
    onStart({ options, claimedModel: claimedText.trim() });
  }

  const bankError = bank?.state === "error";

  return (
    <View style={{ gap: 12 }}>
      {selection && !compact ? (
        <View style={{ gap: 2 }}>
          <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>
            {`当前目标：${selectionTitle(selection)}`}
          </Text>
          <Text style={caption}>
            {`类型：${selectionKindLabel(selection)} · 声明：${selectionClaimedModel(selection) || "—"}`}
          </Text>
        </View>
      ) : null}
      {selection && (selection.kind === "paseo" || selection.kind === "profile") ? (
        <View style={{
          flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 12, borderRadius: 12,
          borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1,
        }}>
          <Icon name="TriangleAlert" size={16} color={colors.statusWarning} />
          <Text style={{ flex: 1, minWidth: 0, color: colors.foreground, fontSize: small }}>
            经 Paseo 编码代理运行，代理自带系统提示词和工具环境，可能改变输出分布，可信度低于直连 API。
          </Text>
        </View>
      ) : null}
      {bankError ? (
        <View
          accessibilityRole="alert"
          style={{
            gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.statusDanger, fontSize: base }}>
            {`参考库不可用：${bank?.error ?? "未知错误"}。请检查网络连接或在「设置」中配置离线目录。`}
          </Text>
          {bankRefreshError ? (
            <Text style={{ color: colors.statusDanger, fontSize: small }}>{`刷新参考库失败：${bankRefreshError}`}</Text>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button
              theme={theme}
              testID="fingerprint-bank-settings"
              onPress={onGoSettings}
              style={{ minHeight, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}
            >
              <Text style={body}>前往设置</Text>
            </Button>
            <Button
              theme={theme}
              testID="fingerprint-bank-refresh"
              onPress={onRefreshBank}
              style={{ minHeight, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.accent }}
            >
              <Text style={[body, { color: colors.accentForeground }]}>立即刷新</Text>
            </Button>
          </View>
        </View>
      ) : null}
      {active ? (
        <View
          testID="fingerprint-active-run"
          role="status"
          style={{
            gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>
            {`${active.state === "queued" ? "排队中目标" : "运行中目标"}：${active.target.label}`}
          </Text>
          {!activeMatchesSelection ? (
            <Text style={caption}>当前选择的是其他目标；该运行的结果只会在其对应目标下显示。</Text>
          ) : null}
          <Button
            theme={theme}
            testID="fingerprint-cancel"
            accessibilityRole="button"
            accessibilityLabel={`取消当前运行：${active.target.label}`}
            onPress={() => onCancel(active.runId)}
            style={{
              flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
              alignSelf: compact ? "stretch" : "flex-start",
              minHeight, paddingHorizontal: 16, borderRadius: 8,
              borderWidth: 1, borderColor: colors.statusDanger, backgroundColor: colors.surface1,
            }}
          >
            <Icon name="Square" size={14} color={colors.statusDanger} />
            <Text style={{ color: colors.statusDanger, fontSize: base, fontWeight: "600", flexShrink: 1 }}>
              {`取消当前运行：${active.target.label}`}
            </Text>
          </Button>
        </View>
      ) : null}
      {!selection ? (
        <View style={{ alignItems: "center", justifyContent: "center", minHeight: compact ? 260 : 520, paddingVertical: 24, paddingHorizontal: 12 }}>
          <Text style={{ color: colors.foregroundMuted, fontSize: base, textAlign: "center", maxWidth: 480 }}>
            {compact
              ? "点击上方「更换目标」选择检测对象，开始指纹检测。"
              : "从左侧选择检测目标，或展开「一次性外部 API」开始检测。"}
          </Text>
        </View>
      ) : (
        <View style={{
          backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12,
          padding: 12, gap: 12,
        }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <Text style={caption}>轮次</Text>
            <SegmentGroup
              theme={theme}
              compact={compact}
              value={String(count)}
              onChange={value => setCount(value === "1" ? 1 : 3)}
              options={[{ value: "3", label: "标准 3 轮" }, { value: "1", label: "快速 1 轮" }]}
            />
          </View>
          <View style={{ gap: 4 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <Text style={caption}>思考</Text>
              <SegmentGroup
                theme={theme}
                compact={compact}
                value={effort === "low" ? "low" : "default"}
                onChange={value => setEffort(value === "low" ? "low" : "")}
                options={[
                  { value: "default", label: "默认" },
                  { value: "low", label: "低", disabled: lowUnavailable },
                ]}
              />
            </View>
            {lowBlocked ? (
              <Text style={{ color: colors.statusWarning, fontSize: small }}>当前模型未提供低思考选项</Text>
            ) : null}
          </View>
          <Button
            theme={theme}
            testID="fingerprint-advanced-toggle"
            accessibilityRole="button"
            accessibilityLabel="高级选项"
            accessibilityState={{ expanded: advanced }}
            aria-expanded={advanced}
            onPress={() => setAdvanced(value => !value)}
            style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 4, minHeight, paddingHorizontal: 4 }}
          >
            <Icon name={advanced ? "ChevronDown" : "ChevronRight"} size={16} color={colors.foregroundMuted} />
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>高级选项</Text>
          </Button>
          {advanced ? (
            <View style={{ gap: 12 }}>
              <View style={{ gap: 4 }}>
                <Text style={{ color: colors.foreground, fontSize: small, fontWeight: "600" }}>思考强度</Text>
                {selection.kind === "paseo" ? (
                  selection.thinkingOptions.length > 0 ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                      <OptionButton
                        theme={theme}
                        active={effort === ""}
                        label="默认"
                        onPress={() => setEffort("")}
                        minHeight={compact ? 36 : 28}
                      />
                      {selection.thinkingOptions.map(option => (
                        <OptionButton
                          key={option.id}
                          theme={theme}
                          active={effort === option.id}
                          label={`${option.label}（${option.id}）`}
                          onPress={() => setEffort(option.id)}
                          minHeight={compact ? 36 : 28}
                          testID={`fingerprint-effort-${option.id}`}
                        />
                      ))}
                    </View>
                  ) : (
                    <Text style={caption}>当前模型没有可选的思考强度。</Text>
                  )
                ) : (
                  <TextField
                    theme={theme}
                    compact={compact}
                    testID="fingerprint-effort-input"
                    accessibilityLabel="思考强度"
                    value={effort}
                    onChangeText={setEffort}
                    maxLength={32}
                    placeholder="默认（留空）"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                )}
              </View>
              {selection.kind === "external" ? (
                <View style={{ gap: 4 }}>
                  <Text style={{ color: colors.foreground, fontSize: small, fontWeight: "600" }}>接口协议</Text>
                  <ApiChoiceRow
                    theme={theme}
                    compact={compact}
                    value={selection.api}
                    onChange={api => onUpdateExternal({ api })}
                    testPrefix="fingerprint-run-api"
                  />
                </View>
              ) : null}
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <Text style={body}>流式输出</Text>
                <Button
                  theme={theme}
                  testID="fingerprint-stream-toggle"
                  accessibilityRole="switch"
                  accessibilityLabel="流式输出"
                  accessibilityState={{ checked: stream }}
                  onPress={() => setStream(value => !value)}
                  style={{ minWidth: 48, minHeight, justifyContent: "center", alignItems: "center" }}
                >
                  <View style={{
                    width: 44, height: 24, borderRadius: 12, padding: 3, justifyContent: "center",
                    alignItems: stream ? "flex-end" : "flex-start",
                    backgroundColor: stream ? colors.accent : colors.surface2,
                  }}>
                    <View style={{
                      width: 18, height: 18, borderRadius: 9,
                      backgroundColor: stream ? colors.accentForeground : colors.foregroundMuted,
                    }} />
                  </View>
                </Button>
              </View>
              <View style={{ gap: 4 }}>
                <Text style={{ color: colors.foreground, fontSize: small, fontWeight: "600" }}>超时（秒）</Text>
                <TextField
                  theme={theme}
                  compact={compact}
                  testID="fingerprint-timeout-input"
                  accessibilityLabel="超时（秒）"
                  value={timeoutText}
                  onChangeText={setTimeoutText}
                  style={{ width: compact ? "100%" : 140 }}
                  maxLength={4}
                  placeholder={timeoutPlaceholder}
                  keyboardType="numeric"
                />
              </View>
              {selection.kind === "paseo" || selection.kind === "profile" ? (
                <View style={{ gap: 4 }}>
                  <Text style={{ color: colors.foreground, fontSize: small, fontWeight: "600" }}>声明模型（选填）</Text>
                  <TextField
                    theme={theme}
                    compact={compact}
                    testID="fingerprint-claimed-input"
                    accessibilityLabel="声明模型"
                    value={claimedText}
                    onChangeText={setClaimedText}
                    style={{ width: compact ? "100%" : 280 }}
                    maxLength={512}
                    placeholder="留空使用目标模型"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                </View>
              ) : null}
            </View>
          ) : null}
          {queuedCount > 0 ? (
            <Text style={caption}>{`队列中还有 ${queuedCount} 个检测任务`}</Text>
          ) : null}
          {active ? null : (
            <Button
              theme={theme}
              testID="fingerprint-run"
              accessibilityRole="button"
              accessibilityLabel="开始检测"
              disabled={starting || lowBlocked}
              onPress={submit}
              style={{
                flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
                alignSelf: compact ? "stretch" : "flex-end",
                minHeight, paddingHorizontal: 16, borderRadius: 8,
                backgroundColor: colors.accent,
              }}
            >
              <Icon name="Play" size={14} color={colors.accentForeground} />
              <Text style={{ color: colors.accentForeground, fontSize: base, fontWeight: "600" }}>
                {starting ? "正在启动…" : "开始检测"}
              </Text>
            </Button>
          )}
        </View>
      )}
      {displayError ? (
        <View
          accessibilityRole="alert"
          style={{
            padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.statusDanger, fontSize: base }}>{`检测失败：${displayError}`}</Text>
        </View>
      ) : null}
      {samples.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={{ color: colors.foreground, fontSize: base, fontWeight: "600" }}>实时进度</Text>
          <View style={{
            flexDirection: compact ? "column" : samples.length > 1 ? "row" : "column",
            gap: 8,
            alignItems: "stretch",
          }}>
            {samples.map(sample => (
              <SampleProgressCard
                key={sample.index}
                theme={theme}
                compact={compact}
                sample={sample}
                flex={samples.length > 1}
              />
            ))}
          </View>
        </View>
      ) : null}
      {recordLoading ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, padding: 12 }}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={caption}>正在读取检测结果…</Text>
        </View>
      ) : null}
      {recordError ? (
        <View
          accessibilityRole="alert"
          style={{
            gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border,
            backgroundColor: colors.surface1,
          }}
        >
          <Text style={{ color: colors.statusDanger, fontSize: base }}>
            {`无法读取检测结果：${errorMessage(recordError)}`}
          </Text>
          <Button
            theme={theme}
            onPress={onRetryRecord}
            style={{ alignSelf: "flex-start", minHeight, paddingHorizontal: 12, justifyContent: "center", borderRadius: 8, backgroundColor: colors.surface2 }}
          >
            <Text style={body}>重试</Text>
          </Button>
        </View>
      ) : null}
      {record && (!selection || selectionMatchesTarget(selection, record.target)) ? (
        <FingerprintResult theme={theme} compact={compact} record={record} showDisclaimer={false} />
      ) : null}
      <FingerprintDisclaimer theme={theme} />
    </View>
  );
}
