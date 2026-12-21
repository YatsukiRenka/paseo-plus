import type {
  PluginNotificationSendInput,
  PluginNotificationSendResult,
} from "@getpaseo/plugin/server";
import type {
  AlertNotification,
  AnalysisSummary,
  Comparison,
  DetectionRecord,
  ResolvedRunOptions,
  RunView,
  SampleProgress,
  SampleRecord,
  TargetSnapshot,
  Verdict,
  VerdictCode,
} from "../shared/fingerprint-schema.ts";
import { RAW_TEXT_LIMIT, TOP_RESULTS, compareWithPrevious } from "../shared/fingerprint-history.ts";
import { redactText } from "../shared/fingerprint-redact.ts";
import { evaluateVerdict, isAlertVerdict, VERDICT_LABELS } from "../shared/fingerprint-verdict.ts";
import type { FingerprintSettings } from "../shared/settings.ts";
import type { BankManager } from "./fingerprint-bank.ts";
import type { ExternalJob } from "./fingerprint-external.ts";
import type { PaseoJob } from "./fingerprint-paseo.ts";
import type {
  DetectorLike,
  ExecutorContext,
  ExecutorResult,
  FingerprintSdk,
  SdkAnalysis,
} from "./fingerprint-sdk.ts";
import { loadSdk } from "./fingerprint-sdk.ts";
import type { FingerprintStore } from "./fingerprint-store.ts";

export interface ResolvedJob {
  trigger: "manual" | "scheduled";
  target: TargetSnapshot;
  candidates: string[];
  options: ResolvedRunOptions;
  paseo?: PaseoJob;
  external?: ExternalJob;
}

export interface RunnerDeps {
  store: FingerprintStore;
  bank: BankManager;
  readSettings(): Promise<FingerprintSettings>;
  executors: {
    paseo(job: PaseoJob, ctx: ExecutorContext): Promise<ExecutorResult>;
    external(job: ExternalJob, ctx: ExecutorContext): Promise<ExecutorResult>;
  };
  notify(
    input: PluginNotificationSendInput,
  ): Promise<PluginNotificationSendResult>;
  now(): Date;
  newId(): string;
  sdk?: () => Promise<FingerprintSdk>;
}

interface QueueEntry {
  view: RunView;
  job: ResolvedJob;
}

interface ActiveEntry extends QueueEntry {
  controller: AbortController;
  finished: Promise<void>;
  resolveFinished: () => void;
  committing: boolean;
}

const QUEUE_LIMIT = 10;
const THROTTLE_MS = 200;
const CLOSE_WAIT_MS = 10_000;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function cloneRun(view: RunView): RunView {
  return structuredClone(view);
}

function toProgress(record: SampleRecord): SampleProgress {
  return {
    index: record.index,
    state: record.state,
    count: record.count,
    expected_count: record.expected_count,
    first_byte_ms: record.first_byte_ms,
    duration_ms: record.duration_ms,
    response_model: record.response_model,
    error: record.error,
    language: record.language,
    prompt: record.prompt,
  };
}

function summarizeAnalysis(analysis: SdkAnalysis): AnalysisSummary {
  return {
    decision: analysis.decision,
    prediction: analysis.prediction,
    prediction_name: analysis.prediction_name,
    family_prediction: analysis.family_prediction,
    family_prediction_name: analysis.family_prediction_name,
    probability: analysis.probability,
    probability_status: analysis.probability_status,
    used_outputs: analysis.used_outputs,
    diagnostics: analysis.diagnostics.map((diagnostic) => ({
      index: diagnostic.index,
      parsed_numbers: diagnostic.parsed_numbers,
      minimum_numbers: diagnostic.minimum_numbers,
      accepted: diagnostic.accepted,
      raw_out_of_range_count: diagnostic.raw_out_of_range_count,
    })),
    sequence: analysis.sequence
      ? {
          autocorrelation: analysis.sequence.autocorrelation,
          small_step_share: analysis.sequence.small_step_share,
          model_like: analysis.sequence.model_like,
        }
      : null,
    evidence: {
      label: analysis.evidence.label,
      reason: analysis.evidence.reason,
      method: analysis.evidence.method,
    },
    top: analysis.results.slice(0, TOP_RESULTS).map((result) => ({
      model: result.model,
      display_name: result.display_name,
      family: result.family,
      family_name: result.family_name,
      score: result.score,
      probability: result.probability ?? null,
    })),
  };
}

function formatPercent(probability: number | null): string {
  return probability === null ? "—" : `${(probability * 100).toFixed(1)}%`;
}

