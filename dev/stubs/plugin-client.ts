import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, RpcInput, SettingsDefinition } from '@getpaseo/plugin';
import type { PluginComposer } from '@getpaseo/plugin/client';
import { inferProfilesRpc } from '../../shared/infer-rpc';
import { usageRpc } from '../../shared/usage-rpc';

type TranslationResource = { readonly [key: string]: string | TranslationResource };
type TranslationOptions = { readonly count?: number; readonly [name: string]: unknown };
interface PluginMessageValue { readonly __paseoPluginMessage: true }
interface TranslationDefinition {
  readonly resources: Readonly<Record<string, TranslationResource>> & { readonly en: TranslationResource };
}
interface TranslationMessages {
  message(key: string, ...args: [TranslationOptions?]): PluginMessageValue;
}

const messageDefinitions = new WeakMap<object, {
  resources: Readonly<Record<string, TranslationResource>>;
  key: string;
  options?: TranslationOptions;
}>();

export function getPreviewLocale(): string {
  if (typeof location === 'undefined') return 'zh-CN';
  const lang = new URLSearchParams(location.search).get('lang');
  if (lang && lang.toLowerCase().startsWith('en')) return 'en';
  return 'zh-CN';
}

function flattenResource(resource: TranslationResource, prefix = ''): Map<string, string> {
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) {
    throw new Error('Translation resources must be objects of strings');
  }
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(resource)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') result.set(path, value);
    else for (const entry of flattenResource(value, path)) result.set(entry[0], entry[1]);
  }
  return result;
}

function placeholders(value: string): string[] {
  return [...new Set([...value.matchAll(/{{-?\s*([^},\s]+)(?:[^}]*)}}/g)].map(match => match[1]))].sort();
}

function validateResources(resources: Readonly<Record<string, TranslationResource>> & { readonly en: TranslationResource }) {
  const english = flattenResource(resources.en);
  if (!english.size) throw new Error('Plugin translations require English messages');
  for (const [locale, resource] of Object.entries(resources)) {
    for (const [key, value] of flattenResource(resource)) {
      const source = english.get(key) ?? english.get(`${key.replace(/_(zero|one|two|few|many|other)$/, '')}_other`);
      if (source === undefined) throw new Error(`Unknown translation key in ${locale}: ${key}`);
      if (placeholders(value).join(',') !== placeholders(source).join(',')) {
        throw new Error(`Translation placeholders differ in ${locale}: ${key}`);
      }
    }
  }
  return english;
}

function lookupResource(resource: TranslationResource | undefined, key: string): string | undefined {
  let current: string | TranslationResource | undefined = resource;
  for (const part of key.split('.')) {
    if (!current || typeof current === 'string') return undefined;
    current = current[part];
  }
  return typeof current === 'string' ? current : undefined;
}

function interpolate(template: string, options?: TranslationOptions): string {
  return template.replace(/{{-?\s*([^},\s]+)[^}]*}}/g, (_, name: string) => {
    const value = options?.[name];
    if (value === undefined) throw new Error(`Missing translation value: ${name}`);
    return String(value);
  });
}

export function defineTranslations(definition: { readonly resources: TranslationDefinition['resources'] }) {
  const english = validateResources(definition.resources);
  return {
    resources: definition.resources,
    message(key: string, ...args: [TranslationOptions?]): PluginMessageValue {
      const source = english.get(key) ?? english.get(`${key.replace(/_(zero|one|two|few|many|other)$/, '')}_other`);
      if (source === undefined) throw new Error(`Unknown translation key: ${key}`);
      const options = args[0];
      for (const name of placeholders(source)) {
        if (options?.[name] === undefined) throw new Error(`Missing translation value: ${name} (${key})`);
      }
      const message = Object.freeze({}) as PluginMessageValue;
      messageDefinitions.set(message, { resources: definition.resources, key, options });
      return message;
    },
  };
}

export function resolvePluginText(text: unknown, locale = getPreviewLocale()): string {
  if (typeof text === 'string') return text;
  if (typeof text !== 'object' || text === null) {
    throw new Error('Plugin label must be a non-empty string or a translation message');
  }
  const definition = messageDefinitions.get(text);
  if (!definition) throw new Error('Plugin labels must use messages.message()');
  const template = lookupResource(definition.resources[locale], definition.key)
    ?? lookupResource(definition.resources.en, definition.key);
  if (template === undefined) throw new Error(`Unknown translation key: ${definition.key}`);
  return interpolate(template, definition.options);
}

