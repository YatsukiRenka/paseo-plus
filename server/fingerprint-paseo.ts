import { mkdir } from "node:fs/promises";
import { resolve as resolvePath } from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type {
  ChallengeLanguage,
  PaseoModelTarget,
  ProfileTarget,
  RunView,
  SampleProgress,
  SampleRecord,
  SampleState,
  TargetsResult,
} from "../shared/fingerprint-schema.ts";
import { RAW_TEXT_LIMIT } from "../shared/fingerprint-history.ts";
import { detectChallengeLanguage, pickLowThinking } from "../shared/fingerprint-target.ts";
import { parseAgentProfiles } from "../shared/auto-profile.ts";
import type {
  ExecutorContext,
  ExecutorResult,
  SdkAnalysis,
  SdkChallenge,
} from "./fingerprint-sdk.ts";

export type { ExecutorContext, ExecutorResult };

type PaseoApi = PluginHandlerContext["paseo"];
type PaseoAgentCreateOptions = Parameters<PaseoApi["agents"]["create"]>[0];
type PaseoAgentConfig = PaseoAgentCreateOptions["config"];
type PaseoAgentRunResult = Awaited<
  ReturnType<Awaited<ReturnType<PaseoApi["agents"]["create"]>>["waitForFinish"]>
>;

export const PROBE_LABELS = { "paseo-plus-fingerprint": "1" } as const;

export interface PaseoJob {
  provider: string;
  model: string;
  claimedModel?: string;
  modeId?: string | null;
  thinkingOptionId?: string | null;
  options?: Record<string, unknown> | null;
  count?: 1 | 3;
  timeoutSec?: number;
  stream?: boolean;
  effort?: string;
}

interface SnapshotModelLike {
  id: string;
  label?: string;
  aliases?: string[];
  isSelectable?: boolean;
  isDefault?: boolean;
  thinkingOptions?: { id: string; label?: string; isDefault?: boolean }[];
}

interface SnapshotEntryLike {
  provider: string;
  status?: string;
  enabled?: boolean;
  label?: string;
  models?: SnapshotModelLike[];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function safeParseNumbers(sdk: ExecutorContext["sdk"], text: string): number[] {
  try {
    return sdk.parseNumbers(text);
  } catch {
    return [];
  }
}

function normalizeProviderStatus(
  status: string | undefined,
): PaseoModelTarget["providerStatus"] {
  if (status === "ready" || status === "loading" || status === "error" || status === "unavailable") {
    return status;
  }
  return "unavailable";
}

function appendError(current: string | null, addition: string): string {
  return current ? `${current}；${addition}` : addition;
}

export async function listPaseoTargets(
  paseo: PaseoApi,
  refresh: boolean,
): Promise<Pick<TargetsResult, "models" | "profiles" | "providersLoading" | "error">> {
  let error: string | null = null;
  if (refresh) {
    try {
      await paseo.providers.refresh();
    } catch (refreshError) {
      error = appendError(error, errorMessage(refreshError));
    }
  }
  const [snapshotResult, configResult] = await Promise.allSettled([
    paseo.providers.snapshot(),
    paseo.config.get(),
  ]);
  let entries: SnapshotEntryLike[] = [];
  if (snapshotResult.status === "fulfilled") {
    const payload = snapshotResult.value as unknown as { entries?: SnapshotEntryLike[] };
    entries = payload.entries ?? [];
  } else {
    error = appendError(error, errorMessage(snapshotResult.reason));
  }
  let rawProfiles: unknown = [];
  if (configResult.status === "fulfilled") {
    rawProfiles = (configResult.value as unknown as { config?: { agentProfiles?: unknown } }).config
      ?.agentProfiles;
  } else {
    error = appendError(error, errorMessage(configResult.reason));
  }

  const models: PaseoModelTarget[] = [];
  for (const entry of entries) {
    const providerLabel = entry.label ?? entry.provider;
    const providerStatus = normalizeProviderStatus(entry.status);
    for (const model of entry.models ?? []) {
      if (model.isSelectable === false) continue;
      const thinkingOptions = (model.thinkingOptions ?? []).map((option) => ({
        id: option.id,
        label: option.label ?? option.id,
        isDefault: option.isDefault === true,
      }));
      models.push({
        key: `paseo:${entry.provider}/${model.id}`,
        provider: entry.provider,
        providerLabel,
        providerStatus,
        enabled: entry.enabled !== false,
        model: model.id,
        modelLabel: model.label ?? model.id,
        aliases: [...(model.aliases ?? [])],
        thinkingOptions,
        lowThinkingId: pickLowThinking(thinkingOptions),
      });
    }
  }

  const profiles: ProfileTarget[] = parseAgentProfiles(rawProfiles).map((profile) => {
    const configured = profile.model?.trim() ? profile.model.trim() : null;
    let resolvedModel = configured;
    let profileError: string | null = null;
    if (!resolvedModel) {
      const entry = entries.find((item) => item.provider === profile.provider);
      if (!entry) {
        profileError = `未找到提供商 ${profile.provider}`;
      } else {
        const modelList = entry.models ?? [];
        const defaultModel =
          modelList.find((model) => model.isDefault === true && model.isSelectable !== false) ??
          modelList.find((model) => model.isDefault === true);
        if (defaultModel) {
          resolvedModel = defaultModel.id;
        } else {
          profileError = `配置文件未指定模型，且提供商 ${profile.provider} 没有默认模型`;
        }
      }
    }
    return {
      key: `profile:${profile.id}`,
      profileId: profile.id,
      name: profile.name,
      provider: profile.provider,
      model: profile.model ?? null,
      resolvedModel,
      thinkingOptionId: profile.thinkingOptionId ?? null,
      error: profileError,
    };
  });

  return {
    models,
    profiles,
    providersLoading: entries.some((entry) => entry.status === "loading"),
    error,
  };
}

type WaitOutcome =
  | { kind: "result"; result: PaseoAgentRunResult }
  | { kind: "rejected"; error: unknown }
  | { kind: "cancelled" };

function raceWithAbort(
  promise: Promise<PaseoAgentRunResult>,
  signal: AbortSignal,
): Promise<WaitOutcome> {
  if (signal.aborted) {
    promise.catch(() => {});
    return Promise.resolve({ kind: "cancelled" });
  }
  return new Promise<WaitOutcome>((resolve) => {
    let settled = false;
    const finish = (outcome: WaitOutcome) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      resolve(outcome);
    };
    const onAbort = () => finish({ kind: "cancelled" });
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (result) => finish({ kind: "result", result }),
      (error) => finish({ kind: "rejected", error }),
    );
  });
}

