/// <reference lib="dom" />
import { useSyncExternalStore, type KeyboardEvent } from "react";
import { Platform, type ViewProps } from "react-native";
import type { SidebarShortcutsSettings } from "../shared/settings";

type WebBlurEvent = Parameters<NonNullable<ViewProps["onBlur"]>>[0];

export function canHoverActions() {
  if (Platform.OS !== "web") return false;
  const web = globalThis as { matchMedia?: (query: string) => { matches: boolean } };
  return !(web.matchMedia?.("(hover: none)").matches ?? false);
}

function subscribeHoverNone(onStoreChange: () => void) {
  if (Platform.OS !== "web") return () => {};
  const web = globalThis as {
    matchMedia?: (query: string) => {
      matches: boolean;
      addEventListener?: (type: "change", listener: () => void) => void;
      removeEventListener?: (type: "change", listener: () => void) => void;
    };
  };
  const media = web.matchMedia?.("(hover: none)");
  if (!media?.addEventListener) return () => {};
  media.addEventListener("change", onStoreChange);
  return () => media.removeEventListener?.("change", onStoreChange);
}

export function useCanHoverActions() {
  return useSyncExternalStore(subscribeHoverNone, canHoverActions);
}

export function downloadJson(fileName: string, json: string): boolean {
  if (Platform.OS !== "web") return false;
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  return true;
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

export function titleKeys(
  shortcuts: SidebarShortcutsSettings | null,
  handlers: { pin?(): void; archive?(): void; archiveWorkspace?(): void },
) {
  if (Platform.OS !== "web" || !shortcuts || !shortcuts.enabled) return {};
  const active = [
    { key: shortcuts.pin.toLowerCase(), action: handlers.pin },
    { key: shortcuts.archiveSession.toLowerCase(), action: handlers.archive },
    { key: shortcuts.archiveWorkspace.toLowerCase(), action: handlers.archiveWorkspace },
  ].filter((binding): binding is { key: string; action: () => void } => !!binding.key && !!binding.action);
  if (!active.length) return {};
  return {
    "aria-keyshortcuts": active.map(binding => binding.key.toUpperCase()).join(" "),
    onKeyDown(event: KeyboardEvent<{ ownerDocument: { activeElement: unknown } }>) {
      if (event.target !== event.currentTarget || event.currentTarget.ownerDocument.activeElement !== event.currentTarget ||
          event.defaultPrevented || event.nativeEvent.isComposing ||
          event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const key = event.key.toLowerCase();
      const binding = active.find(item => item.key === key);
      if (!binding) return;
      event.preventDefault();
      event.stopPropagation();
      binding.action();
    },
  };
}
