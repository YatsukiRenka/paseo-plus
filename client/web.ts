import type { KeyboardEvent } from "react";
import { Platform } from "react-native";

export function alwaysShowActions(compact: boolean) {
  if (compact || Platform.OS !== "web") return true;
  const web = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
  return web.matchMedia?.("(hover: none), (any-pointer: coarse)").matches ?? false;
}

export function rowFocus(setFocused: (value: boolean) => void) {
  if (Platform.OS !== "web") return {};
  return { onFocus: () => setFocused(true), onBlur: () => setFocused(false) };
}

export function titleKeys(pin?: () => void, archive?: () => void) {
  if (Platform.OS !== "web" || (!pin && !archive)) return {};
  return {
    "aria-keyshortcuts": [pin && "P", archive && "A"].filter(Boolean).join(" "),
    onKeyDown(event: KeyboardEvent<{ ownerDocument: { activeElement: unknown } }>) {
      if (event.target !== event.currentTarget || event.currentTarget.ownerDocument.activeElement !== event.currentTarget ||
          event.defaultPrevented || event.nativeEvent.isComposing ||
          event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const action = key === "p" ? pin : key === "a" ? archive : undefined;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    },
  };
}