function redactAnalysisSummary(
  summary: AnalysisSummary,
  secrets: readonly string[],
): AnalysisSummary {
  return {
    ...summary,
    prediction_name: redactText(summary.prediction_name, secrets),
    family_prediction_name: redactText(summary.family_prediction_name, secrets),
    evidence: {
      ...summary.evidence,
      label: redactText(summary.evidence.label, secrets),
      reason: redactText(summary.evidence.reason, secrets),
    },
  };
}

function redactLine(value: string | null, secrets: readonly string[]): string | null {
  return value === null ? null : redactText(value, secrets);
}

function redactRecord(record: DetectionRecord, secrets: readonly string[]): DetectionRecord {
  if (secrets.length === 0) return record;
  return {
    ...record,
    target: {
      ...record.target,
      label: redactText(record.target.label, []),
      claimedModel: redactText(record.target.claimedModel, []),
    },
    error: redactLine(record.error, secrets),
    samples: record.samples.map((sample) => ({
      ...sample,
      raw_text: redactText(sample.raw_text, secrets).slice(0, RAW_TEXT_LIMIT),
      response_model: redactLine(sample.response_model, secrets),
      error: redactLine(sample.error, secrets),
      prompt: redactText(sample.prompt, secrets),
    })),
    analysis: record.analysis ? redactAnalysisSummary(record.analysis, secrets) : null,
    verdict: record.verdict
      ? {
          ...record.verdict,
          responseModels: record.verdict.responseModels.map((model) => redactText(model, secrets)),
        }
      : null,
    comparison: record.comparison,
  };
}

function alertBody(target: TargetSnapshot, verdict: Verdict, summary: AnalysisSummary | null): string {
  const topName = verdict.top?.display_name ?? VERDICT_LABELS[verdict.code];
  const probability = summary?.probability ?? verdict.top?.probability ?? null;
  return `${target.label}：声明 ${verdict.claimed}，检测为 ${topName}（${formatPercent(probability)}）`;
}

export class RunQueue {
  private readonly deps: RunnerDeps;
  private active: ActiveEntry | null = null;
  private queued: QueueEntry[] = [];
  private lastFinished: RunView | null = null;
  private readonly listeners = new Set<() => void>();
  private throttleTimer: ReturnType<typeof setTimeout> | null = null;
  private throttledPending = false;
  private lastNotifyAt = 0;
  private closed = false;
  private closing: Promise<void> | null = null;

  constructor(deps: RunnerDeps) {
    this.deps = deps;
  }

  enqueue(job: ResolvedJob): RunView {
    if (this.closed) throw new Error("插件正在关闭，无法开始检测");
    if (this.queued.length >= QUEUE_LIMIT) throw new Error("队列已满");
    const queuedAt = this.deps.now().toISOString();
    const options: ResolvedRunOptions = {
      count: job.options.count,
      effort: job.options.effort ?? "",
      stream: job.options.stream ?? true,
      timeoutSec: job.options.timeoutSec ?? (job.paseo ? 300 : 120),
    };
    const normalizedJob: ResolvedJob = { ...job, options };
    const view: RunView = {
      runId: this.deps.newId(),
      trigger: job.trigger,
      target: structuredClone(job.target),
      options,
      state: "queued",
      phase: null,
      queuedAt,
      startedAt: null,
      finishedAt: null,
      samples: [],
      recordId: null,
      verdict: null,
      error: null,
    };
    this.queued.push({ view, job: normalizedJob });
    this.notify(true);
    queueMicrotask(() => {
      this.pump();
    });
    return cloneRun(view);
  }

  cancel(runId: string): boolean {
    const index = this.queued.findIndex((entry) => entry.view.runId === runId);
    if (index >= 0) {
      const [entry] = this.queued.splice(index, 1);
      entry.view.state = "cancelled";
      entry.view.phase = null;
      entry.view.finishedAt = this.deps.now().toISOString();
      this.lastFinished = cloneRun(entry.view);
      this.notify(true);
      return true;
    }
    if (this.active && this.active.view.runId === runId) {
      if (this.active.committing) return false;
      this.active.controller.abort();
      return true;
    }
    return false;
  }

