import { useHosts, useTranslation, type PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useState, type ReactNode } from "react";
import { Pressable, Text, View, type PressableProps } from "react-native";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "../shared/types";
import { agentStatus, defaultFilter } from "./status";
import { StatusGlyph, type StatusValue } from "./status-glyph";
import { messages } from "./translations";
import { UsageDetail } from "./usage-detail";
import { usageDetails } from "./usage-format";
import { useTeamData } from "./use-team-data";
import { useUsage } from "./use-usage";

type Theme = PluginScreenProps["theme"];

export function Button({ theme, style, ...props }: PressableProps & { theme: Theme }) {
  const [focus, setFocus] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      {...props}
      onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}
      style={state => [
        { borderRadius: 8, opacity: props.disabled ? 0.5 : state.pressed ? 0.7 : 1 },
        typeof style === "function" ? style(state) : style,
        focus && { outlineWidth: 2, outlineColor: theme.colors.accent, outlineOffset: -2, outlineStyle: "solid" },
      ]}
    />
  );
}

export function Status({ theme, value }: { theme: Theme; value: StatusValue }) {
  return (
    <View style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
      <StatusGlyph value={value} />
      <Text style={{ fontSize: theme.fontSize?.sm ?? 12, color: theme.colors.foreground }}>{value.text}</Text>
    </View>
  );
}

type DetailProps = {
  screen: PluginScreenProps;
  agent: PluginAgentSnapshot;
  profile: string | null;
  agents: readonly PluginAgentSnapshot[];
  workspace?: PluginWorkspaceSnapshot;
  usage: ReturnType<typeof useUsage>;
  usageHint?: string;
  select: (id: string, hostId?: string) => void;
};

export function AgentDetail({ screen, agent, profile, agents, workspace, usage, usageHint, select }: DetailProps) {
  const { theme, host, navigation } = screen;
  const { colors, fontSize } = theme;
  const { t, locale } = useTranslation(messages);
  const parent = agents.find(item => item.id === agent.parentAgentId && item.hostId === agent.hostId);
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const caption = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const field = (label: string, value: ReactNode) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 }}>
      <Text style={[caption, { width: 88 }]}>{label}</Text>
      <View style={{ flex: 1 }}>{typeof value === "string" ? <Text selectable style={body}>{value}</Text> : value}</View>
    </View>
  );
  const action = { flex: 1, minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 } as const;
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text selectable style={{ flex: 1, color: colors.foreground, fontSize: fontSize?.lg ?? 16, fontWeight: "600" }}>
          {agent.title || t("common.untitled")}
        </Text>
        <Status theme={theme} value={agentStatus(agent, colors, locale)} />
      </View>
      <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 12 }}>
        {field(t("detail.workspace"), workspace?.name || agent.workspaceId)}
        {workspace?.branch && field(t("detail.branch"), <Text selectable style={{ color: colors.foreground, fontSize: fontSize?.code ?? 13, fontFamily: "monospace" }}>
          {workspace.branch}{workspace.kind === "worktree" ? t("detail.worktreeSuffix") : ""}
        </Text>)}
        {field(t("detail.profile"), profile ?? t("common.unlabeled"))}
        {field(t("detail.provider"), agent.provider)}
        {field(t("detail.model"), agent.model || "—")}
        {agent.currentModeId && field(t("detail.mode"), agent.currentModeId)}
        {agent.thinkingOptionId && field(t("detail.thinking"), agent.thinkingOptionId)}
        {parent && field(t("detail.parent"), <Button theme={theme} onPress={() => select(parent.id, parent.hostId)}
          style={{ flexDirection: "row", alignItems: "center", minHeight: 36 }}>
          <Text style={[body, { flexShrink: 1 }]}>{parent.title || t("common.untitled")}</Text>
          <Icon name="ChevronRight" size={16} color={colors.foregroundMuted} />
        </Button>)}
      </View>
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Button theme={theme} disabled={!navigation} style={[action, { backgroundColor: colors.accent }]}
          onPress={() => navigation?.openAgent({ agentId: agent.id, serverId: agent.hostId })}>
          <Icon name="ExternalLink" size={16} color={colors.accentForeground} />
          <Text style={[body, { color: colors.accentForeground }]}>{t("common.openSession")}</Text>
        </Button>
        <Button theme={theme} disabled={!navigation} style={[action, { borderWidth: 1, borderColor: colors.border }]}
          onPress={() => navigation?.openWorkspace({ workspaceId: agent.workspaceId, serverId: agent.hostId })}>
          <Icon name="FolderOpen" size={16} color={colors.foreground} />
          <Text style={body}>{t("common.openWorkspace")}</Text>
        </Button>
      </View>
      {!navigation && <Text style={caption}>{t("common.navigationUnsupported")}</Text>}
      {usageHint ? <Text style={caption}>{usageHint}</Text>
        : <UsageDetail theme={theme} loading={usage.loading} error={usage.error}
          details={usageDetails(usage.results.get(agent.id)?.stats ?? null, locale)} />}
    </ScrollView>
  );
}

export function DetailScreen(screen: PluginScreenProps) {
  const { theme, host, params, openScreen } = screen;
  const { t } = useTranslation(messages);
  // Detail params carry their own host: another host's session still opens with its serverId.
  const targetHost = params.hostId || host.id;
  const configured = useHosts().find(item => item.serverId === targetHost);
  const hosts = useMemo(() => [{
    serverId: targetHost, label: configured?.label ?? host.label,
    status: configured?.status ?? (targetHost === host.id ? "online" : undefined),
  }], [targetHost, host.id, host.label, configured]);
  const { agents, workspaces, probes, loading, label } = useTeamData(hosts, host.id, defaultFilter);
  const agent = agents.find(item => item.id === params.agentId && item.hostId === targetHost);
  const usage = useUsage(host.id, agent && targetHost === host.id ? [agent.id] : [], true);
  const text = { color: theme.colors.foreground, fontSize: theme.fontSize?.base ?? 14 };
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0, padding: 12, gap: 8 }}>
      {probes}
      <Button theme={theme} onPress={() => openScreen({ screenId: "dashboard" })}
        style={{ flexDirection: "row", alignItems: "center", alignSelf: "flex-start", minHeight: 44, gap: 4 }}>
        <Icon name="ArrowLeft" size={16} color={theme.colors.foreground} />
        <Text style={text}>{t("common.backToTeamDashboard")}</Text>
      </Button>
      <View style={{ flex: 1, backgroundColor: theme.colors.surface1, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 12 }}>
        {loading || !agent ? <Text style={[text, { padding: 16 }]}>{loading ? t("common.loading") : t("detail.agentUnavailable")}</Text> : (
          <AgentDetail screen={screen} agent={agent} profile={label(agent)} agents={agents}
            workspace={workspaces.find(ws => ws.id === agent.workspaceId && ws.hostId === agent.hostId)}
            usage={usage} usageHint={targetHost === host.id ? undefined : t("common.otherHostUsageHint")}
            select={(agentId, hostId) => openScreen({ screenId: "detail", params: { agentId, hostId: hostId ?? targetHost } })} />
        )}
      </View>
    </View>
  );
}
