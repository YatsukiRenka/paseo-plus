import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, RpcInput, SettingsDefinition } from '@getpaseo/plugin';
import { inferProfilesRpc } from '../../shared/infer-rpc';
import { usageRpc } from '../../shared/usage-rpc';
import { inferProfile } from '../../shared/match';
import { parseProfiles } from '../../shared/profiles';
import {
  agents, host, hosts, launches, workspaces, profiles, savedDisclosureSettings, scenario, usageResult,
} from '../fixtures';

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
export const useHosts = () => hosts;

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

type SettingsValues = Record<string, unknown>;
type SettingsSnapshot =
  | { status: 'loading'; saving: boolean; saveError: string | null }
  | { status: 'error'; error: string; saving: boolean; saveError: string | null }
  | { status: 'invalid'; error: string; revision: string; saving: boolean; saveError: string | null }
  | { status: 'ready'; values: SettingsValues; revision: string; saving: boolean; saveError: string | null };

let settingsFailed = scenario === 'settings-error';
const settingsStores = new Map<string, ReturnType<typeof createSettingsStore>>();

function createSettingsStore(definition: SettingsDefinition) {
  function initial(): SettingsSnapshot {
    if (scenario === 'settings-loading') return { status: 'loading', saving: false, saveError: null };
    if (settingsFailed) return { status: 'error', error: '演示主机暂时无法读取折叠设置。', saving: false, saveError: null };
    if (scenario === 'settings-invalid') {
      return { status: 'invalid', error: '已保存的文档不是可识别的折叠设置。', revision: 'invalid-1', saving: false, saveError: null };
    }
    const saved = definition.id === 'disclosure' ? savedDisclosureSettings : null;
    const values = definition.schema.parse(saved ?? {}) as SettingsValues;
    return { status: 'ready', values, revision: '1', saving: false, saveError: null };
  }

  let snapshot = initial();
  const listeners = new Set<() => void>();
  function emit() {
    listeners.forEach(listener => listener());
  }
  function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }
  function getSnapshot() {
    return snapshot;
  }
  async function save(values: unknown, revision: string) {
    if (snapshot.status !== 'ready' || snapshot.saving) return false;
    if (scenario === 'settings-save-error') {
      snapshot = { ...snapshot, saveError: '无法保存折叠设置，请检查主机连接。' };
      emit();
      return false;
    }
    if (revision !== snapshot.revision) {
      snapshot = { ...snapshot, saveError: '设置已在其他窗口更改，请重新读取。' };
      emit();
      return false;
    }
    const current = snapshot;
    snapshot = { ...current, saving: true, saveError: null };
    emit();
    const parsed = definition.schema.parse(values) as SettingsValues;
    await Promise.resolve();
    snapshot = { ...current, values: parsed, revision: String(Number(current.revision) + 1), saving: false, saveError: null };
    emit();
    return true;
  }
  async function reset() {
    if (snapshot.status === 'loading' || snapshot.status === 'error') return false;
    snapshot = {
      status: 'ready', values: definition.schema.parse({}) as SettingsValues,
      revision: String(Date.now()), saving: false, saveError: null,
    };
    emit();
    return true;
  }
  async function reload() {
    snapshot = { status: 'loading', saving: false, saveError: null };
    emit();
    await Promise.resolve();
    settingsFailed = false;
    snapshot = initial();
    emit();
  }
  return { subscribe, getSnapshot, save, reset, reload };
}

function settingsStore(definition: SettingsDefinition) {
  let store = settingsStores.get(definition.id);
  if (!store) {
    store = createSettingsStore(definition);
    settingsStores.set(definition.id, store);
  }
  return store;
}

export function useSettings(definition: SettingsDefinition) {
  const store = settingsStore(definition);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
  return { ...snapshot, save: store.save, reset: store.reset, reload: store.reload };
}
