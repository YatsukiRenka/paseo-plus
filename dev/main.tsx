import { useEffect, useState, useSyncExternalStore, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import { View, useWindowDimensions } from 'react-native';
import type {
  PluginClientContext, PluginCommandCenterItemContribution, PluginComposer, PluginComposerItemContribution,
  PluginComposerPillItemContribution, PluginComposerPillPopoverProps, PluginHostNavigationActions,
  PluginOpenScreenInput, PluginScreenContribution, PluginSettingsScreenContribution, PluginSidebarItemContribution,
  PluginSidebarViewContribution,
} from '@getpaseo/plugin/client';
import contribute from '../index.client';
import { host, hosts, otherHost, scenario, sessions, theme, workspaces } from './fixtures';
import {
  appendSession, archiveCalls, ComposerContext, finishInitialization, finishLayout, fingerprintPreview,
  getPreviewLocale, readAutoProfileState, readObserveCallCount, reconnect, recover, renameProfile, renameProfileOffline,
  resolvePluginText, RpcHost, settingsSnapshot, toggleActivity, usage, workspaceArchiveCalls,
} from './stubs/plugin-client';

const previewZh = getPreviewLocale() === 'zh-CN';
const previewText = (zh: string, en: string) => (previewZh ? zh : en);

const screens = new Map<string, PluginScreenContribution>();
const settingsScreens = new Map<string, PluginSettingsScreenContribution>();
const composerItems = new Map<string, PluginComposerItemContribution>();
const composerPills = new Map<string, PluginComposerPillItemContribution>();
const commandItems = new Map<string, PluginCommandCenterItemContribution>();
const sidebars = new Map<string, PluginSidebarItemContribution>();
const dock = scenario?.startsWith('stats-composer-dock');
const settingsMode = scenario?.startsWith('settings');
const autoProfileMode = scenario === 'auto-profile-composer';
const fingerprintMode = Boolean(scenario?.startsWith('fingerprint')) && scenario !== 'fingerprint-sidebar';
let sidebarView: PluginSidebarViewContribution;
const cleanup = contribute({
  addComposerItem(item: PluginComposerItemContribution) {
    if (composerItems.has(item.id)) throw new Error('会话编辑器控件重复注册：' + item.id);
    composerItems.set(item.id, item);
    return () => { composerItems.delete(item.id); };
  },
  addComposerPillItem(item: PluginComposerPillItemContribution) {
    if (composerPills.has(item.id)) throw new Error('会话统计注册错误：' + item.id);
    composerPills.set(item.id, item);
    return () => { composerPills.delete(item.id); };
  },
  addCommandCenterItem(item: PluginCommandCenterItemContribution) {
    if (commandItems.has(item.id)) throw new Error('命令中心项重复注册：' + item.id);
    commandItems.set(item.id, item);
    return () => { commandItems.delete(item.id); };
  },
  addScreen(screen: PluginScreenContribution) {
    screens.set(screen.id, screen);
    return () => { screens.delete(screen.id); };
  },
  addSettingsScreen(screen: PluginSettingsScreenContribution) {
    settingsScreens.set(screen.id, screen);
    return () => { settingsScreens.delete(screen.id); };
  },
  addSidebarHeaderItem(item: PluginSidebarItemContribution) {
    if (sidebars.has(item.id)) throw new Error('侧栏项重复注册：' + item.id);
    sidebars.set(item.id, item);
    return () => { sidebars.delete(item.id); };
  },
  addSidebarView(item: PluginSidebarViewContribution) {
    sidebarView = item;
    return () => { sidebarView = undefined as unknown as PluginSidebarViewContribution; };
  },
} as PluginClientContext);

interface DraftComposerStore {
  subscribe(listener: () => void): () => void;
  getSnapshot(): PluginComposer;
  getAgent(): PluginComposer['agent'];
  setModel(model: string): void;
}

const draftStores = new Map<string, DraftComposerStore>();

function draftStoreFor(hostId: string): DraftComposerStore {
  let store = draftStores.get(hostId);
  if (!store) {
    store = createDraftComposerStore();
    draftStores.set(hostId, store);
  }
  return store;
}

function createDraftComposerStore(): DraftComposerStore {
  let agent = {
    provider: 'claude' as string | null,
    model: 'old-model' as string | null,
    mode: null as string | null,
    thinking: null as string | null,
    options: {} as Record<string, unknown>,
    metadata: {} as Record<string, unknown>,
  };
  const listeners = new Set<() => void>();
  let snapshot: PluginComposer;
  function build(): PluginComposer {
    return {
      context: 'draft',
      prompt: '',
      attachments: [],
      agent: agent as unknown as PluginComposer['agent'],
      setPrompt() {},
      insertText() {},
      async focus() {},
      addAttachment() {},
      removeAttachment() {},
      async setProvider(provider: string) { mutate({ provider, model: null, mode: null, thinking: null, options: {} }); },
      async setModel(model: string) { mutate({ model }); },
      async setMode(mode: string) { mutate({ mode }); },
      async setThinking(thinking: string) { mutate({ thinking }); },
      async setOptions(patch: Record<string, unknown>) { mutate({ options: { ...agent.options, ...patch } }); },
      async setMetadata(patch: Record<string, unknown>) {
        const metadata = { ...agent.metadata, ...patch };
        for (const key of Object.keys(metadata)) if (metadata[key] === null) delete metadata[key];
        mutate({ metadata });
      },
    };
  }
  function mutate(patch: Partial<typeof agent>) {
    agent = { ...agent, ...patch };
    snapshot = build();
    for (const listener of listeners) listener();
  }
  snapshot = build();
  return {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getSnapshot: () => snapshot,
    getAgent: () => snapshot.agent,
    setModel: (model: string) => { mutate({ model }); },
  };
}

const visits: unknown[] = [];
const navigation: PluginHostNavigationActions = {
  openAgent(input: Parameters<PluginHostNavigationActions['openAgent']>[0]) { visits.push(input); },
  openWorkspace(input: Parameters<PluginHostNavigationActions['openWorkspace']>[0]) { visits.push(input); },
};
Object.assign(window, { preview: { visits, archiveCalls, workspaceArchiveCalls, settingsSnapshot, usage, appendSession,
  finishInitialization, finishLayout, toggleActivity, reconnect, recover, renameProfile, renameProfileOffline,
  autoProfileState: readAutoProfileState, autoProfileObserveCalls: readObserveCallCount,
  fingerprint: fingerprintPreview,
  draftAgent: (hostId?: string) => draftStores.get(hostId ?? host.id)?.getAgent() ?? null } });

function DraftComposerPane({ compact }: { compact: boolean }) {
  const [target, setTarget] = useState(host);
  const store = draftStoreFor(target.id);
  const composer = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const Control = composerItems.get('profile')?.Component;
  if (!Control) throw new Error('未注册 profile 控件');
  const { colors } = theme;
  return <section data-testid="draft-composer-preview" style={{ display: 'flex', flexDirection: 'column', gap: 8,
    padding: 12, border: '1px solid ' + colors.border, borderRadius: 12, backgroundColor: colors.surface1,
    fontFamily: 'system-ui' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
      <strong style={{ color: colors.foreground, fontSize: 13 }}>
        {previewText('草稿会话', 'Draft Session')} <span data-testid="draft-host-label">{target.label}</span>
      </strong>
      <div style={{ display: 'flex', gap: 8 }}>
        <button data-testid="draft-switch-host"
          onClick={() => setTarget(current => current === host ? otherHost : host)}
          style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid ' + colors.border,
            backgroundColor: colors.surface2, color: colors.foreground, cursor: 'pointer', fontSize: 12 }}>
          {previewText('切换主机', 'Switch host')}
        </button>
        <button data-testid="draft-diverge-model" onClick={() => store.setModel('gpt-5-mini')}
          style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid ' + colors.border,
            backgroundColor: colors.surface2, color: colors.foreground, cursor: 'pointer', fontSize: 12 }}>
          {previewText('模拟切换模型', 'Simulate model change')}
        </button>
      </div>
    </div>
    <ComposerContext.Provider value={composer}>
      <RpcHost.Provider value={target.id}>
        <div data-testid="draft-message-input-root" style={{ display: 'flex', flexDirection: 'column', gap: 8,
          padding: 8, borderRadius: 10, border: '1px solid ' + colors.border, backgroundColor: colors.surface0 }}>
          <Control theme={theme} host={target} layout={{ compact, platform: 'web' }} />
          <textarea aria-label={previewText('草稿消息', 'Draft message')} rows={2} style={{ background: colors.surface1, color: colors.foreground,
            padding: 8, borderRadius: 8, border: '1px solid ' + colors.border, resize: 'none', fontFamily: 'system-ui' }} />
        </div>
      </RpcHost.Provider>
    </ComposerContext.Provider>
  </section>;
}

