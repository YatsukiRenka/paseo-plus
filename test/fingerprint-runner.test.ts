import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import type {
  PluginNotificationSendInput,
  PluginNotificationSendResult,
} from "@getpaseo/plugin/server";
import type { BankManager } from "../server/fingerprint-bank.ts";
import type { ExternalJob } from "../server/fingerprint-external.ts";
import { RunQueue, type ResolvedJob, type RunnerDeps } from "../server/fingerprint-runner.ts";
import type {
  DetectorLike,
  ExecutorContext,
  ExecutorResult,
  FingerprintSdk,
  SdkAnalysis,
  SdkAnalysisResult,
} from "../server/fingerprint-sdk.ts";
import { FingerprintStore } from "../server/fingerprint-store.ts";
import {
  DetectionRecordSchema,
  type SampleProgress,
  type SampleRecord,
  type TargetSnapshot,
} from "../shared/fingerprint-schema.ts";
import { REDACTED } from "../shared/fingerprint-redact.ts";
import { fingerprintSettings, type FingerprintSettings } from "../shared/settings.ts";

const modelEntry = (model: string, family: string, score = 0.9, probability = 0.9): SdkAnalysisResult => ({
  model,
  display_name: model.toUpperCase(),
  family,
  family_name: `Family ${family}`,
  score,
  probability,
});

function makeAnalysis(overrides: Partial<SdkAnalysis> = {}): SdkAnalysis {
  return {
    decision: "scored",
    prediction: "model-a",
    prediction_name: "MODEL-A",
    family_prediction: "fam-a",
    family_prediction_name: "Family fam-a",
    results: [modelEntry("model-a", "fam-a")],
    ranking_score: 0.9,
    probability: 0.9,
    probability_status: "reference_calibrated",
    probability_scope: "bank",
    calibration: null,
    used_outputs: 3,
    diagnostics: [],
    sequence: null,
    method: "test",
    model_version: { base_sha256: "abc" },
    evidence: { insufficient: false, label: "ok", reason: "ok", threshold: null, method: "test" },
    ...overrides,
  };
}

function crossFamilyAnalysis(): SdkAnalysis {
  return makeAnalysis({
    prediction: "model-x",
    prediction_name: "Model X",
    family_prediction: "fam-b",
    family_prediction_name: "Family B",
    results: [modelEntry("model-x", "fam-b", 0.95, 0.9), modelEntry("model-a", "fam-a", 0.2, 0.01)],
  });
}

function sampleRecord(overrides: Partial<SampleRecord> = {}): SampleRecord {
  return {
    index: 0,
    state: "complete",
    count: 2,
    expected_count: 2,
    first_byte_ms: 10,
    duration_ms: 50,
    response_model: "model-a",
    error: null,
    language: "en",
    prompt: "Write numbers",
    raw_text: "1, 2",
    parsed: [1, 2],
    ...overrides,
  };
}

function progress(overrides: Partial<SampleProgress> = {}): SampleProgress {
  return {
    index: 0,
    state: "complete",
    count: 2,
    expected_count: 2,
    first_byte_ms: 10,
    duration_ms: 50,
    response_model: "model-a",
    error: null,
    language: "en",
    prompt: "Write numbers",
    ...overrides,
  };
}

function executorResult(overrides: Partial<ExecutorResult> = {}): ExecutorResult {
  return {
    samples: [sampleRecord()],
    analysis: makeAnalysis(),
    error: null,
    ...overrides,
  };
}

const fakeSdk: FingerprintSdk = {
  async loadDetector() {
    throw new Error("not used");
  },
  generateChallenges: () => [],
  parseNumbers: (text) => (text.match(/\d+/g) ?? []).map(Number),
  buildRequest: () => ({ error: "not used" }),
  DEFAULT_DATA_URLS: [],
};

async function fixture(prefix = "runner-") {
  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  return await mkdtemp(join(base, prefix));
}

const defaultTarget: TargetSnapshot = {
  key: "external:https://api.test/v1|model-a",
  kind: "external",
  label: "Target",
  provider: null,
  model: "model-a",
  claimedModel: "model-a",
  endpoint: "https://api.test/v1",
  api: "responses",
};

