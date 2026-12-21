import { useTranslation } from "@getpaseo/plugin/client";
import { useCallback, useMemo } from "react";
import { countByStatus } from "../shared/filter";
import { profileLabel } from "../shared/profiles";
import { buildHostsTree } from "../shared/tree";
import type { PluginAgentSnapshot, TeamFilter } from "../shared/types";
import type { HostSummary } from "../shared/visibility";
import { messages } from "./translations";
import { useHostSnapshots } from "./use-host-snapshots";
import { useInferredProfiles } from "./use-inferred-profiles";
import { useProfiles } from "./use-profiles";

export function useTeamData(hosts: readonly HostSummary[], selectedHostId: string, filter: TeamFilter) {
  const { agents, workspaces, probes, loading } = useHostSnapshots(hosts);
  const { t } = useTranslation(messages);

  // Profiles and inference RPCs reach only the plugin host, never another configured host.
  const profiles = useProfiles();
  const inferred = useInferredProfiles(selectedHostId, agents, profiles.revision);
  const substituteLabel = t("common.substituteModel");
  const label = useCallback((agent: PluginAgentSnapshot) => agent.hostId === selectedHostId
    ? profileLabel(agent, profiles.data ?? [], inferred.get(agent.id), substituteLabel)
    : profileLabel(agent, [], undefined, substituteLabel), [selectedHostId, profiles.data, inferred, substituteLabel]);
  const { query: search, status, showBackground } = filter;
  const unavailableWorkspaceLabel = t("common.workspaceUnavailable");
  const tree = useMemo(
    () => buildHostsTree(hosts, workspaces, agents, { query: search, status, showBackground }, label, unavailableWorkspaceLabel),
    [hosts, agents, workspaces, search, status, showBackground, label, unavailableWorkspaceLabel],
  );
  const counts = useMemo(() => countByStatus(agents, { query: search, status: "all", showBackground }, workspaces, label),
    [agents, workspaces, search, showBackground, label]);
  return { tree, counts, agents, workspaces, loading, probes, profiles, inferred, label };
}
