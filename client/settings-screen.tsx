import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsRow, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { LAST_SELECTED_PROFILE_ID } from "../shared/auto-profile";
import { autoProfileSettings, disclosureSettings, type DisclosureSettings } from "../shared/settings";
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