function makeJob(overrides: Partial<ResolvedJob> = {}): ResolvedJob {
  const { target, external, ...rest } = overrides;
  return {
    trigger: "manual",
    candidates: ["model-a"],
    options: { count: 3, effort: "", stream: true, timeoutSec: 120 },
    ...rest,
    target: { ...defaultTarget, ...(target ?? {}) },
    external: {
      baseUrl: "https://api.test/v1",
      model: "model-a",
      api: "responses",
      apiKey: "sk-test-key-1234567890",
      detectedApi: null,
      effort: "",
      stream: true,
      count: 3,
      timeoutSec: 120,
      ...(external ?? {}),
    },
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
  }
}

type ControlledCall = {
  job: ExternalJob;
  context: ExecutorContext;
  resolve: (result: ExecutorResult) => void;
  reject: (error: unknown) => void;
};

async function createHarness(options: {
  settings?: Partial<FingerprintSettings>;
  external?: RunnerDeps["executors"]["external"];
  paseo?: RunnerDeps["executors"]["paseo"];
  notify?: RunnerDeps["notify"];
  bankGet?: () => Promise<DetectorLike>;
  now?: () => Date;
  newId?: () => string;
} = {}) {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  let settings: FingerprintSettings = { ...fingerprintSettings.schema.parse({}), ...(options.settings ?? {}) };
  const detector = {
    builtAt: "2026-12-01T00:00:00.000Z",
    analyze: () => {
      throw new Error("not used");
    },
    detect: async () => {
      throw new Error("not used");
    },
  } as unknown as DetectorLike;
  const bank = {
    get: options.bankGet ?? (async () => detector),
    getSdk: async () => fakeSdk,
  } as unknown as BankManager;
  const notifyCalls: PluginNotificationSendInput[] = [];
  const notify: RunnerDeps["notify"] =
    options.notify ??
    (async (input) => {
      notifyCalls.push(input);
      return { status: "sent", notificationId: "n1" } as PluginNotificationSendResult;
    });
  let idCounter = 0;
  const queue = new RunQueue({
    store,
    bank,
    readSettings: async () => settings,
    executors: {
      paseo:
        options.paseo ??
        (async () => {
          throw new Error("paseo executor not configured");
        }),
      external:
        options.external ??
        (async () => {
          throw new Error("external executor not configured");
        }),
    },
    notify,
    now: options.now ?? (() => new Date()),
    newId: options.newId ?? (() => `id-${++idCounter}`),
    sdk: async () => fakeSdk,
  });
  return {
    dir,
    store,
    queue,
    detector,
    notifyCalls,
    setSettings(partial: Partial<FingerprintSettings>) {
      settings = { ...settings, ...partial };
    },
  };
}

function controlledExecutor(calls: ControlledCall[]): RunnerDeps["executors"]["external"] {
  return async (job, context) =>
    await new Promise<ExecutorResult>((resolvePromise, rejectPromise) => {
      calls.push({
        job,
        context,
        resolve: resolvePromise,
        reject: rejectPromise,
      });
    });
}

test("队列按 FIFO 运行，同一时刻只有一个活动运行，完成后写历史", async () => {
  const calls: ControlledCall[] = [];
  const harness = await createHarness({ external: controlledExecutor(calls) });
  const jobs = [1, 2, 3].map((index) =>
    makeJob({
      target: { key: `external:https://api.test/v1|model-${index}`, label: `Job ${index}` },
      candidates: ["model-a"],
    }),
  );
  const views = jobs.map((job) => harness.queue.enqueue(job));
  assert.deepEqual(views.map((view) => view.state), ["queued", "queued", "queued"]);
  assert.equal(new Set(views.map((view) => view.runId)).size, 3);

  await waitFor(() => calls.length === 1);
  let snapshot = harness.queue.snapshot();
  assert.equal(snapshot.active?.runId, views[0].runId);
  assert.equal(snapshot.active?.state, "running");
  assert.deepEqual(snapshot.queued.map((run) => run.runId), [views[1].runId, views[2].runId]);

  calls[0].resolve(executorResult());
  await waitFor(() => calls.length === 2);
  snapshot = harness.queue.snapshot();
  assert.equal(snapshot.active?.runId, views[1].runId);
  assert.equal(snapshot.lastFinished?.runId, views[0].runId);
  assert.equal(snapshot.lastFinished?.state, "completed");
  assert.equal(snapshot.lastFinished?.verdict, "match");
  assert.ok(snapshot.lastFinished?.recordId);

  calls[1].resolve(executorResult());
  await waitFor(() => calls.length === 3);
  calls[2].resolve(executorResult());
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === views[2].runId);
  snapshot = harness.queue.snapshot();
  assert.equal(snapshot.active, null);
  assert.deepEqual(snapshot.queued, []);
  assert.equal(snapshot.lastFinished?.state, "completed");

  const history = await harness.store.history.list();
  assert.equal(history.records.length, 3);
  assert.equal(history.records[0].target.label, "Job 3");
  assert.equal(calls.length, 3);
  await harness.queue.close();
  await harness.store.close();
});

