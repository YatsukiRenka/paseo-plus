import { Component, type ReactNode } from "react";
import { Text, View } from "react-native";
import {
  type PluginClientContext, type PluginScreenProps, type PluginSidebarItemProps,
  useAgent, useAgents, useTranslation, useWorkspace, useWorkspaces,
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
import { commandKeywords, messages } from "./client/translations";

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
    const { t } = useTranslation(messages);
    const unavailable = (
      <View style={{ flex: 1, padding: 24, backgroundColor: colors.surface0 }}>
        <Text style={{ color: colors.foreground, fontSize: fontSize?.base ?? 14 }}>
          {t("index.unavailable")}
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
    client.addScreen({ id: "dashboard", title: messages.message("index.screen.dashboard"), Component: withClientState(DashboardScreen) }),
    client.addScreen({ id: "detail", title: messages.message("index.screen.detail"), Component: withClientState(DetailScreen) }),
    client.addScreen({ id: "fingerprint", title: messages.message("index.screen.fingerprint"), Component: withClientState(FingerprintScreen) }),
    client.addSidebarHeaderItem({ id: "dashboard", title: messages.message("index.sidebar.dashboard"), Component: Sidebar }),
    client.addSidebarHeaderItem({ id: "fingerprint", title: messages.message("index.sidebar.fingerprint"), Component: FingerprintSidebar }),
    client.addSidebarView({
      id: "team",
      title: messages.message("index.sidebarView.title"),
      description: messages.message("index.sidebarView.description"),
      Component: SidebarView,
    }),
    client.addComposerItem({ id: "profile", Component: ComposerProfileControl }),
    client.addComposerPillItem({ id: "session-stats", title: messages.message("index.composer.sessionStats"), Component: ComposerStats }),
    client.addComposerPillItem({ id: "active-profile", title: messages.message("index.composer.activeProfile"), Component: ComposerProfilePill }),
    client.addSettingsScreen({ id: "disclosure", title: messages.message("index.settings.title"), icon: "ListTree", Component: DisclosureSettingsScreen }),
    client.addCommandCenterItem({
      id: "open-settings",
      title: messages.message("index.command.openSettings"),
      icon: "ListTree",
      context: "global",
      keywords: commandKeywords.openSettings,
      onSelect: ({ openSettings }) => openSettings("disclosure"),
    }),
    client.addCommandCenterItem({
      id: "open-fingerprint",
      title: messages.message("index.command.openFingerprint"),
      icon: "Fingerprint",
      context: "global",
      keywords: commandKeywords.openFingerprint,
      onSelect: ({ openScreen }) => openScreen({ screenId: "fingerprint" }),
    }),
  ];
  return async () => {
    for (const remove of removers.reverse()) await remove();
  };
}
