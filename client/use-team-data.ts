import { useCallback, useMemo } from "react";
import { countByStatus } from "../shared/filter";
import { profileLabel } from "../shared/profiles";
import { buildHostsTree } from "../shared/tree";
import type { PluginAgentSnapshot, TeamFilter } from "../shared/types";
import type { HostSummary } from "../shared/visibility";
import { useHostSnapshots } from "./use-host-snapshots";
import { useInferredProfiles } from "./use-inferred-profiles";
import { useProfiles } from "./use-profiles";

export function useTeamData(hosts: readonly HostSummary[], selectedHostId: string, filter: TeamFilter) {
  const hostIds = useMemo(() => hosts.map(host => host.serverId), [hosts]);
  const { agents, workspaces, probes, loading } = useHostSnapshots(hostIds);

  // Profiles and inference RPCs reach only the plugin host, never another configured host.
  const profiles = useProfiles();
  const inferred = useInferredProfiles(selectedHostId, agents, profiles.revision);
  const label = useCallback((agent: PluginAgentSnapshot) => agent.hostId === selectedHostId
    ? profileLabel(agent, profiles.data ?? [], inferred.get(agent.id))
    : profileLabel(agent, []), [selectedHostId, profiles.data, inferred]);
  const { query: search, status, showBackground } = filter;
  const tree = useMemo(() => buildHostsTree(hosts, workspaces, agents, { query: search, status, showBackground }, label),
    [hosts, agents, workspaces, search, status, showBackground, label]);
  const counts = useMemo(() => countByStatus(agents, { query: search, status: "all", showBackground }, workspaces, label),
    [agents, workspaces, search, showBackground, label]);
  return { tree, counts, agents, workspaces, loading, probes, profiles, inferred, label };
}
