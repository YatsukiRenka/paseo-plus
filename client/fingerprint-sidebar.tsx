import { useTranslation, type PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { Text, View } from "react-native";
import { messages } from "./translations";
import { useFingerprintAlerts } from "./use-fingerprint";

export function FingerprintSidebar({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const { t } = useTranslation(messages);
  const alerts = useFingerprintAlerts();
  const unread = alerts.error ? 0 : alerts.data?.unread ?? 0;
  const badge = unread > 0 ? (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <Text
        testID="fingerprint-badge"
        accessibilityLabel={t("fingerprint.sidebar.badgeAria", { count: unread })}
        style={{
          color: theme.colors.statusDanger,
          backgroundColor: theme.colors.surface2,
          fontSize: theme.fontSize?.sm ?? 12,
          fontWeight: "600",
          paddingHorizontal: 8,
          borderRadius: 12,
          fontVariant: ["tabular-nums"],
        }}
      >
        {unread > 99 ? "99+" : String(unread)}
      </Text>
    </View>
  ) : null;
  return (
    <SidebarRow
      icon="Fingerprint"
      label={t("fingerprint.sidebar.label")}
      active={currentScreen?.screenId === "fingerprint"}
      trailing={badge}
      onPress={() => openScreen({ screenId: "fingerprint" })}
    />
  );
}
