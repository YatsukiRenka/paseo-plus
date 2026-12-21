import { Component, type ReactNode } from "react";
import { Text, View } from "react-native";
import {
  type PluginClientContext, type PluginScreenProps, type PluginSidebarItemProps,
  useAgent, useAgents, useWorkspace, useWorkspaces,
} from "@getpaseo/plugin/client";
import { DashboardScreen } from "./client/dashboard-screen";
import { ComposerProfileControl } from "./client/composer-profile-control";
import { ComposerProfilePill } from "./client/composer-profile-pill";
import { ComposerStats } from "./client/composer-stats";
import { DetailScreen } from "./client/agent-detail";
import { FingerprintScreen } from "./client/fingerprint-screen";
import { FingerprintSidebar } from "./client/fingerprint-sidebar";
import { SidebarItem, AttentionCount } from "./client/sidebar-item";
import { SidebarView } from "./client/sidebar-view";
import { DisclosureSettingsScreen } from "./client/settings-screen";

class ClientState extends Component<{ children: ReactNode; unavailable: ReactNode }> {
  state = { missing: !useAgent || !useAgents || !useWorkspace || !useWorkspaces };

  static getDerivedStateFromError(error: unknown) {
    if (!(error instanceof Error) || error.message !== "Plugin state hooks must run inside a plugin host") throw error;
    return { missing: true };
  }

  render() {
    return this.state.missing ? this.props.unavailable : this.props.children;
  }
}

function withClientState(Screen: typeof DashboardScreen) {
  return function ScreenWithState(props: PluginScreenProps) {
    const { colors, fontSize } = props.theme;
    const unavailable = (
      <View style={{ flex: 1, padding: 24, backgroundColor: colors.surface0 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>
          当前 Paseo 版本不提供实时数据，请升级到 0.21.3 或更高版本。
        </Text>
      </View>
    );
    return <ClientState key={props.host.id} unavailable={unavailable}><Screen {...props} /></ClientState>;
  };
}

function Sidebar(props: PluginSidebarItemProps) {
  return (
    <SidebarItem {...props} trailing={
      <ClientState key={props.host.id} unavailable={null}><AttentionCount {...props} /></ClientState>
    } />
  );
}

export default function contribute(client: PluginClientContext) {
  const removers = [
    client.addScreen({ id: "dashboard", title: "团队看板", Component: withClientState(DashboardScreen) }),
    client.addScreen({ id: "detail", title: "智能体详情", Component: withClientState(DetailScreen) }),
    client.addScreen({ id: "fingerprint", title: "模型指纹", Component: withClientState(FingerprintScreen) }),
    client.addSidebarHeaderItem({ id: "dashboard", title: "团队看板", Component: Sidebar }),
    client.addSidebarHeaderItem({ id: "fingerprint", title: "模型指纹", Component: FingerprintSidebar }),
    client.addSidebarView({ id: "team", title: "Paseo Plus", description: "按主机和项目查看会话树", Component: SidebarView }),
    client.addComposerItem({ id: "profile", Component: ComposerProfileControl }),
    client.addComposerPillItem({ id: "session-stats", title: "当前会话用量", Component: ComposerStats }),
    client.addComposerPillItem({ id: "active-profile", title: "配置文件", Component: ComposerProfilePill }),
    client.addSettingsScreen({ id: "disclosure", title: "Paseo Plus", icon: "ListTree", Component: DisclosureSettingsScreen }),
    client.addCommandCenterItem({
      id: "open-settings",
      title: "Paseo Plus：打开设置",
      icon: "ListTree",
      context: "global",
      keywords: ["paseo-plus", "auto-profile", "自动配置", "配置文件", "折叠", "worktree", ".worktree", "设置", "profile", "settings"],
      onSelect: ({ openSettings }) => openSettings("disclosure"),
    }),
    client.addCommandCenterItem({
      id: "open-fingerprint",
      title: "Paseo Plus：模型指纹检测",
      icon: "Fingerprint",
      context: "global",
      keywords: ["fingerprint", "指纹", "模型检测", "lmfpd", "dubias", "降级", "替换"],
      onSelect: ({ openScreen }) => openScreen({ screenId: "fingerprint" }),
    }),
  ];
  return async () => {
    for (const remove of removers.reverse()) await remove();
  };
}