  snapshot(): Pick<import("../shared/fingerprint-schema.ts").StatusEvent, "active" | "queued" | "lastFinished"> {
    return {
      active: this.active ? cloneRun(this.active.view) : null,
      queued: this.queued.map((entry) => cloneRun(entry.view)),
      lastFinished: this.lastFinished ? cloneRun(this.lastFinished) : null,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closed = true;
    if (this.throttleTimer) {
      clearTimeout(this.throttleTimer);
      this.throttleTimer = null;
      this.throttledPending = false;
    }
    const finishedAt = this.deps.now().toISOString();
    for (const entry of this.queued) {
      entry.view.state = "cancelled";
      entry.view.phase = null;
      entry.view.finishedAt = finishedAt;
    }
    this.queued = [];
    if (this.active) this.active.controller.abort();
    const active = this.active;
    this.closing = (async () => {
      if (active) {
        await new Promise<void>((resolve) => {
          let done = false;
          const timer = setTimeout(() => {
            if (done) return;
            done = true;
            resolve();
          }, CLOSE_WAIT_MS);
          active.finished.then(() => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve();
          });
        });
      }
      this.listeners.clear();
    })();
    return this.closing;
  }

  private pump(): void {
    if (this.closed || this.active) return;
    const next = this.queued.shift();
    if (!next) return;
    const controller = new AbortController();
    let resolveFinished = () => {};
    const finished = new Promise<void>((resolve) => {
      resolveFinished = resolve;
    });
    const active: ActiveEntry = {
      view: next.view,
      job: next.job,
      controller,
      finished,
      resolveFinished,
      committing: false,
    };
    this.active = active;
    next.view.state = "running";
    next.view.startedAt = this.deps.now().toISOString();
    next.view.phase = "resolving";
    this.notify(true);
    void this.runActive(active);
  }

  private async runActive(active: ActiveEntry): Promise<void> {
    let final = active.view;
    try {
      final = await this.executeRun(active);
    } catch (error) {
      const secrets = active.job.external?.apiKey ? [active.job.external.apiKey] : [];
      const message = redactText(errorMessage(error), secrets);
      if (active.controller.signal.aborted && !active.committing) {
        active.view.state = "cancelled";
        active.view.phase = null;
        active.view.error = null;
        active.view.verdict = null;
        active.view.recordId = null;
        active.view.finishedAt = this.deps.now().toISOString();
      } else {
        active.view.state = "failed";
        active.view.phase = null;
        active.view.error = message;
        active.view.finishedAt = this.deps.now().toISOString();
        console.error("fingerprint: run failed unexpectedly", message);
      }
      final = active.view;
    }
    if (this.active === active) this.active = null;
    this.lastFinished = cloneRun(final);
    this.notify(true);
    active.resolveFinished();
    if (!this.closed) this.pump();
  }

  private async resolveSdk(): Promise<FingerprintSdk> {
    if (this.deps.sdk) return await this.deps.sdk();
    const bank = this.deps.bank as BankManager & {
      getSdk?: () => Promise<FingerprintSdk>;
    };
    if (typeof bank.getSdk === "function") return await bank.getSdk();
    return await loadSdk();
  }