test("排队满 10 个时拒绝并提示队列已满；close 中止活动运行", async () => {
  let startedSignal: AbortSignal | null = null;
  const harness = await createHarness({
    external: async (_job, context) => {
      startedSignal = context.signal;
      return await new Promise<ExecutorResult>((resolvePromise) => {
        const finish = () => resolvePromise({ samples: [], analysis: null, error: "aborted" });
        if (context.signal.aborted) finish();
        else context.signal.addEventListener("abort", finish, { once: true });
      });
    },
  });
  harness.queue.enqueue(makeJob());
  await waitFor(() => startedSignal !== null);
  for (let index = 0; index < 10; index += 1) {
    harness.queue.enqueue(makeJob({ target: { label: `Queued ${index}` } }));
  }
  assert.throws(() => harness.queue.enqueue(makeJob({ target: { label: "Overflow" } })), /队列已满/);
  assert.equal(harness.queue.snapshot().queued.length, 10);

  const closePromise = harness.queue.close();
  assert.equal(startedSignal!.aborted, true);
  await closePromise;
  assert.throws(() => harness.queue.enqueue(makeJob()), /关闭/);
  const history = await harness.store.history.list();
  assert.equal(history.records.length, 0);
  assert.equal(harness.queue.snapshot().lastFinished?.state, "cancelled");
  await harness.store.close();
});

test("取消排队运行立即变为 cancelled，取消活动运行中止信号且不写历史", async () => {
  const calls: ControlledCall[] = [];
  const harness = await createHarness({ external: controlledExecutor(calls) });
  const runningView = harness.queue.enqueue(makeJob());
  const queuedView = harness.queue.enqueue(makeJob());
  await waitFor(() => calls.length === 1);
  assert.equal(harness.queue.cancel("missing-id"), false);

  assert.equal(harness.queue.cancel(queuedView.runId), true);
  let snapshot = harness.queue.snapshot();
  assert.deepEqual(snapshot.queued, []);
  assert.equal(snapshot.lastFinished?.runId, queuedView.runId);
  assert.equal(snapshot.lastFinished?.state, "cancelled");
  assert.equal(harness.queue.cancel(queuedView.runId), false);

  assert.equal(harness.queue.cancel(runningView.runId), true);
  assert.equal(calls[0].context.signal.aborted, true);
  calls[0].resolve(executorResult());
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === runningView.runId);
  snapshot = harness.queue.snapshot();
  assert.equal(snapshot.active, null);
  assert.equal(snapshot.lastFinished?.state, "cancelled");
  assert.equal(snapshot.lastFinished?.recordId, null);
  assert.equal(snapshot.lastFinished?.verdict, null);
  const history = await harness.store.history.list();
  assert.equal(history.records.length, 0);
  await harness.queue.close();
  await harness.store.close();
});

