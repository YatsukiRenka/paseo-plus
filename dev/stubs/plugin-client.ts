import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, RpcInput, SettingsDefinition } from '@getpaseo/plugin';
import type { PluginComposer } from '@getpaseo/plugin/client';
import { inferProfilesRpc } from '../../shared/infer-rpc';
import { usageRpc } from '../../shared/usage-rpc';
import {
  getAutoProfileStateRpc, setLastSelectedProfileRpc, watchAutoProfileStateSubscription,
  type AutoProfileState,
} from '../../shared/auto-profile-rpc';
import { inferProfile } from '../../shared/match';
import { parseProfiles } from '../../shared/profiles';
import {
  agents, host, hosts, launches, otherHost, workspaces, profiles, savedDisclosureSettings, scenario, sessions, usageResult,
} from '../fixtures';

if (scenario === 'auto-profile-composer') {
  const running = sessions[0];
  const design = profiles.find(profile => profile.id === 'design');
  agents.push({ ...running, metadata: {
    ...running.metadata,
    'auto-profile.profileId': 'design',
    'auto-profile.profileName': design?.name ?? '界面设计',
    'auto-profile.source': 'default',
  } });
}

const autoProfileStates = new Map<string, AutoProfileState>();
function autoProfileStateFor(hostId: string): AutoProfileState {
  let state = autoProfileStates.get(hostId);
  if (!state) {
    state = {
      lastSelectedProfileId: scenario === 'auto-profile-composer' && hostId === otherHost.id
        ? 'docs'
        : scenario === 'auto-profile-composer' || scenario === 'settings' || scenario === 'settings-auto-profile-subscribe-error'
          ? 'design' : null,
    };
    autoProfileStates.set(hostId, state);
  }
  return state;
}
const autoProfileListeners = new Map<string, Set<(state: AutoProfileState) => void>>();
export function readAutoProfileState(hostId = host.id) {
  return { ...autoProfileStateFor(hostId) };
}
async function getAutoProfileState(hostId: string) {
  return getAutoProfileStateRpc.output.parse({ ...autoProfileStateFor(hostId) });
}
async function setAutoProfileLastSelected(hostId: string, input: unknown) {
  const { profileId } = setLastSelectedProfileRpc.input.parse(input);
  const state = setLastSelectedProfileRpc.output.parse({ lastSelectedProfileId: profileId });
  autoProfileStates.set(hostId, state);
  for (const listener of autoProfileListeners.get(hostId) ?? []) listener({ ...state });
  return { ...state };
}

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

export function useRpc(contract: typeof inferProfilesRpc | typeof usageRpc | typeof getAutoProfileStateRpc | typeof setLastSelectedProfileRpc) {
  const hostId = useContext(RpcHost);
  return useCallback((input: { agentIds?: string[]; profileId?: string | null }) => {
    if (contract === inferProfilesRpc) return inferProfiles(input as RpcInput<typeof inferProfilesRpc>);
    if (contract === usageRpc) return readUsage(hostId, input as RpcInput<typeof usageRpc>);
    if (contract === getAutoProfileStateRpc) return getAutoProfileState(hostId);
    if (contract === setLastSelectedProfileRpc) return setAutoProfileLastSelected(hostId, input);
    throw new Error('预览不支持此 RPC');
  }, [contract, hostId]);
}

const liveSubscription = { status: 'live' as const };
export function useSubscription(contract: unknown, _input: unknown, onEvent: (event: AutoProfileState) => void) {
  const hostId = useContext(RpcHost);
  const handler = useRef(onEvent);
  handler.current = onEvent;
  useEffect(() => {
    if (contract !== watchAutoProfileStateSubscription) throw new Error('预览不支持此订阅');
    const listener = (state: AutoProfileState) => handler.current({ ...state });
    let listeners = autoProfileListeners.get(hostId);
    if (!listeners) {
      listeners = new Set();
      autoProfileListeners.set(hostId, listeners);
    }
    listeners.add(listener);
    return () => { listeners?.delete(listener); };
  }, [contract, hostId]);
  return liveSubscription;
}

