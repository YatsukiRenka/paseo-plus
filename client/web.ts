import type { KeyboardEvent } from "react";
import { Platform, type ViewProps } from "react-native";

type WebBlurEvent = Parameters<NonNullable<ViewProps["onBlur"]>>[0];

export function alwaysShowActions(compact: boolean) {
  if (compact || Platform.OS !== "web") return true;
  const web = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
  return web.matchMedia?.("(hover: none)").matches ?? false;
}

export function rowFocus(setFocused: (value: boolean) => void) {
  if (Platform.OS !== "web") return {};
  return {
    onFocus: () => setFocused(true),
    onBlur: (event: WebBlurEvent) => {
      const { currentTarget, relatedTarget } = event as unknown as {
        currentTarget: { contains(node: unknown): boolean };
        relatedTarget: unknown;
      };
      if (!currentTarget.contains(relatedTarget)) setFocused(false);
    },
  };
}

export function titleKeys(pin?: () => void, archive?: () => void, archiveWorkspace?: () => void) {
  if (Platform.OS !== "web" || (!pin && !archive && !archiveWorkspace)) return {};
  return {
    "aria-keyshortcuts": [pin && "P", archive && "A", archiveWorkspace && "W"].filter(Boolean).join(" "),
    onKeyDown(event: KeyboardEvent<{ ownerDocument: { activeElement: unknown } }>) {
      if (event.target !== event.currentTarget || event.currentTarget.ownerDocument.activeElement !== event.currentTarget ||
          event.defaultPrevented || event.nativeEvent.isComposing ||
          event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const action = key === "p" ? pin : key === "a" ? archive : key === "w" ? archiveWorkspace : undefined;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    },
  };
}
