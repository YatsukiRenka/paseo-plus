import { useAgent, useAgents, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { createElement, useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { countByStatus } from "../shared/filter";
import { profileLabel } from "../shared/profiles";
import { buildTeamTree } from "../shared/tree";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter } from "../shared/types";
import { useInferredProfiles } from "./use-inferred-profiles";
import { useProfiles } from "./use-profiles";

function snapshotStore<T>() {
  const values = new Map<string, T | null>();
  const listeners = new Set<() => void>();
  let snapshot: T[] | undefined;

  function notify() {
    snapshot = undefined;
    for (const listener of listeners) listener();
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot() {
      return snapshot ??= [...values.values()].filter((item): item is T => item !== null);
    },
    put(key: string, value: T | null) {
      if (values.get(key) === value) return;
      values.set(key, value);
      notify();
    },
    remove(key: string) {
      if (values.delete(key)) notify();
    },
  };
}

type Store<T> = ReturnType<typeof snapshotStore<T>>;

function useSnapshot<T>(store: Store<T>, key: string, value: T | null) {
  useLayoutEffect(() => { store.put(key, value); }, [store, key, value]);
  useLayoutEffect(() => () => store.remove(key), [store, key]);
}

function AgentProbe({ item, store }: { item: AgentRef; store: Store<PluginAgentSnapshot> }) {
  useSnapshot(store, item.key, useAgent(item));
  return null;
}

function WorkspaceProbe({ item, store }: { item: WorkspaceRef; store: Store<PluginWorkspaceSnapshot> }) {
  useSnapshot(store, item.key, useWorkspace(item));
  return null;
}

export function useTeamData(hostId: string, filter: TeamFilter) {
  const query = useMemo(() => ({ hosts: [hostId] }), [hostId]);
  const agentRefs: readonly AgentRef[] = useAgents(query);
  const workspaceRefs: readonly WorkspaceRef[] = useWorkspaces(query);
  const agentStore = useMemo(() => snapshotStore<PluginAgentSnapshot>(), [hostId]);
  const workspaceStore = useMemo(() => snapshotStore<PluginWorkspaceSnapshot>(), [hostId]);
  const agents = useSyncExternalStore(agentStore.subscribe, agentStore.getSnapshot);
  const workspaces = useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getSnapshot);
  const probes = useMemo(() => [
    ...agentRefs.map(item => createElement(AgentProbe, { key: `agent:${item.key}`, item, store: agentStore })),
    ...workspaceRefs.map(item => createElement(WorkspaceProbe, { key: `workspace:${item.key}`, item, store: workspaceStore })),
  ], [agentRefs, workspaceRefs, agentStore, workspaceStore]);

  const profiles = useProfiles();
  const inferred = useInferredProfiles(hostId, agents, profiles.revision);
  const label = useCallback((agent: PluginAgentSnapshot) =>
    profileLabel(agent, profiles.data ?? [], inferred.get(agent.id)), [profiles.data, inferred]);
  const { query: search, status, showBackground } = filter;
  const tree = useMemo(() => buildTeamTree([], workspaces, agents, { query: search, status, showBackground }, label),
    [agents, workspaces, search, status, showBackground, label]);
  const counts = useMemo(() => countByStatus(agents, { query: search, status: "all", showBackground }, workspaces, label),
    [agents, workspaces, search, showBackground, label]);
  const loading = agentRefs.length > 0 && agents.length === 0;
  return { tree, counts, agents, workspaces, loading, probes, profiles, inferred, label };
}
