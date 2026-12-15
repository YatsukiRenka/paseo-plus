import type { PluginAgentSnapshot, PluginTheme } from "@getpaseo/plugin";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { ProviderIcon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import type { InferredProfile } from "../shared/match";
import { usageProfileId } from "../shared/profiles";
import type { ProfileView } from "../shared/types";
import type { useProfiles } from "./use-profiles";

const optionLabels: Record<string, string> = {
  temperature: "温度", topP: "采样概率", topK: "候选词数", maxTokens: "最大词元数",
  maxOutputTokens: "最大输出词元数", reasoningEffort: "推理强度", reasoningSummary: "推理摘要",
  verbosity: "详细程度", serviceTier: "服务等级", fastMode: "快速模式",
};

interface ProfilesProps {
  screen: PluginScreenProps;
  agents: readonly PluginAgentSnapshot[];
  config: ReturnType<typeof useProfiles>;
  inferred: ReadonlyMap<string, InferredProfile>;
  query: string;
  compact: boolean;
}

function Action({ theme, label, children, onPress, selected, disabled, style }: {
  theme: PluginTheme;
  label: string;
  children?: ReactNode;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const [focused, setFocused] = useState(false);
  const { colors, fontSize } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={({ pressed }) => ({
        flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32, paddingHorizontal: 8,
        borderRadius: 8, borderWidth: 2, borderColor: focused ? colors.accent : "transparent",
        backgroundColor: pressed || selected ? colors.surface2 : "transparent", ...style,
      })}
    >
      {children ?? <Text style={{ fontSize: fontSize?.base ?? 14, color: colors.accent }}>{label}</Text>}
    </Pressable>
  );
}

function ProfileDetail({ screen, profile, users, back }: {
  screen: PluginScreenProps;
  profile: ProfileView;
  users: readonly PluginAgentSnapshot[];
  back?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { theme, navigation, host, layout } = screen;
  const { colors, fontSize } = theme;
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const muted = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const prompt = profile.systemPrompt;
  const fields = [
    ["提供商", profile.provider], ["模型", profile.model], ["模式", profile.modeId],
    ["思考强度", profile.thinkingOptionId],
    ...profile.options
      .filter(([key, value]) => key !== "reasoningEffort" || value !== profile.thinkingOptionId)
      .map(([key, value]) => [optionLabels[key] ?? key, value]),
  ];
  return (
    <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12 }}>
      {back && <Action theme={theme} label="返回配置列表" onPress={back} style={{ alignSelf: "flex-start" }} />}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <ProviderIcon provider={profile.provider} hostId={host.id} size={20} color={colors.foreground} />
        <Text style={{ ...body, fontSize: fontSize?.lg ?? 16, fontWeight: "600", flex: 1 }}>{profile.name}</Text>
      </View>
      <View>
        {fields.map(([label, value]) => (
          <View key={label} style={{ flexDirection: "row", gap: 8, alignItems: "center", minHeight: 36 }}>
            <Text style={{ ...muted, width: 88 }}>{label}</Text>
            <Text selectable style={{ ...body, flex: 1 }}>{value ?? "—"}</Text>
          </View>
        ))}
      </View>
      {profile.notes && (
        <View style={{ gap: 4 }}>
          <Text style={muted}>备注</Text>
          <Text selectable style={body}>{profile.notes}</Text>
        </View>
      )}
      <View style={{ gap: 4, borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <Text style={muted}>系统提示词 · {prompt ? Array.from(prompt).length : 0} 字符</Text>
          {prompt && <Action theme={theme} label={expanded ? "收起" : "展开全文"} onPress={() => setExpanded(!expanded)} />}
        </View>
        <View style={{ backgroundColor: colors.surface0, padding: 12, borderRadius: 8 }}>
          <Text
            selectable
            numberOfLines={expanded ? undefined : 8}
            style={{ color: colors.foreground, fontSize: fontSize?.code ?? 13,
              fontFamily: layout.platform === "ios" ? "Menlo" : "monospace" }}
          >{prompt ?? "未设置"}</Text>
        </View>
      </View>
      <View style={{ gap: 4 }}>
        <Text style={muted}>使用中 {users.length}</Text>
        {!navigation && users.length > 0 && <Text style={muted}>当前版本不支持跳转</Text>}
        {users.map(agent => (
          <Action key={agent.id} theme={theme} label={`打开会话，${agent.title || "未命名"}`}
            disabled={!navigation} onPress={() => navigation?.openAgent({ agentId: agent.id, serverId: host.id })}>
            <Text style={{ ...body, flex: 1 }} numberOfLines={1}>{agent.title || "未命名"}</Text>
            <Text style={{ ...muted, color: navigation ? colors.accent : colors.foregroundMuted }}>打开会话</Text>
          </Action>
        ))}
      </View>
    </ScrollView>
  );
}

export function ProfilesView(props: ProfilesProps) {
  return <HostProfiles key={props.screen.host.id} {...props} />;
}

function HostProfiles({ screen, agents, query, compact, config, inferred }: ProfilesProps) {
  const { data, error, retry } = config;
  const [selectedId, select] = useState<string>();
  const { theme, host } = screen;
  const { colors, fontSize } = theme;
  const muted = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const search = query.trim().toLowerCase();
  const profiles = data?.filter(p => [p.name, p.provider, p.model, p.modeId, p.thinkingOptionId]
    .some(value => value?.toLowerCase().includes(search)));

  if (!data || !profiles?.length) {
    const message = error !== undefined ? `无法读取配置文件：${error}。检查主机连接后重试。`
      : !data ? "正在加载…" : data.length ? "没有符合条件的配置文件。" : "此主机尚无配置文件。在 Paseo 中创建后自动显示。";
    return (
      <View style={{ flex: 1, padding: 24, gap: 8, justifyContent: "center", alignItems: "center" }}>
        <Text style={{ ...muted, color: error !== undefined ? colors.statusDanger : colors.foregroundMuted }}>{message}</Text>
        {error !== undefined && <Action theme={theme} label="重试" onPress={retry} />}
      </View>
    );
  }

  const usage = new Map<string, PluginAgentSnapshot[]>();
  for (const agent of agents) {
    if (agent.hostId !== host.id) continue;
    const profileId = usageProfileId(agent, data, inferred.get(agent.id));
    if (!profileId) continue;
    const users = usage.get(profileId) ?? [];
    users.push(agent);
    usage.set(profileId, users);
  }
  const selected = profiles.find(p => p.id === selectedId) ?? (compact ? undefined : profiles[0]);
  const pane = { backgroundColor: colors.surface1, borderColor: colors.border, borderWidth: 1, borderRadius: 12 };
  return (
    <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: 12 }}>
      {(!compact || !selected) && (
        <ScrollView style={{ ...pane, flex: 2 }} contentContainerStyle={{ padding: 8 }}>
          {profiles.map(profile => {
            const count = usage.get(profile.id)?.length ?? 0;
            const model = profile.model ?? "默认模型";
            const mode = profile.modeId ?? "默认模式";
            return (
              <Action key={profile.id} theme={theme} selected={profile.id === selected?.id}
                label={`${profile.name}，${profile.provider}，${model}，${mode}，使用中 ${count}`}
                onPress={() => select(profile.id)} style={{ minHeight: compact ? 44 : 36 }}>
                <ProviderIcon provider={profile.provider} hostId={host.id} size={16} color={colors.foreground} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14, fontWeight: "500" }}>{profile.name}</Text>
                  {compact && <Text numberOfLines={1} style={muted}>{model} · {mode}</Text>}
                </View>
                {!compact && <Text numberOfLines={1} style={{ ...muted, flex: 1 }}>{model}</Text>}
                {!compact && <Text numberOfLines={1} style={{ ...muted, flex: 0.6 }}>{mode}</Text>}
                <Text style={muted}>使用中 {count}</Text>
              </Action>
            );
          })}
        </ScrollView>
      )}
      {selected && (
        <View style={{ ...pane, flex: 1, minWidth: compact ? 0 : 320 }}>
          <ProfileDetail key={selected.id} profile={selected} screen={screen} users={usage.get(selected.id) ?? []}
            back={compact ? () => select(undefined) : undefined} />
        </View>
      )}
    </View>
  );
}
