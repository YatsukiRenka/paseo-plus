import { useRpc, useSettings, type PluginScreenProps } from "@getpaseo/plugin/client";
import {
  Icon,
  Modal,
  ScrollView,
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsSelect,
  SettingsSwitch,
} from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { BankStatus, StatusEvent, TargetsResult } from "../shared/fingerprint-schema";
import {
  checkFingerprintBankDirRpc,
  refreshFingerprintBankRpc,
} from "../shared/fingerprint-rpc";
import { parseTargetKey, targetKey } from "../shared/fingerprint-target";
import { fingerprintSettings, type FingerprintSettings } from "../shared/settings";
import { Button } from "./agent-detail";
import { TextField } from "./fingerprint-targets";
import {
  errorMessage,
  formatDate,
  formatDateTime,
} from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];

function Failure({ theme, title, detail, actions }: {
  theme: Theme;
  title: string;
  detail: string;
  actions: ReactNode;
}) {
  const { colors, fontSize } = theme;
  return (
    <SettingsSection title="模型指纹" info="主机级设置；用于计算模型指纹分布与校准概率。">
      <SettingsCard>
        <View style={{ padding: 12, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.base ?? 14 }}>
            {title}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{detail}</Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{actions}</View>
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}

function Action({ theme, label, onPress }: { theme: Theme; label: string; onPress(): void }) {
  const { colors, fontSize } = theme;
  return (
    <Button
      theme={theme}
      onPress={onPress}
      style={{ paddingHorizontal: 12, minHeight: 36, justifyContent: "center", backgroundColor: colors.surface2 }}
    >
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>{label}</Text>
    </Button>
  );
}

const ALERT_VERDICTS: { code: "same_family_downgrade" | "cross_family_substitution" | "not_model"; label: string }[] = [
  { code: "same_family_downgrade", label: "同家族疑似降级时告警" },
  { code: "cross_family_substitution", label: "跨家族疑似替换时告警" },
  { code: "not_model", label: "非模型输出时告警" },
];

function bankStateLabel(state: BankStatus["state"]): string {
  if (state === "ready") return "就绪";
  if (state === "loading") return "加载中";
  if (state === "unloaded") return "未加载";
  return "出错";
}

function bankSourceLabel(source: BankStatus["sourceKind"]): string {
  if (source === "remote") return "在线";
  if (source === "cache") return "缓存";
  if (source === "offline_dir") return "离线目录";
  return "—";
}

export function FingerprintSettings({ theme, compact, status, targets }: {
  theme: Theme;
  compact: boolean;
  status: StatusEvent | null;
  targets?: TargetsResult;
}) {
  const { colors, fontSize } = theme;
  const base = fontSize?.base ?? 14;
  const small = fontSize?.sm ?? 12;
  const settings = useSettings(fingerprintSettings);
  const checkDirRpc = useRpc(checkFingerprintBankDirRpc);
  const refreshBankRpc = useRpc(refreshFingerprintBankRpc);
  const [dirInput, setDirInput] = useState("");
  const [dirFeedback, setDirFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [checkingDir, setCheckingDir] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [targetModalOpen, setTargetModalOpen] = useState(false);
  const settingsRevision = settings.status === "ready" ? settings.revision : null;

  useEffect(() => {
    if (settings.status === "ready") setDirInput(settings.values.bankOfflineDir);
  }, [settingsRevision]);

  function update(patch: Partial<FingerprintSettings>) {
    if (settings.status !== "ready" || settings.saving) return;
    void settings.save({ ...settings.values, ...patch }, settings.revision);
  }

  async function checkDirectory() {
    if (checkingDir) return;
    const dir = dirInput.trim();
    if (!dir) {
      setDirFeedback({ ok: false, text: "请填写离线目录" });
      return;
    }
    setCheckingDir(true);
    setDirFeedback(null);
    try {
      const result = await checkDirRpc({ dir });
      if (result.ok) setDirFeedback({ ok: true, text: "目录有效，已检测到参考库文件。" });
      else setDirFeedback({ ok: false, text: `目录缺少必需文件：${result.missing.join("、")}` });
    } catch (error) {
      setDirFeedback({ ok: false, text: `目录检查失败：${errorMessage(error)}` });
    } finally {
      setCheckingDir(false);
    }
  }

  async function refreshBank() {
    if (refreshing) return;
    setRefreshing(true);
    setRefreshError(null);
    try {
      await refreshBankRpc({});
    } catch (error) {
      setRefreshError(errorMessage(error));
    } finally {
      setRefreshing(false);
    }
  }

  const sectionInfo = "主机级设置；用于计算模型指纹分布与校准概率。";
  let content: ReactNode;
  if (settings.status === "loading") {
    content = (
      <SettingsSection title="模型指纹" info={sectionInfo}>
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>正在读取模型指纹设置…</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  } else if (settings.status === "error") {
    content = (
      <Failure
        theme={theme}
        title="无法读取模型指纹设置。"
        detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => { void settings.reload(); }} />}
      />
    );
  } else if (settings.status === "invalid") {
    content = (
      <Failure
        theme={theme}
        title="已保存的模型指纹设置无法解析。"
        detail={`${settings.error} 原始数据仍保留。`}
        actions={
          <>
            <Action theme={theme} label="恢复默认设置" onPress={() => { void settings.reset(); }} />
            <Action theme={theme} label="重新读取" onPress={() => { void settings.reload(); }} />
          </>
        }
      />
    );
  } else {
    const { values, saving, saveError } = settings;
    const bank = status?.bank ?? null;
    const scheduler = status?.scheduler ?? null;
    const schedulerTargets = scheduler?.targets ?? [];
    const refreshingNow = refreshing || !!bank?.refreshing;
    const bankStatusLine = bank
      ? `${bankStateLabel(bank.state)} · 来源：${bankSourceLabel(bank.sourceKind)} · 构建：${formatDate(bank.builtAt)}`
      : "正在读取参考库状态…";
    const bankHint = bank ? `缓存更新：${formatDateTime(bank.cacheUpdatedAt)}` : undefined;
    const bankError = bank?.state === "error" ? bank.error ?? "参考库不可用" : refreshError;

    function targetLabelFor(key: string): string | null {
      const parsed = parseTargetKey(key);
      if (parsed?.kind === "paseo") {
        const found = targets?.models.find(model => model.key === key || (model.provider === parsed.provider && model.model === parsed.model));
        if (found) return found.model;
        return `${parsed.provider}/${parsed.model}`;
      }
      if (parsed?.kind === "profile") {
        const found = targets?.profiles.find(profile => profile.profileId === parsed.profileId);
        return found?.name ?? parsed.profileId;
      }
      if (parsed?.kind === "preset") {
        const found = targets?.presets.find(preset => preset.id === parsed.presetId);
        return found?.name ?? parsed.presetId;
      }
      const scheduled = schedulerTargets.find(item => item.key === key);
      return scheduled?.label ?? key;
    }

    function isMissingTarget(key: string): boolean {
      const scheduled = schedulerTargets.find(item => item.key === key);
      if (scheduled?.missing) return true;
      if (!targets) return false;
      const parsed = parseTargetKey(key);
      if (!parsed) return true;
      if (parsed.kind === "paseo") {
        return !targets.models.some(model => model.key === key || (model.provider === parsed.provider && model.model === parsed.model));
      }
      if (parsed.kind === "profile") return !targets.profiles.some(profile => profile.profileId === parsed.profileId);
      if (parsed.kind === "preset") return !targets.presets.some(preset => preset.id === parsed.presetId);
      return true;
    }

    const missingKeys = values.scheduleTargetKeys.filter(isMissingTarget);
    const knownKeys = values.scheduleTargetKeys.filter(key => !isMissingTarget(key));
    const candidateTargets: { key: string; label: string }[] = [];
    if (targets) {
      for (const model of targets.models) {
        candidateTargets.push({
          key: targetKey({ kind: "paseo", provider: model.provider, model: model.model }),
          label: `${model.providerLabel} / ${model.model}`,
        });
      }
      for (const profile of targets.profiles) {
        candidateTargets.push({
          key: targetKey({ kind: "profile", profileId: profile.profileId }),
          label: profile.name,
        });
      }
      for (const preset of targets.presets) {
        candidateTargets.push({
          key: targetKey({ kind: "preset", presetId: preset.id }),
          label: preset.name,
        });
      }
    }
    const availableTargets = candidateTargets.filter(item => !values.scheduleTargetKeys.includes(item.key));

    function addScheduleTarget(key: string) {
      if (values.scheduleTargetKeys.includes(key)) return;
      update({ scheduleTargetKeys: [...values.scheduleTargetKeys, key].slice(0, 50) });
      setTargetModalOpen(false);
    }

    function removeScheduleTarget(key: string) {
      update({ scheduleTargetKeys: values.scheduleTargetKeys.filter(item => item !== key) });
    }

    content = (
      <>
        <SettingsSection title="参考库" info={sectionInfo}>
          <SettingsCard>
            <SettingsSelect
              testID="fingerprint-settings-mode"
              label="加载模式"
              value={values.bankMode}
              options={[
                { value: "online", label: "在线（自动回退）" },
                { value: "offline", label: "离线目录" },
              ]}
              disabled={saving}
              onValueChange={value => update({ bankMode: value as FingerprintSettings["bankMode"] })}
            />
            <SettingsRow label="离线目录">
              <View style={{ width: compact ? 200 : 380, maxWidth: "100%", gap: 8 }}>
                <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 8 }}>
                  <TextField
                    theme={theme}
                    compact={compact}
                    testID="fingerprint-settings-offline-dir"
                    accessibilityLabel="离线目录"
                    value={dirInput}
                    onChangeText={text => { setDirInput(text); setDirFeedback(null); }}
                    onBlur={() => {
                      if (settings.status === "ready" && dirInput.trim() !== settings.values.bankOfflineDir) {
                        update({ bankOfflineDir: dirInput.trim() });
                      }
                    }}
                    placeholder="/path/to/bank"
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{ flex: compact ? undefined : 1, minWidth: 0 }}
                  />
                  <Button
                    theme={theme}
                    testID="fingerprint-settings-check-dir"
                    disabled={checkingDir}
                    onPress={() => { void checkDirectory(); }}
                    style={{
                      minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", alignItems: "center",
                      borderRadius: 8, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: small }}>{checkingDir ? "检查中…" : "检查目录"}</Text>
                  </Button>
                </View>
                {dirFeedback ? (
                  <Text
                    testID="fingerprint-settings-dir-feedback"
                    style={{ color: dirFeedback.ok ? colors.statusSuccess : colors.statusDanger, fontSize: small }}
                  >
                    {dirFeedback.text}
                  </Text>
                ) : null}
              </View>
            </SettingsRow>
            <SettingsSwitch
              testID="fingerprint-settings-auto-update"
              label="自动更新参考库"
              hint="每日检查更新（关闭后仅使用本地缓存）"
              value={values.bankAutoUpdate}
              disabled={saving}
              onValueChange={value => update({ bankAutoUpdate: value })}
            />
            <SettingsRow
              label="当前状态"
              hint={bankHint ? `${bankStatusLine}\n${bankHint}` : bankStatusLine}
              error={bankError}
            >
              <Button
                theme={theme}
                testID="fingerprint-settings-refresh-bank"
                disabled={refreshingNow}
                onPress={() => { void refreshBank(); }}
                style={{
                  minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center", alignItems: "center",
                  borderRadius: 8, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                  flexDirection: "row", gap: 6,
                }}
              >
                {refreshingNow ? <ActivityIndicator size="small" color={colors.foreground} /> : <Icon name="RefreshCw" size={14} color={colors.foreground} />}
                <Text style={{ color: colors.foreground, fontSize: small }}>立即刷新</Text>
              </Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="定时体检" info="按周期串行执行标准 3 轮默认思考检测；开启后立即执行一次。">
          <SettingsCard>
            <SettingsSwitch
              testID="fingerprint-settings-schedule-enabled"
              label="启用定时体检"
              hint="开启后立即对已选到期目标执行一次检测。"
              value={values.scheduleEnabled}
              disabled={saving}
              onValueChange={value => update({ scheduleEnabled: value })}
            />
            <SettingsSelect
              testID="fingerprint-settings-schedule-interval"
              label="检测周期"
              value={String(values.scheduleIntervalHours)}
              options={[
                { value: "6", label: "每 6 小时" },
                { value: "12", label: "每 12 小时" },
                { value: "24", label: "每 24 小时" },
              ]}
              disabled={saving}
              onValueChange={value => update({ scheduleIntervalHours: Number(value) as 6 | 12 | 24 })}
            />
            <SettingsRow
              label="体检目标"
              hint={`已选 ${knownKeys.length} 项（可多选 Paseo 模型 / 配置文件 / 外部预设）`}
            >
              <Button
                theme={theme}
                testID="fingerprint-settings-add-target"
                accessibilityRole="button"
                accessibilityLabel="添加目标"
                disabled={saving}
                onPress={() => setTargetModalOpen(true)}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 44 : 36,
                  paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                }}
              >
                <Icon name="Plus" size={14} color={colors.foreground} />
                <Text style={{ color: colors.foreground, fontSize: small }}>添加目标</Text>
              </Button>
            </SettingsRow>
            <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
              {knownKeys.length > 0 ? (
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                  {knownKeys.map(key => {
                    const label = targetLabelFor(key) ?? key;
                    return (
                      <Button
                        key={key}
                        theme={theme}
                        testID={`fingerprint-settings-target-${key}`}
                        accessibilityRole="button"
                        accessibilityLabel={`移除体检目标 ${label}`}
                        disabled={saving}
                        onPress={() => removeScheduleTarget(key)}
                        style={{
                          flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 36 : 28,
                          paddingHorizontal: 8, borderRadius: 12, backgroundColor: colors.surface2,
                          borderWidth: 1, borderColor: colors.border,
                        }}
                      >
                        <Icon name="Check" size={14} color={colors.statusSuccess} />
                        <Text style={{ color: colors.foreground, fontSize: small }}>{label}</Text>
                      </Button>
                    );
                  })}
                </View>
              ) : null}
              {missingKeys.map(key => {
                const label = targetLabelFor(key) ?? key;
                return (
                  <View key={key} style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                    <Icon name="TriangleAlert" size={16} color={colors.statusWarning} />
                    <Text style={{ flex: 1, minWidth: 140, color: colors.statusWarning, fontSize: small }}>
                      {`已删除目标 ${label} · 目标已缺失`}
                    </Text>
                    <Button
                      theme={theme}
                      testID={`fingerprint-settings-remove-missing-${key}`}
                      accessibilityRole="button"
                      accessibilityLabel={`移除缺失目标 ${label}`}
                      disabled={saving}
                      onPress={() => removeScheduleTarget(key)}
                      style={{
                        minHeight: compact ? 36 : 28, paddingHorizontal: 8, justifyContent: "center", borderRadius: 8,
                        backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                      }}
                    >
                      <Text style={{ color: colors.foreground, fontSize: small }}>移除</Text>
                    </Button>
                  </View>
                );
              })}
            </View>
            <SettingsRow
              label="调度状态"
              hint={scheduler
                ? `${scheduler.running ? "运行中" : "空闲"}${scheduler.nextDueAt ? ` · 下次检测：${formatDateTime(scheduler.nextDueAt)}` : ""}${scheduler.waitingForHost ? "\n等待主机连接以执行 Paseo 目标" : ""}`
                : "—"}
            />
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title="异常告警" info="仅定时体检触发系统通知与侧栏未读角标；手动检测不告警。">
          <SettingsCard>
            <SettingsSwitch
              testID="fingerprint-settings-alerts-muted"
              label="静音系统通知"
              hint="开启后不再弹出系统通知，侧栏未读角标仍照常计数。"
              value={values.alertsMuted}
              disabled={saving}
              onValueChange={value => update({ alertsMuted: value })}
            />
            {ALERT_VERDICTS.map(item => {
              const enabled = values.alertVerdicts.includes(item.code);
              return (
                <SettingsSwitch
                  key={item.code}
                  testID={`fingerprint-settings-alert-${item.code}`}
                  label={item.label}
                  value={enabled}
                  disabled={saving}
                  onValueChange={value => {
                    const next = ALERT_VERDICTS
                      .map(candidate => candidate.code)
                      .filter(code => code === item.code ? value : values.alertVerdicts.includes(code));
                    update({ alertVerdicts: next });
                  }}
                />
              );
            })}
          </SettingsCard>
        </SettingsSection>
        {saveError ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
            <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: small }}>{saveError}</Text>
            <Action theme={theme} label="重新读取" onPress={() => { void settings.reload(); }} />
          </View>
        ) : saving ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: small }}>正在保存…</Text>
          </View>
        ) : null}
        {targetModalOpen ? (
          <Modal title="添加体检目标" open onOpenChange={open => { if (!open) setTargetModalOpen(false); }}>
            <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }} style={{ flexShrink: 1, minHeight: 0 }}>
              <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ gap: 4 }}>
                {availableTargets.length === 0 ? (
                  <Text style={{ color: colors.foregroundMuted, fontSize: base }}>暂无可添加的目标。</Text>
                ) : availableTargets.map(item => (
                  <Button
                    key={item.key}
                    theme={theme}
                    testID={`fingerprint-settings-target-option-${item.key}`}
                    accessibilityRole="button"
                    accessibilityLabel={`添加 ${item.label}`}
                    onPress={() => addScheduleTarget(item.key)}
                    style={{
                      minHeight: compact ? 44 : 36, paddingHorizontal: 12, justifyContent: "center",
                      borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface1,
                    }}
                  >
                    <Text style={{ color: colors.foreground, fontSize: base }}>{item.label}</Text>
                  </Button>
                ))}
              </ScrollView>
            </Modal.Content>
          </Modal>
        ) : null}
      </>
    );
  }

  return (
    <View testID="fingerprint-settings" style={{ flex: 1, minHeight: 0 }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 0, paddingBottom: 32 }}>
        <View style={{ width: "100%", maxWidth: 760, alignSelf: "center", gap: 8 }}>
          {content}
        </View>
      </ScrollView>
    </View>
  );
}
