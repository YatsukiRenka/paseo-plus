import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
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
  const info = "主机级设置，应用于当前主机新建的交互式会话。";

  if (settings.status === "loading") {
    return (
      <SettingsSection title="自动配置" info={info} testID="auto-profile-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>正在读取自动配置…</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle="自动配置" testID="auto-profile-settings" info={info} title="无法读取自动配置。" detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle="自动配置" testID="auto-profile-settings" info={info} title="已保存的自动配置无法解析。" detail={`${settings.error} 原始数据仍保留。`}
        actions={<>
          <Action theme={theme} label="恢复默认设置" onPress={() => void settings.reset()} />
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </>} />
    );
  }
  const profilesError = profiles.error?.message ?? state.error?.message ?? null;
  if (profilesError) {
    return (
      <Failure theme={theme} sectionTitle="自动配置" testID="auto-profile-settings" info={info} title="无法读取自动配置。" detail={profilesError}
        actions={<Action theme={theme} label="重新读取" onPress={() => { profiles.retry(); void state.retry(); }} />} />
    );
  }
  if (!profiles.data || !state.data) {
    return (
      <SettingsSection title="自动配置" info={info} testID="auto-profile-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>正在读取自动配置…</Text>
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
    { value: LAST_SELECTED_PROFILE_ID, label: "上次主动选择的配置文件" },
    ...profiles.data.map((profile) => ({ value: profile.id, label: profile.name })),
    ...(deleted ? [{ value: values.defaultProfileId, label: "配置文件已删除" }] : []),
  ];

  return (
    <SettingsSection title="自动配置" info={info} testID="auto-profile-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-auto-profile-enabled" label="新建会话默认注入配置文件"
          hint="仅应用于新建聊天；手动选择其他模型或配置文件时遵循当前选择。"
          value={values.enabled} disabled={saving}
          onValueChange={(value) => { void settings.save({ ...values, enabled: value }, revision); }} />
        <SettingsSelect testID="settings-auto-profile-default" label="默认配置文件"
          hint={deleted ? "指定配置文件已删除，请重新选择；当前不会注入默认配置。"
            : remembered ? `当前记忆：${remembered.name}` : "当前尚无记录"}
          value={values.defaultProfileId} options={options} disabled={!values.enabled || saving}
          onValueChange={(value) => { void settings.save({ ...values, defaultProfileId: value }, revision); }} />
        <SettingsRow testID="settings-auto-profile-remembered" label="上次主动选择的配置文件"
          hint={rememberedId && !remembered ? "记忆的配置文件已删除" : undefined}>
          <Text style={{ color: colors.foreground }}>{remembered?.name ?? "暂无记录"}</Text>
        </SettingsRow>
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>正在保存…</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}

function DisclosureDefaultsSection({ theme }: { theme: Theme }) {
  const settings = useSettings(disclosureSettings);
  const { colors, fontSize } = theme;

  if (settings.status === "loading") {
    return (
      <SettingsSection title="折叠默认值">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>正在读取设置…</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle="折叠默认值" title="无法读取折叠设置。" detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle="折叠默认值" title="已保存的折叠设置无法解析。" detail={`${settings.error} 原始数据仍保留。`}
        actions={<>
          <Action theme={theme} label="恢复默认设置" onPress={() => void settings.reset()} />
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </>} />
    );
  }

  const { values, revision, saving, saveError } = settings;
  function update(key: keyof DisclosureSettings, value: boolean) {
    void settings.save({ ...values, [key]: value }, revision);
  }
  return (
    <SettingsSection title="折叠默认值" info="这些默认值只保存在当前设备，不会同步到其他客户端。" testID="disclosure-settings">
      <SettingsCard>
        <SettingsSwitch label="默认折叠子代理" hint="收起父会话下的子代理，点击箭头可展开。"
          value={values.collapseSubagents} disabled={saving} testID="settings-collapse-subagents"
          onValueChange={value => update("collapseSubagents", value)} />
        <SettingsSwitch label="默认折叠主机" hint="侧栏与看板中的主机分组默认收起。"
          value={values.collapseHosts} disabled={saving} testID="settings-collapse-hosts"
          onValueChange={value => update("collapseHosts", value)} />
        <SettingsSwitch label="默认折叠项目" hint="项目分组默认收起，展开后仍可单独调整。"
          value={values.collapseProjects} disabled={saving} testID="settings-collapse-projects"
          onValueChange={value => update("collapseProjects", value)} />
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>正在保存…</Notice>
        </View>
      ) : (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>侧栏和看板共用默认值，分别在本机记住主机、项目和工作区的折叠状态。子代理和筛选时的手动调整不保存。</Notice>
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
  return (
    <TextInput
      testID={testID}
      value={value.toUpperCase()}
      editable={editable}
      placeholder="无"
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
  const info = "仅保存在当前设备；开启后在侧边栏聚焦会话标题时按单键触发。";
  useEffect(() => {
    if (settings.status !== "ready") setDuplicate(null);
  }, [settings.status]);

  if (settings.status === "loading") {
    return (
      <SettingsSection title="侧边栏快捷键" info={info} testID="shortcuts-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>正在读取快捷键设置…</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle="侧边栏快捷键" testID="shortcuts-settings" info={info} title="无法读取快捷键设置。" detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle="侧边栏快捷键" testID="shortcuts-settings" info={info} title="已保存的快捷键设置无法解析。" detail={`${settings.error} 原始数据仍保留。`}
        actions={<>
          <Action theme={theme} label="恢复默认设置" onPress={() => void settings.reset()} />
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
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
  const duplicateError = (field: ShortcutField) => activeDuplicate === field ? "快捷键不能与其他操作重复" : undefined;

  return (
    <SettingsSection title="侧边栏快捷键" info={info} testID="shortcuts-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-shortcuts-enabled" label="启用侧边栏单键快捷键"
          hint="默认关闭；关闭时聚焦会话行不会响应单键操作。"
          value={values.enabled} disabled={saving}
          onValueChange={(value) => {
            setDuplicate(null);
            void settings.save({ ...values, enabled: value }, revision);
          }} />
        <SettingsRow label="置顶 / 取消置顶会话树" hint="仅对顶层主会话生效；留空则停用此键。"
          error={duplicateError("pin")}>
          <ShortcutKeycap theme={theme} testID="settings-shortcut-pin" value={values.pin}
            editable={values.enabled && !saving}
            onChangeText={(text) => updateKey("pin", text)} />
        </SettingsRow>
        <SettingsRow label="归档当前会话" hint="弹出会话归档确认；留空则停用此键。"
          error={duplicateError("archiveSession")}>
          <ShortcutKeycap theme={theme} testID="settings-shortcut-archive-session" value={values.archiveSession}
            editable={values.enabled && !saving}
            onChangeText={(text) => updateKey("archiveSession", text)} />
        </SettingsRow>
        <SettingsRow label="归档整个工作区" hint="弹出工作区整体归档确认；留空则停用此键。"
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
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>正在保存…</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}

function WorktreePlacementSection({ theme }: { theme: Theme }) {
  const settings = useSettings(worktreePlacementSettings);
  const { colors, fontSize } = theme;
  const info = "主机级设置，应用于当前主机通过 Paseo 新建的 Git Worktree。";

  if (settings.status === "loading") {
    return (
      <SettingsSection title="Worktree 目录" info={info} testID="worktree-placement-settings">
        <SettingsCard>
          <View style={{ padding: 12 }}>
            <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.base ?? 14 }}>正在读取 Worktree 目录设置…</Text>
          </View>
        </SettingsCard>
      </SettingsSection>
    );
  }
  if (settings.status === "error") {
    return (
      <Failure theme={theme} sectionTitle="Worktree 目录" testID="worktree-placement-settings" info={info} title="无法读取 Worktree 目录设置。" detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} sectionTitle="Worktree 目录" testID="worktree-placement-settings" info={info} title="已保存的 Worktree 目录设置无法解析。" detail={`${settings.error} 原始数据仍保留。`}
        actions={<>
          <Action theme={theme} label="恢复默认设置" onPress={() => void settings.reset()} />
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </>} />
    );
  }

  const { values, revision, saving, saveError } = settings;
  return (
    <SettingsSection title="Worktree 目录" info={info} testID="worktree-placement-settings">
      <SettingsCard>
        <SettingsSwitch testID="settings-worktree-placement-enabled" label="将新建 Worktree 放在项目内 .worktree 目录"
          hint="默认关闭；开启后新建 Worktree 落在 <仓库根目录>/.worktree/<名称>，不再占用默认目录。"
          value={values.enabled} disabled={saving}
          onValueChange={(value) => { void settings.save({ ...values, enabled: value }, revision); }} />
        <SettingsSwitch testID="settings-worktree-placement-exclude" label="自动将 .worktree/ 写入 .git/info/exclude"
          hint="仅本地生效，不修改仓库 .gitignore，避免 .worktree/ 出现在 git status 中。"
          value={values.addToGitExclude} disabled={!values.enabled || saving}
          onValueChange={(value) => { void settings.save({ ...values, addToGitExclude: value }, revision); }} />
      </SettingsCard>
      {saveError ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8, gap: 8 }}>
          <Text accessibilityRole="alert" style={{ color: colors.statusDanger, fontSize: fontSize?.sm ?? 12 }}>
            {saveError}
          </Text>
          <Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />
        </View>
      ) : saving ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <Notice theme={theme}>正在保存…</Notice>
        </View>
      ) : null}
    </SettingsSection>
  );
}
