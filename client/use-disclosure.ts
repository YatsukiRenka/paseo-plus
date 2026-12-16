import { useEffect, useRef, useState, useCallback } from "react";
import {
  clearChangedDefaults, isDisclosureCollapsed, toggleDisclosureOverride, type DisclosureDefaults,
} from "../shared/disclosure";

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
  const reset = useCallback(() => setOverrides(new Set()), []);
  return { overrides, collapsed, toggle, reset };
}
