import { useHosts, useSettings, type PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { Icon, ScrollView } from "@getpaseo/plugin/client/ui";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, Text, View, Platform, type ViewProps } from "react-native";
import {
  agentDisclosureKey, hostDisclosureKey, projectDisclosureKey, workspaceDisclosureKey,
} from "../shared/disclosure";
import { sessionKey } from "../shared/pins";
import {
  hasDuplicateShortcuts, sidebarShortcutsSettings, type SidebarShortcutsSettings,
} from "../shared/settings";
import type { PluginWorkspaceSnapshot } from "../shared/types";
import {
  sidebarHosts, workspaceKey, type HostSummary, type SidebarProject, type SidebarRow,
} from "../shared/visibility";
import { Button } from "./agent-detail";
import { SidebarContextMenu, type SidebarContextMenuItem } from "./sidebar-context-menu";
import { agentStatus, hostStatusLabel, markStatus, workspaceStatus } from "./status";
import { StatusGlyph, type StatusValue } from "./status-glyph";
import { useFolderDisclosure } from "./use-disclosure";
import { useHostSnapshots } from "./use-host-snapshots";
import { useArchive, usePins } from "./use-sidebar-actions";
import { rowFocus, titleKeys, useCanHoverActions } from "./web";

const rowStyle = { flexDirection: "row", alignItems: "center" } as const;
type Theme = PluginSidebarViewProps["theme"];
type Colors = Theme["colors"];
type ContextMenuEvent = { preventDefault(): void; clientX: number; clientY: number };
type MenuState = { x: number; y: number; hostId: string; agentId: string; root: boolean; sheet?: boolean };

function webContextMenu(handler?: (event: ContextMenuEvent) => void) {
  if (Platform.OS !== "web" || !handler) return {};
  return { onContextMenu: handler } as unknown as ViewProps;
}

const INDENT = 16;
const BASE_LEFT = 8;
const ROW_HEIGHT = 32;
const ROW_GAP = 8;

function Chevron({ theme, expanded, size = 14 }: { theme: Theme; expanded: boolean; size?: number }) {
  return <Icon name={expanded ? "ChevronDown" : "ChevronRight"} size={size} color={theme.colors.foregroundMuted} />;
}

/** Tree guides: one vertical line per ancestor that continues, then this row's elbow. */
function Connectors({ depth, guides, last, colors }: {
  depth: number; guides: readonly boolean[]; last: boolean; colors: Colors;
}) {
  const x = (level: number) => BASE_LEFT + level * INDENT - 7;
  // The project joins its roots through the same elbow, one shade softer than nested rows.
  const opacity = depth === 0 ? 0.45 : 0.7;
  return (
    <>
      {guides.map((continues, level) => continues && (
        <View key={level} pointerEvents="none" style={{
          position: "absolute", left: x(level), top: 0, bottom: 0, width: 1,
          backgroundColor: colors.border, opacity: 0.7,
        }} />
      ))}
      <View pointerEvents="none" style={{
        position: "absolute", left: x(depth), top: 0, width: 1,
        backgroundColor: colors.border, opacity,
        ...(last ? { height: "50%" } : { bottom: 0 }),
      }} />
      <View pointerEvents="none" style={{
        position: "absolute", left: x(depth), top: "50%", width: 6, height: 1,
        backgroundColor: colors.border, opacity,
      }} />
    </>
  );
}

