import { useRpc, useSettings, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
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
import { messages, type Translate } from "./translations";
import {
  errorMessage,
  formatDate,
  formatDateTime,
} from "./use-fingerprint";

type Theme = PluginScreenProps["theme"];

function Failure({ theme, t, title, detail, actions }: {
  theme: Theme;
  t: Translate;
  title: string;
  detail: string;
  actions: ReactNode;
}) {
  const { colors, fontSize } = theme;
  return (
    <SettingsSection title={t("fingerprint.settings.sectionTitle")} info={t("fingerprint.settings.sectionInfo")}>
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

const ALERT_VERDICTS: { code: "same_family_downgrade" | "cross_family_substitution" | "not_model"; labelKey: "fingerprint.settings.alertSameFamily" | "fingerprint.settings.alertCrossFamily" | "fingerprint.settings.alertNotModel" }[] = [
  { code: "same_family_downgrade", labelKey: "fingerprint.settings.alertSameFamily" },
  { code: "cross_family_substitution", labelKey: "fingerprint.settings.alertCrossFamily" },
  { code: "not_model", labelKey: "fingerprint.settings.alertNotModel" },
];

function bankStateLabel(state: BankStatus["state"], t: Translate): string {
  if (state === "ready") return t("fingerprint.settings.bankState.ready");
  if (state === "loading") return t("fingerprint.settings.bankState.loading");
  if (state === "unloaded") return t("fingerprint.settings.bankState.unloaded");
  return t("fingerprint.settings.bankState.error");
}

function bankSourceLabel(source: BankStatus["sourceKind"], t: Translate): string {
  if (source === "remote") return t("fingerprint.settings.bankSource.remote");
  if (source === "cache") return t("fingerprint.settings.bankSource.cache");
  if (source === "offline_dir") return t("fingerprint.settings.bankSource.offlineDir");
  return "—";
}

export function FingerprintSettings({ theme, compact, status, targets }: {
  theme: Theme;
  compact: boolean;
  status: StatusEvent | null;
  targets?: TargetsResult;
}) {
  const { t } = useTranslation(messages);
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
      setDirFeedback({ ok: false, text: t("fingerprint.settings.dirRequired") });
      return;
    }
    setCheckingDir(true);
    setDirFeedback(null);
    try {
      const result = await checkDirRpc({ dir });
      if (result.ok) setDirFeedback({ ok: true, text: t("fingerprint.settings.dirValid") });
      else setDirFeedback({ ok: false, text: t("fingerprint.settings.dirMissing", { missing: result.missing.join(t("fingerprint.settings.listSeparator")) }) });
    } catch (error) {
      setDirFeedback({ ok: false, text: t("fingerprint.settings.dirCheckFailed", { error: errorMessage(error) }) });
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

  const sectionInfo = t("fingerprint.settings.sectionInfo");
  let content: ReactNode;
  if (settings.status === "loading") {
    content = (
      <SettingsSection title={t("fingerprint.settings.sectionTitle")} info={sectionInfo}>
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.settings.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  } else if (settings.status === "error") {
    content = (
      <Failure
        theme={theme}
        t={t}
        title={t("fingerprint.settings.loadErrorTitle")}
        detail={settings.error}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => { void settings.reload(); }} />}
      />
    );
  } else if (settings.status === "invalid") {
    content = (
      <Failure
        theme={theme}
        t={t}
        title={t("fingerprint.settings.parseErrorTitle")}
        detail={t("common.rawDataPreserved", { error: settings.error })}
        actions={
          <>
            <Action theme={theme} label={t("common.resetDefaults")} onPress={() => { void settings.reset(); }} />
            <Action theme={theme} label={t("common.reload")} onPress={() => { void settings.reload(); }} />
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
      ? t("fingerprint.settings.bankStatusLine", {
          state: bankStateLabel(bank.state, t),
          source: bankSourceLabel(bank.sourceKind, t),
          built: formatDate(bank.builtAt),
        })
      : t("fingerprint.settings.loadingBankStatus");
    const bankHint = bank ? t("fingerprint.settings.cacheUpdated", { time: formatDateTime(bank.cacheUpdatedAt) }) : undefined;
    const bankError = bank?.state === "error" ? bank.error ?? t("fingerprint.settings.bankUnavailable") : refreshError;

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
        <SettingsSection title={t("fingerprint.settings.bankSectionTitle")} info={sectionInfo}>
          <SettingsCard>
            <SettingsSelect
              testID="fingerprint-settings-mode"
              label={t("fingerprint.settings.loadMode")}
              value={values.bankMode}
              options={[
                { value: "online", label: t("fingerprint.settings.onlineAuto") },
                { value: "offline", label: t("fingerprint.settings.offlineDir") },
              ]}
              disabled={saving}
              onValueChange={value => update({ bankMode: value as FingerprintSettings["bankMode"] })}
            />
            <SettingsRow label={t("fingerprint.settings.offlineDir")}>
              <View style={{ width: compact ? 200 : 380, maxWidth: "100%", gap: 8 }}>
                <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 8 }}>
                  <TextField
                    theme={theme}
                    compact={compact}
                    testID="fingerprint-settings-offline-dir"
                    accessibilityLabel={t("fingerprint.settings.offlineDir")}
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
                    <Text style={{ color: colors.foreground, fontSize: small }}>{checkingDir ? t("fingerprint.settings.checkingDir") : t("fingerprint.settings.checkDir")}</Text>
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
              label={t("fingerprint.settings.autoUpdateBank")}
              hint={t("fingerprint.settings.autoUpdateBankHint")}
              value={values.bankAutoUpdate}
              disabled={saving}
              onValueChange={value => update({ bankAutoUpdate: value })}
            />
            <SettingsRow
              label={t("fingerprint.settings.currentStatus")}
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
                <Text style={{ color: colors.foreground, fontSize: small }}>{t("fingerprint.run.refreshNow")}</Text>
              </Button>
            </SettingsRow>
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title={t("fingerprint.settings.scheduleTitle")} info={t("fingerprint.settings.scheduleInfo")}>
          <SettingsCard>
            <SettingsSwitch
              testID="fingerprint-settings-schedule-enabled"
              label={t("fingerprint.settings.scheduleEnabled")}
              hint={t("fingerprint.settings.scheduleEnabledHint")}
              value={values.scheduleEnabled}
              disabled={saving}
              onValueChange={value => update({ scheduleEnabled: value })}
            />
            <SettingsSelect
              testID="fingerprint-settings-schedule-interval"
              label={t("fingerprint.settings.interval")}
              value={String(values.scheduleIntervalHours)}
              options={[
                { value: "6", label: t("fingerprint.settings.every6") },
                { value: "12", label: t("fingerprint.settings.every12") },
                { value: "24", label: t("fingerprint.settings.every24") },
              ]}
              disabled={saving}
              onValueChange={value => update({ scheduleIntervalHours: Number(value) as 6 | 12 | 24 })}
            />
            <SettingsRow
              label={t("fingerprint.settings.scheduleTargets")}
              hint={t("fingerprint.settings.selectedCount", { count: knownKeys.length })}
            >
              <Button
                theme={theme}
                testID="fingerprint-settings-add-target"
                accessibilityRole="button"
                accessibilityLabel={t("fingerprint.settings.addTargetAria")}
                disabled={saving}
                onPress={() => setTargetModalOpen(true)}
                style={{
                  flexDirection: "row", alignItems: "center", gap: 4, minHeight: compact ? 44 : 36,
                  paddingHorizontal: 12, borderRadius: 8, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                }}
              >
                <Icon name="Plus" size={14} color={colors.foreground} />
                <Text style={{ color: colors.foreground, fontSize: small }}>{t("fingerprint.settings.addTarget")}</Text>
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
                        accessibilityLabel={t("fingerprint.settings.removeTargetAria", { label })}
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
                      {t("fingerprint.settings.missingTarget", { label })}
                    </Text>
                    <Button
                      theme={theme}
                      testID={`fingerprint-settings-remove-missing-${key}`}
                      accessibilityRole="button"
                      accessibilityLabel={t("fingerprint.settings.removeMissingAria", { label })}
                      disabled={saving}
                      onPress={() => removeScheduleTarget(key)}
                      style={{
                        minHeight: compact ? 36 : 28, paddingHorizontal: 8, justifyContent: "center", borderRadius: 8,
                        backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border,
                      }}
                    >
                      <Text style={{ color: colors.foreground, fontSize: small }}>{t("fingerprint.settings.remove")}</Text>
                    </Button>
                  </View>
                );
              })}
            </View>
            <SettingsRow
              label={t("fingerprint.settings.schedulerStatus")}
              hint={scheduler
                ? `${scheduler.running ? t("fingerprint.settings.schedulerRunning") : t("fingerprint.settings.schedulerIdle")}${scheduler.nextDueAt ? t("fingerprint.settings.schedulerNextDue", { time: formatDateTime(scheduler.nextDueAt) }) : ""}${scheduler.waitingForHost ? t("fingerprint.settings.schedulerWaitingHost") : ""}`
                : "—"}
            />
          </SettingsCard>
        </SettingsSection>

        <SettingsSection title={t("fingerprint.settings.alertsTitle")} info={t("fingerprint.settings.alertsInfo")}>
          <SettingsCard>
            <SettingsSwitch
              testID="fingerprint-settings-alerts-muted"
              label={t("fingerprint.settings.muteNotifications")}
              hint={t("fingerprint.settings.muteNotificationsHint")}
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
                  label={t(item.labelKey)}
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
            <Action theme={theme} label={t("common.reload")} onPress={() => { void settings.reload(); }} />
          </View>
        ) : saving ? (
          <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: small }}>{t("common.saving")}</Text>
          </View>
        ) : null}
        {targetModalOpen ? (
          <Modal title={t("fingerprint.settings.addTargetModal")} open onOpenChange={open => { if (!open) setTargetModalOpen(false); }}>
            <Modal.Content contentContainerStyle={{ padding: 16, gap: 8 }} style={{ flexShrink: 1, minHeight: 0 }}>
              <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={{ gap: 4 }}>
                {availableTargets.length === 0 ? (
                  <Text style={{ color: colors.foregroundMuted, fontSize: base }}>{t("fingerprint.settings.noAvailableTargets")}</Text>
                ) : availableTargets.map(item => (
                  <Button
                    key={item.key}
                    theme={theme}
                    testID={`fingerprint-settings-target-option-${item.key}`}
                    accessibilityRole="button"
                    accessibilityLabel={t("fingerprint.settings.addTargetOptionAria", { label: item.label })}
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
