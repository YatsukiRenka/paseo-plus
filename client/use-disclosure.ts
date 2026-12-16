import { useSettings } from "@getpaseo/plugin/client";
import { useEffect, useRef, useState, useCallback, useMemo, useSyncExternalStore } from "react";
import {
  clearChangedDefaults, isDisclosureCollapsed, toggleDisclosureOverride, type DisclosureDefaults,
} from "../shared/disclosure";
import { disclosureDefaults, disclosureSettings, folderSettings } from "../shared/settings";
import { createFolderSaves } from "./folder-saves";

/**
 * Manual fold exceptions layered over live defaults. A settings change clears only the exceptions
 * of the levels whose default changed, so unrelated manual expansions survive.
 */
export function useDisclosure(defaults: DisclosureDefaults, resetKey?: string) {
  const [overrides, setOverrides] = useState<ReadonlySet<string>>(() => new Set());
  const previous = useRef(defaults);
  useEffect(() => {
    const before = previous.current;
    previous.current = defaults;
    setOverrides(current => clearChangedDefaults(current, before, defaults));
  }, [defaults.hosts, defaults.projects, defaults.subagents]);
  useEffect(() => {
    if (resetKey !== undefined) setOverrides(new Set());
  }, [resetKey]);
  const collapsed = useCallback(
    (key: string) => isDisclosureCollapsed(key, overrides, defaults),
    [overrides, defaults],
  );
  const toggle = useCallback((key: string) => {
    setOverrides(current => toggleDisclosureOverride(current, key));
  }, []);
  return { collapsed, toggle };
}

const saves = { sidebar: createFolderSaves(), dashboard: createFolderSaves() };

export function useFolderDisclosure(surface: keyof typeof folderSettings, resetKey?: string) {
  const preferences = useSettings(disclosureSettings);
  const values = preferences.status === "ready" ? preferences.values : null;
  const defaults = useMemo(() => disclosureDefaults(values), [values]);
  const local = useDisclosure(defaults, resetKey);
  const folders = useSettings(folderSettings[surface]);
  const queue = saves[surface];
  const pending = useSyncExternalStore(queue.subscribe, queue.getSnapshot);
  const saved = folders.status === "ready" && values ? folders.values.collapsed : null;
  const revision = folders.status === "ready" ? folders.revision : null;
  const { saving, save } = folders;
  useEffect(() => {
    if (saved && revision !== null && !saving) {
      void queue.flush(saved, defaults, revision, save);
    }
  }, [queue, pending, saved, defaults, revision, saving, save]);

  const collapsed = useCallback((key: string) =>
    pending[key] ?? saved?.[key] ?? local.collapsed(key), [pending, saved, local.collapsed]);
  function toggle(key: string) {
    if (key.startsWith("a:") || !saved) local.toggle(key);
    else queue.toggle(key, collapsed(key));
  }
  const error = folders.status === "error" || folders.status === "invalid" ? folders.error
    : preferences.status === "error" || preferences.status === "invalid" ? preferences.error : folders.saveError;
  return { collapsed, toggle, error, loading: preferences.status === "loading" || folders.status === "loading" };
}
