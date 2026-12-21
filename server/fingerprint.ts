import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { PaseoApi } from "@getpaseo/client";
import type {
  PluginHandlerContext,
  PluginServerContext,
  PluginSubscriptionContext,
} from "@getpaseo/plugin/server";
import {
  fingerprintSettings,
  type FingerprintSettings,
} from "../shared/settings.ts";
import { parseAgentProfiles } from "../shared/auto-profile.ts";
import {
  ackFingerprintAlertsRpc,
  cancelFingerprintRunRpc,
  checkFingerprintBankDirRpc,
  deleteFingerprintHistoryRpc,
  deleteFingerprintPresetRpc,
  exportFingerprintHistoryRpc,
  getFingerprintHistoryRpc,
  listFingerprintHistoryRpc,
  listFingerprintTargetsRpc,
  refreshFingerprintBankRpc,
  saveFingerprintPresetRpc,
  startFingerprintRunRpc,
  watchFingerprintAlertsSubscription,
  watchFingerprintStatusSubscription,
} from "../shared/fingerprint-rpc.ts";
import {
  exportFileName,
  summarize,
} from "../shared/fingerprint-history.ts";
import { redactText, stripSecrets } from "../shared/fingerprint-redact.ts";
import {
  normalizeEndpoint,
  parseTargetKey,
  targetKey,
} from "../shared/fingerprint-target.ts";
import {
  validatePresetBaseUrl,
  type AlertsEvent,
  type PaseoModelTarget,
  type RunOptions,
  type RunTargetInput,
  type StoredSecret,
  type TargetSnapshot,
  type TargetsResult,
} from "../shared/fingerprint-schema.ts";
import type { PaseoJob } from "./fingerprint-paseo.ts";
import { listPaseoTargets, runPaseo, sweepOrphans } from "./fingerprint-paseo.ts";
import type { ExternalJob } from "./fingerprint-external.ts";
import { runExternal } from "./fingerprint-external.ts";
import { BankManager } from "./fingerprint-bank.ts";
import { RunQueue, type ResolvedJob } from "./fingerprint-runner.ts";
import { Scheduler } from "./fingerprint-scheduler.ts";
import { loadSdk, type FingerprintSdk } from "./fingerprint-sdk.ts";
import {
  cleanApiKey,
  dpapiProtect,
  validateEnvName,
} from "./fingerprint-secrets.ts";
import { FingerprintStore, toPresetView } from "./fingerprint-store.ts";

class MissingTargetError extends Error {}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeOptions(options: RunOptions, defaultTimeoutSec: number) {
  return {
    count: options.count,
    effort: options.effort,
    stream: options.stream,
    timeoutSec: options.timeoutSec ?? defaultTimeoutSec,
  };
}

function resolveThinking(
  effort: string,
  model: PaseoModelTarget | null,
  profileThinkingOptionId?: string | null,
): string | undefined {
  if (effort === "") {
    return profileThinkingOptionId ?? undefined;
  }
  if (effort === "low") {
    const optionId = model?.lowThinkingId ?? null;
    if (!optionId) throw new Error("该模型未提供低思考选项");
    return optionId;
  }
  if (!model || !model.thinkingOptions.some((option) => option.id === effort)) {
    throw new Error(`该模型不支持思考强度 ${effort}`);
  }
  return effort;
}