export function useTranslation(messages: TranslationMessages) {
  const locale = getPreviewLocale();
  return useMemo(() => ({
    locale,
    t: (key: string, ...args: [TranslationOptions?]) => resolvePluginText(messages.message(key, ...args), locale),
  }), [messages, locale]);
}
import {
  getAutoProfileStateRpc, setLastSelectedProfileRpc, watchAutoProfileStateSubscription,
  type AutoProfileState,
} from '../../shared/auto-profile-rpc';
import {
  ackFingerprintAlertsRpc, cancelFingerprintRunRpc, checkFingerprintBankDirRpc, deleteFingerprintHistoryRpc,
  deleteFingerprintPresetRpc, exportFingerprintHistoryRpc, getFingerprintHistoryRpc, listFingerprintHistoryRpc,
  listFingerprintTargetsRpc, refreshFingerprintBankRpc, saveFingerprintPresetRpc, startFingerprintRunRpc,
  watchFingerprintAlertsSubscription, watchFingerprintStatusSubscription,
} from '../../shared/fingerprint-rpc';
import type {
  AlertsEvent, BankStatus, ChallengeLanguage, DetectionRecord, PresetSaveInput, PresetView, ResolvedRunOptions,
  RunOptions, RunTargetInput, RunView, SampleProgress, StatusEvent, TargetSnapshot, VerdictCode,
} from '../../shared/fingerprint-schema';
import { exportFileName, summarize } from '../../shared/fingerprint-history';
import { stripSecrets } from '../../shared/fingerprint-redact';
import { targetKey } from '../../shared/fingerprint-target';
import { inferProfile } from '../../shared/match';
import { parseProfiles } from '../../shared/profiles';
import {
  agents, fingerprintBankError, fingerprintBankReady, fingerprintModels, fingerprintPresets, fingerprintProfiles,
  fingerprintPromptEn, fingerprintPromptJa, fingerprintPromptZh, fingerprintRecordForVerdict, fingerprintRecords,
  fingerprintResultView, fingerprintRunningView, fingerprintScheduler, fingerprintSettingsValues, fingerprintTargetsSnapshot,
  fixtureText, host, hosts, launches, otherHost, workspaces, profiles, savedDisclosureSettings, scenario, sessions, usageResult,
} from '../fixtures';

