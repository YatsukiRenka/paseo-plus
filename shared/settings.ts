import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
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