export const ComposerContext = createContext<PluginComposer | null>(null);
export function useComposer() {
  const composer = useContext(ComposerContext);
  if (!composer) throw new Error('预览缺少会话编辑器上下文');
  return composer;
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

let waiting = true;
function directoryAgent(id: string) {
  const active = scenario === 'activity';
  return {
    id, pendingPermissions: active && id === 'access' ? [{}] : [],
    waitingOn: active && ((id === 'layout' && waiting) || id === 'draft') ? 1 : 0,
    backgroundWork: { count: active && id === 'layout' ? 1 : 0 },
  };
}

type DirectoryAgent = ReturnType<typeof directoryAgent>;
type DirectoryObserver = {
  snapshot(page: { entries: { agent: DirectoryAgent }[]; pageInfo: { nextCursor: string | null } }): void;
  update(message: { type: 'agent_update'; payload: { kind: 'upsert'; agent: DirectoryAgent } }): void;
};
const directories = new Map<DirectoryObserver, string>();
export const archiveCalls: { serverId: string; agentId: string }[] = [];
export const workspaceArchiveCalls: { serverId: string; workspaceId: string }[] = [];
const params = new URLSearchParams(location.search);
export function getPaseoClient(hostId: string) {
  return {
    workspaces: {
      ref(workspaceId: string) {
        return {
          async archive() {
            workspaceArchiveCalls.push({ serverId: hostId, workspaceId });
            if (params.has('archiveError')) {
              return { requestId: '1', workspaceId, archivedAt: null, error: '演示主机工作区归档失败' };
            }
            const index = workspaces.findIndex(ws => ws.hostId === hostId && ws.id === workspaceId);
            if (index < 0) throw new Error('演示工作区不存在');
            workspaces.splice(index, 1);
            for (let i = agents.length - 1; i >= 0; i--) {
              if (agents[i].hostId === hostId && agents[i].workspaceId === workspaceId) agents.splice(i, 1);
            }
            listeners.forEach(listener => listener());
            return { requestId: '1', workspaceId, archivedAt: new Date().toISOString(), error: null };
          },
        };
      },
    },
    agents: {
    ref(agentId: string) {
      return { async archive() {
        archiveCalls.push({ serverId: hostId, agentId });
        if (params.has('archiveError')) throw new Error('演示主机归档失败');
        const index = agents.findIndex(agent => agent.hostId === hostId && agent.id === agentId);
        if (index < 0) throw new Error('演示会话不存在');
        agents.splice(index, 1);
        listeners.forEach(listener => listener());
      } };
    },
    async list({ signal, page, subscribe }: { signal: AbortSignal; page?: { cursor: string }; subscribe?: object }) {
      signal.throwIfAborted();
      const items = agents.filter(agent => agent.hostId === hostId);
      const start = Number(page?.cursor ?? 0);
      const end = scenario === 'activity' ? start + 4 : items.length;
      const result = {
        entries: items.slice(start, end).map(item => ({ agent: directoryAgent(item.id) })),
        pageInfo: { nextCursor: end < items.length ? String(end) : null },
      };
      if (!subscribe) return result;
      let observer: DirectoryObserver;
      return { ...result, subscription: {
        subscribe(value: DirectoryObserver) {
          observer = value;
          directories.set(observer, hostId);
          observer.snapshot(result);
        },
        async release() { directories.delete(observer); },
      } };
    },
  } };
}

export function toggleActivity() {
  waiting = !waiting;
  const index = agents.findIndex(agent => agent.id === 'audit');
  if (index >= 0) agents[index] = { ...agents[index], status: waiting ? 'running' : 'idle' };
  listeners.forEach(listener => listener());
  directories.forEach((hostId, observer) => {
    if (hostId === host.id) observer.update({ type: 'agent_update',
      payload: { kind: 'upsert', agent: directoryAgent('layout') } });
  });
}

type Observer = { snapshot: () => void; update: () => void; error?: (error: unknown) => void };
const observers = new Set<Observer>();
let failed = scenario === 'profiles-error';
let observeCalls = 0;
const observeFailure = scenario === 'settings-auto-profile-subscribe-error';
export function readObserveCallCount() { return observeCalls; }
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
function createPaseo(hostId: string) {
  return {
    config: {
      async get() {
        if (failed) throw new Error('演示主机暂时离线');
        const selected = scenario === 'auto-profile-composer' && hostId === otherHost.id
          ? profiles.filter(profile => profile.id === 'docs')
          : scenario === 'profiles-empty' ? [] : profiles;
        return { config: { agentProfiles: [...selected] } };
      },
    },
    observeEvents(events: string[]) {
      if (!events.includes('status.daemon_config_changed')) throw new Error('预览仅支持配置订阅');
      observeCalls += 1;
      const subscriptions = new Set<Observer>();
      return {
        ready: observeFailure ? Promise.reject(new Error('演示配置订阅失败')) : Promise.resolve(),
        subscribe(observer: Observer) {
          observers.add(observer);
          subscriptions.add(observer);
          if (observeFailure) {
            void Promise.resolve().then(() => {
              if (subscriptions.has(observer)) observer.error?.(new Error('演示配置事件订阅失败'));
            });
          } else {
            observer.snapshot();
          }
          return () => { observers.delete(observer); subscriptions.delete(observer); };
        },
        async release() { subscriptions.forEach(observer => observers.delete(observer)); },
      };
    },
  };
}
const paseoByHost = new Map<string, ReturnType<typeof createPaseo>>();
export function usePaseo() {
  const hostId = useContext(RpcHost);
  let paseo = paseoByHost.get(hostId);
  if (!paseo) {
    paseo = createPaseo(hostId);
    paseoByHost.set(hostId, paseo);
  }
  return paseo;
}

type SettingsValues = Record<string, unknown>;
type SettingsSnapshot =
  | { status: 'loading'; saving: boolean; saveError: string | null }
  | { status: 'error'; error: string; saving: boolean; saveError: string | null }
  | { status: 'invalid'; error: string; revision: string; saving: boolean; saveError: string | null }
  | { status: 'ready'; values: SettingsValues; revision: string; saving: boolean; saveError: string | null };

let settingsFailed = scenario === 'settings-error';
const settingsStores = new Map<string, ReturnType<typeof createSettingsStore>>();
export function settingsSnapshot(id: string) {
  return settingsStores.get(id)?.getSnapshot();
}

function createSettingsStore(definition: SettingsDefinition) {
  function initial(): SettingsSnapshot {
    const disclosure = definition.id === 'disclosure';
    if (disclosure && scenario === 'settings-loading') return { status: 'loading', saving: false, saveError: null };
    if (disclosure && settingsFailed) return { status: 'error', error: '演示主机暂时无法读取折叠设置。', saving: false, saveError: null };
    if (disclosure && scenario === 'settings-invalid') {
      return { status: 'invalid', error: '已保存的文档不是可识别的折叠设置。', revision: 'invalid-1', saving: false, saveError: null };
    }
    const saved = disclosure ? savedDisclosureSettings : null;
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
    if (definition.id === 'sidebar-pins' ? params.has('pinError') : scenario === 'settings-save-error') {
      const name = definition.id === 'sidebar-pins' ? '置顶' : '折叠';
      snapshot = { ...snapshot, saveError: `无法保存${name}设置，请检查主机连接。` };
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