/** A row frame: hover and selection tint the whole line, while only its parts stay buttons. */
function RowFrame({ theme, active, children, actions, onContextMenu }: {
  theme: Theme; active: boolean; children: ReactNode; actions?: ReactNode;
  onContextMenu?: (event: ContextMenuEvent) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const [actionFocused, setActionFocused] = useState(false);
  const { colors } = theme;
  const showActions = hovered || actionFocused;
  return (
    <View
      {...webContextMenu(onContextMenu)}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={{
        ...rowStyle, minHeight: ROW_HEIGHT, marginBottom: 4, paddingRight: 4, borderRadius: 6,
        backgroundColor: active ? colors.surface2 : hovered ? colors.surface1 : "transparent",
      }}
    >
      {children}
      {actions && (
        <View {...rowFocus(setActionFocused)}
          style={showActions
            ? { ...rowStyle, flexShrink: 0, gap: 2, marginLeft: 4, opacity: 1 }
            : { position: "absolute", right: 0, width: 0, height: 0, overflow: "hidden", opacity: 0, pointerEvents: "none" }}>
          {actions}
        </View>
      )}
    </View>
  );
}

/** The clickable part of a row: focus and press land here without nesting another button. */
function RowButton({ theme, active, label, onPress, onLongPress, paddingLeft, children, shortcuts, pin, archive, archiveWorkspace }: {
  theme: Theme; active: boolean; label: string; onPress(): void; onLongPress?: () => void; paddingLeft: number; children: ReactNode;
  shortcuts: SidebarShortcutsSettings | null;
  pin?(): void; archive?(): void; archiveWorkspace?(): void;
}) {
  const [focused, setFocused] = useState(false);
  const longPressed = useRef(false);
  const { colors } = theme;
  return (
    <Pressable
      {...titleKeys(shortcuts, { pin, archive, archiveWorkspace })}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      aria-selected={active}
      onPressIn={() => { longPressed.current = false; }}
      onLongPress={onLongPress ? () => { longPressed.current = true; onLongPress(); } : undefined}
      onPress={() => { if (longPressed.current) { longPressed.current = false; return; } onPress(); }}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        ...rowStyle, flex: 1, minWidth: 0, minHeight: ROW_HEIGHT, paddingLeft, paddingRight: 4,
        borderRadius: 6, gap: ROW_GAP,
        outlineWidth: focused ? 2 : 0, outlineColor: colors.accent, outlineStyle: "solid", outlineOffset: -2,
      }}
    >
      {children}
    </Pressable>
  );
}

/** The one fold on a row: how many sessions sit under it, and whether they are open. */
function CountCapsule({ theme, label, count, open, onPress, summary }: {
  theme: Theme; label: string; count: number; open: boolean; onPress(): void; summary?: StatusValue;
}) {
  const [hovered, setHovered] = useState(false);
  const { colors, fontSize } = theme;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={summary && `子会话状态：${summary.text}`}
      accessibilityState={{ expanded: open }}
      aria-expanded={open}
      onPress={event => { event.stopPropagation(); onPress(); }}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{
        ...rowStyle, height: 18, paddingLeft: 6, paddingRight: 3, borderRadius: 9, gap: 2, flexShrink: 0,
        marginLeft: 4, backgroundColor: hovered ? colors.surface2 : colors.surface1,
      }}
    >
      {summary && <StatusGlyph value={summary} />}
      <Text style={{ color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 11 }}>{count}</Text>
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={10} color={colors.foregroundMuted} />
    </Pressable>
  );
}

