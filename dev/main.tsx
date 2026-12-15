import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { View, useWindowDimensions } from 'react-native';
import type { PluginClientContext, PluginComposerPillItemContribution, PluginScreenContribution, PluginSidebarItemContribution,
  PluginOpenScreenInput, PluginHostNavigationActions } from '@getpaseo/plugin/client';
import contribute from '../index.client';
import { host, otherHost, scenario, sessions, theme } from './fixtures';
import { appendSession, finishInitialization, finishLayout, reconnect, recover, renameProfile, renameProfileOffline,
  RpcHost, usage } from './stubs/plugin-client';

const screens = new Map<string, PluginScreenContribution>();
const dock = scenario?.startsWith('stats-composer-dock');
let sidebar: PluginSidebarItemContribution;
let composer: PluginComposerPillItemContribution | undefined;
const cleanup = contribute({
  addComposerPillItem(item: PluginComposerPillItemContribution) {
    if (item.id !== 'session-stats' || composer) throw new Error('会话统计注册错误');
    composer = item;
    return () => { composer = undefined; };
  },
  addScreen(screen: PluginScreenContribution) {
    screens.set(screen.id, screen);
    return () => { screens.delete(screen.id); };
  },
  addSidebarHeaderItem(item: PluginSidebarItemContribution) {
    sidebar = item;
    return () => {};
  },
} as PluginClientContext);
const visits: unknown[] = [];
const navigation: PluginHostNavigationActions = {
  openAgent(input: Parameters<PluginHostNavigationActions['openAgent']>[0]) { visits.push(input); },
  openWorkspace(input: Parameters<PluginHostNavigationActions['openWorkspace']>[0]) { visits.push(input); },
};
Object.assign(window, { preview: { visits, usage, appendSession, finishInitialization, finishLayout, reconnect, recover, renameProfile, renameProfileOffline } });

function ComposerPane({ initialHost, compact, openScreen }: {
  initialHost: typeof host; compact: boolean; openScreen: (input: PluginOpenScreenInput) => void;
}) {
  const [target, setTarget] = useState(initialHost);
  const [current, select] = useState<typeof sessions[number] | null>(sessions[0]);
  if (!composer) throw new Error('未注册 session-stats');
  const Pill = composer.Component;
  const { colors } = theme;
  const pill = current && <Pill agentId={current.id} workspaceId={current.workspaceId} host={target} theme={theme}
    layout={{ compact, platform: 'web' }} openScreen={openScreen}
    openPopover={() => { throw new Error('预览不支持弹出层'); }} />;
  const input = <div data-testid="message-input-root" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
    {!dock && pill}
    <textarea aria-label="消息" rows={3} style={{ background: colors.surface1, color: colors.foreground,
      padding: 12, borderRadius: 12, border: '1px solid ' + colors.border }} />
  </div>;
  return <RpcHost.Provider value={target.id}>
    <section data-testid="workspace-pane-preview" style={{ display: 'flex', flexDirection: 'column', flex: 1,
      minWidth: 0, gap: 12, padding: 16, color: colors.foreground, background: colors.surface0, fontFamily: 'system-ui' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {target.label}
        <button onClick={() => setTarget(target === host ? otherHost : host)}>切换主机</button>
        <button onClick={() => select(null)}>关闭会话</button>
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
              <div data-testid="composer-track-scroll" style={{ display: 'flex', overflowX: 'auto' }}>{pill}</div>
            </div>
          </div></div>
        </div>
        <div>{input}</div>
      </div> : input}
    </section>
  </RpcHost.Provider>;
}

function Preview() {
  const [route, openScreen] = useState<PluginOpenScreenInput>({ screenId: 'dashboard' });
  const { width } = useWindowDimensions();
  const props = { theme, host, layout: { compact: width < 880, platform: 'web' as const }, openScreen };
  if (scenario?.startsWith('stats-composer')) {
    return <div style={{ display: 'flex', flex: 1, background: theme.colors.border, gap: 4 }}>
      <ComposerPane initialHost={host} compact={props.layout.compact} openScreen={openScreen} />
      {(scenario === 'stats-composer-split' || scenario === 'stats-composer-dock') &&
        <ComposerPane initialHost={otherHost} compact={props.layout.compact} openScreen={openScreen} />}
    </div>;
  }
  const screen = screens.get(route.screenId);
  if (!screen) throw new Error('页面未注册 ' + route.screenId);
  const Screen = screen.Component;
  const Sidebar = sidebar.Component;
  return <View style={{ flex: 1, flexDirection: 'row', backgroundColor: theme.colors.surface0 }}>
    {scenario === 'sidebar' && <View style={{ width: 248, padding: 12, backgroundColor: theme.colors.surface1 }}>
      <Sidebar {...props} currentScreen={{ ...route, params: route.params ?? {} }}
        openPopover={() => { throw new Error('预览不支持弹出层'); }} />
    </View>}
    <View testID={route.screenId} style={{ flex: 1, minWidth: 0 }}>
      <Screen {...props} params={route.params ?? {}} navigation={scenario === 'no-navigation' ? undefined : navigation} />
    </View>
  </View>;
}
const root = createRoot(document.querySelector<HTMLDivElement>('#root') as HTMLDivElement);
root.render(<Preview />);
window.addEventListener('pagehide', () => { root.unmount(); void cleanup(); }, { once: true });
