import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import type { TeamFilter, TreeNode } from "../shared/types";
import { AgentDetail, Button, Status } from "./agent-detail";
import { ProfilesView } from "./profiles-view";
import { agentStatus, chips, defaultFilter, labels, relativeTime, workspaceStatus } from "./status";
import { useTeamData } from "./use-team-data";

const row = { flexDirection: "row", alignItems: "center" } as const;

function flatten(nodes: TreeNode[], level = 0, childAgent = false): { node: TreeNode; level: number; childAgent: boolean }[] {
  return nodes.flatMap(node => [
    { node, level, childAgent }, ...flatten(node.children, node.kind === "project" ? 0 : level + 1, node.kind === "agent"),
  ]);
}

function TeamList({ screen, compact, data }: {
  screen: PluginScreenProps; compact: boolean; data: ReturnType<typeof useTeamData>;
}) {
  const { theme, host, navigation } = screen;
  const { colors, fontSize } = theme;
  const [selected, setSelected] = useState<string>();
  const [listWidth, setListWidth] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const rows = flatten(data.tree);
  const visible = rows.flatMap(({ node }) => node.kind === "agent" ? [node] : []);
  const current = visible.find(node => node.agent.id === selected) ?? visible.find(node => !node.contextOnly);
  const workspaces = new Map(data.workspaces.map(ws => [ws.id, ws]));
  const select = (agentId: string) => {
    if (compact) screen.openScreen({ screenId: "detail", params: { agentId } });
    else setSelected(agentId);
  };
  const body = { fontSize: fontSize?.base ?? 14, color: colors.foreground };
  const meta = { fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted };
  const panel = { backgroundColor: colors.surface1, borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: "hidden" } as const;
  const minHeight = compact ? 44 : 36;
  const tight = listWidth < 800;
  const columnWidth = !tight ? 160 : listWidth >= 640 ? 112 : listWidth >= 560 ? 88 : 64;

  function renderRow({ node, level, childAgent }: typeof rows[number]) {
    const paddingLeft = 12 + 16 * Math.min(level, compact || tight ? 5 : 8);
    if (node.kind === "project") return (
      <View key={"p:" + node.id} style={[row, { minHeight, paddingHorizontal: 12, gap: 8, backgroundColor: colors.surface2 }]}>
        <Icon name="Folder" size={16} color={colors.foregroundMuted} />
        <Text numberOfLines={1} style={[body, { fontWeight: "600", flex: 1 }]}>{node.label}</Text>
      </View>
    );
    if (node.kind === "workspace") {
      const { ws } = node;
      return (
        <View key={"w:" + ws.id} style={[row, { minHeight, gap: 8, paddingLeft, paddingRight: 12, borderBottomWidth: 1, borderColor: colors.border }]}>
          <Icon name="FolderOpen" size={16} color={colors.foregroundMuted} />
          <Text numberOfLines={1} style={[body, { fontWeight: "600", flexShrink: 1 }]}>{ws.name}</Text>
          {!!ws.branch && ws.branch !== ws.name && <Text numberOfLines={1} style={[meta, { flexShrink: 1, fontFamily: "monospace", fontSize: fontSize?.code ?? 13 }]}>{ws.branch}</Text>}
          {ws.kind === "worktree" && <Text style={[meta, { backgroundColor: colors.surface2, borderRadius: 4, paddingHorizontal: 4 }]}>工作树</Text>}
          <View style={{ flexGrow: 1 }} />
          <Status theme={theme} value={workspaceStatus(ws, colors)} />
        </View>
      );
    }
    const { agent } = node;
    const active = !compact && agent.id === current?.agent.id;
    const title = agent.title || "未命名";
    const status = agentStatus(agent, colors);
    const workspace = workspaces.get(agent.workspaceId)?.name || agent.workspaceId;
    const profile = node.profileLabel || "未标记";
    const time = relativeTime(agent.lastActivityAt, now);
    const name = <>
      {childAgent && <Icon name="CornerDownRight" size={16} color={colors.foregroundMuted} />}
      <Text numberOfLines={1} style={[body, { flex: 1 }]}>{title}</Text>
    </>;
    return (
      <View key={"a:" + agent.id} style={[row, { opacity: node.contextOnly ? 0.6 : 1, backgroundColor: active ? colors.surface2 : colors.surface1 }]}>
        <Button theme={theme} accessibilityLabel={[title, status.text, workspace, profile].join("，")} accessibilityState={{ selected: active }}
          onPress={() => select(agent.id)} style={{ flex: 1, minHeight, justifyContent: "center", paddingLeft, paddingRight: 8 }}>
          {compact ? <>
            <View style={[row, { gap: 8 }]}>{name}<Status theme={theme} value={status} /></View>
            <Text numberOfLines={1} style={meta}>{profile} · {agent.model || "—"} · {time}</Text>
          </> : <View style={[row, { gap: 8 }]}>
            <View style={{ width: tight ? 64 : 96 }}><Status theme={theme} value={status} /></View>
            {name}
            <Text numberOfLines={1} style={[meta, { width: tight ? 128 : 160 }]}>{profile}</Text>
            <Text numberOfLines={1} style={[meta, { width: columnWidth }]}>{agent.model || "—"}</Text>
            {listWidth >= 560 && <Text numberOfLines={1} style={[meta, { width: 64, textAlign: "right" }]}>{time}</Text>}
          </View>}
        </Button>
        {!compact && <Button theme={theme} accessibilityLabel={"打开会话，" + title} disabled={!navigation}
          onPress={() => navigation?.openAgent({ agentId: agent.id, serverId: host.id })}
          style={{ width: 32, height: 36, justifyContent: "center", alignItems: "center" }}>
          <Icon name="ArrowUpRight" size={16} color={colors.foregroundMuted} />
        </Button>}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, flexDirection: "row", gap: 16 }}>
      <View style={[panel, { flex: 2 }]} onLayout={event => setListWidth(event.nativeEvent.layout.width)}>
        <ScrollView keyboardShouldPersistTaps="handled">{rows.map(renderRow)}</ScrollView>
      </View>
      {!compact && current && <View style={[panel, { flex: 1, minWidth: 320 }]}>
        <AgentDetail screen={screen} agent={current.agent} profile={current.profileLabel} agents={data.agents}
          workspace={workspaces.get(current.agent.workspaceId)} select={select} />
      </View>}
    </View>
  );
}

