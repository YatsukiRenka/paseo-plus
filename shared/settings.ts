import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { LAST_SELECTED_PROFILE_ID } from "./auto-profile.ts";
import type { DisclosureDefaults } from "./disclosure.ts";

/** Device-scoped: collapse defaults describe this screen, not the other clients of a host. */
export const disclosureSettings = defineSettings({
  id: "disclosure",
  scope: "device",
  version: 1,
  schema: z.object({
    collapseSubagents: z.boolean().default(true),
    collapseHosts: z.boolean().default(false),
    collapseProjects: z.boolean().default(false),
  }),
});

export type DisclosureSettings = z.infer<typeof disclosureSettings.schema>;

export const savedDisclosureSettings: DisclosureSettings = disclosureSettings.schema.parse({});

export const autoProfileSettings = defineSettings({
  id: "auto-profile",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(true),
    defaultProfileId: z.string().default(LAST_SELECTED_PROFILE_ID),
  }),
});

export type AutoProfileSettings = z.infer<typeof autoProfileSettings.schema>;

export const worktreePlacementSettings = defineSettings({
  id: "worktree-placement",
  scope: "host",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(false),
    addToGitExclude: z.boolean().default(true),
  }),
});

export type WorktreePlacementSettings = z.infer<typeof worktreePlacementSettings.schema>;

export const fingerprintSettings = defineSettings({
  id: "fingerprint",
  scope: "host",
  version: 1,
  schema: z.object({
    favorites: z.array(z.string().min(1).max(512)).max(200).default([]),
    bankMode: z.enum(["online", "offline"]).default("online"),
    bankOfflineDir: z.string().max(1024).default(""),
    bankAutoUpdate: z.boolean().default(true),
    scheduleEnabled: z.boolean().default(false),
    scheduleIntervalHours: z.union([z.literal(6), z.literal(12), z.literal(24)]).default(24),
    scheduleTargetKeys: z.array(z.string().min(1).max(512)).max(50).default([]),
    alertsMuted: z.boolean().default(false),
    alertVerdicts: z
      .array(z.enum(["same_family_downgrade", "cross_family_substitution", "not_model"]))
      .default(["same_family_downgrade", "cross_family_substitution"]),
  }),
});

export type FingerprintSettings = z.infer<typeof fingerprintSettings.schema>;

export const shortcutKeySchema = z.string().max(1).regex(/^[a-z0-9]?$/);

type ShortcutKeyValues = { pin: string; archiveSession: string; archiveWorkspace: string };

export function hasDuplicateShortcuts(values: ShortcutKeyValues): boolean {
  const keys = [values.pin, values.archiveSession, values.archiveWorkspace].filter(key => key.length > 0);
  return new Set(keys).size !== keys.length;
}

export const sidebarShortcutsSettings = defineSettings({
  id: "sidebar-shortcuts",
  scope: "device",
  version: 1,
  schema: z.object({
    enabled: z.boolean().default(false),
    pin: shortcutKeySchema.default("p"),
    archiveSession: shortcutKeySchema.default("a"),
    archiveWorkspace: shortcutKeySchema.default("w"),
  }).refine(values => !hasDuplicateShortcuts(values), { message: "快捷键不能与其他操作重复" }),
});

export type SidebarShortcutsSettings = z.infer<typeof sidebarShortcutsSettings.schema>;

export const defaultSidebarShortcuts: SidebarShortcutsSettings = sidebarShortcutsSettings.schema.parse({});

export function normalizeShortcutKey(input: string, previous = ""): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return "";
  let candidate = trimmed;
  const prior = previous.trim().toLowerCase();
  if (candidate.length > 1 && prior && candidate.includes(prior)) {
    const remaining = candidate.replace(prior, "");
    if (remaining.length === 1) candidate = remaining;
  }
  return candidate.length === 1 && /^[a-z0-9]$/.test(candidate) ? candidate : null;
}

const folderSchema = z.object({
  collapsed: z.record(z.string().regex(/^[hpw]:.+/), z.boolean()).default({}),
});

export const folderSettings = {
  sidebar: defineSettings({ id: "sidebar-folders", scope: "device", version: 1, schema: folderSchema }),
  dashboard: defineSettings({ id: "dashboard-folders", scope: "device", version: 1, schema: folderSchema }),
};

export function disclosureDefaults(values?: DisclosureSettings | null): DisclosureDefaults {
  const source = values ?? savedDisclosureSettings;
  return {
    hosts: source.collapseHosts,
    projects: source.collapseProjects,
    subagents: source.collapseSubagents,
  };
}
