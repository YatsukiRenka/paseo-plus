import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, RpcInput } from '@getpaseo/plugin';
import { inferProfilesRpc } from '../../shared/infer-rpc';
import { usageRpc } from '../../shared/usage-rpc';
import { inferProfile } from '../../shared/match';
import { parseProfiles } from '../../shared/profiles';
import { agents, host, launches, workspaces, profiles, scenario, usageResult } from '../fixtures';

async function inferProfiles(input: RpcInput<typeof inferProfilesRpc>) {
  const { agentIds } = inferProfilesRpc.input.parse(input);
  if (scenario === 'roles-error') {
    performance.mark('preview-inference-failed');
    throw new Error('演示主机无法推断配置');
  }
  const candidates = parseProfiles(profiles);
  const results = agentIds.map(agentId => {
    const pending = scenario === 'roles-late' && agents.some(a => a.id === agentId && a.status === 'initializing');
    const record = pending ? undefined : launches.get(agentId);
    return { agentId, match: record ? inferProfile(record, candidates) : null };
  });
  return inferProfilesRpc.output.parse({ results });
}

export const RpcHost = createContext(host.id);
let refreshed = false;
let unavailable = scenario === 'stats-error';
let release: () => void;
const pending = new Promise<void>(resolve => { release = resolve; });
export const usage = {
  calls: [] as { hostId: string; agentIds: string[]; time: number }[],
  fail() { unavailable = true; },
  resume() { unavailable = false; release(); },
  refresh() { refreshed = true; },
};

async function readUsage(hostId: string, input: RpcInput<typeof usageRpc>) {
  const { agentIds } = usageRpc.input.parse(input);
  usage.calls.push({ hostId, agentIds, time: performance.now() });
  if (unavailable) throw new Error('演示主机暂时无法读取用量');
  const results = agentIds.map(id => usageResult(hostId, id, refreshed));
  if (scenario === 'stats-loading' || (scenario === 'stats-composer-delay' && usage.calls.length === 1)) {
    await pending;
  }
  return usageRpc.output.parse({ results });
}

export function useRpc(contract: typeof inferProfilesRpc | typeof usageRpc) {
  const hostId = useContext(RpcHost);
  return useCallback((input: { agentIds: string[] }) => {
    if (contract === inferProfilesRpc) return inferProfiles(input);
    if (contract === usageRpc) return readUsage(hostId, input);
    throw new Error('预览不支持此 RPC');
  }, [contract, hostId]);
}

const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function finishLayout() {
  const i = agents.findIndex(a => a.id === 'layout');
  agents[i] = { ...agents[i], status: 'idle' };
  listeners.forEach(listener => listener());
}

export function finishInitialization() {
  const i = agents.findIndex(a => a.status === 'initializing');
  agents[i] = { ...agents[i], status: 'running' };
  listeners.forEach(listener => listener());
}

export function appendSession() {
  const source = agents[0];
  const id = 'legend';
  const ref = { ...source.ref, id, key: `${source.hostId}:agent:${id}` };
  agents.push({ ...source, id, ref, title: '图例绘制' });
  listeners.forEach(listener => listener());
}

type Entity = PluginAgentSnapshot | PluginWorkspaceSnapshot;
function collection<T extends Entity>(items: T[]) {
  return function useRefs({ hosts, where }: { hosts?: string[]; where?: (item: T) => boolean } = {}) {
    // Keep the same refs when only an entity's status changes.
    const indices = useSyncExternalStore(subscribe, () => items.flatMap((item, index) =>
      (!hosts || hosts.includes(item.hostId)) && (!where || where(item)) ? [index] : []
    ).join(','));
    return useMemo(() => indices ? indices.split(',').map((i: string) => items[Number(i)].ref) : [], [indices]);
  };
}
function entity<T extends Entity>(items: T[]) {
  return function useSnapshot<R>(ref: string | T['ref'], select?: (item: T) => R) {
    const item = useSyncExternalStore(subscribe, () => scenario === 'loading' ? null :
      items.find(item => typeof ref === 'string' ? item.id === ref : item.ref.key === ref.key) ?? null);
    return item && select ? select(item) : item;
  };
}
const available = scenario !== 'no-state';
export const useAgents = available ? collection(agents) : undefined;
export const useWorkspaces = available ? collection(workspaces) : undefined;
export const useAgent = available ? entity(agents) : undefined;
export const useWorkspace = available ? entity(workspaces) : undefined;

type Observer = { snapshot: () => void; update: () => void };
const observers = new Set<Observer>();
let failed = scenario === 'profiles-error';
export function recover() { failed = false; }
export function renameProfile() {
  profiles[2] = { ...profiles[2], name: '手册编辑' };
  observers.forEach(observer => observer.update());
}
export function renameProfileOffline() {
  profiles[2] = { ...profiles[2], name: '手册校对' };
}
export function reconnect() {
  observers.forEach(observer => observer.snapshot());
}
const paseo = {
  config: {
    async get() {
      if (failed) throw new Error('演示主机暂时离线');
      return { config: { agentProfiles: scenario === 'profiles-empty' ? [] : [...profiles] } };
    },
  },
  observeEvents(events: string[]) {
    if (!events.includes('status.daemon_config_changed')) throw new Error('预览仅支持配置订阅');
    const subscriptions = new Set<Observer>();
    return {
      ready: Promise.resolve(),
      subscribe(observer: Observer) {
        observers.add(observer);
        subscriptions.add(observer);
        observer.snapshot();
        return () => { observers.delete(observer); subscriptions.delete(observer); };
      },
      async release() { subscriptions.forEach(observer => observers.delete(observer)); },
    };
  },
};
export const usePaseo = () => paseo;
