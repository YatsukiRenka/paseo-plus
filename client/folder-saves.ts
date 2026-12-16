import { defaultCollapsed, type DisclosureDefaults } from "../shared/disclosure.ts";

type Folders = Record<string, boolean>;
type Save = (values: { collapsed: Folders }, revision: string) => Promise<boolean>;

/** Keep edits across route changes until the SDK publishes the next revision. */
export function createFolderSaves() {
  let pending: Folders = {};
  let saving = false;
  const listeners = new Set<() => void>();

  function publish(next: Folders) {
    pending = next;
    listeners.forEach(listener => listener());
  }

  function toggle(key: string, collapsed: boolean) {
    publish({ ...pending, [key]: !(pending[key] ?? collapsed) });
  }

  async function flush(saved: Folders, defaults: DisclosureDefaults, revision: string, save: Save) {
    if (saving || !Object.keys(pending).length) return;
    saving = true;
    const sent = pending;
    const collapsed = { ...saved };
    for (const [key, value] of Object.entries(sent)) {
      if (value === defaultCollapsed(key, defaults)) delete collapsed[key];
      else collapsed[key] = value;
    }
    const ok = await save({ collapsed }, revision);
    saving = false;
    // On failure the SDK exposes saveError. Roll back to its snapshot without retrying.
    const remaining = ok ? Object.entries(pending).filter(([key, value]) => sent[key] !== value) : [];
    publish(Object.fromEntries(remaining));
  }

  return {
    getSnapshot: () => pending,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    toggle, flush,
  };
}