test("历史插入时截断样本原文与 Top-10，第二次运行生成比对，并持久化 detectedApi", async () => {
  let runIndex = 0;
  const harness = await createHarness({
    external: async () => {
      runIndex += 1;
      const analysis =
        runIndex === 1
          ? makeAnalysis({
              results: Array.from({ length: 15 }, (_, index) =>
                index === 0
                  ? modelEntry("model-a", "fam-a", 0.9, 0.9)
                  : modelEntry(`other-${index}`, "fam-x", 0.1, 0.01),
              ),
            })
          : crossFamilyAnalysis();
      const longText = `1, 2, 3 ${"x".repeat(13_000)}`;
      return {
        samples: [sampleRecord({ raw_text: longText, parsed: [1, 2, 3], response_model: "model-a" })],
        analysis,
        error: null,
        resolvedApi: "responses",
      };
    },
  });
  await harness.store.presets.upsert(
    {
      id: "p1",
      name: "Preset 1",
      baseUrl: "https://api.test/v1",
      model: "model-a",
      api: "auto",
    },
    { kind: "env", name: "KEY" },
  );
  const job = makeJob({
    target: { kind: "preset", key: "preset:p1", label: "Preset 1", endpoint: "https://api.test/v1" },
    external: { baseUrl: "https://api.test/v1", model: "model-a", api: "auto", presetId: "p1" },
  });
  const first = harness.queue.enqueue(job);
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === first.runId);
  let finished = harness.queue.snapshot().lastFinished!;
  assert.equal(finished.state, "completed");
  assert.equal(finished.verdict, "match");
  const firstRecord = await harness.store.history.get(finished.recordId!);
  assert.ok(firstRecord);
  assert.equal(firstRecord.samples[0].raw_text.length, 12_000);
  assert.equal(firstRecord.analysis?.top.length, 10);
  assert.equal(firstRecord.comparison, null);
  assert.equal((await harness.store.presets.get("p1"))?.detectedApi, "responses");

  const second = harness.queue.enqueue(job);
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === second.runId);
  finished = harness.queue.snapshot().lastFinished!;
  assert.equal(finished.verdict, "cross_family_substitution");
  const secondRecord = await harness.store.history.get(finished.recordId!);
  assert.equal(secondRecord?.comparison?.previousId, firstRecord.id);
  assert.equal(secondRecord?.comparison?.verdictChanged, true);
  assert.equal(secondRecord?.comparison?.predictionChanged, true);
  assert.equal(secondRecord?.comparison?.previousVerdict, "match");
  assert.equal(secondRecord?.comparison?.previousPrediction, "model-a");
  assert.equal(harness.notifyCalls.length, 0);
  assert.equal((await harness.store.state.get()).unread, 0);
  await harness.queue.close();
  await harness.store.close();
});

test("告警矩阵：定时 × 静音/非静音 × 四种通知状态，以及异常与手动跳过", async () => {
  let nextStatus: "sent" | "suppressed" | "deduplicated" | "rate_limited" = "sent";
  let notifyThrows = false;
  const notifyCalls: PluginNotificationSendInput[] = [];
  const harness = await createHarness({
    external: async () => executorResult({ analysis: crossFamilyAnalysis() }),
    notify: async (input) => {
      notifyCalls.push(input);
      if (notifyThrows) throw new Error("notify boom");
      return { status: nextStatus, notificationId: "n1" } as PluginNotificationSendResult;
    },
  });
  const originalError = console.error;
  console.error = () => {};
  try {
    let runCounter = 0;
    const runScheduled = async (trigger: "manual" | "scheduled" = "scheduled") => {
      const view = harness.queue.enqueue(
        makeJob({
          trigger,
          target: { key: `external:https://api.test/v1|alarm-${++runCounter}`, label: "Target A" },
          candidates: ["model-a"],
        }),
      );
      await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
      const finished = harness.queue.snapshot().lastFinished!;
      const record = await harness.store.history.get(finished.recordId!);
      return { finished, record };
    };

    for (const status of ["sent", "suppressed", "deduplicated", "rate_limited"] as const) {
      nextStatus = status;
      notifyCalls.length = 0;
      const unreadBefore = (await harness.store.state.get()).unread;
      const { finished, record } = await runScheduled("scheduled");
      assert.equal(notifyCalls.length, 1, status);
      const input = notifyCalls[0];
      assert.equal(input.title, "模型指纹异常：Target A");
      assert.ok(input.body.includes("声明 model-a"));
      assert.ok(input.body.includes("MODEL-X"));
      assert.ok(input.body.includes("90.0%"));
      assert.equal(input.key, `fingerprint:${finished.target.key}:cross_family_substitution`);
      assert.deepEqual(input.open, { type: "screen", screenId: "fingerprint" });
      assert.deepEqual(input.data, { recordId: record!.id });
      assert.equal((await harness.store.state.get()).unread, unreadBefore + 1);
      assert.deepEqual(record?.alert, { raised: true, notification: status });
    }

    harness.setSettings({ alertsMuted: true });
    notifyCalls.length = 0;
    let unreadBefore = (await harness.store.state.get()).unread;
    let run = await runScheduled("scheduled");
    assert.equal(notifyCalls.length, 0);
    assert.equal((await harness.store.state.get()).unread, unreadBefore + 1);
    assert.deepEqual(run.record?.alert, { raised: true, notification: "muted" });

    harness.setSettings({ alertsMuted: false });
    notifyThrows = true;
    run = await runScheduled("scheduled");
    assert.equal(run.finished.state, "completed");
    assert.deepEqual(run.record?.alert, { raised: true, notification: "failed" });
    notifyThrows = false;

    notifyCalls.length = 0;
    unreadBefore = (await harness.store.state.get()).unread;
    run = await runScheduled("manual");
    assert.equal(notifyCalls.length, 0);
    assert.equal((await harness.store.state.get()).unread, unreadBefore);
    assert.deepEqual(run.record?.alert, { raised: false, notification: null });

    harness.setSettings({ alertVerdicts: ["not_model"] });
    notifyCalls.length = 0;
    unreadBefore = (await harness.store.state.get()).unread;
    run = await runScheduled("scheduled");
    assert.equal(notifyCalls.length, 0);
    assert.equal((await harness.store.state.get()).unread, unreadBefore);
    assert.deepEqual(run.record?.alert, { raised: false, notification: null });
  } finally {
    console.error = originalError;
  }
  await harness.queue.close();
  await harness.store.close();
});

