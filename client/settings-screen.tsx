import { useSettings, useTranslation, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { LAST_SELECTED_PROFILE_ID } from "../shared/auto-profile";
import {
  autoProfileSettings, disclosureSettings, hasDuplicateShortcuts, normalizeShortcutKey, sidebarShortcutsSettings,
  worktreePlacementSettings,
  type DisclosureSettings, type SidebarShortcutsSettings,
} from "../shared/settings";
import { PLUGIN_VERSION } from "../shared/version";
import { Button } from "./agent-detail";
import { messages } from "./translations";
import { useAgentProfiles } from "./use-agent-profiles";
import { useAutoProfileState } from "./use-auto-profile-state";

type Theme = PluginSurfaceProps["theme"];

function Notice({ theme, children }: { theme: Theme; children: ReactNode }) {
  const { colors, fontSize } = theme;
  return (
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>
      {children}
    </Text>
  );
}

function Failure({ theme, sectionTitle, testID, info, title, detail, actions }: {
  theme: Theme; sectionTitle: string; testID?: string; info?: ReactNode; title: string; detail: string; actions: ReactNode;
}) {
  const { colors, fontSize } = theme;
  return (
    <SettingsSection title={sectionTitle} info={info} testID={testID}>
      <SettingsCard>
        <View style={{ padding: 12, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.base ?? 14 }}>
            {title}
          </Text>
          <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>{detail}</Text>
          <View style={{ flexDirection: "row", gap: 8 }}>{actions}</View>
        </View>
      </SettingsCard>
    </SettingsSection>
  );
}

function Action({ theme, label, onPress }: { theme: Theme; label: string; onPress(): void }) {
  const { colors, fontSize } = theme;
  return (
    <Button theme={theme} onPress={onPress}
      style={{ paddingHorizontal: 12, minHeight: 36, backgroundColor: colors.surface2 }}>
      <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>{label}</Text>
    </Button>
  );
}

export function DisclosureSettingsScreen({ theme, host }: PluginSurfaceProps) {
  return (
    <View style={{ gap: 8 }}>
      <AutoProfileSettingsSection key={host.id} theme={theme} />
      <DisclosureDefaultsSection theme={theme} />
      <SidebarShortcutsSection theme={theme} />
      <WorktreePlacementSection key={`worktree-${host.id}`} theme={theme} />
      <View style={{ paddingHorizontal: 12, paddingTop: 4 }} testID="paseo-plus-version">
        <Notice theme={theme}>Paseo Plus v{PLUGIN_VERSION}</Notice>
      </View>
    </View>
  );
}

function AutoProfileSettingsSection({ theme }: { theme: Theme }) {
  const settings = useSettings(autoProfileSettings);
  const profiles = useAgentProfiles();
  const state = useAutoProfileState();
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  const info = t("settings.autoProfile.info");
  const title = t("settings.autoProfile.title");

  if (settings.status === "loading") {
    return (
      <SettingsSection title={title} info={info} testID="auto-profile-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>{t("settings.autoProfile.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="auto-profile-settings" info={info}
        title={t("settings.autoProfile.loadErrorTitle")} detail={settings.error}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="auto-profile-settings" info={info}
        title={t("settings.autoProfile.parseErrorTitle")}
        detail={t("common.rawDataPreserved", { error: settings.error })}
        actions={<>
          <Action theme={theme} label={t("common.resetDefaults")} onPress={() => void settings.reset()} />
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </>} />
    );
  }
  const profilesError = profiles.error?.message ?? state.error?.message ?? null;
  if (profilesError) {
    return (
      <Failure theme={theme} sectionTitle={title} testID="auto-profile-settings" info={info}
        title={t("settings.autoProfile.loadErrorTitle")} detail={profilesError}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => { profiles.retry(); void state.retry(); }} />} />
    );
  }
  if (!profiles.data || !state.data) {
    return (
      <SettingsSection title={title} info={info} testID="auto-profile-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>{t("settings.autoProfile.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }

  const { values, revision, saving, saveError } = settings;
  const rememberedId = state.data.lastSelectedProfileId;
  const remembered = profiles.data.find((profile) => profile.id === rememberedId);
  const deleted = values.defaultProfileId !== LAST_SELECTED_PROFILE_ID &&
    !profiles.data.some((profile) => profile.id === values.defaultProfileId);
  const options = [
    { value: LAST_SELECTED_PROFILE_ID, label: t("settings.autoProfile.rememberedOption") },
    ...profiles.data.map((profile) => ({ value: profile.id, label: profile.name })),
    ...(deleted ? [{ value: values.defaultProfileId, label: t("settings.autoProfile.deletedOption") }] : []),
  ];

  return (
    <SettingsSection title={title} info={info} testID="auto-profile-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-auto-profile-enabled" label={t("settings.autoProfile.enabledLabel")}
          hint={t("settings.autoProfile.enabledHint")}
          value={values.enabled} disabled={saving}
          onValueChange={(value) => { void settings.save({ ...values, enabled: value }, revision); }} />
        <SettingsSelect testID="settings-auto-profile-default" label={t("settings.autoProfile.defaultProfile")}
          hint={deleted ? t("settings.autoProfile.deletedDefaultHint")
            : remembered ? t("settings.autoProfile.rememberedHint", { name: remembered.name })
              : t("settings.autoProfile.noRemembered")}
          value={values.defaultProfileId} options={options} disabled={!values.enabled || saving}
          onValueChange={(value) => { void settings.save({ ...values, defaultProfileId: value }, revision); }} />
        <SettingsRow testID="settings-auto-profile-remembered" label={t("settings.autoProfile.rememberedOption")}
          hint={rememberedId && !remembered ? t("settings.autoProfile.rememberedDeleted") : undefined}>
          <Text style={{ color: colors.foreground }}>{remembered?.name ?? t("settings.autoProfile.noRecord")}</Text>
        </SettingsRow>
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>{t("common.saving")}</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}

function DisclosureDefaultsSection({ theme }: { theme: Theme }) {
  const settings = useSettings(disclosureSettings);
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  const title = t("settings.disclosure.title");

  if (settings.status === "loading") {
    return (
      <SettingsSection title={title}>
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>{t("settings.disclosure.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle={title} title={t("settings.disclosure.loadErrorTitle")} detail={settings.error}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle={title} title={t("settings.disclosure.parseErrorTitle")}
        detail={t("common.rawDataPreserved", { error: settings.error })}
        actions={<>
          <Action theme={theme} label={t("common.resetDefaults")} onPress={() => void settings.reset()} />
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </>} />
    );
  }

  const { values, revision, saving, saveError } = settings;
  function update(key: keyof DisclosureSettings, value: boolean) {
    void settings.save({ ...values, [key]: value }, revision);
  }
  return (
    <SettingsSection title={title} info={t("settings.disclosure.info")} testID="disclosure-settings">
      <SettingsCard>
        <SettingsSwitch label={t("settings.disclosure.collapseSubagentsLabel")} hint={t("settings.disclosure.collapseSubagentsHint")}
          value={values.collapseSubagents} disabled={saving} testID="settings-collapse-subagents"
          onValueChange={value => update("collapseSubagents", value)} />
        <SettingsSwitch label={t("settings.disclosure.collapseHostsLabel")} hint={t("settings.disclosure.collapseHostsHint")}
          value={values.collapseHosts} disabled={saving} testID="settings-collapse-hosts"
          onValueChange={value => update("collapseHosts", value)} />
        <SettingsSwitch label={t("settings.disclosure.collapseProjectsLabel")} hint={t("settings.disclosure.collapseProjectsHint")}
          value={values.collapseProjects} disabled={saving} testID="settings-collapse-projects"
          onValueChange={value => update("collapseProjects", value)} />
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>{t("common.saving")}</Notice>
        </View>
      ) : (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>{t("settings.disclosure.note")}</Notice>
        </View>
      )}
    </SettingsSection>
  );
}

type ShortcutField = "pin" | "archiveSession" | "archiveWorkspace";

function ShortcutKeycap({ theme, value, editable, testID, onChangeText }: {
  theme: Theme; value: string; editable: boolean; testID: string; onChangeText(text: string): void;
}) {
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  return (
    <TextInput
      testID={testID}
      value={value.toUpperCase()}
      editable={editable}
      placeholder={t("settings.shortcuts.emptyKeyPlaceholder")}
      placeholderTextColor={colors.foregroundMuted}
      maxLength={2}
      autoCapitalize="characters"
      autoCorrect={false}
      onChangeText={onChangeText}
      style={{
        width: 48, height: 30, padding: 0, textAlign: "center",
        color: colors.foreground, fontSize: fontSize?.base ?? 14, fontWeight: "700",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        borderWidth: 1, borderColor: colors.border, borderRadius: 6, backgroundColor: colors.surface2,
        opacity: editable ? 1 : 0.5,
      }}
    />
  );
}

function SidebarShortcutsSection({ theme }: { theme: Theme }) {
  const settings = useSettings(sidebarShortcutsSettings);
  const [duplicate, setDuplicate] = useState<{ revision: string; field: ShortcutField } | null>(null);
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  const info = t("settings.shortcuts.info");
  const title = t("settings.shortcuts.title");
  useEffect(() => {
    if (settings.status !== "ready") setDuplicate(null);
  }, [settings.status]);

  if (settings.status === "loading") {
    return (
      <SettingsSection title={title} info={info} testID="shortcuts-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>{t("settings.shortcuts.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="shortcuts-settings" info={info}
        title={t("settings.shortcuts.loadErrorTitle")} detail={settings.error}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="shortcuts-settings" info={info}
        title={t("settings.shortcuts.parseErrorTitle")}
        detail={t("common.rawDataPreserved", { error: settings.error })}
        actions={<>
          <Action theme={theme} label={t("common.resetDefaults")} onPress={() => void settings.reset()} />
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </>} />
    );
  }

  const { values, revision, saving, saveError } = settings;
  const activeDuplicate = duplicate?.revision === revision ? duplicate.field : null;
  function updateKey(field: ShortcutField, text: string) {
    const nextKey = normalizeShortcutKey(text, values[field]);
    if (nextKey === null) return;
    const next: SidebarShortcutsSettings = { ...values, [field]: nextKey };
    if (hasDuplicateShortcuts(next)) {
      setDuplicate({ revision, field });
      return;
    }
    setDuplicate(null);
    void settings.save(next, revision);
  }
  const duplicateError = (field: ShortcutField) => activeDuplicate === field ? t("settings.shortcuts.duplicateError") : undefined;

  return (
    <SettingsSection title={title} info={info} testID="shortcuts-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-shortcuts-enabled" label={t("settings.shortcuts.enabledLabel")}
          hint={t("settings.shortcuts.enabledHint")}
          value={values.enabled} disabled={saving}
          onValueChange={(value) => {
            setDuplicate(null);
            void settings.save({ ...values, enabled: value }, revision);
          }} />
        <SettingsRow label={t("settings.shortcuts.pinLabel")} hint={t("settings.shortcuts.pinHint")}
          error={duplicateError("pin")}>
          <ShortcutKeycap theme={theme} testID="settings-shortcut-pin" value={values.pin}
            editable={values.enabled && !saving}
            onChangeText={(text) => updateKey("pin", text)} />
        </SettingsRow>
        <SettingsRow label={t("settings.shortcuts.archiveSessionLabel")} hint={t("settings.shortcuts.archiveSessionHint")}
          error={duplicateError("archiveSession")}>
          <ShortcutKeycap theme={theme} testID="settings-shortcut-archive-session" value={values.archiveSession}
            editable={values.enabled && !saving}
            onChangeText={(text) => updateKey("archiveSession", text)} />
        </SettingsRow>
        <SettingsRow label={t("settings.shortcuts.archiveWorkspaceLabel")} hint={t("settings.shortcuts.archiveWorkspaceHint")}
          error={duplicateError("archiveWorkspace")}>
          <ShortcutKeycap theme={theme} testID="settings-shortcut-archive-workspace" value={values.archiveWorkspace}
            editable={values.enabled && !saving}
            onChangeText={(text) => updateKey("archiveWorkspace", text)} />
        </SettingsRow>
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>{t("common.saving")}</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}

function WorktreePlacementSection({ theme }: { theme: Theme }) {
  const settings = useSettings(worktreePlacementSettings);
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  const info = t("settings.worktree.info");
  const title = t("settings.worktree.title");

  if (settings.status === "loading") {
    return (
      <SettingsSection title={title} info={info} testID="worktree-placement-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>{t("settings.worktree.loading")}</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="worktree-placement-settings" info={info}
        title={t("settings.worktree.loadErrorTitle")} detail={settings.error}
        actions={<Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle={title} testID="worktree-placement-settings" info={info}
        title={t("settings.worktree.parseErrorTitle")}
        detail={t("common.rawDataPreserved", { error: settings.error })}
        actions={<>
          <Action theme={theme} label={t("common.resetDefaults")} onPress={() => void settings.reset()} />
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </>} />
    );
  }

  const { values, revision, saving, saveError } = settings;
  return (
    <SettingsSection title={title} info={info} testID="worktree-placement-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-worktree-placement-enabled" label={t("settings.worktree.enabledLabel")}
          hint={t("settings.worktree.enabledHint")}
          value={values.enabled} disabled={saving}
          onValueChange={(value) => { void settings.save({ ...values, enabled: value }, revision); }} />
        <SettingsSwitch testID="settings-worktree-placement-exclude" label={t("settings.worktree.excludeLabel")}
          hint={t("settings.worktree.excludeHint")}
          value={values.addToGitExclude} disabled={!values.enabled || saving}
          onValueChange={(value) => { void settings.save({ ...values, addToGitExclude: value }, revision); }} />
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label={t("common.reload")} onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>{t("common.saving")}</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}
