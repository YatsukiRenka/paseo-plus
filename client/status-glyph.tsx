import { Icon } from "@getpaseo/plugin/client/ui";
import { ActivityIndicator, View } from "react-native";
import type { markStatus } from "./status";

export type StatusValue = ReturnType<typeof markStatus>;

export function StatusGlyph({ value: { mark, color, text } }: { value: StatusValue }) {
  function glyph() {
    if (mark === "running" || mark === "initializing") {
      return <ActivityIndicator color={color} size="small" style={{ transform: [{ scale: 0.7 }] }} />;
    }
    if (mark === "idle" || mark === "attention") {
      const unread = mark === "attention";
      return <View style={{ width: unread ? 9 : 8, height: unread ? 9 : 8, borderRadius: 5,
        borderWidth: 1.5, borderColor: color, backgroundColor: unread ? color : "transparent" }} />;
    }
    const icons = { waiting: "Hourglass", permission: "TriangleAlert", error: "CircleX", closed: "CircleMinus" } as const;
    return <Icon name={icons[mark]} size={14} color={color} />;
  }
  return <View accessible accessibilityLabel={text} style={{ width: 16, height: 16, flexShrink: 0,
    alignItems: "center", justifyContent: "center" }}>{glyph()}</View>;
}