function normalizedDirectory(path: string): string {
  const resolved = resolvePath(path);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function workspaceDirectoryOf(handle: {
  directory?: string | null;
  current?: () => unknown;
  refresh?: () => Promise<unknown>;
} | null): string | null {
  if (!handle) return null;
  if (typeof handle.directory === "string" && handle.directory) return handle.directory;
  if (typeof handle.current === "function") {
    const current = handle.current() as
      | { workspaceDirectory?: string | null; directory?: string | null }
      | null
      | undefined;
    const directory = current?.workspaceDirectory ?? current?.directory ?? null;
    if (directory) return directory;
  }
  return null;
}

async function archiveWorkspaces(
  paseo: PaseoApi,
  sandboxDir: string,
  workspaceIds: Set<string>,
): Promise<void> {
  const target = normalizedDirectory(sandboxDir);
  for (const workspaceId of workspaceIds) {
    try {
      const handle = paseo.workspaces.ref(workspaceId) as unknown as {
        directory?: string | null;
        current?: () => unknown;
        refresh?: () => Promise<unknown>;
        archive?: () => Promise<unknown>;
      } | null;
      let directory = workspaceDirectoryOf(handle);
      if (!directory && handle && typeof handle.refresh === "function") {
        try {
          const refreshed = (await handle.refresh()) as
            | { workspaceDirectory?: string | null; directory?: string | null }
            | null;
          directory = refreshed?.workspaceDirectory ?? refreshed?.directory ?? null;
        } catch (error) {
          console.error("fingerprint: refresh probe workspace failed", error);
        }
      }
      if (!directory || normalizedDirectory(directory) !== target) continue;
      try {
        if (handle && typeof handle.archive === "function") {
          await handle.archive();
        } else {
          await paseo.workspaces.archive(workspaceId);
        }
      } catch (error) {
        console.error("fingerprint: archive probe workspace failed", error);
      }
    } catch (error) {
      console.error("fingerprint: inspect probe workspace failed", error);
    }
  }
}

export async function runPaseo(
  job: PaseoJob,
  ctx: ExecutorContext & { paseo: PaseoApi; sandboxDir: string },
): Promise<ExecutorResult> {
  const count = job.count ?? 3;
  let challenges: SdkChallenge[];
  try {
    challenges = ctx.sdk.generateChallenges(count);
  } catch (error) {
    return { samples: [], analysis: null, error: `生成挑战失败：${errorMessage(error)}` };
  }
  try {
    await mkdir(ctx.sandboxDir, { recursive: true });
  } catch (error) {
    return { samples: [], analysis: null, error: `创建沙箱目录失败：${errorMessage(error)}` };
  }
  const timeoutMs = (job.timeoutSec ?? 300) * 1000;
  const progress: SampleProgress[] = challenges.map((challenge, index) => ({
    index,
    state: "queued",
    count: 0,
    expected_count: challenge.expected_count,
    first_byte_ms: null,
    duration_ms: null,
    response_model: null,
    error: null,
    language: detectChallengeLanguage(challenge.prompt),
    prompt: challenge.prompt,
  }));
  for (const item of progress) ctx.onSample(item.index, { ...item });

  const records: (SampleRecord | null)[] = challenges.map(() => null);
  const fullTexts: string[] = challenges.map(() => "");
  const workspaceIds = new Set<string>();
  type PaseoAgentHandleLike = {
    workspaceId?: string | null;
    current?: () => unknown;
    waitForFinish: (timeoutMs?: number) => Promise<PaseoAgentRunResult>;
    archive: () => Promise<unknown>;
  };

  const runOne = async (index: number, challenge: SdkChallenge): Promise<void> => {
    const language: ChallengeLanguage = detectChallengeLanguage(challenge.prompt);
    const startedAt = Date.now();
    let handle: PaseoAgentHandleLike | null = null;
    let state: SampleState = "failed";
    let countNumber = 0;
    let responseModel: string | null = null;
    let error: string | null = null;
    let text = "";
    let parsed: number[] = [];

    const pushProgress = (patch: Partial<SampleProgress>) => {
      progress[index] = { ...progress[index], ...patch };
      ctx.onSample(index, { ...progress[index] });
    };

    if (ctx.signal.aborted) {
      pushProgress({ state: "cancelled", duration_ms: 0 });
      records[index] = {
        ...progress[index],
        raw_text: "",
        parsed: [],
      };
      return;
    }

    pushProgress({ state: "waiting" });
    try {
      const config: PaseoAgentConfig = {
        provider: `${job.provider}/${job.model}`,
        toolPolicy: {
          preapproved: [],
          unmatched: "deny",
          denyMessage: "本次检测禁用工具，请直接用文字回答。",
        },
      };
      if (job.thinkingOptionId) config.thinkingOptionId = job.thinkingOptionId;
      if (job.modeId) config.modeId = job.modeId;
      if (job.options !== undefined && job.options !== null) config.options = job.options;
      const createOptions: PaseoAgentCreateOptions = {
        config,
        cwd: ctx.sandboxDir,
        title: `Paseo Plus 指纹检测 ${index + 1}/${challenges.length}`,
        background: true,
        prompt: challenge.prompt,
        labels: { ...PROBE_LABELS },
      };
      handle = (await ctx.paseo.agents.create(createOptions)) as unknown as PaseoAgentHandleLike;
      const workspaceId =
        handle?.workspaceId ??
        ((handle?.current?.() as { workspaceId?: string } | null | undefined)?.workspaceId ?? null);
      if (workspaceId) workspaceIds.add(workspaceId);
      const outcome = await raceWithAbort(handle.waitForFinish(timeoutMs), ctx.signal);
      if (outcome.kind === "cancelled") {
        state = "cancelled";
      } else if (outcome.kind === "rejected") {
        state = "failed";
        error = `代理执行失败：${errorMessage(outcome.error)}`;
      } else {
        const result = outcome.result;
        responseModel = result.final?.runtimeInfo?.model ?? null;
        if (result.status === "idle") {
          text = result.lastMessage ?? "";
          parsed = safeParseNumbers(ctx.sdk, text);
          state = parsed.length > challenge.expected_count ? "truncated" : "complete";
          countNumber = Math.min(parsed.length, challenge.expected_count);
        } else {
          state = "failed";
          text = result.lastMessage ?? "";
          if (result.status === "timeout") {
            error = "等待代理回答超时";
          } else if (result.status === "permission") {
            error = result.error
              ? `代理请求了工具权限：${result.error}`
              : "代理请求了工具权限，检测已终止";
          } else {
            error = result.error ? `代理执行失败：${result.error}` : "代理执行失败";
          }
        }
      }
    } catch (caught) {
      if (ctx.signal.aborted) {
        state = "cancelled";
        error = null;
      } else {
        state = "failed";
        error = handle
          ? `等待代理回答失败：${errorMessage(caught)}`
          : `创建检测代理失败：${errorMessage(caught)}`;
      }
    } finally {
      if (handle) {
        try {
          await handle.archive();
        } catch (archiveError) {
          console.error("fingerprint: archive probe agent failed", archiveError);
        }
        const workspaceId =
          handle.workspaceId ??
          ((handle.current?.() as { workspaceId?: string } | null | undefined)?.workspaceId ??
            null);
        if (workspaceId) workspaceIds.add(workspaceId);
      }
    }
    const duration = Math.max(0, Date.now() - startedAt);
    fullTexts[index] = text;
    records[index] = {
      index,
      state,
      count: countNumber,
      expected_count: challenge.expected_count,
      first_byte_ms: null,
      duration_ms: duration,
      response_model: responseModel,
      error,
      language,
      prompt: challenge.prompt,
      raw_text: text.slice(0, RAW_TEXT_LIMIT),
      parsed,
    };
    pushProgress({
      state,
      count: countNumber,
      duration_ms: duration,
      response_model: responseModel,
      error,
    });
  };

  try {
    await Promise.all(challenges.map((challenge, index) => runOne(index, challenge)));
  } finally {
    await archiveWorkspaces(ctx.paseo, ctx.sandboxDir, workspaceIds);
  }

  const samples = records.map((record, index) => {
    if (record) return record;
    return {
      ...progress[index],
      state: "cancelled" as const,
      raw_text: "",
      parsed: [],
    };
  });
  const valid = samples.filter(
    (sample) => sample.state === "complete" || sample.state === "truncated",
  );
  if (valid.length === 0) {
    return { samples, analysis: null, error: "没有有效样本，本轮未评分" };
  }
  ctx.setPhase("scoring");
  let analysis: SdkAnalysis | null = null;
  let analysisError: string | null = null;
  try {
    analysis = ctx.detector.analyze(
      samples.map((sample, index) => ({
        text:
          sample.state === "complete" || sample.state === "truncated"
            ? fullTexts[index]
            : "",
        expected_count: sample.expected_count,
      })),
    );
  } catch (analyzeError) {
    analysisError = `评分失败：${errorMessage(analyzeError)}`;
  }
  return { samples, analysis, error: analysisError };
}

export async function sweepOrphans(paseo: PaseoApi): Promise<number> {
  let archived = 0;
  let cursor: string | null = null;
  for (;;) {
    const listOptions = {
      filter: {
        labels: { ...PROBE_LABELS },
        includeArchived: false,
        includeBackground: true,
        includeInternal: true,
      },
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    };
    const result = (await paseo.agents.list(listOptions as never)) as unknown as {
      entries?: unknown[];
      pageInfo?: { hasMore?: boolean; nextCursor?: string | null };
    };
    for (const rawEntry of result.entries ?? []) {
      const entry = rawEntry as { agent?: Record<string, unknown> } & Record<string, unknown>;
      const agent = (entry.agent ?? entry) as Record<string, unknown>;
      const labels = agent.labels as Record<string, string> | undefined;
      if (labels && labels["paseo-plus-fingerprint"] !== "1") continue;
      if (agent.archivedAt) continue;
      const id = typeof agent.id === "string" ? agent.id : null;
      if (!id) continue;
      try {
        await paseo.agents.ref(id).archive();
        archived += 1;
      } catch (error) {
        console.error("fingerprint: archive orphan probe agent failed", error);
      }
    }
    const pageInfo = result.pageInfo;
    if (pageInfo?.hasMore && pageInfo.nextCursor && pageInfo.nextCursor !== cursor) {
      cursor = pageInfo.nextCursor;
      continue;
    }
    break;
  }
  return archived;
}
