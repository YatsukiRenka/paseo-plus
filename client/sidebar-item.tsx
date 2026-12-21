import { useAgents, useHosts, useTranslation, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useMemo, type ReactNode } from "react";
import { Text } from "react-native";
import { messages } from "./translations";

export function AttentionCount({ host, theme }: PluginSidebarItemProps) {
  const { t } = useTranslation(messages);
  const configured = useHosts();
  const hostIds = useMemo(() => {
    const ids = configured.map(item => item.serverId);
    return ids.includes(host.id) ? ids : [host.id, ...ids];
  }, [configured, host.id]);
  const count = useAgents({ hosts: hostIds, where: agent => agent.requiresAttention }).length;
  if (!count) return null;
  return (
    <Text accessibilityLabel={t("sidebarItem.attention", { count })} style={{
      color: theme.colors.statusWarning, backgroundColor: theme.colors.surface2,
      fontSize: theme.fontSize?.sm ?? 12, fontWeight: "600", paddingHorizontal: 8, borderRadius: 12,
    }}>{count}</Text>
  );
}

export function SidebarItem({ currentScreen, openScreen, trailing }: PluginSidebarItemProps & { trailing: ReactNode }) {
  const { t } = useTranslation(messages);
  return (
    <SidebarRow
      icon="UsersRound"
      label={t("index.screen.dashboard")}
      active={currentScreen?.screenId === "dashboard"}
      trailing={trailing}
      onPress={() => openScreen({ screenId: "dashboard" })}
    />
  );
}
