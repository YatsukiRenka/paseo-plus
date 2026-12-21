import type {
  Api,
  ApiChoice,
  SampleProgress,
  SampleRecord,
  StoredSecret,
} from "../shared/fingerprint-schema.ts";
import { RAW_TEXT_LIMIT } from "../shared/fingerprint-history.ts";
import { detectChallengeLanguage, inferApi, probeOrder } from "../shared/fingerprint-target.ts";
import { redactText } from "../shared/fingerprint-redact.ts";
import { cleanApiKey, resolvePresetKey } from "./fingerprint-secrets.ts";
import type {
  BuildRequestResult,
  DetectConfig,
  DetectResult,
  ExecutorContext,
  ExecutorResult,
  FingerprintSdk,
  SdkAnalysis,
} from "./fingerprint-sdk.ts";

export type { ExecutorContext, ExecutorResult };

export interface ExternalJob {
  baseUrl: string;
  model: string;
  api: ApiChoice;
  apiKey?: string;
  secret?: StoredSecret;
  detectedApi?: Api | null;
  effort?: string;
  stream?: boolean;
  count?: 1 | 3;
  timeoutSec?: number;
  presetId?: string;
  presetUpdatedAt?: string;
  persistDetectedApi?: (api: Api) => Promise<void> | void;
}

export interface ProbeAttempt {
  api: Api;
  status: number | null;
  error: string | null;
}

export interface ProbeResult {
  api: Api | null;
  attempts: ProbeAttempt[];
}

export interface ProbeBase {
  baseUrl: string;
  apiKey: string;
  model: string;
  effort: string;
}

export interface ProbeDeps {
  fetch: typeof fetch;
  buildRequest: (config: DetectConfig, prompt: string) => BuildRequestResult;
  signal: AbortSignal;
  timeoutMs?: number;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function releaseResponseBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel?.();
  } catch {
    // Response body cancellation is best-effort.
  }
}

export async function probeApi(
  base: ProbeBase,
  order: Api[],
  deps: ProbeDeps,
): Promise<ProbeResult> {
  const attempts: ProbeAttempt[] = [];
  for (const api of order) {
    if (deps.signal.aborted) break;
    const request = deps.buildRequest(
      {
        baseUrl: base.baseUrl,
        apiKey: base.apiKey,
        model: base.model,
        api,
        effort: base.effort,
        stream: false,
        count: 1,
        parallel: 1,
        timeout: 12,
      },
      "Reply with OK.",
    );
    if ("error" in request) {
      attempts.push({
        api,
        status: null,
        error: redactText(request.error, [base.apiKey]),
      });
      continue;
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    deps.signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 12_000);
    try {
      const response = await deps.fetch(request.url, {
        method: "POST",
        headers: request.headers,
        body: JSON.stringify(request.body),
        signal: controller.signal,
        redirect: "error",
      });
      await releaseResponseBody(response);
      if (response.ok) {
        attempts.push({ api, status: response.status, error: null });
        return { api, attempts };
      }
      attempts.push({
        api,
        status: response.status,
        error: redactText(`HTTP ${response.status}`, [base.apiKey]),
      });
    } catch (error) {
      if (deps.signal.aborted) {
        attempts.push({ api, status: null, error: "已取消" });
        break;
      }
      const message = controller.signal.aborted ? "请求超时" : errorMessage(error);
      attempts.push({
        api,
        status: null,
        error: redactText(message, [base.apiKey]),
      });
    } finally {
      clearTimeout(timer);
      deps.signal.removeEventListener("abort", onAbort);
    }
  }
  return { api: null, attempts };
}

function safeParseNumbers(sdk: FingerprintSdk, text: string): number[] {
  try {
    return sdk.parseNumbers(text);
  } catch {
    return [];
  }
}

function redactAnalysis(analysis: SdkAnalysis, secrets: readonly string[]): SdkAnalysis {
  return {
    ...analysis,
    prediction_name: redactText(analysis.prediction_name, secrets),
    family_prediction_name: redactText(analysis.family_prediction_name, secrets),
    evidence: {
      ...analysis.evidence,
      label: redactText(analysis.evidence.label, secrets),
      reason: redactText(analysis.evidence.reason, secrets),
    },
  };
}

function buildRecordSamples(
  result: DetectResult,
  sdk: FingerprintSdk,
  progress: Map<number, SampleProgress>,
  apiKey: string,
  count: number,
): SampleRecord[] {
  const sampleList = result.samples ?? [];
  const challenges = result.challenges ?? [];
  const total = Math.max(sampleList.length, challenges.length, progress.size, count);
  const samples: SampleRecord[] = [];
  for (let index = 0; index < total; index += 1) {
    const sample = sampleList[index];
    const challenge = challenges[index];
    const latest = progress.get(index);
    if (!sample && !challenge && !latest) continue;
    const prompt = challenge?.prompt ?? latest?.prompt ?? "";
    const fullText = sample?.raw_text ?? "";
    const parsed = sample ? safeParseNumbers(sdk, fullText) : [];
    const sampleError =
      sample?.error === null || sample?.error === undefined
        ? latest?.error ?? null
        : redactText(sample.error, [apiKey]);
    const rawModel = sample?.response_model ?? latest?.response_model ?? null;
    samples.push({
      index,
      state: sample?.state ?? latest?.state ?? "failed",
      count: sample?.count ?? latest?.count ?? 0,
      expected_count:
        sample?.expected_count ?? challenge?.expected_count ?? latest?.expected_count ?? 0,
      first_byte_ms: sample?.first_byte_ms ?? latest?.first_byte_ms ?? null,
      duration_ms: latest?.duration_ms ?? null,
      response_model: rawModel === null ? null : redactText(rawModel, [apiKey]),
      error: sampleError,
      language: detectChallengeLanguage(prompt),
      prompt: redactText(prompt, [apiKey]),
      raw_text: redactText(fullText, [apiKey]).slice(0, RAW_TEXT_LIMIT),
      parsed,
    });
  }
  return samples;
}