function ComposerPane({ initialHost, compact, openScreen }: {
  initialHost: typeof host; compact: boolean; openScreen: (input: PluginOpenScreenInput) => void;
}) {
  const [target, setTarget] = useState(initialHost);
  const [current, select] = useState<typeof sessions[number] | null>(sessions[0]);
  const [popover, openPopover] = useState<{
    Content: ComponentType<PluginComposerPillPopoverProps>; agentId: string; workspaceId: string;
  } | null>(null);
  if (!composerPills.size) throw new Error('未注册会话统计');
  const { colors } = theme;
  const pills = current ? [...composerPills.values()].map(item => {
    const Pill = item.Component;
    return <Pill key={item.id} agentId={current.id} workspaceId={current.workspaceId} host={target} theme={theme}
      layout={{ compact, platform: 'web' }} openScreen={openScreen}
      openPopover={(Content: ComponentType<PluginComposerPillPopoverProps>) => {
        openPopover({ Content, agentId: current.id, workspaceId: current.workspaceId });
      }} />;
  }) : null;
  const input = <div data-testid="message-input-root" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {!dock && pills}
    <textarea aria-label={previewText('消息', 'Message')} rows={3} style={{ background: colors.surface1, color: colors.foreground,
      padding: 12, borderRadius: 12, border: '1px solid ' + colors.border }} />
  </div>;
  const Content = popover?.Content;
  return <RpcHost.Provider value={target.id}>
    <section data-testid="workspace-pane-preview" style={{ display: 'flex', flexDirection: 'column', flex: 1,
      minWidth: 0, gap: 12, padding: 16, color: colors.foreground, background: colors.surface0, fontFamily: 'system-ui' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {target.label}
        <button onClick={() => setTarget(target === host ? otherHost : host)}>{previewText('切换主机', 'Switch host')}</button>
        <button onClick={() => select(null)}>{previewText('关闭会话', 'Close session')}</button>
      </div>
      <div role="tablist" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {sessions.map(item => <button key={item.id} role="tab" data-testid={'workspace-tab-agent_' + item.id}
          data-state={current === item ? 'active' : 'inactive'} aria-selected={current === item}
          style={{ background: current === item ? colors.surface2 : colors.surface1, color: colors.foreground,
            border: '1px solid ' + colors.border, borderRadius: 8, padding: 8 }}
          onClick={() => select(item)}>{item.title}</button>)}
      </div>
      <div style={{ flex: 1 }} />
      {dock ? <div data-testid="composer-dock">
        <div>
          <div><div>
            <div data-chat-rail-lane="true">
              <div data-testid="composer-track-scroll" style={{ display: 'flex', overflowX: 'auto' }}>{pills}</div>
            </div>
          </div></div>
        </div>
        <div>{input}</div>
      </div> : input}
      {popover && Content ? <div data-testid="composer-popover-backdrop"
        onClick={event => { if (event.target === event.currentTarget) openPopover(null); }}
        style={{ position: 'fixed', inset: 0, zIndex: 20, backgroundColor: 'rgba(0,0,0,0.35)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div role="dialog" aria-modal="true" data-testid="composer-pill-popover"
          style={{ width: '100%', maxWidth: 320, borderRadius: 12, border: '1px solid ' + colors.border,
            backgroundColor: colors.surface0, overflow: 'hidden', boxShadow: '0 12px 32px rgba(0,0,0,0.25)' }}>
          <Content theme={theme} host={target} layout={{ compact, platform: 'web' }}
            workspaceId={popover.workspaceId} agentId={popover.agentId}
            close={() => openPopover(null)} openScreen={openScreen} />
          <div style={{ padding: '0 16px 12px' }}>
            <button data-testid="close-popover" onClick={() => openPopover(null)}
              style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid ' + colors.border,
                backgroundColor: colors.surface2, color: colors.foreground, cursor: 'pointer' }}>{previewText('关闭', 'Close')}</button>
          </div>
        </div>
      </div> : null}
    </section>
  </RpcHost.Provider>;
}

const viewNavigation = {
  openWorkspace(ref: { id: string; hostId: string }) { visits.push({ workspaceId: ref.id, serverId: ref.hostId }); },
  openAgent(ref: { id: string; hostId: string }) { visits.push({ agentId: ref.id, serverId: ref.hostId }); },
  openTerminal() {},
  openProject(ref: { id: string; hostId: string }) { visits.push({ projectId: ref.id, serverId: ref.hostId }); },
};

function Preview() {
  const [route, openScreen] = useState<PluginOpenScreenInput>(() => fingerprintMode
    ? { screenId: 'fingerprint' } : settingsMode ? { screenId: 'disclosure' } : { screenId: 'dashboard' });
  const { width } = useWindowDimensions();
  const props = { theme, host, layout: { compact: width < 880, platform: 'web' as const }, openScreen };
  useEffect(() => {
    (window as unknown as { preview: { openCommand?: (id: string) => void } }).preview.openCommand = (id: string) => {
      const item = commandItems.get(id);
      if (!item) throw new Error('未注册命令中心项：' + id);
      if (item.context !== 'global') throw new Error('预览仅支持全局命令中心项：' + id);
      item.onSelect({ context: 'global', openScreen } as Parameters<typeof item.onSelect>[0]);
    };
  }, [openScreen]);
  useEffect(() => {
    const item = (settingsMode ? settingsScreens : screens).get(route.screenId);
    document.title = resolvePluginText(item?.title ?? 'Paseo Plus');
  }, [route.screenId]);
  if (autoProfileMode) {
    return <div data-testid="auto-profile-composer-preview" style={{ display: 'flex', flexDirection: 'column', gap: 12,
      flex: 1, padding: 12, background: theme.colors.surface0, fontFamily: 'system-ui', color: theme.colors.foreground }}>
      <DraftComposerPane compact={props.layout.compact} />
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
        <ComposerPane initialHost={host} compact={props.layout.compact} openScreen={openScreen} />
      </div>
    </div>;
  }
  if (scenario?.startsWith('stats-composer')) {
    return <div style={{ display: 'flex', flex: 1, background: theme.colors.border, gap: 4 }}>
      <ComposerPane initialHost={host} compact={props.layout.compact} openScreen={openScreen} />
      {(scenario === 'stats-composer-split' || scenario === 'stats-composer-dock') &&
        <ComposerPane initialHost={otherHost} compact={props.layout.compact} openScreen={openScreen} />}
    </div>;
  }
  const settings = settingsMode ? settingsScreens.get(route.screenId) : undefined;
  const screen = screens.get(route.screenId);
  if (!settings && !screen) throw new Error('页面未注册 ' + route.screenId);
  const Settings = settings?.Component;
  const Screen = screen?.Component;
  const SidebarView = sidebarView.Component;
  const forceSidebar = scenario === 'sidebar' || scenario === 'sidebar-compact' || scenario === 'fingerprint-sidebar';
  const compactSidebarOnly = forceSidebar && props.layout.compact;
  const showSidebar = forceSidebar || ((scenario === 'hosts' || scenario === 'activity' ||
    (settingsMode && route.screenId !== 'disclosure')) && !props.layout.compact);
  const sidebarWidth = scenario === 'hosts' ? 296 : 320;
  const content = <View style={{ flex: 1, flexDirection: 'row', backgroundColor: theme.colors.surface0 }}>
    {showSidebar && <View style={{ width: compactSidebarOnly ? undefined : sidebarWidth, flex: compactSidebarOnly ? 1 : undefined,
      borderRightWidth: compactSidebarOnly ? 0 : 1, borderColor: theme.colors.border,
      backgroundColor: theme.colors.surface1, padding: 8, gap: 8 }}>
      {[...sidebars.values()].map(item => {
        const SidebarComponent = item.Component;
        return <SidebarComponent key={item.id} {...props} currentScreen={{ ...route, params: route.params ?? {} }}
          openPopover={() => { throw new Error('预览不支持弹出层'); }} />;
      })}
      <View style={{ height: 1, backgroundColor: theme.colors.border }} />
      <SidebarView theme={theme} layout={props.layout}
        active={{ workspace: workspaces[0]?.ref ?? null, agent: null }}
        navigation={viewNavigation} dismiss={() => {}} />
    </View>}
    {!compactSidebarOnly && <View testID={route.screenId} style={{ flex: 1, minWidth: 0 }}>
      {Settings ? <Settings {...props} /> : Screen && <Screen {...props} params={route.params ?? {}}
        navigation={scenario === 'no-navigation' ? undefined : navigation} />}
    </View>}
  </View>;
  if (scenario === 'activity') return <View style={{ flex: 1 }}>
    <button data-testid="toggle-activity" onClick={toggleActivity}>{previewText('切换布局设计等待状态', 'Toggle layout design waiting state')}</button>
    {content}
  </View>;
  if (!settingsMode) return content;
  const showingSettings = route.screenId === 'disclosure';
  return <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0,
    backgroundColor: theme.colors.surface0 }}>
    <div data-testid="preview-dev-bar" style={{ display: 'flex', alignItems: 'center', gap: 8,
      padding: '4px 8px', backgroundColor: theme.colors.surface1, borderBottom: '1px solid ' + theme.colors.border,
      color: theme.colors.foregroundMuted, fontFamily: 'system-ui', fontSize: 12 }}>
      <span>{previewText('开发预览', 'Dev preview')}</span>
      <button data-testid="preview-toggle-route" onClick={() => openScreen({
        screenId: showingSettings ? 'dashboard' : 'disclosure' })}
        style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid ' + theme.colors.border,
          backgroundColor: theme.colors.surface2, color: theme.colors.foreground, cursor: 'pointer' }}>
        {showingSettings ? previewText('打开团队看板', 'Open team dashboard') : previewText('返回设置页', 'Back to settings')}
      </button>
    </div>
    <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>{content}</div>
  </div>;
}
const root = createRoot(document.querySelector<HTMLDivElement>('#root') as HTMLDivElement);
root.render(<Preview />);
window.addEventListener('pagehide', () => { root.unmount(); void cleanup(); }, { once: true });
