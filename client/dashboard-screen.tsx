import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useHosts, useTranslation } from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Text, View } from "react-native";
import { subtreeActivity } from "../shared/activity";
import type { DisclosureDefaults } from "../shared/disclosure";
import { projectReadings } from "../shared/project-usage";
import { selectedAgent } from "../shared/tree";
import type { TeamFilter, TreeNode } from "../shared/types";
import { toReadings } from "../shared/usage";
import type { HostSummary } from "../shared/visibility";
import { AgentDetail, Button, Status } from "./agent-detail";
import { ProfilesView } from "./profiles-view";
import { agentStatus, chips, defaultFilter, hostStatusLabel, markStatus, relativeTime, statusLabels, workspaceStatus } from "./status";
import { StatusGlyph } from "./status-glyph";
import { messages } from "./translations";
import { teamRows } from "./team-rows";
import { formatUsage } from "./usage-format";
import { useDisclosure, useFolderDisclosure } from "./use-disclosure";
import { useTeamData } from "./use-team-data";
import { useUsage } from "./use-usage";

const row = { flexDirection: "row", alignItems: "center" } as const;
/** A filter reveals every match; manual folds stay inside that filtered view only. */
const filterDefaults: DisclosureDefaults = { hosts: false, projects: false, subagents: false };
type Theme = PluginScreenProps["theme"];

function panelStyle({ colors }: Theme) {
  return { backgroundColor: colors.surface1, borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: "hidden" } as const;
}

function Chevron({ theme, expanded }: { theme: Theme; expanded: boolean }) {
  return <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={16} color={theme.colors.foregroundMuted} />;
}

function usageLoadingValues(label: string) {
  return { turnsSteps: "…", speed: "…", tokens: "…", cache: "…", label };
}

function ProjectHeading({ theme, project, inline, compact, usage, expanded, onPress }: {
  theme: Theme; project: Extract<TreeNode, { kind: "project" }>; inline: boolean; compact: boolean;
  usage: ReturnType<typeof useUsage> | undefined; expanded: boolean; onPress: () => void;
}) {
  const { colors, fontSize } = theme;
  const { t, locale } = useTranslation(messages);
  const caption = { fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted };
  const readings = usage ? projectReadings(project, usage.results) : undefined;
  const mark = expanded ? undefined : subtreeActivity(project).mark;
  const summary = mark && markStatus(mark, colors, locale);
  const { known, of } = readings ?? { known: 0, of: 0 };
  const partial = !!usage && !usage.loading && known > 0 && known < of;
  const values = !usage || usage.loading ? usageLoadingValues(t("dashboard.loadingValuesLabel")) : formatUsage(readings!, locale);
  const retry = t("common.usageUnavailableRetry");
  const switchHost = t("common.switchHostToViewUsage");
  const label = !usage ? switchHost : usage.error ? retry
    : values.label + (partial ? t("dashboard.partialSuffix", { of, known }) : "");
  return (
    <View accessibilityRole="header">
      <Button theme={theme} accessibilityLabel={t("dashboard.projectSummaryAria", { label: project.label, summary: label })}
        accessibilityHint={summary && t("dashboard.projectStatusHint", { status: summary.text })}
        accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
        style={[inline && row, { paddingLeft: 12, paddingRight: compact ? 8 : 40, paddingVertical: 8,
          gap: 8, backgroundColor: colors.surface2, borderRadius: 0 }]}>
        <View style={[row, { gap: 8 }, inline && { flex: 1 }]}>
          <Chevron theme={theme} expanded={expanded} />
          <Icon name="Folder" size={16} color={colors.foregroundMuted} />
          <Text numberOfLines={1} style={{ flex: 1, fontSize: fontSize?.base ?? 14, fontWeight: "600", color: colors.foreground }}>
            {project.label}
          </Text>
          {summary && <StatusGlyph value={summary} />}
        </View>
        <View style={[row, { justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }]}>
          {!usage ? <Text style={caption}>{switchHost}</Text>
            : usage.error ? <Text style={caption}>{retry}</Text> : <>
              {partial && <Text style={caption}>{known}/{of}</Text>}
              <UsageRow theme={theme} values={values} headings />
            </>}
        </View>
      </Button>
    </View>
  );
}

