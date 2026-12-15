import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { Text, View, type TextStyle } from "react-native";
import type { usageDetails, UsageSection } from "./usage-format";

type Props = {
  theme: PluginScreenProps["theme"];
  loading: boolean;
  error: boolean;
  details: ReturnType<typeof usageDetails>;
};

const inputParts = new Set(["未缓存输入", "缓存读取", "缓存写入"]);

export function UsageDetail({ theme, loading, error, details }: Props) {
  const { colors, fontSize } = theme;
  const { activity, usage } = details;
  const message = error ? "用量统计暂不可用，正在重试。" : loading ? "正在加载用量…" :
    !activity && !usage ? "此会话暂无用量记录。" : null;
  const caption = { color: colors.foregroundMuted, fontSize: fontSize?.sm ?? 12 };
  const heading = { color: colors.foreground, fontWeight: "600" } as const;
  const row = { flexDirection: "row", alignItems: "center", minHeight: 24, gap: 8 } as const;
  const labelStyle = { ...caption, flex: 1, flexShrink: 1, minWidth: 0 };
  const valueStyle: TextStyle = {
    flexShrink: 1, maxWidth: "65%", minWidth: 0, textAlign: "right", fontVariant: ["tabular-nums"],
    color: colors.foreground, fontSize: fontSize?.base ?? 14,
  };
  const group = (section: UsageSection) => (
    <View>
      <View style={[row, { minHeight: 32 }]}>
        <Text accessibilityRole="header" style={[labelStyle, heading]}>{section.title}</Text>
        <Text selectable style={[valueStyle, heading]}>{section.headline}</Text>
      </View>
      {section.rows.map(({ label, value }) => (
        <View key={label} style={row}>
          <Text style={[labelStyle, { paddingLeft: inputParts.has(label) ? 12 : 0 }]}>{label}</Text>
          <Text selectable style={valueStyle}>{value}</Text>
        </View>
      ))}
    </View>
  );
  return (
    <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 12, gap: 4 }}>
      <Text accessibilityRole="header" style={[heading, { fontSize: fontSize?.base ?? 14 }]}>会话用量</Text>
      {message ? <Text style={caption}>{message}</Text> : <>
        {activity && group(activity)}
        {usage && group(usage)}
      </>}
    </View>
  );
}