export async function runExternal(
  job: ExternalJob,
  ctx: ExecutorContext,
): Promise<ExecutorResult> {
  let apiKey = "";
  try {
    if (job.apiKey !== undefined) {
      apiKey = cleanApiKey(job.apiKey);
    } else if (job.secret) {
      apiKey = await resolvePresetKey(job.secret);
    } else {
      throw new Error("缺少 API Key");
    }
  } catch (error) {
    const message = redactText(errorMessage(error), job.apiKey ? [job.apiKey] : []);
    return { samples: [], analysis: null, error: message };
  }

  let resolvedApi: Api | undefined;
  let api: Api;
  if (job.api !== "auto") {
    api = job.api;
  } else {
    try {
      const detected = job.detectedApi ?? null;
      if (detected) {
        api = detected;
      } else {
        const inferred = inferApi(job.baseUrl, job.model);
        if (inferred) {
          api = inferred;
        } else {
          ctx.setPhase("probing");
          let probe: ProbeResult;
          try {
            probe = await probeApi(
              {
                baseUrl: job.baseUrl,
                apiKey,
                model: job.model,
                effort: job.effort ?? "",
              },
              probeOrder(job.baseUrl, job.model),
              {
                fetch: globalThis.fetch,
                buildRequest: (config, prompt) => ctx.sdk.buildRequest(config, prompt),
                signal: ctx.signal,
                timeoutMs: 12_000,
              },
            );
          } finally {
            ctx.setPhase("sampling");
          }
          if (!probe.api) {
            if (ctx.signal.aborted) {
              return { samples: [], analysis: null, error: "已取消", resolvedApi };
            }
            const attempts = probe.attempts.length
              ? probe.attempts
                  .map((attempt) => {
                    const detail =
                      attempt.status !== null
                        ? `HTTP ${attempt.status}`
                        : attempt.error ?? "失败";
                    return `${attempt.api}（${detail}）`;
                  })
                  .join("、")
              : "没有可尝试的协议";
            const message = redactText(`无法自动识别 API 协议：${attempts}`, [apiKey]);
            return { samples: [], analysis: null, error: message, resolvedApi };
          }
          api = probe.api;
        }
      }
      resolvedApi = api;
      if (job.persistDetectedApi && api !== (job.detectedApi ?? null)) {
        await job.persistDetectedApi(api);
      }
    } catch (error) {
      return {
        samples: [],
        analysis: null,
        error: redactText(errorMessage(error), [apiKey]),
        resolvedApi,
      };
    }
  }

  if (ctx.signal.aborted) {
    return { samples: [], analysis: null, error: "已取消", resolvedApi };
  }

  const count = job.count ?? 3;
  const timeoutSec = job.timeoutSec ?? 120;
  const progress = new Map<number, SampleProgress>();
  const started = new Map<number, number>();
  const config: DetectConfig = {
    baseUrl: job.baseUrl,
    apiKey,
    model: job.model,
    api,
    effort: job.effort ?? "",
    stream: job.stream ?? true,
    count,
    parallel: count,
    timeout: timeoutSec,
  };

  try {
    const result = await ctx.detector.detect(config, {
      signal: ctx.signal,
      onSample: (index, sample) => {
        try {
          const terminal =
            sample.state === "complete" ||
            sample.state === "truncated" ||
            sample.state === "failed" ||
            sample.state === "cancelled";
          if (!terminal && !started.has(index)) started.set(index, Date.now());
          const start = started.get(index);
          const rawModel = sample.response_model ?? null;
          const next: SampleProgress = {
            index,
            state: sample.state,
            count: sample.count,
            expected_count: sample.expected_count,
            first_byte_ms: sample.first_byte_ms ?? null,
            duration_ms:
              terminal ? (start !== undefined ? Math.max(0, Date.now() - start) : 0) : null,
            response_model: rawModel === null ? null : redactText(rawModel, [apiKey]),
            error:
              sample.error === null || sample.error === undefined
                ? null
                : redactText(sample.error, [apiKey]),
            language: "unknown",
            prompt: "",
          };
          progress.set(index, next);
          ctx.onSample(index, next);
        } catch {
          // lmfpd-sdk rethrows callback errors through queueMicrotask, which would crash the process.
        }
      },
    });
    const samples = buildRecordSamples(result, ctx.sdk, progress, apiKey, count);
    const error =
      result.error === null || result.error === undefined
        ? null
        : redactText(result.error, [apiKey]);
    return {
      samples,
      analysis: result.analysis ? redactAnalysis(result.analysis, [apiKey]) : null,
      error,
      resolvedApi,
    };
  } catch (error) {
    const message = redactText(errorMessage(error), [apiKey]);
    const fallback = buildRecordSamples(
      { challenges: [], samples: [], analysis: null, error: message },
      ctx.sdk,
      progress,
      apiKey,
      count,
    );
    return {
      samples: fallback,
      analysis: null,
      error: message,
      resolvedApi,
    };
  }
}
