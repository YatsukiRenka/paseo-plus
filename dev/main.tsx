import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { View, useWindowDimensions } from 'react-native';
import type { PluginClientContext, PluginScreenContribution, PluginSidebarItemContribution,
  PluginOpenScreenInput, PluginHostNavigationActions } from '@getpaseo/plugin/client';
import contribute from '../index.client';
import { host, scenario, theme } from './fixtures';
import { appendSession, finishInitialization, finishLayout, reconnect, recover, renameProfile, renameProfileOffline } from './stubs/plugin-client';

const screens = new Map<string, PluginScreenContribution>();
let sidebar: PluginSidebarItemContribution;
const cleanup = contribute({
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
Object.assign(window, { preview: { visits, appendSession, finishInitialization, finishLayout, reconnect, recover, renameProfile, renameProfileOffline } });

function Preview() {
  const [route, openScreen] = useState<PluginOpenScreenInput>({ screenId: 'dashboard' });
  const { width } = useWindowDimensions();
  const props = { theme, host, layout: { compact: width < 880, platform: 'web' as const }, openScreen };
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
