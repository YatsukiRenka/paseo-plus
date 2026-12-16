import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { disclosureSettings, type DisclosureSettings } from "../shared/settings";
import { Button } from "./agent-detail";

type Theme = PluginSurfaceProps["theme"];

function Notice({ theme, children }: { theme: Theme; children: ReactNode }) {
  const { colors, fontSize } = theme;
  return (
    <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 }}>
      {children}
    </Text>
  );
}

function Failure({ theme, title, detail, actions }: {
  theme: Theme; title: string; detail: string; actions: ReactNode;
}) {
  const { colors, fontSize } = theme;
  return (
    <SettingsSection title="折叠默认值">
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

export function DisclosureSettingsScreen({ theme }: PluginSurfaceProps) {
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
      <Failure theme={theme} title="无法读取折叠设置。" detail={settings.error}
        actions={<Action theme={theme} label="重新读取" onPress={() => void settings.reload()} />} />
    );
  }
  if (settings.status === "invalid") {
    return (
      <Failure theme={theme} title="已保存的折叠设置无法解析。" detail={`${settings.error} 原始数据仍保留。`}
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
