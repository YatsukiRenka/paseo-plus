import { useAgent, useAgents, useWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import type { AgentRef, WorkspaceRef } from "@getpaseo/plugin/client";
import { createElement, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot } from "../shared/types";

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

/** Live snapshots for every configured host, without any host-bound RPC. */
export function useHostSnapshots(hostIds: readonly string[]) {
  const scope = hostIds.join("\u0000");
  const query = useMemo(() => ({ hosts: scope ? scope.split("\u0000") : [] }), [scope]);
  const agentRefs: readonly AgentRef[] = useAgents(query);
  const workspaceRefs: readonly WorkspaceRef[] = useWorkspaces(query);
  const agentStore = useMemo(() => snapshotStore<PluginAgentSnapshot>(), [scope]);
  const workspaceStore = useMemo(() => snapshotStore<PluginWorkspaceSnapshot>(), [scope]);
  const agents = useSyncExternalStore(agentStore.subscribe, agentStore.getSnapshot);
  const workspaces = useSyncExternalStore(workspaceStore.subscribe, workspaceStore.getSnapshot);
  const probes = useMemo(() => [
    ...agentRefs.map(item => createElement(AgentProbe, { key: `agent:${item.key}`, item, store: agentStore })),
    ...workspaceRefs.map(item => createElement(WorkspaceProbe, { key: `workspace:${item.key}`, item, store: workspaceStore })),
  ], [agentRefs, workspaceRefs, agentStore, workspaceStore]);
  const loading = (agentRefs.length > 0 && agents.length === 0)
    || (workspaceRefs.length > 0 && workspaces.length === 0);
  return { agents, workspaces, probes, loading };
}
