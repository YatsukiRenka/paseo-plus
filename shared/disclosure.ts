/** Collapse defaults for each foldable level. Workspaces have no default. */
export interface DisclosureDefaults {
  hosts: boolean;
  projects: boolean;
  subagents: boolean;
}

const scope = (hostId: string | undefined) => hostId ? hostId + ":" : "";

export function hostDisclosureKey(id: string) {
  return "h:" + id;
}

export function projectDisclosureKey(hostId: string | undefined, projectId: string) {
  return "p:" + scope(hostId) + projectId;
}

export function workspaceDisclosureKey(hostId: string | undefined, workspaceId: string) {
  return "w:" + scope(hostId) + workspaceId;
}

export function agentDisclosureKey(hostId: string | undefined, agentId: string) {
  return "a:" + scope(hostId) + agentId;
}

export function defaultCollapsed(key: string, defaults: DisclosureDefaults) {
  switch (key.charAt(0)) {
    case "h": return defaults.hosts;
    case "p": return defaults.projects;
    case "a": return defaults.subagents;
    default: return false;
  }
}

/**
 * A row is folded when its manual override differs from its level default. The override set stores
 * exceptions, so sessions that appear after a refresh follow the current default without a write.
 */
export function isDisclosureCollapsed(key: string, overrides: ReadonlySet<string>, defaults: DisclosureDefaults) {
  return overrides.has(key) !== defaultCollapsed(key, defaults);
}

export function toggleDisclosureOverride(overrides: ReadonlySet<string>, key: string) {
  const next = new Set(overrides);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** A changed default replaces the overrides it governs; other levels and manual workspaces stay. */
export function clearChangedDefaults(
  overrides: ReadonlySet<string>,
  previous: DisclosureDefaults,
  next: DisclosureDefaults,
) {
  const scopes = new Set<string>();
  if (previous.hosts !== next.hosts) scopes.add("h");
  if (previous.projects !== next.projects) scopes.add("p");
  if (previous.subagents !== next.subagents) scopes.add("a");
  if (!scopes.size) return overrides;
  return new Set([...overrides].filter(key => !scopes.has(key.charAt(0))));
}