  private async executeRun(active: ActiveEntry): Promise<RunView> {
    const { job, view, controller } = active;
    const signal = controller.signal;
    const startedAt = view.startedAt ?? this.deps.now().toISOString();
    let settings: FingerprintSettings | null = null;
    let detector: DetectorLike | null = null;
    let result: ExecutorResult | null = null;
    let executionError: string | null = null;
    const markCancelled = (): RunView => {
      view.phase = null;
      view.state = "cancelled";
      view.error = null;
      view.verdict = null;
      view.recordId = null;
      view.finishedAt = this.deps.now().toISOString();
      if (result) view.samples = result.samples.map(toProgress);
      return view;
    };

    try {
      settings = await this.deps.readSettings();
      view.phase = "bank";
      this.notify(false);
      detector = await this.deps.bank.get(settings);
      const sdk = await this.resolveSdk();
      const context: ExecutorContext = {
        detector,
        sdk,
        signal,
        onSample: (index, sample) => {
          const samples = view.samples.slice();
          while (samples.length <= index) {
            samples.push({
              index: samples.length,
              state: "queued",
              count: 0,
              expected_count: sample.expected_count,
              first_byte_ms: null,
              duration_ms: null,
              response_model: null,
              error: null,
              language: "unknown",
              prompt: "",
            });
          }
          samples[index] = { ...sample };
          view.samples = samples;
          this.notify(false);
        },
        setPhase: (phase) => {
          view.phase = phase;
          this.notify(false);
        },
      };
      view.phase = "sampling";
      this.notify(false);
      if (job.paseo) {
        result = await this.deps.executors.paseo(job.paseo, context);
      } else if (job.external) {
        result = await this.deps.executors.external({ ...job.external }, context);
      } else {
        throw new Error("目标缺少执行参数");
      }
    } catch (error) {
      const secrets = job.external?.apiKey ? [job.external.apiKey] : [];
      executionError = redactText(errorMessage(error), secrets);
    }

    if (signal.aborted) {
      return markCancelled();
    }

    if (result && job.external?.presetId && result.resolvedApi && !job.external.persistDetectedApi) {
      await this.deps.store.presets.setDetectedApi(
        job.external.presetId,
        result.resolvedApi,
        job.external.presetUpdatedAt,
      );
    }

    const finishedAt = this.deps.now().toISOString();
    const error = executionError ?? result?.error ?? null;
    const status: DetectionRecord["status"] = error ? "failed" : "completed";
    const samples: SampleRecord[] = result
      ? result.samples.map((sample) => ({
          ...sample,
          raw_text: sample.raw_text.slice(0, RAW_TEXT_LIMIT),
          parsed: [...sample.parsed],
        }))
      : view.samples.map((progress) => ({
          ...progress,
          raw_text: "",
          parsed: [],
        }));
    const analysisSummary = result?.analysis ? summarizeAnalysis(result.analysis) : null;
    const responseModels = [
      ...new Set(
        samples
          .map((sample) => sample.response_model)
          .filter((model): model is string => typeof model === "string" && model.length > 0),
      ),
    ];
    const verdict = result?.analysis
      ? evaluateVerdict({
          candidates: job.candidates,
          analysis: result.analysis,
          responseModels,
        })
      : null;
    const historyFile = await this.deps.store.history.list();
    const comparison: Comparison | null = compareWithPrevious(
      { target: job.target, verdict, analysis: analysisSummary },
      historyFile.records,
    );
    const recordId = this.deps.newId();
    const alert: { raised: boolean; notification: AlertNotification | null } = {
      raised: false,
      notification: null,
    };
    const recordSecrets = job.external?.apiKey ? [job.external.apiKey] : [];
    const record: DetectionRecord = redactRecord(
      {
        id: recordId,
        version: 1,
        trigger: job.trigger,
        createdAt: startedAt,
        finishedAt,
        target: structuredClone(job.target),
        options: { ...job.options },
        status,
        error,
        bankBuiltAt: detector?.builtAt ?? null,
        samples,
        analysis: analysisSummary,
        verdict,
        comparison,
        alert,
      },
      recordSecrets,
    );

    // Commit phase: after this synchronous hand-off cancel() returns false, so a
    // run that accepted cancellation can never persist history or raise alerts.
    if (signal.aborted) {
      return markCancelled();
    }
    active.committing = true;

    if (
      job.trigger === "scheduled" &&
      verdict &&
      settings &&
      isAlertVerdict(verdict.code, settings.alertVerdicts)
    ) {
      record.alert.raised = true;
      await this.deps.store.state.recordAlert(record.finishedAt);
      if (settings.alertsMuted) {
        record.alert.notification = "muted";
      } else {
        try {
          const notification = await this.deps.notify({
            title: `模型指纹异常：${job.target.label}`,
            body: alertBody(job.target, verdict, analysisSummary),
            key: `fingerprint:${job.target.key}:${verdict.code}`,
            open: { type: "screen", screenId: "fingerprint" },
            data: { recordId: record.id },
          });
          record.alert.notification = notification.status;
        } catch (notifyError) {
          record.alert.notification = "failed";
          console.error("fingerprint: send alert notification failed", notifyError);
        }
      }
    }

    await this.deps.store.history.insert(record);

    view.phase = null;
    view.state = status === "failed" ? "failed" : "completed";
    view.error = error;
    view.recordId = record.id;
    view.verdict = verdict?.code ?? null;
    view.finishedAt = finishedAt;
    view.samples = record.samples.map(toProgress);
    return view;
  }

  private notify(immediate: boolean): void {
    if (immediate) {
      if (this.throttleTimer) {
        clearTimeout(this.throttleTimer);
        this.throttleTimer = null;
      }
      this.throttledPending = false;
      this.flush();
      return;
    }
    const elapsed = Date.now() - this.lastNotifyAt;
    if (elapsed >= THROTTLE_MS) {
      this.flush();
      return;
    }
    this.throttledPending = true;
    this.scheduleThrottled();
  }

  private scheduleThrottled(): void {
    if (this.throttleTimer !== null) return;
    const delay = Math.max(0, THROTTLE_MS - (Date.now() - this.lastNotifyAt));
    this.throttleTimer = setTimeout(() => {
      this.throttleTimer = null;
      if (!this.throttledPending) return;
      if (Date.now() - this.lastNotifyAt < THROTTLE_MS) {
        this.scheduleThrottled();
        return;
      }
      this.throttledPending = false;
      this.flush();
    }, delay);
  }

  private flush(): void {
    this.lastNotifyAt = Date.now();
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("fingerprint: status push failed", error);
      }
    }
  }
}