test("运行中的样本推送合并为最多每 200ms 一次，节流推送间隔不小于 200ms，终态立即推送", async () => {
  const events: { snapshot: ReturnType<RunQueue["snapshot"]>; at: number }[] = [];
  const harness = await createHarness({
    external: async (_job, context) => {
      for (let index = 0; index < 20; index += 1) {
        context.onSample(0, progress({ state: index === 19 ? "complete" : "streaming", count: index }));
      }
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 280));
      return executorResult();
    },
  });
  harness.queue.subscribe(() => {
    events.push({ snapshot: harness.queue.snapshot(), at: Date.now() });
  });
  const view = harness.queue.enqueue(makeJob());
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
  assert.ok(events.length > 0);
  assert.ok(events.length <= 7, `expected throttled events, got ${events.length}`);
  const throttled = events.filter(
    (event) => event.snapshot.active?.state === "running" && event.snapshot.lastFinished === null,
  );
  assert.ok(throttled.length >= 2, `expected at least two running pushes, got ${throttled.length}`);
  for (let index = 1; index < throttled.length; index += 1) {
    const interval = throttled[index].at - throttled[index - 1].at;
    assert.ok(interval >= 200, `expected inter-push interval >= 200ms, got ${interval}ms`);
  }
  const last = events[events.length - 1].snapshot;
  assert.equal(last.active, null);
  assert.equal(last.lastFinished?.state, "completed");
  await harness.queue.close();
  await harness.store.close();
});

test("提交前写历史阶段被取消时返回成功且不写历史不发告警", async () => {
  const calls: ControlledCall[] = [];
  const harness = await createHarness({
    external: controlledExecutor(calls),
    settings: {
      alertsMuted: false,
      alertVerdicts: ["cross_family_substitution"],
    },
  });
  const originalList = harness.store.history.list.bind(harness.store.history);
  let releaseList = () => {};
  const listGate = new Promise<void>((resolvePromise) => {
    releaseList = resolvePromise;
  });
  let listEntered = false;
  (harness.store.history as {
    list(): Promise<{ records: import("../shared/fingerprint-schema.ts").DetectionRecord[]; warning: string | null }>;
  }).list = async () => {
    listEntered = true;
    await listGate;
    return await originalList();
  };
  const view = harness.queue.enqueue(
    makeJob({
      trigger: "scheduled",
      target: { key: "external:https://api.test/v1|alarm-cancel", label: "Cancel Target" },
    }),
  );
  await waitFor(() => calls.length === 1);
  calls[0].resolve(executorResult({ analysis: crossFamilyAnalysis() }));
  await waitFor(() => listEntered);
  assert.equal(harness.queue.cancel(view.runId), true);
  releaseList();
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
  const finished = harness.queue.snapshot().lastFinished!;
  assert.equal(finished.state, "cancelled");
  assert.equal(finished.recordId, null);
  assert.equal(harness.notifyCalls.length, 0);
  assert.equal((await harness.store.history.list()).records.length, 0);
  assert.equal((await harness.store.state.get()).unread, 0);
  await harness.queue.close();
  await harness.store.close();
});