function HostHeading({ theme, host, count, expanded, onPress }: {
  theme: Theme; host: Extract<TreeNode, { kind: "host" }>; count: number; expanded: boolean; onPress: () => void;
}) {
  const { colors, fontSize } = theme;
  const { t, locale } = useTranslation(messages);
  const status = hostStatusLabel(host.status, locale);
  return (
    <Button theme={theme} accessibilityLabel={t("dashboard.hostAria", {
      label: host.label, count, state: expanded ? t("common.expanded") : t("common.collapsed"),
    })}
      accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
      style={[row, { minHeight: 40, paddingLeft: 12, paddingRight: 12, gap: 8,
        borderBottomWidth: 1, borderColor: colors.border, backgroundColor: colors.surface2, borderRadius: 0 }]}>
      <Chevron theme={theme} expanded={expanded} />
      <Icon name="Server" size={16} color={colors.foregroundMuted} />
      <Text numberOfLines={1} style={{ flexShrink: 1, minWidth: 0, fontSize: fontSize?.base ?? 14, fontWeight: "600", color: colors.foreground }}>{host.label}</Text>
      {!!status && <Text style={{ fontSize: fontSize?.sm ?? 12, color: host.status === "error" ? colors.statusDanger : colors.foregroundMuted }}>{status}</Text>}
      <View style={{ flexGrow: 1 }} />
      <Text style={{ fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted }}>{t("dashboard.hostCount", { count })}</Text>
    </Button>
  );
}

function countAgents(node: TreeNode): number {
  const own = node.kind === "agent" && !node.contextOnly ? 1 : 0;
  return own + node.children.reduce((sum, child) => sum + countAgents(child), 0);
}

function UsageRow({ theme, values, headings }: { theme: Theme; values: ReturnType<typeof formatUsage>; headings?: boolean }) {
  const { colors, fontSize } = theme;
  const { t } = useTranslation(messages);
  const text = { textAlign: "right", fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted } as const;
  const cell = (title: string, value: string, width: number) => (
    <View style={{ width, flexShrink: 1, gap: 4 }}>
      {headings && <Text style={text}>{title}</Text>}
      <Text style={[text, { fontVariant: ["tabular-nums"] }, value !== "—" && value !== "…" && { color: colors.foreground }]}>{value}</Text>
    </View>
  );
  return (
    <View style={[row, { gap: 8, justifyContent: "flex-end", flexShrink: 1, alignItems: "flex-start" }]}>
      {cell(t("dashboard.usageHeadings.turnsSteps"), values.turnsSteps, 64)}{cell(t("dashboard.usageHeadings.speed"), values.speed, 64)}
      {cell(t("dashboard.usageHeadings.tokens"), values.tokens, 56)}{cell(t("dashboard.usageHeadings.cache"), values.cache, 48)}
    </View>
  );
}