export function DashboardScreen(screen: PluginScreenProps) {
  const { theme, layout, host } = screen;
  const { colors, fontSize } = theme;
  const [narrow, setNarrow] = useState(false);
  const [focused, setFocused] = useState(false);
  const [profiles, setProfiles] = useState(false);
  const [filter, setFilter] = useState<TeamFilter>(defaultFilter);
  const compact = layout.compact || narrow;
  const data = useTeamData(host.id, filter);
  const { counts, agents, probes, loading } = data;
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const search = (
    <View style={[row, { flex: compact ? undefined : 2, minHeight: compact ? 44 : 36, paddingHorizontal: 12, gap: 8,
      backgroundColor: colors.surface1, borderRadius: 8, borderWidth: focused ? 2 : 1, borderColor: focused ? colors.accent : colors.border }]}>
      <Icon name="Search" size={16} color={colors.foregroundMuted} />
      <TextInput placeholder={profiles ? "搜索配置…" : "搜索名称、分支、配置…"} placeholderTextColor={colors.foregroundMuted}
        accessibilityLabel={profiles ? "搜索配置" : "搜索名称、分支、配置"} value={filter.query}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChangeText={query => setFilter({ ...filter, query })}
        style={[body, { flex: 1, padding: 0 }]} />
    </View>
  );
  const tabs = (
    <View style={[row, { padding: 4, backgroundColor: colors.surface2, borderRadius: 8 }]}>
      {["团队", "配置"].map((title, index) => {
        const active = profiles === (index === 1);
        return <Button key={title} theme={theme} accessibilityRole="tab" accessibilityState={{ selected: active }}
          onPress={() => { setProfiles(index === 1); setFilter({ ...filter, query: "" }); }}
          style={{ paddingHorizontal: 16, minHeight: compact ? 36 : 28, justifyContent: "center", backgroundColor: active ? colors.surface1 : colors.surface2 }}>
          <Text style={[body, { color: active ? colors.foreground : colors.foregroundMuted, fontWeight: active ? "600" : "400" }]}>{title}</Text>
        </Button>;
      })}
    </View>
  );
  const toggle = (
    <Button theme={theme} accessibilityRole="switch" accessibilityLabel="显示后台助手" accessibilityState={{ checked: filter.showBackground }}
      onPress={() => setFilter({ ...filter, showBackground: !filter.showBackground })} style={[row, { gap: 8, minHeight: compact ? 44 : 36 }]}>
      <Text style={body}>显示后台助手</Text>
      <View style={{ width: 36, padding: 4, borderRadius: 12, alignItems: filter.showBackground ? "flex-end" : "flex-start",
        backgroundColor: filter.showBackground ? colors.accent : colors.surface2 }}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: filter.showBackground ? colors.accentForeground : colors.foregroundMuted }} />
      </View>
    </Button>
  );
  function team(): ReactNode {
    if (loading) return <Text style={body}>正在加载…</Text>;
    if (!agents.length) return <Text style={body}>此主机暂无智能体。新建会话后会自动出现。</Text>;
    if (!counts[filter.status]) return (
      <View style={{ alignItems: "center", paddingVertical: 24, gap: 8 }}>
        <Text style={body}>没有符合条件的智能体。</Text>
        <Button theme={theme} onPress={() => setFilter(defaultFilter)} style={{ padding: 12, backgroundColor: colors.surface2 }}>
          <Text style={body}>清除筛选</Text>
        </Button>
      </View>
    );
    return <TeamList screen={screen} compact={compact} data={data} />;
  }
  return (
    <View onLayout={event => setNarrow(event.nativeEvent.layout.width < 880)}
      style={{ flex: 1, padding: compact ? 12 : 24, backgroundColor: colors.surface0, gap: 12 }}>
      {probes}
      <View style={[row, { minHeight: 48 }]}>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.foreground, fontSize: fontSize?.lg ?? 16, fontWeight: "600" }}>团队看板</Text>
        {!compact && search}
        <View style={{ flex: compact ? undefined : 1, alignItems: "flex-end" }}>{tabs}</View>
      </View>
      {compact && search}
      {!profiles && <View style={{ flexDirection: compact ? "column" : "row", alignItems: compact ? "stretch" : "center", gap: 8 }}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 1, flexShrink: 1 }} contentContainerStyle={[row, { gap: 4 }]}>
          {chips.map(status => {
            const active = filter.status === status;
            return <Button key={status} theme={theme} accessibilityState={{ selected: active }}
              onPress={() => setFilter({ ...filter, status })}
              style={[row, { paddingHorizontal: 12, minHeight: compact ? 44 : 36, gap: 8, backgroundColor: active ? colors.accent : colors.surface1 }]}>
              <Text style={[body, { color: active ? colors.accentForeground : colors.foreground }]}>{labels[status]}</Text>
              <Text style={{ fontSize: fontSize?.sm ?? 12, color: active ? colors.accentForeground : colors.foregroundMuted }}>{counts[status]}</Text>
            </Button>;
          })}
        </ScrollView>
        {toggle}
      </View>}
      {profiles ? <ProfilesView screen={screen} agents={agents} query={filter.query} compact={compact}
        config={data.profiles} inferred={data.inferred} /> : team()}
    </View>
  );
}
