import { getPaseoClient } from "@getpaseo/plugin/client";
import { useMemo, useSyncExternalStore } from "react";
import { directoryActivity, type HostActivity } from "../shared/activity";
import type { DirectoryActivity } from "../shared/types";
import type { HostSummary } from "../shared/visibility";

async function observe(
  hostId: string,
  signal: AbortSignal,
  publish: (value: HostActivity) => void,
  setReady: (ready: boolean) => void,
) {
  const agents = getPaseoClient(hostId).agents;
  const options = {
    signal, filter: { statuses: ["idle", "initializing", "running", "error"] },
  } satisfies Parameters<typeof agents.list>[0];
  const { subscription } = await agents.list({ ...options, subscribe: {} });
  if (signal.aborted) return subscription.release();
  signal.addEventListener("abort", () => { void subscription.release(); }, { once: true });

  let flags = new Map<string, DirectoryActivity>();
  let loading: Set<string> | undefined;
  async function more(cursor: string, seen: Set<string>) {
    while (cursor && loading === seen && !signal.aborted) {
      const page = await agents.list({ ...options, page: { limit: 200, cursor } });
      if (signal.aborted || loading !== seen) return;
      const next = new Map(flags);
      for (const { agent } of page.entries) {
        if (seen.has(agent.id)) continue;
        seen.add(agent.id);
        const value = directoryActivity(agent);
        if (value) next.set(agent.id, value);
      }
      if (next.size !== flags.size) publish(flags = next);
      if (!page.pageInfo.nextCursor) break;
      cursor = page.pageInfo.nextCursor;
    }
  }
  subscription.subscribe({
    snapshot({ entries, pageInfo }) {
      if (signal.aborted) return;
      flags = new Map();
      const cursor = pageInfo?.nextCursor;
      // Reconnect replaces the entire generation. Live changes win over late pages.
      const seen = loading = cursor ? new Set<string>() : undefined;
      for (const { agent } of entries) {
        seen?.add(agent.id);
        const value = directoryActivity(agent);
        if (value) flags.set(agent.id, value);
      }
      publish(flags);
      if (cursor && seen) {
        setReady(false);
        void more(cursor, seen).then(() => {
          if (!signal.aborted && loading === seen) setReady(true);
        }).catch(error => {
          if (!signal.aborted && loading === seen) {
            setReady(false);
            console.warn("Failed to paginate session directory", hostId, error);
          }
        }).finally(() => { if (loading === seen) loading = undefined; });
      } else {
        setReady(true);
      }
    },
    update(message) {
      if (signal.aborted || message.type !== "agent_update") return;
      const update = message.payload;
      const id = update.kind === "upsert" ? update.agent.id : update.agentId;
      loading?.add(id);
      const value = update.kind === "upsert" ? directoryActivity(update.agent) : undefined;
      if (flags.get(id) === value) return;
      flags = new Map(flags);
      if (value) flags.set(id, value);
      else flags.delete(id);
      publish(flags);
    },
    error(error) {
      if (signal.aborted) return;
      loading = undefined;
      publish(flags = new Map());
      setReady(false);
      console.warn("Session directory disconnected", hostId, error);
    },
  });
}

// Sidebar and dashboard can mount together. The last reader releases the host.
const feeds = new Map<string, { listeners: Set<() => void>; lifetime: AbortController }>();
let snapshot = new Map<string, HostActivity>();
let readyHosts = new Set<string>();

function listen(hostId: string, listener: () => void) {
  let feed = feeds.get(hostId);
  if (!feed) {
    const lifetime = new AbortController();
    const listeners = new Set<() => void>();
    feed = { lifetime, listeners };
    feeds.set(hostId, feed);
    const notify = () => { for (const item of listeners) item(); };
    const setReady = (ready: boolean) => {
      if (readyHosts.has(hostId) === ready) return;
      readyHosts = new Set(readyHosts);
      if (ready) readyHosts.add(hostId);
      else readyHosts.delete(hostId);
      notify();
    };
    const publish = (value: HostActivity) => {
      snapshot = new Map(snapshot).set(hostId, value);
      notify();
    };
    void observe(hostId, lifetime.signal, publish, setReady).catch(error => {
      if (!lifetime.signal.aborted) {
        setReady(false);
        console.warn("Session directory subscription failed", hostId, error);
      }
    });
  }
  feed.listeners.add(listener);
  return () => {
    feed.listeners.delete(listener);
    if (feed.listeners.size) return;
    feed.lifetime.abort();
    feeds.delete(hostId);
    snapshot = new Map(snapshot);
    snapshot.delete(hostId);
    if (readyHosts.has(hostId)) {
      readyHosts = new Set(readyHosts);
      readyHosts.delete(hostId);
    }
  };
}

export function useActivity(hosts: readonly HostSummary[]) {
  const scope = hosts.filter(host => host.status === "online").map(host => host.serverId).join("\0");
  const ids = useMemo(() => scope ? scope.split("\0") : [], [scope]);
  const subscribe = useMemo(() => (listener: () => void) => {
    const release = ids.map(id => listen(id, listener));
    return () => release.forEach(stop => stop());
  }, [ids]);
  const current = useSyncExternalStore(subscribe, () => snapshot);
  const currentReady = useSyncExternalStore(subscribe, () => readyHosts);
  const activity = useMemo(() => new Map([...current].filter(([id]) => ids.includes(id))), [current, ids]);
  const ready = useMemo(() => new Set([...currentReady].filter(id => ids.includes(id))), [currentReady, ids]);
  return { activity, ready };
}