if (scenario === 'auto-profile-composer') {
  const running = sessions[0];
  const design = profiles.find(profile => profile.id === 'design');
  agents.push({ ...running, metadata: {
    ...running.metadata,
    'auto-profile.profileId': 'design',
    'auto-profile.profileName': design?.name ?? fixtureText('界面设计', 'UI Designer'),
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
    throw new Error(fixtureText('演示主机无法推断配置', 'Demo host could not infer profiles'));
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
  if (unavailable) throw new Error(fixtureText('演示主机暂时无法读取用量', 'Demo host could not read usage right now'));
  const results = agentIds.map(id => usageResult(hostId, id, refreshed));
  if (scenario === 'stats-loading' || (scenario === 'stats-composer-delay' && usage.calls.length === 1)) {
    await pending;
  }
  return usageRpc.output.parse({ results });
}

// 模型指纹预览状态

let fpRunSeq = 0;
let fpPresetSeq = 0;
let fpRecords: DetectionRecord[] = [...fingerprintRecords];
let fpActive: RunView | null = scenario === 'fingerprint-running' ? cloneFpRun(fingerprintRunningView) : null;
let fpQueued: RunView[] = [];
let fpLastFinished: RunView | null = scenario === 'fingerprint-result' ? cloneFpRun(fingerprintResultView) : null;
let fpBank: BankStatus = scenario === 'fingerprint-error' ? { ...fingerprintBankError } : { ...fingerprintBankReady };
let fpScheduler = {
  ...fingerprintScheduler,
  targets: fingerprintScheduler.targets.map(item => ({ ...item })),
};
let fpUnread = scenario === 'fingerprint-sidebar' || scenario === 'fingerprint-ack-retry'
  ? 2
  : scenario === 'fingerprint-ack-race' ? 1 : 0;
let fpLastAlertAt: string | null = null;
let fpStatusAttempts = 0;
let fpAckCount = 0;
let fpAckFailures = scenario === 'fingerprint-ack-retry' ? 1 : 0;
let fpAckRaceCalls = 0;
let fpLastExport: { fileName: string; json: string } | null = null;
const fpStatusListeners = new Set<(event: StatusEvent) => void>();
const fpAlertsListeners = new Set<(event: AlertsEvent) => void>();

function cloneFpRun(run: RunView): RunView {
  return {
    ...run,
    target: { ...run.target },
    options: { ...run.options },
    samples: run.samples.map(sample => ({ ...sample })),
  };
}

function fpAlertsEvent(): AlertsEvent {
  return { unread: fpUnread, lastAlertAt: fpLastAlertAt };
}

function fpStatusEvent(): StatusEvent {
  return {
    active: fpActive ? cloneFpRun(fpActive) : null,
    queued: fpQueued.map(cloneFpRun),
    lastFinished: fpLastFinished ? cloneFpRun(fpLastFinished) : null,
    bank: { ...fpBank, sources: [...fpBank.sources] },
    scheduler: { ...fpScheduler, targets: fpScheduler.targets.map(item => ({ ...item })) },
    unread: fpUnread,
  };
}

function emitFpStatus() {
  const event = fpStatusEvent();
  for (const listener of [...fpStatusListeners]) listener(event);
}

function emitFpAlerts() {
  const event = fpAlertsEvent();
  for (const listener of [...fpAlertsListeners]) listener({ ...event });
}

function fpAddAlert(count = 1) {
  fpUnread += Math.max(1, Math.floor(count));
  fpLastAlertAt = new Date().toISOString();
  emitFpAlerts();
  emitFpStatus();
}

function fpAckAlerts() {
  if (fpAckFailures > 0) {
    fpAckFailures -= 1;
    throw new Error(fixtureText('演示未读确认失败', 'Demo unread acknowledgement failed'));
  }
  fpAckCount += 1;
  fpUnread = 0;
  emitFpAlerts();
  emitFpStatus();
  return fpAlertsEvent();
}

function fpResolvedOptions(options: RunOptions, defaultTimeout: number): ResolvedRunOptions {
  return {
    count: options.count === 1 ? 1 : 3,
    effort: options.effort ?? '',
    stream: options.stream !== false,
    timeoutSec: options.timeoutSec ?? defaultTimeout,
  };
}

function fpInitialSamples(count: 1 | 3): SampleProgress[] {
  const languages: ChallengeLanguage[] = ['zh', 'en', 'ja'];
  const prompts = [fingerprintPromptZh, fingerprintPromptEn, fingerprintPromptJa];
  return languages.slice(0, count).map((language, index) => ({
    index,
    state: index === 0 ? 'waiting' : 'queued',
    count: 0,
    expected_count: 100,
    first_byte_ms: null,
    duration_ms: null,
    response_model: null,
    error: null,
    language,
    prompt: prompts[index],
  }));
}

function fpProgressOf(sample: DetectionRecord['samples'][number]): SampleProgress {
  return {
    index: sample.index,
    state: sample.state,
    count: sample.count,
    expected_count: sample.expected_count,
    first_byte_ms: sample.first_byte_ms,
    duration_ms: sample.duration_ms,
    response_model: sample.response_model,
    error: sample.error,
    language: sample.language,
    prompt: sample.prompt,
  };
}

function fpEndpoint(baseUrl: string): string {
  try {
    const url = new URL(baseUrl.trim());
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    throw new Error(fixtureText('API 地址无效', 'Invalid API URL'));
  }
}

function fpTargetSnapshot(input: RunTargetInput): TargetSnapshot {
  if (input.kind === 'paseo') {
    return {
      key: targetKey({ kind: 'paseo', provider: input.provider, model: input.model }),
      kind: 'paseo',
      label: `${input.provider} / ${input.model}`,
      provider: input.provider,
      model: input.model,
      claimedModel: input.claimedModel?.trim() || input.model,
      endpoint: null,
      api: null,
    };
  }
  if (input.kind === 'profile') {
    const profile = fingerprintProfiles.find(item => item.profileId === input.profileId);
    if (!profile) throw new Error(fixtureText('配置文件不存在', 'Profile not found'));
    const model = profile.resolvedModel ?? profile.model ?? '';
    return {
      key: targetKey({ kind: 'profile', profileId: input.profileId }),
      kind: 'profile',
      label: profile.name,
      provider: profile.provider,
      model,
      claimedModel: input.claimedModel?.trim() || model,
      endpoint: null,
      api: null,
    };
  }
  if (input.kind === 'preset') {
    const preset = fingerprintPresets.find(item => item.id === input.presetId);
    if (!preset) throw new Error(fixtureText('预设不存在', 'Preset not found'));
    return {
      key: targetKey({ kind: 'preset', presetId: input.presetId }),
      kind: 'preset',
      label: preset.name,
      provider: null,
      model: preset.model,
      claimedModel: preset.claimedModel || preset.model,
      endpoint: fpEndpoint(preset.baseUrl),
      api: preset.api === 'auto' ? preset.detectedApi : preset.api,
    };
  }
  const endpoint = fpEndpoint(input.baseUrl);
  const model = input.model.trim();
  if (!model) throw new Error(fixtureText('模型不能为空', 'Model is required'));
  if (!input.apiKey.trim()) throw new Error(fixtureText('API Key 不能为空', 'API key is required'));
  return {
    key: targetKey({ kind: 'external', baseUrl: input.baseUrl, model }),
    kind: 'external',
    label: `${model} @ ${endpoint}`,
    provider: null,
    model,
    claimedModel: input.claimedModel?.trim() || model,
    endpoint,
    api: input.api === 'auto' ? null : input.api,
  };
}

function fpStartRun(rawInput: unknown): RunView {
  const input = startFingerprintRunRpc.input.parse(rawInput);
  if (fpActive && fpQueued.length >= 10) throw new Error(fixtureText('队列已满', 'Queue is full'));
  const target = fpTargetSnapshot(input.target);
  const options = fpResolvedOptions(input.options, input.target.kind === 'paseo' || input.target.kind === 'profile' ? 300 : 120);
  const now = new Date().toISOString();
  const run: RunView = {
    runId: `run-${++fpRunSeq}`,
    trigger: 'manual',
    target,
    options,
    state: fpActive ? 'queued' : 'running',
    phase: fpActive ? null : 'sampling',
    queuedAt: now,
    startedAt: fpActive ? null : now,
    finishedAt: null,
    samples: fpInitialSamples(options.count),
    recordId: null,
    verdict: null,
    error: null,
  };
  if (fpActive) fpQueued.push(run);
  else fpActive = run;
  emitFpStatus();
  return cloneFpRun(run);
}

function fpCancelRun(runId: string): boolean {
  const now = new Date().toISOString();
  if (fpActive?.runId === runId) {
    const cancelled: RunView = {
      ...cloneFpRun(fpActive),
      state: 'cancelled',
      phase: null,
      finishedAt: now,
      recordId: null,
      verdict: null,
      error: null,
      samples: fpActive.samples.map(sample => sample.state === 'queued' || sample.state === 'waiting' || sample.state === 'streaming'
        ? { ...sample, state: 'cancelled', error: null }
        : { ...sample }),
    };
    fpLastFinished = cancelled;
    fpActive = null;
    if (fpQueued.length > 0) {
      const next = fpQueued.shift()!;
      fpActive = { ...cloneFpRun(next), state: 'running', phase: 'sampling', startedAt: now, queuedAt: next.queuedAt };
    }
    emitFpStatus();
    return true;
  }
  const index = fpQueued.findIndex(run => run.runId === runId);
  if (index >= 0) {
    const [removed] = fpQueued.splice(index, 1);
    if (removed) {
      fpLastFinished = {
        ...cloneFpRun(removed),
        state: 'cancelled',
        phase: null,
        finishedAt: now,
        recordId: null,
        verdict: null,
        error: null,
        samples: removed.samples.map(sample => ({ ...sample, state: 'cancelled' })),
      };
      emitFpStatus();
    }
    return true;
  }
  return false;
}

function fpAdvanceRun() {
  if (!fpActive) return;
  const samples = fpActive.samples;
  const streaming = samples.find(sample => sample.state === 'streaming');
  if (streaming) {
    streaming.count = Math.min(streaming.expected_count, streaming.count + 10);
    if (streaming.count >= streaming.expected_count) {
      streaming.state = 'complete';
      streaming.duration_ms = 1800;
      streaming.response_model = 'gpt-4o';
    }
  } else {
    const waiting = samples.find(sample => sample.state === 'waiting');
    if (waiting) {
      waiting.state = 'streaming';
      waiting.first_byte_ms = 480;
      waiting.count = 10;
    } else {
      const queued = samples.find(sample => sample.state === 'queued');
      if (queued) queued.state = 'waiting';
    }
  }
  emitFpStatus();
}

function fpFinishRun(code: VerdictCode = 'cross_family_substitution') {
  if (!fpActive) return null;
  const finished = fpActive;
  const record = fingerprintRecordForVerdict(code, finished.target, finished.options, finished.trigger);
  fpRecords.unshift(record);
  const now = new Date().toISOString();
  fpLastFinished = {
    ...cloneFpRun(finished),
    state: 'completed',
    phase: null,
    finishedAt: now,
    samples: record.samples.map(fpProgressOf),
    recordId: record.id,
    verdict: record.verdict?.code ?? null,
    error: null,
  };
  fpActive = null;
  if (fpQueued.length > 0) {
    const next = fpQueued.shift()!;
    fpActive = { ...cloneFpRun(next), state: 'running', phase: 'sampling', startedAt: now };
  }
  emitFpStatus();
  return record;
}

function fpFailRun(error = fixtureText('连接超时', 'Connection timed out')) {
  if (!fpActive) return;
  const now = new Date().toISOString();
  fpLastFinished = {
    ...cloneFpRun(fpActive),
    state: 'failed',
    phase: null,
    finishedAt: now,
    recordId: null,
    verdict: null,
    error,
    samples: fpActive.samples.map(sample => sample.state === 'complete' || sample.state === 'truncated' || sample.state === 'failed' || sample.state === 'cancelled'
      ? { ...sample }
      : { ...sample, state: 'failed', error }),
  };
  fpActive = null;
  emitFpStatus();
}

function fpDeleteHistory(input: { ids: string[] } | { all: true }): { removed: number } {
  if ('all' in input && input.all === true) {
    const removed = fpRecords.length;
    fpRecords = [];
    if (fpLastFinished?.recordId) fpLastFinished = null;
    return { removed };
  }
  const ids = 'ids' in input ? new Set(input.ids) : new Set<string>();
  const before = fpRecords.length;
  fpRecords = fpRecords.filter(record => !ids.has(record.id));
  if (fpLastFinished?.recordId && ids.has(fpLastFinished.recordId)) fpLastFinished = null;
  return { removed: before - fpRecords.length };
}

export function useRpc(contract: unknown) {
  const hostId = useContext(RpcHost);
  return useCallback((input: unknown) => {
    if (contract === inferProfilesRpc) return inferProfiles(input as RpcInput<typeof inferProfilesRpc>);
    if (contract === usageRpc) return readUsage(hostId, input as RpcInput<typeof usageRpc>);
    if (contract === getAutoProfileStateRpc) return getAutoProfileState(hostId);
    if (contract === setLastSelectedProfileRpc) return setAutoProfileLastSelected(hostId, input);
    if (contract === listFingerprintTargetsRpc) {
      listFingerprintTargetsRpc.input.parse(input);
      if (scenario === 'fingerprint-empty-targets') {
        return Promise.resolve({ ...fingerprintTargetsSnapshot(), models: [], profiles: [], presets: [] });
      }
      return Promise.resolve(fingerprintTargetsSnapshot());
    }
    if (contract === saveFingerprintPresetRpc) {
      const data: PresetSaveInput = saveFingerprintPresetRpc.input.parse(input);
      let existing = data.id ? fingerprintPresets.find(preset => preset.id === data.id) : undefined;
      if (data.id && !existing) return Promise.reject(new Error(fixtureText('预设不存在', 'Preset not found')));
      let id = data.id;
      if (!id) {
        do { id = `preset-${++fpPresetSeq}`; } while (fingerprintPresets.some(preset => preset.id === id));
      }
      let secret: PresetView['secret'];
      if (data.secret.kind === 'env') secret = { kind: 'env', name: data.secret.name };
      else if (data.secret.kind === 'dpapi') secret = { kind: 'dpapi' };
      else {
        if (!existing) return Promise.reject(new Error(fixtureText('新预设必须提供密钥', 'New presets must provide a key')));
        secret = existing.secret.kind === 'env' ? { ...existing.secret } : { kind: 'dpapi' };
      }
      const saved: PresetView = {
        id: id as string,
        key: `preset:${id}`,
        name: data.name,
        baseUrl: data.baseUrl,
        model: data.model,
        api: data.api,
        detectedApi: existing && existing.api === data.api && existing.baseUrl === data.baseUrl && existing.model === data.model ? existing.detectedApi : null,
        claimedModel: data.claimedModel?.trim() ?? '',
        effort: data.effort ?? '',
        secret,
        updatedAt: new Date().toISOString(),
      };
      if (existing) {
        const index = fingerprintPresets.findIndex(preset => preset.id === id);
        fingerprintPresets[index] = saved;
      } else {
        fingerprintPresets.push(saved);
      }
      return Promise.resolve({ ...saved, secret: { ...saved.secret } });
    }
    if (contract === deleteFingerprintPresetRpc) {
      const { id } = deleteFingerprintPresetRpc.input.parse(input);
      const index = fingerprintPresets.findIndex(preset => preset.id === id);
      if (index >= 0) fingerprintPresets.splice(index, 1);
      return Promise.resolve({ ok: true as const });
    }
    if (contract === startFingerprintRunRpc) {
      try { return Promise.resolve(fpStartRun(input)); } catch (error) { return Promise.reject(error); }
    }
    if (contract === cancelFingerprintRunRpc) {
      const { runId } = cancelFingerprintRunRpc.input.parse(input);
      return Promise.resolve({ ok: fpCancelRun(runId) });
    }
    if (contract === ackFingerprintAlertsRpc) {
      ackFingerprintAlertsRpc.input.parse(input);
      if (scenario === 'fingerprint-ack-race' && fpAckRaceCalls === 0) {
        fpAckRaceCalls += 1;
        try {
          fpAckAlerts();
        } catch (error) {
          return Promise.reject(error);
        }
        return new Promise((resolve, reject) => {
          setTimeout(() => {
            fpAddAlert(1);
            setTimeout(() => {
              try {
                resolve(fpAlertsEvent());
              } catch (error) {
                reject(error);
              }
            }, 20);
          }, 10);
        });
      }
      try {
        return Promise.resolve(fpAckAlerts());
      } catch (error) {
        return Promise.reject(error);
      }
    }
    if (contract === listFingerprintHistoryRpc) {
      const data = listFingerprintHistoryRpc.input.parse(input);
      let records = fpRecords;
      if (data.targetKey) records = records.filter(record => record.target.key === data.targetKey);
      if (data.limit) records = records.slice(0, data.limit);
      return Promise.resolve({
        records: records.map(summarize),
        warning: scenario === 'fingerprint-history-warning'
          ? fixtureText(
              '数据文件 history.json 已损坏，已另存为 history.json.corrupt，将从空数据开始。',
              'Data file history.json was corrupted and saved as history.json.corrupt; starting from an empty history.',
            )
          : null,
      });
    }
    if (contract === getFingerprintHistoryRpc) {
      const { id } = getFingerprintHistoryRpc.input.parse(input);
      return Promise.resolve(fpRecords.find(record => record.id === id) ?? null);
    }
    if (contract === deleteFingerprintHistoryRpc) {
      const data = deleteFingerprintHistoryRpc.input.parse(input);
      const removed = fpDeleteHistory(data as { ids: string[] } | { all: true });
      emitFpStatus();
      return Promise.resolve(removed);
    }
    if (contract === exportFingerprintHistoryRpc) {
      const data = exportFingerprintHistoryRpc.input.parse(input);
      const selected = data.ids ? fpRecords.filter(record => new Set(data.ids).has(record.id)) : fpRecords;
      const clean = stripSecrets(selected);
      const now = new Date();
      const payload = { schema: 'paseo-plus.fingerprint.export.v1', exportedAt: now.toISOString(), records: clean };
      const result = { fileName: exportFileName(now), json: JSON.stringify(payload, null, 2) };
      fpLastExport = result;
      return Promise.resolve(result);
    }
    if (contract === refreshFingerprintBankRpc) {
      refreshFingerprintBankRpc.input.parse(input);
      fpBank = { ...fingerprintBankReady, refreshing: false, error: null };
      emitFpStatus();
      return Promise.resolve({ ...fpBank, sources: [...fpBank.sources] });
    }
    if (contract === checkFingerprintBankDirRpc) {
      const { dir } = checkFingerprintBankDirRpc.input.parse(input);
      const trimmed = String(dir ?? '').trim();
      if (!trimmed) return Promise.resolve({ ok: false, missing: ['unified_bank.json', 'shared_detector.bin'] });
      if (trimmed.includes('missing') || trimmed.includes('both')) {
        return Promise.resolve({
          ok: false,
          missing: trimmed.includes('both') ? ['unified_bank.json', 'shared_detector.bin'] : ['unified_bank.json'],
        });
      }
      return Promise.resolve({ ok: true, missing: [] });
    }
    throw new Error(fixtureText('预览不支持此 RPC', 'This RPC is not supported in preview'));
  }, [contract, hostId]);
}

export const fingerprintPreview = {
  advance: fpAdvanceRun,
  finish: (code: VerdictCode = 'cross_family_substitution') => fpFinishRun(code),
  fail: fpFailRun,
  alert: (count = 1) => fpAddAlert(count),
  state: () => ({
    unread: fpUnread,
    active: fpActive ? cloneFpRun(fpActive) : null,
    lastFinished: fpLastFinished ? cloneFpRun(fpLastFinished) : null,
    ackCount: fpAckCount,
    records: fpRecords.map(summarize),
  }),
  get lastExport() { return fpLastExport; },
};

export function useSubscription(contract: unknown, input: unknown, onEvent: (event: any) => void) {
  const hostId = useContext(RpcHost);
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [state, setState] = useState<{ status: 'connecting' } | { status: 'live' } | { status: 'closed' } | { status: 'error'; error: Error }>({ status: 'connecting' });
  const inputKey = JSON.stringify(input ?? {});
  useEffect(() => {
    if (contract === watchAutoProfileStateSubscription) {
      setState({ status: 'live' });
      const listener = (next: AutoProfileState) => handler.current({ ...next });
      let listeners = autoProfileListeners.get(hostId);
      if (!listeners) {
        listeners = new Set();
        autoProfileListeners.set(hostId, listeners);
      }
      listeners.add(listener);
      return () => { listeners?.delete(listener); };
    }
    if (contract === watchFingerprintAlertsSubscription) {
      setState({ status: 'live' });
      const listener = (event: AlertsEvent) => handler.current({ ...event });
      fpAlertsListeners.add(listener);
      handler.current(fpAlertsEvent());
      return () => { fpAlertsListeners.delete(listener); };
    }
    if (contract === watchFingerprintStatusSubscription) {
      if (scenario === 'fingerprint-error' && fpStatusAttempts === 0) {
        fpStatusAttempts += 1;
        handler.current(fpStatusEvent());
        setState({ status: 'error', error: new Error(fixtureText('演示主机状态订阅中断', 'Demo host status subscription interrupted')) });
        return () => {};
      }
      fpStatusAttempts += 1;
      if (scenario === 'fingerprint-error') fpBank = { ...fingerprintBankReady };
      setState({ status: 'live' });
      const listener = (event: StatusEvent) => handler.current(event);
      fpStatusListeners.add(listener);
      handler.current(fpStatusEvent());
      return () => { fpStatusListeners.delete(listener); };
    }
    throw new Error(fixtureText('预览不支持此订阅', 'This subscription is not supported in preview'));
  }, [contract, hostId, inputKey]);
  return state;
}

export const ComposerContext = createContext<PluginComposer | null>(null);
export function useComposer() {
  const composer = useContext(ComposerContext);
  if (!composer) throw new Error(fixtureText('预览缺少会话编辑器上下文', 'Preview is missing the composer context'));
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
  agents.push({ ...source, id, ref, title: fixtureText('图例绘制', 'Legend Drawing') });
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
              return { requestId: '1', workspaceId, archivedAt: null, error: fixtureText('演示主机工作区归档失败', 'Demo host workspace archive failed') };
            }
            const index = workspaces.findIndex(ws => ws.hostId === hostId && ws.id === workspaceId);
            if (index < 0) throw new Error(fixtureText('演示工作区不存在', 'Demo workspace not found'));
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
        if (params.has('archiveError')) throw new Error(fixtureText('演示主机归档失败', 'Demo host archive failed'));
        const index = agents.findIndex(agent => agent.hostId === hostId && agent.id === agentId);
        if (index < 0) throw new Error(fixtureText('演示会话不存在', 'Demo session not found'));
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
  profiles[2] = { ...profiles[2], name: fixtureText('手册编辑', 'Manual Edit') };
  observers.forEach(observer => observer.update());
}
export function renameProfileOffline() {
  profiles[2] = { ...profiles[2], name: fixtureText('手册校对', 'Manual Proofreading') };
}
export function reconnect() {
  observers.forEach(observer => observer.snapshot());
}
function createPaseo(hostId: string) {
  return {
    config: {
      async get() {
        if (failed) throw new Error(fixtureText('演示主机暂时离线', 'Demo host is temporarily offline'));
        const selected = scenario === 'auto-profile-composer' && hostId === otherHost.id
          ? profiles.filter(profile => profile.id === 'docs')
          : scenario === 'profiles-empty' ? [] : profiles;
        return { config: { agentProfiles: [...selected] } };
      },
    },
    observeEvents(events: string[]) {
      if (!events.includes('status.daemon_config_changed')) throw new Error(fixtureText('预览仅支持配置订阅', 'Preview only supports config subscriptions'));
      observeCalls += 1;
      const subscriptions = new Set<Observer>();
      return {
        ready: observeFailure ? Promise.reject(new Error(fixtureText('演示配置订阅失败', 'Demo config subscription failed'))) : Promise.resolve(),
        subscribe(observer: Observer) {
          observers.add(observer);
          subscriptions.add(observer);
          if (observeFailure) {
            void Promise.resolve().then(() => {
              if (subscriptions.has(observer)) observer.error?.(new Error(fixtureText('演示配置事件订阅失败', 'Demo config event subscription failed')));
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
    const fingerprint = definition.id === 'fingerprint';
    if (disclosure && scenario === 'settings-loading') return { status: 'loading', saving: false, saveError: null };
    if (disclosure && settingsFailed) return { status: 'error', error: fixtureText('演示主机暂时无法读取折叠设置。', 'Demo host could not read collapse settings right now.'), saving: false, saveError: null };
    if (disclosure && scenario === 'settings-invalid') {
      return { status: 'invalid', error: fixtureText('已保存的文档不是可识别的折叠设置。', 'The saved document is not a recognized collapse settings file.'), revision: 'invalid-1', saving: false, saveError: null };
    }
    if (fingerprint && scenario === 'fingerprint-settings-loading') return { status: 'loading', saving: false, saveError: null };
    if (fingerprint && scenario === 'fingerprint-settings-error') {
      return { status: 'error', error: fixtureText('演示主机暂时无法读取模型指纹设置。', 'Demo host could not read Model Fingerprint settings right now.'), saving: false, saveError: null };
    }
    if (fingerprint && scenario === 'fingerprint-settings-invalid') {
      return { status: 'invalid', error: fixtureText('已保存的文档不是可识别的模型指纹设置。', 'The saved document is not a recognized Model Fingerprint settings file.'), revision: 'invalid-1', saving: false, saveError: null };
    }
    const saved = disclosure ? savedDisclosureSettings : fingerprint ? fingerprintSettingsValues : null;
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
      const name = definition.id === 'sidebar-pins' ? fixtureText('置顶', 'pin') : fixtureText('折叠', 'collapse');
      snapshot = { ...snapshot, saveError: fixtureText(`无法保存${name}设置，请检查主机连接。`, `Unable to save ${name} settings. Check the host connection.`) };
      emit();
      return false;
    }
    if (revision !== snapshot.revision) {
      snapshot = { ...snapshot, saveError: fixtureText('设置已在其他窗口更改，请重新读取。', 'Settings changed in another window. Reload and try again.') };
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
    if (definition.id === 'fingerprint') {
      fpScheduler = {
        ...fpScheduler,
        enabled: Boolean(parsed.scheduleEnabled),
        intervalHours: (parsed.scheduleIntervalHours as 6 | 12 | 24) ?? fpScheduler.intervalHours,
      };
      fpBank = {
        ...fpBank,
        mode: parsed.bankMode === 'offline' ? 'offline' : 'online',
        autoUpdate: Boolean(parsed.bankAutoUpdate),
        offlineDir: typeof parsed.bankOfflineDir === 'string' ? parsed.bankOfflineDir : fpBank.offlineDir,
      };
      emitFpStatus();
    }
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