function TeamList({ screen, compact, data, list, filter, toggleRow }: {
  screen: PluginScreenProps; compact: boolean; data: ReturnType<typeof useTeamData>;
  list: ReturnType<typeof teamRows>; filter: TeamFilter; toggleRow: (key: string) => void;
}) {
  const { theme, host, navigation } = screen;
  const { colors, fontSize } = theme;
  const { t, locale } = useTranslation(messages);
  const separator = t("common.listSeparator");
  const [selected, setSelected] = useState<{ id: string; hostId?: string; linkedFrom?: TeamFilter }>();
  const [listWidth, setListWidth] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  const { rows, visible, agentIds } = list;
  const current = selectedAgent(visible, data.agents, selected, filter);
  // Only the plugin host answers usage RPCs; other hosts never receive a request.
  const usageIds = visible.filter(node => node.agent.hostId === host.id).map(node => node.agent.id);
  if (current?.hostId === host.id && !usageIds.includes(current.id)) usageIds.push(current.id);
  const usage = useUsage(host.id, usageIds, true);
  const unavailableUsage = { results: new Map(), loading: false, error: false };
  const workspaces = new Map(data.workspaces.map(ws => [`${ws.hostId}:${ws.id}`, ws]));
  const select = (agentId: string, hostId?: string) => {
    if (compact) screen.openScreen({ screenId: "detail", params: { agentId, hostId: hostId ?? host.id } });
    else setSelected({ id: agentId, hostId, linkedFrom: visible.some(node => node.agent.id === agentId && node.agent.hostId === hostId) ? undefined : filter });
  };
  const body = { fontSize: fontSize?.base ?? 14, color: colors.foreground };
  const meta = { fontSize: fontSize?.sm ?? 12, color: colors.foregroundMuted };
  const panel = panelStyle(theme);
  const minHeight = compact ? 44 : 36;
  const inline = !compact && listWidth >= 1040;
  const tight = listWidth < 800;
  const indent = listWidth < 350 ? 4 : tight ? 8 : 16;
  const columnWidth = !tight ? 160 : listWidth >= 640 ? 112 : listWidth >= 560 ? 88 : 64;

  function renderRow({ node, key, level, childAgent, expanded }: typeof rows[number]) {
    const paddingLeft = 12 + indent * Math.min(level, compact || tight ? 5 : 8);
    const onPress = () => toggleRow(key);
    if (node.kind === "host") return (
      <HostHeading key={key} theme={theme} host={node}
        count={countAgents(node)} expanded={expanded} onPress={onPress} />
    );
    if (node.kind === "project") return (
      <ProjectHeading key={key} theme={theme} project={node} inline={listWidth >= 560} compact={compact}
        usage={node.hostId === host.id ? usage : undefined} expanded={expanded} onPress={onPress} />
    );
    if (node.kind === "workspace") {
      const { ws } = node;
      const status = workspaceStatus(ws, colors, locale);
      const branch = ws.branch !== ws.name && ws.branch;
      return (
        <Button key={key} theme={theme} accessibilityLabel={[ws.name, branch, status.text].filter(Boolean).join(separator)}
          accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
          style={[row, { minHeight, gap: 8, paddingLeft, paddingRight: 12, borderBottomWidth: 1, borderColor: colors.border, borderRadius: 0 }]}>
          <Chevron theme={theme} expanded={expanded} />
          <Icon name={expanded ? "FolderOpen" : "Folder"} size={16} color={colors.foregroundMuted} />
          <Text numberOfLines={1} style={[body, { fontWeight: "600", flexShrink: 1 }]}>{ws.name}</Text>
          {!!branch && <Text numberOfLines={1} style={[meta, { flexShrink: 1, fontFamily: "monospace", fontSize: fontSize?.code ?? 13 }]}>{branch}</Text>}
          {ws.kind === "worktree" && <Text style={[meta, { backgroundColor: colors.surface2, borderRadius: 4, paddingHorizontal: 4 }]}>{t("dashboard.worktree")}</Text>}
          <View style={{ flexGrow: 1 }} />
          <Status theme={theme} value={status} />
        </Button>
      );
    }
    const { agent } = node;
    const active = !compact && agent.id === current?.id && agent.hostId === current?.hostId;
    const title = agent.title || t("common.untitled");
    const status = agentStatus(agent, colors, locale);
    const workspace = workspaces.get(`${agent.hostId}:${agent.workspaceId}`)?.name || agent.workspaceId;
    const profile = node.profileLabel || t("common.unlabeled");
    const time = relativeTime(agent.lastActivityAt, now, locale);
    const ownHost = agent.hostId === host.id;
    const values = !ownHost ? formatUsage(toReadings(null), locale)
      : usage.loading ? usageLoadingValues(t("dashboard.loadingValuesLabel"))
        : formatUsage(toReadings(usage.results.get(agent.id)?.stats ?? null), locale);
    const stats = <UsageRow theme={theme} values={values} />;
    const name = <>
      {childAgent && <Icon name="CornerDownRight" size={16} color={colors.foregroundMuted} />}
      <Text numberOfLines={1} style={[body, { flex: 1 }]}>{title}</Text>
    </>;
    const slot = { width: compact ? 32 : 24, alignSelf: "stretch" } as const;
    return (
      <View key={key} style={[row, { paddingLeft, opacity: node.contextOnly ? 0.6 : 1, backgroundColor: active ? colors.surface2 : colors.surface1 }]}>
        {node.children.length > 0 ? <Button theme={theme} accessibilityState={{ expanded }} aria-expanded={expanded} onPress={onPress}
          accessibilityLabel={t("dashboard.subagentToggleAria", {
            action: expanded ? t("common.collapse") : t("common.expand"), title,
          })}
          style={[slot, { alignItems: "center", justifyContent: inline ? "center" : "flex-start", paddingTop: compact ? 8 : inline ? 0 : 12 }]}>
          <Chevron theme={theme} expanded={expanded} />
        </Button> : <View style={slot} />}
        <Button theme={theme} accessibilityLabel={[title, status.text, workspace, profile, ownHost ? values.label : t("dashboard.usageNeedsHost")].join(separator)}
          accessibilityState={{ selected: active }} aria-selected={active}
          onPress={() => select(agent.id, agent.hostId)} style={{ flex: 1, minHeight: compact ? 64 : inline ? 36 : 52, justifyContent: "center", paddingRight: 8 }}>
          {compact ? <>
            <View style={[row, { gap: 8 }]}>{name}<Status theme={theme} value={status} /></View>
            <Text numberOfLines={1} style={meta}>{profile} · {agent.model || "—"} · {time}</Text>
          </> : <View style={[row, { gap: 8 }]}>
            <View style={{ minWidth: tight ? 48 : 96 }}><Status theme={theme} value={status} /></View>
            {name}
            <Text numberOfLines={1} style={[meta, { width: tight ? 128 : 160 }]}>{profile}</Text>
            <Text numberOfLines={1} style={[meta, { width: columnWidth }]}>{agent.model || "—"}</Text>
            {listWidth >= 560 && <Text numberOfLines={1} style={[meta, { width: 64, textAlign: "right" }]}>{time}</Text>}
            {inline && stats}
          </View>}
          {!inline && stats}
        </Button>
        {!compact && <Button theme={theme} accessibilityLabel={t("common.openSessionAria", { title })} disabled={!navigation}
          onPress={() => navigation?.openAgent({ agentId: agent.id, serverId: agent.hostId })}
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
        <AgentDetail screen={screen} agent={current} profile={data.label(current)} agents={data.agents}
          workspace={workspaces.get(`${current.hostId}:${current.workspaceId}`)} select={select}
          usage={current.hostId === host.id ? usage : unavailableUsage}
          usageHint={current.hostId === host.id ? undefined : t("common.otherHostUsageHint")} />
      </View>}
    </View>
  );
}

export function DashboardScreen(screen: PluginScreenProps) {
  const { theme, layout, host } = screen;
  const { colors, fontSize } = theme;
  const { t, locale } = useTranslation(messages);
  const labels = statusLabels(locale);
  const [narrow, setNarrow] = useState(false);
  const [focused, setFocused] = useState(false);
  const [profiles, setProfiles] = useState(false);
  const [filter, setFilter] = useState<TeamFilter>(defaultFilter);
  const compact = layout.compact || narrow;
  const configured = useHosts();
  const hosts = useMemo<HostSummary[]>(() => {
    const list = configured.map(item => ({ serverId: item.serverId, label: item.label, status: item.status as string }));
    const own = list.find(item => item.serverId === host.id);
    if (!own) list.unshift({ serverId: host.id, label: host.label, status: "online" });
    return list;
  }, [configured, host.id, host.label]);
  const data = useTeamData(hosts, host.id, filter);
  const { counts, agents, probes, loading } = data;
  const normal = useFolderDisclosure("dashboard", host.id);
  const filtered = useDisclosure(filterDefaults, `${host.id}\0${filter.query}\0${filter.status}`);
  const filtering = filter.query.trim() !== "" || filter.status !== "all";
  const visible = filtering ? filtered : normal;
  const collapsed = visible.collapsed;
  const list = useMemo(() => teamRows(data.tree, collapsed), [data.tree, collapsed]);
  const toggleRow = visible.toggle;
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const search = (
    <View style={[row, { flex: compact ? undefined : 2, minHeight: compact ? 44 : 36, paddingHorizontal: 12, gap: 8,
      backgroundColor: colors.surface1, borderRadius: 8, borderWidth: focused ? 2 : 1, borderColor: focused ? colors.accent : colors.border }]}>
      <Icon name="Search" size={16} color={colors.foregroundMuted} />
      <TextInput placeholder={profiles ? t("dashboard.searchProfilesPlaceholder") : t("dashboard.searchGeneralPlaceholder")} placeholderTextColor={colors.foregroundMuted}
        accessibilityLabel={profiles ? t("dashboard.searchProfilesAria") : t("dashboard.searchGeneralAria")} value={filter.query}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChangeText={query => setFilter({ ...filter, query })}
        style={[body, { flex: 1, padding: 0 }]} />
    </View>
  );
  const tabs = (
    <View style={[row, { padding: 4, backgroundColor: colors.surface2, borderRadius: 8 }]}>
      {[t("dashboard.tabs.team"), t("dashboard.tabs.profiles")].map((title, index) => {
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
    <Button theme={theme} accessibilityRole="switch" accessibilityLabel={t("dashboard.showBackground")} accessibilityState={{ checked: filter.showBackground }}
      onPress={() => setFilter({ ...filter, showBackground: !filter.showBackground })} style={[row, { gap: 8, minHeight: compact ? 44 : 36 }]}>
      <Text style={body}>{t("dashboard.showBackground")}</Text>
      <View style={{ width: 36, padding: 4, borderRadius: 12, alignItems: filter.showBackground ? "flex-end" : "flex-start",
        backgroundColor: filter.showBackground ? colors.accent : colors.surface2 }}>
        <View style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: filter.showBackground ? colors.accentForeground : colors.foregroundMuted }} />
      </View>
    </Button>
  );
  function team(): ReactNode {
    if (loading || normal.loading) return <Text style={body}>{t("common.loading")}</Text>;
    if (!agents.length) return <Text style={body}>{t("dashboard.emptyAgents")}</Text>;
    if (!counts[filter.status]) return (
      <View style={{ alignItems: "center", paddingVertical: 24, gap: 8 }}>
        <Text style={body}>{t("dashboard.noMatches")}</Text>
        <Button theme={theme} onPress={() => setFilter(defaultFilter)} style={{ padding: 12, backgroundColor: colors.surface2 }}>
          <Text style={body}>{t("dashboard.clearFilters")}</Text>
        </Button>
      </View>
    );
    return <TeamList screen={screen} compact={compact} data={data} list={list} filter={filter} toggleRow={toggleRow} />;
  }
  return (
    <View onLayout={event => setNarrow(event.nativeEvent.layout.width < 880)}
      style={{ flex: 1, padding: compact ? 12 : 24, backgroundColor: colors.surface0, gap: 12 }}>
      {probes}
      {normal.error && <Text accessibilityRole="alert" style={[body, { color: colors.statusDanger }]}>
        {t("dashboard.folderError", { error: normal.error })}
      </Text>}
      <View style={[row, { minHeight: 48 }]}>
        <Text accessibilityRole="header" style={{ flex: 1, color: colors.foreground, fontSize: fontSize?.lg ?? 16, fontWeight: "600" }}>{t("dashboard.title")}</Text>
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