function ProjectHeader({ theme, project, expanded, onToggle, onNew }: {
  theme: Theme; project: SidebarProject; expanded: boolean; onToggle(): void; onNew?(): void;
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const { colors, fontSize } = theme;
  const summary = !expanded && project.mark ? markStatus(project.mark, colors) : undefined;
  return (
    <View style={{ ...rowStyle, minHeight: ROW_HEIGHT, borderRadius: 6, marginTop: 4, marginBottom: 2,
      backgroundColor: hovered ? colors.surface1 : "transparent" }}
      onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${project.label}，${project.workspaces} 个工作区，${expanded ? "已展开" : "已折叠"}`}
        accessibilityHint={summary && `项目内会话状态：${summary.text}`}
        accessibilityState={{ expanded }}
        aria-expanded={expanded}
        onPress={onToggle}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{ ...rowStyle, flex: 1, minWidth: 0, minHeight: ROW_HEIGHT, paddingLeft: 4, paddingRight: 4, gap: ROW_GAP,
          outlineWidth: focused ? 2 : 0, outlineColor: colors.accent, outlineStyle: "solid", outlineOffset: -2 }}
      >
        <Chevron theme={theme} expanded={expanded} />
        <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted,
          fontSize: fontSize?.sm ?? 12, fontWeight: "600" }}>{project.label}</Text>
        {summary && <StatusGlyph value={summary} />}
      </Pressable>
      {onNew && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`在${project.label}中新建工作区`}
          hitSlop={4}
          onPress={onNew}
          style={{ width: 22, height: 22, borderRadius: 5, alignItems: "center", justifyContent: "center",
            marginRight: 2 }}
        >
          <Icon name="Plus" size={13} color={colors.foregroundMuted} />
        </Pressable>
      )}
    </View>
  );
}

type FlatRow = { row: SidebarRow; depth: number; guides: boolean[]; last: boolean };

function flatten(rows: readonly SidebarRow[], depth: number, guides: boolean[], collapsed: (key: string) => boolean,
  out: FlatRow[]) {
  rows.forEach((row, index) => {
    const last = index === rows.length - 1;
    out.push({ row, depth, guides, last });
    const key = row.kind === "agent" ? agentDisclosureKey(row.agent.hostId, row.agent.id)
      : workspaceDisclosureKey(row.ws.hostId, row.ws.id);
    if (row.kind === "agent" && row.children.length && !collapsed(key)) {
      flatten(row.children, depth + 1, [...guides, !last], collapsed, out);
    }
  });
}

function Shortcut({ theme, name, label, onPress }: {
  theme: Theme; name: "Pin" | "PinOff" | "Archive" | "FolderArchive"; label: string; onPress?: () => void;
}) {
  const size = 22;
  return (
    <Button theme={theme} accessibilityLabel={label} disabled={!onPress} onPress={onPress}
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <Icon name={name} size={14} color={name === "PinOff" ? theme.colors.accent : theme.colors.foregroundMuted} />
    </Button>
  );
}

type Archive = ReturnType<typeof useArchive>;
type ArchiveTarget = NonNullable<Archive["target"]>;

function archiveMessage(target: ArchiveTarget) {
  if (target.kind === "workspace") {
    const ws = target.workspace;
    return `归档整个工作区「${ws.title || ws.name || ws.id}」？\n主机：${target.host}（${ws.hostId}）\n将一并归档该工作区内的 ${target.sessionCount} 个会话${ws.kind === "worktree" ? "并移除关联工作树" : ""}。`;
  }
  const { agent } = target;
  if (target.workspace) {
    const ws = target.workspace;
    return `归档「${agent.title || agent.id}」？\n主机：${target.host}（${agent.hostId}）\n这是工作区「${ws.title || ws.name || ws.id}」中的最后一个会话，将一并归档该工作区${ws.kind === "worktree" ? "（含关联工作树）" : ""}。`;
  }
  return `归档「${agent.title || agent.id}」？\n主机：${target.host}（${agent.hostId}）\n仅归档此会话并关闭其运行环境，不影响子会话或工作区。`;
}

function focusCancel(button: View | null) {
  button?.focus();
}

function ArchivePrompt({ theme, archive }: { theme: Theme; archive: Archive }) {
  const { target, saving, cancel, confirm } = archive;
  const { colors, fontSize } = theme;
  if (!target) return null;
  const text = { color: colors.foreground, fontSize: fontSize?.base ?? 13 };
  const button = { minHeight: 32, paddingHorizontal: 12, justifyContent: "center" } as const;
  return (
    <View testID="sidebar-archive-confirm" style={{ padding: 12, gap: 8, backgroundColor: colors.surface1 }}>
      <Text accessibilityRole="alert" style={text}>
        {archiveMessage(target)}
      </Text>
      <View style={{ ...rowStyle, justifyContent: "flex-end", gap: 8 }}>
        <Pressable ref={focusCancel} accessibilityRole="button" accessibilityLabel="取消"
          disabled={saving} onPress={cancel} style={button}>
          <Text style={text}>取消</Text>
        </Pressable>
        <Button theme={theme} accessibilityLabel="确认归档" disabled={saving} onPress={confirm}
          style={[button, { backgroundColor: colors.surface2 }]}>
          <Text style={[text, { color: colors.statusDanger }]}>{saving ? "归档中…" : "确认归档"}</Text>
        </Button>
      </View>
    </View>
  );
}

function SessionTree({ theme, project, collapsed, toggle, navigation, active, dismiss, pins, archive, hoverActions, shortcuts, workspaces, onMenu }: {
  theme: Theme; project: SidebarProject; collapsed: (key: string) => boolean;
  toggle(key: string): void; navigation: PluginSidebarViewProps["navigation"];
  active: PluginSidebarViewProps["active"]; dismiss(): void;
  pins: ReturnType<typeof usePins>; archive: Archive; hoverActions: boolean;
  shortcuts: SidebarShortcutsSettings | null;
  workspaces: ReadonlyMap<string, PluginWorkspaceSnapshot>;
  onMenu(menu: MenuState): void;
}) {
  const { colors, fontSize } = theme;
  const flat: FlatRow[] = [];
  flatten(project.rows, 0, [], collapsed, flat);
  return (
    <>
      {flat.map(({ row, depth, guides, last }) => {
        const paddingLeft = BASE_LEFT + depth * INDENT;
        if (row.kind === "workspace") {
          const { ws } = row;
          const name = ws.title || ws.name;
          const status = workspaceStatus(ws, colors);
          const selected = !!active.workspace &&
            workspaceKey(active.workspace.hostId, active.workspace.id) === workspaceKey(ws.hostId, ws.id);
          return (
            <RowFrame key={"w:" + workspaceKey(ws.hostId, ws.id)} theme={theme} active={selected}>
              <RowButton theme={theme} active={selected} shortcuts={shortcuts}
                label={`侧栏工作区：${name}，${status.text}`}
                onPress={() => { navigation.openWorkspace(ws.ref); dismiss(); }}
                paddingLeft={paddingLeft}>
                <Connectors depth={depth} guides={guides} last={last} colors={colors} />
                <Icon name="Folder" size={14} color={colors.foregroundMuted} />
                <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foregroundMuted,
                  fontSize: fontSize?.base ?? 13, fontWeight: selected ? "600" : undefined }}>{name}</Text>
                <StatusGlyph value={status} />
              </RowButton>
            </RowFrame>
          );
        }
        const { agent } = row;
        const name = agent.title || agent.id;
        const status = agentStatus(agent, colors);
        const selected = !!active.agent && active.agent.id === agent.id && active.agent.hostId === agent.hostId;
        const key = agentDisclosureKey(agent.hostId, agent.id);
        const open = !collapsed(key);
        const root = depth === 0;
        const pinned = root && pins.pins.has(sessionKey(agent));
        const ws = workspaces.get(workspaceKey(agent.hostId, agent.workspaceId));
        const pin = root && pins.canSave ? () => pins.toggle(agent) : undefined;
        const request = archive.canArchive(agent) ? () => archive.request(agent) : undefined;
        const requestWs = ws && archive.canArchiveWorkspace(ws) ? () => archive.requestWorkspace(ws) : undefined;
        const longPress = hoverActions ? undefined : () => onMenu({
          x: 0, y: 0, hostId: agent.hostId, agentId: agent.id, root, sheet: true,
        });
        const openMenu = (event: ContextMenuEvent) => {
          event.preventDefault();
          onMenu(hoverActions
            ? { x: event.clientX, y: event.clientY, hostId: agent.hostId, agentId: agent.id, root }
            : { x: 0, y: 0, hostId: agent.hostId, agentId: agent.id, root, sheet: true });
        };
        return (
          <RowFrame key={key} theme={theme} active={selected} onContextMenu={openMenu}
            actions={hoverActions ? <>
              {root && <Shortcut theme={theme} name={pinned ? "PinOff" : "Pin"}
                label={`${pinned ? "取消置顶" : "置顶"}会话树：${name}`} onPress={pin} />}
              <Shortcut theme={theme} name="Archive" label={`归档会话：${name}`} onPress={request} />
              {root && <Shortcut theme={theme} name="FolderArchive"
                label={`归档工作区：${name}`} onPress={requestWs} />}
            </> : undefined}>
            <RowButton theme={theme} active={selected} shortcuts={shortcuts} pin={pin} archive={request} archiveWorkspace={requestWs}
              onLongPress={longPress}
              label={`侧栏会话：${name}，${status.text}${row.count ? `，${row.count} 个子会话` : ""}${pinned ? "，已置顶" : ""}`}
              onPress={() => { navigation.openAgent(agent.ref); dismiss(); }}
              paddingLeft={paddingLeft}>
              <Connectors depth={depth} guides={guides} last={last} colors={colors} />
              <Icon name={pinned ? "Pin" : "Bot"} size={14} color={selected || pinned ? colors.accent : colors.foregroundMuted} />
              <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, color: colors.foreground,
                fontSize: fontSize?.base ?? 13, fontWeight: selected ? "600" : undefined,
                opacity: agent.status === "closed" ? 0.6 : 1 }}>{name}</Text>
              <StatusGlyph value={status} />
            </RowButton>
            {row.count > 0 && (
              <CountCapsule theme={theme} label={`${name}的${row.count}个子会话，${open ? "已展开" : "已折叠"}`}
                summary={row.descendantMark && markStatus(row.descendantMark, colors)}
                count={row.count} open={open} onPress={() => toggle(key)} />
            )}
          </RowFrame>
        );
      })}
    </>
  );
}

export function SidebarView(props: PluginSidebarViewProps) {
  const { theme, active, navigation, dismiss } = props;
  const { colors, fontSize } = theme;
  const configured = useHosts();
  const hosts = useMemo<HostSummary[]>(() => configured.map(host => ({
    serverId: host.serverId, label: host.label, status: host.status,
  })), [configured]);
  const { agents, workspaces, probes, loading: hostsLoading, activityReady } = useHostSnapshots(hosts);
  const pins = usePins();
  const archive = useArchive(hosts, workspaces, agents, activityReady);
  const shortcutsState = useSettings(sidebarShortcutsSettings);
  const shortcuts = shortcutsState.status === "ready" && shortcutsState.values.enabled &&
    !hasDuplicateShortcuts(shortcutsState.values) ? shortcutsState.values : null;
  const hoverActions = useCanHoverActions();
  const groups = useMemo(() => sidebarHosts(hosts, workspaces, agents, pins.pins), [hosts, workspaces, agents, pins.pins]);
  const wsByKey = useMemo(() => new Map(workspaces.map(ws => [workspaceKey(ws.hostId, ws.id), ws])), [workspaces]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const { collapsed, toggle, error, loading: foldersLoading } = useFolderDisclosure("sidebar");
  const loading = hostsLoading || foldersLoading;
  const body = { color: colors.foreground, fontSize: fontSize?.base ?? 14 };
  const meta = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const menuAgent = menu ? agents.find(agent => agent.hostId === menu.hostId && agent.id === menu.agentId) : undefined;
  let menuView: { title: string; workspaceName?: string; items: SidebarContextMenuItem[] } | null = null;
  if (menu && menuAgent) {
    const name = menuAgent.title || menuAgent.id;
    const pinned = menu.root && pins.pins.has(sessionKey(menuAgent));
    const ws = wsByKey.get(workspaceKey(menuAgent.hostId, menuAgent.workspaceId));
    const pin = menu.root && pins.canSave ? () => pins.toggle(menuAgent) : undefined;
    const request = archive.canArchive(menuAgent) ? () => archive.request(menuAgent) : undefined;
    const requestWs = ws && archive.canArchiveWorkspace(ws) ? () => archive.requestWorkspace(ws) : undefined;
    const items: SidebarContextMenuItem[] = [
      ...(menu.root ? [{
        label: pinned ? "取消置顶会话树" : "置顶会话树", icon: pinned ? "PinOff" : "Pin",
        disabled: !pin, onPress: pin,
      }] : []),
      { label: "归档会话…", icon: "Archive", danger: true, disabled: !request, onPress: request },
      ...(ws ? [{
        label: "归档整个工作区…", icon: "FolderArchive", danger: true, disabled: !requestWs, onPress: requestWs,
      }] : []),
    ];
    menuView = { title: name, workspaceName: ws ? ws.title || ws.name : undefined, items };
  }
  return (
    <View style={{ flex: 1, minHeight: 0, backgroundColor: colors.surface0 }}>
      {probes}
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 4, gap: 2 }}>
        {loading && <Text style={[meta, { padding: 12 }]}>正在加载…</Text>}
        {!loading && groups.map(host => {
          const hKey = hostDisclosureKey(host.id);
          const expanded = !collapsed(hKey);
          return (
            <View key={hKey} style={{ marginBottom: 6 }}>
              <Button theme={theme} accessibilityLabel={`${host.label}，${host.workspaces} 个工作区，${expanded ? "已展开" : "已折叠"}`}
                accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => toggle(hKey)}
                style={[rowStyle, { minHeight: 32, paddingHorizontal: 8, gap: 8, backgroundColor: colors.surface1, borderRadius: 6 }]}>
                <Chevron theme={theme} expanded={expanded} />
                <Icon name="Server" size={14} color={colors.foregroundMuted} />
                <Text numberOfLines={1} style={[body, { flex: 1, minWidth: 0, fontWeight: "600" }]}>{host.label}</Text>
                {!!hostStatusLabel(host.status) && <Text style={[meta, { flexShrink: 0 }]}>{hostStatusLabel(host.status)}</Text>}
                <Text style={[meta, { flexShrink: 0 }]}>{host.workspaces}</Text>
              </Button>
              {expanded && host.projects.map(project => {
                const pKey = projectDisclosureKey(host.id, project.id);
                const open = !collapsed(pKey);
                return (
                  <View key={pKey} style={{ paddingLeft: 6 }}>
                    <ProjectHeader theme={theme} project={project} expanded={open}
                      onToggle={() => toggle(pKey)}
                      onNew={project.project ? () => navigation.openProject(project.project!) : undefined} />
                    {open && (
                      <SessionTree theme={theme} project={project} collapsed={collapsed} toggle={toggle}
                        pins={pins} archive={archive} hoverActions={hoverActions} shortcuts={shortcuts} workspaces={wsByKey}
                        onMenu={setMenu} navigation={navigation}
                        active={active} dismiss={dismiss} />
                    )}
                  </View>
                );
              })}
            </View>
          );
        })}
        {!loading && !groups.length && <Text style={[meta, { padding: 12 }]}>暂无已连接主机。</Text>}
      </ScrollView>
      {error && <Text accessibilityRole="alert" style={[meta, { padding: 8, color: colors.statusDanger }]}>
        文件夹折叠设置失败：{error}
      </Text>}
      {pins.error && <Text accessibilityRole="alert" style={[meta, { padding: 8, color: colors.statusDanger }]}>
        置顶设置失败：{pins.error}
      </Text>}
      {!!archive.error && <Text accessibilityRole="alert" style={[meta, { padding: 8, color: colors.statusDanger }]}>
        {archive.error}
      </Text>}
      <ArchivePrompt theme={theme} archive={archive} />
      {menu && menuView && (
        <SidebarContextMenu theme={theme} x={menu.x} y={menu.y} title={menuView.title}
          workspaceName={menuView.workspaceName} items={menuView.items} onDismiss={() => setMenu(null)}
          sheet={menu.sheet} />
      )}
    </View>
  );
}