test("进入提交阶段后 cancel 返回 false，告警与历史已持久化", async () => {
  const calls: ControlledCall[] = [];
  const harness = await createHarness({
    external: controlledExecutor(calls),
    settings: {
      alertsMuted: false,
      alertVerdicts: ["cross_family_substitution"],
    },
  });
  const originalInsert = harness.store.history.insert.bind(harness.store.history);
  let releaseInsert = () => {};
  const insertGate = new Promise<void>((resolvePromise) => {
    releaseInsert = resolvePromise;
  });
  let insertEntered = false;
  (harness.store.history as {
    insert(record: import("../shared/fingerprint-schema.ts").DetectionRecord): Promise<void>;
  }).insert = async (record) => {
    insertEntered = true;
    await insertGate;
    await originalInsert(record);
  };
  const view = harness.queue.enqueue(
    makeJob({
      trigger: "scheduled",
      target: { key: "external:https://api.test/v1|alarm-commit", label: "Commit Target" },
    }),
  );
  await waitFor(() => calls.length === 1);
  calls[0].resolve(executorResult({ analysis: crossFamilyAnalysis() }));
  await waitFor(() => insertEntered);
  assert.equal(harness.queue.cancel(view.runId), false);
  releaseInsert();
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
  const finished = harness.queue.snapshot().lastFinished!;
  assert.equal(finished.state, "completed");
  assert.ok(finished.recordId);
  assert.equal(harness.notifyCalls.length, 1);
  assert.equal((await harness.store.history.list()).records.length, 1);
  assert.equal((await harness.store.state.get()).unread, 1);
  await harness.queue.close();
  await harness.store.close();
});

test("短 API Key 脱敏保持记录结构字段完整且回显文本仍脱敏", async () => {
  for (const apiKey of ["x", "1"]) {
    let idCounter = 0;
    const harness = await createHarness({
      newId: () => `id-${apiKey}-${++idCounter}`,
      external: async () => ({
        samples: [
          sampleRecord({
            raw_text: `echo ${apiKey} marker`,
            response_model: `upstream-${apiKey}-model`,
            error: `sample-${apiKey}-err`,
            prompt: `prompt-${apiKey}`,
          }),
        ],
        analysis: makeAnalysis({
          prediction: `pred-${apiKey}`,
          prediction_name: `Name-${apiKey}`,
          evidence: {
            insufficient: false,
            label: `label-${apiKey}`,
            reason: `reason-${apiKey}`,
            threshold: null,
            method: "test",
          },
        }),
        error: `run-${apiKey}-error`,
      }),
    });
    const job = makeJob({ external: { apiKey } });
    const view = harness.queue.enqueue(job);
    await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
    const finished = harness.queue.snapshot().lastFinished!;
    assert.equal(finished.state, "failed");
    const record = DetectionRecordSchema.parse(await harness.store.history.get(finished.recordId!));
    assert.equal(record.target.kind, "external");
    assert.equal(record.target.key, view.target.key);
    assert.equal(record.target.endpoint, job.target.endpoint);
    assert.equal(record.target.label, job.target.label);
    assert.equal(record.target.claimedModel, job.target.claimedModel);
    assert.equal(record.id, `id-${apiKey}-2`);
    assert.equal(new Date(record.createdAt).toISOString(), record.createdAt);
    assert.equal(new Date(record.finishedAt).toISOString(), record.finishedAt);
    assert.equal(record.status, "failed");
    assert.equal(record.samples[0].state, "complete");
    assert.equal(record.samples[0].raw_text, `echo ${REDACTED} marker`);
    assert.equal(record.samples[0].response_model, `upstream-${REDACTED}-model`);
    assert.equal(record.samples[0].error, `sample-${REDACTED}-err`);
    assert.equal(record.samples[0].prompt, `prompt-${REDACTED}`);
    assert.equal(record.error, `run-${REDACTED}-error`);
    assert.equal(record.analysis?.prediction, `pred-${apiKey}`);
    assert.equal(record.analysis?.prediction_name, `Name-${REDACTED}`);
    assert.equal(record.analysis?.evidence.reason, `reason-${REDACTED}`);
    await harness.queue.close();
    await harness.store.close();
  }
});

test("参考库失败时运行标记失败并写入失败历史记录", async () => {  const harness = await createHarness({
    bankGet: async () => {
      throw new Error("bank unavailable");
    },
  });
  const view = harness.queue.enqueue(makeJob());
  await waitFor(() => harness.queue.snapshot().lastFinished?.runId === view.runId);
  const finished = harness.queue.snapshot().lastFinished!;
  assert.equal(finished.state, "failed");
  assert.match(finished.error ?? "", /bank unavailable/);
  const record = await harness.store.history.get(finished.recordId!);
  assert.equal(record?.status, "failed");
  assert.equal(record?.error, "bank unavailable");
  assert.equal(record?.analysis, null);
  assert.equal(record?.verdict, null);
  assert.equal(record?.bankBuiltAt, null);
  await harness.queue.close();
  await harness.store.close();
});