export function registerFingerprint(
  server: PluginServerContext,
  options: {
    paseoHome: string;
    sdk?: () => Promise<FingerprintSdk>;
    platform?: NodeJS.Platform;
  },
): () => Promise<void> {
  const platform = options.platform ?? process.platform;
  const sdkLoader = options.sdk ?? loadSdk;
  const dataDir = join(options.paseoHome, "plugin-data", "paseo-plus", "fingerprint");
  const sandboxDir = join(dataDir, "sandbox");
  const cachePath = join(dataDir, "bank-cache.bin");

  const settingsHandle = server.registerSettings(fingerprintSettings);
  const store = new FingerprintStore(dataDir);
  const bank = new BankManager({
    sdk: () => sdkLoader(),
    cachePath,
  });

  let paseoRef: PaseoApi | null = null;
  let swept = false;
  const capturePaseo = (paseo: PaseoApi | undefined) => {
    if (!paseo) return;
    paseoRef = paseo;
    if (swept) return;
    if (!paseo.agents || typeof paseo.agents.list !== "function") return;
    swept = true;
    void sweepOrphans(paseo).catch((error) => {
      console.error("fingerprint: sweep orphan probe agents failed", error);
    });
  };

  const readSettings = async (): Promise<FingerprintSettings> => {
    const state = await settingsHandle.read();
    if (state.status !== "ready") throw new Error(state.error);
    return state.values;
  };

  const notify = async (
    input: Parameters<typeof server.notifications.send>[0],
  ) => await server.notifications.send(input);

  const queue = new RunQueue({
    store,
    bank,
    readSettings,
    notify,
    now: () => new Date(),
    newId: () => randomUUID(),
    sdk: () => sdkLoader(),
    executors: {
      paseo: async (job, context) => {
        const paseo = paseoRef;
        if (!paseo) {
          return {
            samples: [],
            analysis: null,
            error: "尚未连接到 Paseo，无法执行 Paseo 目标",
          };
        }
        return await runPaseo(job, { ...context, paseo, sandboxDir });
      },
      external: runExternal,
    },
  });

  const resolvePaseoJob = async (
    paseo: PaseoApi,
    provider: string,
    model: string,
    claimedModelInput: string | undefined,
    runOptions: RunOptions,
    trigger: ResolvedJob["trigger"],
  ): Promise<ResolvedJob> => {
    const targets = await listPaseoTargets(paseo, false);
    const modelTarget = targets.models.find(
      (item) => item.provider === provider && item.model === model,
    );
    if (!modelTarget) {
      if (targets.error) throw new Error(`无法读取 Paseo 目标：${targets.error}`);
      throw new MissingTargetError(`未找到 Paseo 模型 ${provider}/${model}`);
    }
    const explicitClaimed = claimedModelInput?.trim() ?? "";
    const resolvedOptions = normalizeOptions(runOptions, 300);
    const thinkingOptionId = resolveThinking(runOptions.effort, modelTarget, null);
    const key = targetKey({ kind: "paseo", provider, model: modelTarget.model });
    const snapshot: TargetSnapshot = {
      key,
      kind: "paseo",
      label: `${modelTarget.providerLabel} / ${modelTarget.modelLabel}`,
      provider,
      model: modelTarget.model,
      claimedModel: explicitClaimed || modelTarget.model,
      endpoint: null,
      api: null,
    };
    const candidates = explicitClaimed
      ? [explicitClaimed]
      : [modelTarget.model, modelTarget.modelLabel, ...modelTarget.aliases];
    const paseoJob: PaseoJob = {
      provider,
      model: modelTarget.model,
      claimedModel: snapshot.claimedModel,
      thinkingOptionId: thinkingOptionId ?? null,
      count: resolvedOptions.count,
      effort: resolvedOptions.effort,
      stream: resolvedOptions.stream,
      timeoutSec: resolvedOptions.timeoutSec,
    };
    return {
      trigger,
      target: snapshot,
      candidates,
      options: resolvedOptions,
      paseo: paseoJob,
    };
  };

  const resolveProfileJob = async (
    paseo: PaseoApi,
    profileId: string,
    claimedModelInput: string | undefined,
    runOptions: RunOptions,
    trigger: ResolvedJob["trigger"],
  ): Promise<ResolvedJob> => {
    let configResult: Awaited<ReturnType<PaseoApi["config"]["get"]>>;
    try {
      configResult = await paseo.config.get();
    } catch (error) {
      throw new Error(`读取 Paseo 配置失败：${errorMessage(error)}`);
    }
    const profiles = parseAgentProfiles(configResult.config.agentProfiles);
    const profile = profiles.find((item) => item.id === profileId);
    if (!profile) throw new MissingTargetError("配置文件不存在");
    const targets = await listPaseoTargets(paseo, false);
    const profileTarget = targets.profiles.find((item) => item.profileId === profileId);
    if (profileTarget?.error) throw new MissingTargetError(profileTarget.error);
    const resolvedModel =
      profileTarget?.resolvedModel ??
      (profile.model && profile.model.trim() ? profile.model.trim() : null);
    if (!resolvedModel) {
      throw new MissingTargetError("配置文件未指定模型，且提供商没有默认模型");
    }
    const modelTarget =
      targets.models.find(
        (item) => item.provider === profile.provider && item.model === resolvedModel,
      ) ?? null;
    const resolvedOptions = normalizeOptions(runOptions, 300);
    const thinkingOptionId = resolveThinking(
      runOptions.effort,
      modelTarget,
      profile.thinkingOptionId ?? null,
    );
    const explicitClaimed = claimedModelInput?.trim() ?? "";
    const key = targetKey({ kind: "profile", profileId });
    const snapshot: TargetSnapshot = {
      key,
      kind: "profile",
      label: profile.name || profileId,
      provider: profile.provider,
      model: resolvedModel,
      claimedModel: explicitClaimed || resolvedModel,
      endpoint: null,
      api: null,
    };
    const candidates = explicitClaimed
      ? [explicitClaimed]
      : modelTarget
        ? [modelTarget.model, modelTarget.modelLabel, ...modelTarget.aliases]
        : [resolvedModel];
    const paseoJob: PaseoJob = {
      provider: profile.provider,
      model: resolvedModel,
      claimedModel: snapshot.claimedModel,
      modeId: profile.modeId ?? null,
      thinkingOptionId: thinkingOptionId ?? null,
      options: profile.options ?? null,
      count: resolvedOptions.count,
      effort: resolvedOptions.effort,
      stream: resolvedOptions.stream,
      timeoutSec: resolvedOptions.timeoutSec,
    };
    return {
      trigger,
      target: snapshot,
      candidates,
      options: resolvedOptions,
      paseo: paseoJob,
    };
  };

  const resolvePresetJob = async (
    presetId: string,
    runOptions: RunOptions,
    trigger: ResolvedJob["trigger"],
  ): Promise<ResolvedJob> => {
    const preset = await store.presets.get(presetId);
    if (!preset) throw new MissingTargetError("预设不存在");
    let endpoint: string;
    try {
      endpoint = normalizeEndpoint(preset.baseUrl);
    } catch {
      throw new MissingTargetError("预设的 API 地址无效");
    }
    const resolvedOptions = normalizeOptions(runOptions, 120);
    const claimedModel = preset.claimedModel || preset.model;
    const snapshot: TargetSnapshot = {
      key: targetKey({ kind: "preset", presetId }),
      kind: "preset",
      label: preset.name,
      provider: null,
      model: preset.model,
      claimedModel,
      endpoint,
      api: preset.api === "auto" ? null : preset.api,
    };
    const externalJob: ExternalJob = {
      baseUrl: preset.baseUrl,
      model: preset.model,
      api: preset.api,
      secret: preset.secret,
      detectedApi: preset.detectedApi,
      effort: resolvedOptions.effort,
      stream: resolvedOptions.stream,
      count: resolvedOptions.count,
      timeoutSec: resolvedOptions.timeoutSec,
      presetId,
      presetUpdatedAt: preset.updatedAt,
      persistDetectedApi: (api) => store.presets.setDetectedApi(presetId, api, preset.updatedAt),
    };
    return {
      trigger,
      target: snapshot,
      candidates: [claimedModel],
      options: resolvedOptions,
      external: externalJob,
    };
  };

  const resolveExternalJob = (
    input: Extract<RunTargetInput, { kind: "external" }>,
    runOptions: RunOptions,
    trigger: ResolvedJob["trigger"],
  ): ResolvedJob => {
    const baseUrl = input.baseUrl.trim();
    const model = input.model.trim();
    if (!baseUrl) throw new Error("API 地址不能为空");
    if (!model) throw new Error("模型不能为空");
    let endpoint: string;
    try {
      endpoint = normalizeEndpoint(baseUrl);
    } catch {
      throw new Error("API 地址无效");
    }
    const apiKey = cleanApiKey(input.apiKey);
    const resolvedOptions = normalizeOptions(runOptions, 120);
    const explicitClaimed = input.claimedModel?.trim() ?? "";
    const claimedModel = explicitClaimed || model;
    const snapshot: TargetSnapshot = {
      key: targetKey({ kind: "external", baseUrl, model }),
      kind: "external",
      label: `${model} @ ${endpoint}`,
      provider: null,
      model,
      claimedModel,
      endpoint,
      api: input.api === "auto" ? null : input.api,
    };
    const externalJob: ExternalJob = {
      baseUrl,
      model,
      api: input.api,
      apiKey,
      detectedApi: null,
      effort: resolvedOptions.effort,
      stream: resolvedOptions.stream,
      count: resolvedOptions.count,
      timeoutSec: resolvedOptions.timeoutSec,
    };
    return {
      trigger,
      target: snapshot,
      candidates: [claimedModel],
      options: resolvedOptions,
      external: externalJob,
    };
  };

  const resolveTargetInput = async (
    paseo: PaseoApi | null,
    input: RunTargetInput,
    runOptions: RunOptions,
    trigger: ResolvedJob["trigger"],
  ): Promise<ResolvedJob> => {
    switch (input.kind) {
      case "paseo": {
        if (!paseo) throw new Error("尚未连接到 Paseo，无法解析 Paseo 目标");
        return await resolvePaseoJob(
          paseo,
          input.provider,
          input.model,
          input.claimedModel,
          runOptions,
          trigger,
        );
      }
      case "profile": {
        if (!paseo) throw new Error("尚未连接到 Paseo，无法解析配置文件目标");
        return await resolveProfileJob(
          paseo,
          input.profileId,
          input.claimedModel,
          runOptions,
          trigger,
        );
      }
      case "preset":
        return await resolvePresetJob(input.presetId, runOptions, trigger);
      case "external":
        return resolveExternalJob(input, runOptions, trigger);
    }
  };

  const resolveScheduled = async (
    key: string,
  ): Promise<ResolvedJob | "missing" | "needs_host"> => {
    const parsed = parseTargetKey(key);
    if (!parsed) return "missing";
    const scheduledOptions: RunOptions = { count: 3, effort: "", stream: true };
    try {
      if (parsed.kind === "preset") {
        return await resolvePresetJob(parsed.presetId, scheduledOptions, "scheduled");
      }
      if (parsed.kind === "paseo" || parsed.kind === "profile") {
        if (!paseoRef) return "needs_host";
        if (parsed.kind === "paseo") {
          return await resolvePaseoJob(
            paseoRef,
            parsed.provider,
            parsed.model,
            undefined,
            scheduledOptions,
            "scheduled",
          );
        }
        return await resolveProfileJob(
          paseoRef,
          parsed.profileId,
          undefined,
          scheduledOptions,
          "scheduled",
        );
      }
      return "missing";
    } catch (error) {
      if (error instanceof MissingTargetError) return "missing";
      throw error;
    }
  };

  const scheduler = new Scheduler({
    readSettings,
    store,
    queue,
    resolve: resolveScheduled,
    now: () => new Date(),
  });

  const buildStatusEvent = async () => {
    let settings: FingerprintSettings;
    try {
      settings = await readSettings();
    } catch {
      settings = fingerprintSettings.schema.parse({});
    }
    const snapshot = queue.snapshot();
    const state = await store.state.get();
    return {
      active: snapshot.active,
      queued: snapshot.queued,
      lastFinished: snapshot.lastFinished,
      bank: bank.status(settings),
      scheduler: scheduler.status(),
      unread: state.unread,
    };
  };

  const statusSenders = new Set<() => void>();
  const notifyStatus = () => {
    for (const sender of [...statusSenders]) sender();
  };
  const stopQueueStatus = queue.subscribe(notifyStatus);
  const stopBankStatus = bank.subscribe(notifyStatus);
  const stopAlertStatus = store.state.subscribeAlerts(notifyStatus);
  const stopSchedulerStatus = scheduler.subscribe(notifyStatus);

  let stopSettings: (() => void) | null = null;
  if (typeof settingsHandle.subscribe === "function") {
    const stop = settingsHandle.subscribe((state) => {
      if (state.status !== "ready") return;
      notifyStatus();
      void scheduler.tick().catch((error) => {
        console.error("fingerprint: scheduler tick failed", error);
      });
    });
    if (typeof stop === "function") stopSettings = stop;
  }

  server.handle(listFingerprintTargetsRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = listFingerprintTargetsRpc.input.parse(rawInput);
    const paseo = context.paseo ?? paseoRef;
    if (!paseo) throw new Error("尚未连接到 Paseo，无法读取 Paseo 目标");
    const base = await listPaseoTargets(paseo, input.refresh ?? false);
    const presets = (await store.presets.list()).map(toPresetView);
    const result: TargetsResult = {
      ...base,
      presets,
      capabilities: { dpapi: platform === "win32" },
    };
    return result;
  });

  server.handle(saveFingerprintPresetRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = saveFingerprintPresetRpc.input.parse(rawInput);
    const baseUrl = validatePresetBaseUrl(input.baseUrl);
    let secret: StoredSecret;
    if (input.secret.kind === "env") {
      validateEnvName(input.secret.name);
      secret = { kind: "env", name: input.secret.name };
    } else if (input.secret.kind === "dpapi") {
      if (platform !== "win32") {
        throw new Error("当前平台不支持 Windows DPAPI 加密，请改用环境变量引用");
      }
      const key = cleanApiKey(input.secret.apiKey);
      const blob = await dpapiProtect(key);
      secret = { kind: "dpapi", blob };
    } else {
      if (!input.id) throw new Error("新预设必须提供密钥");
      const existing = await store.presets.get(input.id);
      if (!existing) throw new Error("预设不存在");
      secret = existing.secret;
    }
    const saved = await store.presets.upsert(
      {
        id: input.id,
        name: input.name,
        baseUrl,
        model: input.model,
        api: input.api,
        claimedModel: input.claimedModel,
        effort: input.effort,
      },
      secret,
    );
    return toPresetView(saved);
  });

  server.handle(deleteFingerprintPresetRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = deleteFingerprintPresetRpc.input.parse(rawInput);
    await store.presets.remove(input.id);
    return { ok: true as const };
  });

  server.handle(startFingerprintRunRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = startFingerprintRunRpc.input.parse(rawInput);
    const paseo = context.paseo ?? paseoRef;
    const job = await resolveTargetInput(paseo, input.target, input.options, "manual");
    return queue.enqueue(job);
  });

  server.handle(cancelFingerprintRunRpc, (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = cancelFingerprintRunRpc.input.parse(rawInput);
    return { ok: queue.cancel(input.runId) };
  });

  server.handle(watchFingerprintStatusSubscription, async (_rawInput, context: PluginSubscriptionContext) => {
    capturePaseo(context.paseo);
    const { push, signal } = context;
    if (signal.aborted) return;
    let closed = false;
    let initialized = false;
    let sending = false;
    let pending = false;
    let flush = () => {};
    const cleanup = () => {
      if (closed) return;
      statusSenders.delete(flush);
      signal.removeEventListener("abort", cleanup);
      closed = true;
    };
    const runPush = async () => {
      try {
        do {
          pending = false;
          let event: Awaited<ReturnType<typeof buildStatusEvent>>;
          try {
            event = await buildStatusEvent();
          } catch (error) {
            console.error("fingerprint: build status event failed", error);
            cleanup();
            return;
          }
          if (closed || signal.aborted) {
            cleanup();
            return;
          }
          try {
            await push(event);
          } catch (error) {
            console.error("fingerprint: push status event failed", error);
            cleanup();
            return;
          }
        } while (pending && !closed && !signal.aborted);
      } finally {
        sending = false;
      }
    };
    flush = () => {
      if (closed || signal.aborted) return;
      if (!initialized) {
        pending = true;
        return;
      }
      if (sending) {
        pending = true;
        return;
      }
      sending = true;
      void runPush();
    };
    statusSenders.add(flush);
    signal.addEventListener("abort", cleanup, { once: true });
    try {
      const initial = await buildStatusEvent();
      if (closed || signal.aborted) {
        cleanup();
        return cleanup;
      }
      await push(initial);
      if (closed || signal.aborted) {
        cleanup();
        return cleanup;
      }
      initialized = true;
      if (pending && !closed && !signal.aborted) {
        pending = false;
        sending = true;
        void runPush();
      }
    } catch (error) {
      cleanup();
      throw new Error(redactText(errorMessage(error), []));
    }
    return cleanup;
  });

  server.handle(watchFingerprintAlertsSubscription, async (_rawInput, context: PluginSubscriptionContext) => {
    capturePaseo(context.paseo);
    const { push, signal } = context;
    if (signal.aborted) return;
    let closed = false;
    let initialized = false;
    let sending = false;
    let latest: AlertsEvent | null = null;
    let stop: (() => void) | null = null;
    const cleanup = () => {
      if (closed) return;
      stop?.();
      stop = null;
      signal.removeEventListener("abort", cleanup);
      closed = true;
    };
    const runPush = async () => {
      try {
        while (latest !== null && !closed && !signal.aborted) {
          const next = latest;
          latest = null;
          try {
            await push(next);
          } catch (error) {
            console.error("fingerprint: push alerts event failed", error);
            cleanup();
            return;
          }
        }
      } finally {
        sending = false;
      }
    };
    const send = (event: AlertsEvent) => {
      if (closed || signal.aborted) return;
      latest = event;
      if (!initialized || sending) return;
      sending = true;
      void runPush();
    };
    stop = store.state.subscribeAlerts(send);
    signal.addEventListener("abort", cleanup, { once: true });
    try {
      const state = await store.state.get();
      if (closed || signal.aborted) {
        cleanup();
        return cleanup;
      }
      const initial: AlertsEvent = { unread: state.unread, lastAlertAt: state.lastAlertAt };
      await push(initial);
      if (closed || signal.aborted) {
        cleanup();
        return cleanup;
      }
      initialized = true;
      if (latest !== null && !closed && !signal.aborted && !sending) {
        sending = true;
        void runPush();
      }
    } catch (error) {
      cleanup();
      throw new Error(redactText(errorMessage(error), []));
    }
    return cleanup;
  });

  server.handle(ackFingerprintAlertsRpc, async (_rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    return await store.state.ack();
  });

  server.handle(listFingerprintHistoryRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = listFingerprintHistoryRpc.input.parse(rawInput);
    const { records, warning } = await store.history.list();
    let filtered = input.targetKey
      ? records.filter((record) => record.target.key === input.targetKey)
      : records;
    if (input.limit !== undefined) filtered = filtered.slice(0, input.limit);
    return { records: filtered.map(summarize), warning };
  });

  server.handle(getFingerprintHistoryRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = getFingerprintHistoryRpc.input.parse(rawInput);
    return await store.history.get(input.id);
  });

  server.handle(deleteFingerprintHistoryRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = deleteFingerprintHistoryRpc.input.parse(rawInput);
    const removed = await store.history.remove(input);
    return { removed };
  });

  server.handle(exportFingerprintHistoryRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = exportFingerprintHistoryRpc.input.parse(rawInput);
    const { records } = await store.history.list();
    const selected = input.ids
      ? records.filter((record) => new Set(input.ids).has(record.id))
      : records;
    const clean = stripSecrets(selected);
    const now = new Date();
    const payload = {
      schema: "paseo-plus.fingerprint.export.v1",
      exportedAt: now.toISOString(),
      records: clean,
    };
    return {
      fileName: exportFileName(now),
      json: JSON.stringify(payload, null, 2),
    };
  });

  server.handle(refreshFingerprintBankRpc, async (_rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const settings = await readSettings();
    return await bank.refresh(settings);
  });

  server.handle(checkFingerprintBankDirRpc, async (rawInput, context: PluginHandlerContext) => {
    capturePaseo(context.paseo);
    const input = checkFingerprintBankDirRpc.input.parse(rawInput);
    return await bank.checkDir(input.dir);
  });

  scheduler.start();

  return async () => {
    stopSettings?.();
    statusSenders.clear();
    stopQueueStatus();
    stopBankStatus();
    stopAlertStatus();
    stopSchedulerStatus();
    await queue.close();
    scheduler.close();
    await store.close();
  };
}
