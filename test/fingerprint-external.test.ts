import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  probeApi,
  runExternal,
  type ExternalJob,
} from "../server/fingerprint-external.ts";
import { RunQueue, type ResolvedJob } from "../server/fingerprint-runner.ts";
import { FingerprintStore } from "../server/fingerprint-store.ts";
import type {
  DetectorLike,
  DetectConfig,
  DetectResult,
  ExecutorContext,
  ExecutorResult,
  FingerprintSdk,
  SdkAnalysis,
  SdkSample,
} from "../server/fingerprint-sdk.ts";
import { DetectionRecordSchema, type RunView, type SampleProgress } from "../shared/fingerprint-schema.ts";
import { REDACTED, stripSecrets } from "../shared/fingerprint-redact.ts";
import { fingerprintSettings } from "../shared/settings.ts";

const analysis: SdkAnalysis = {
  decision: "scored",
  prediction: "gpt-4o",
  prediction_name: "GPT-4o",
  family_prediction: "gpt-4",
  family_prediction_name: "GPT-4 family",
  results: [
    {
      model: "gpt-4o",
      display_name: "GPT-4o",
      family: "gpt-4",
      family_name: "GPT-4 family",
      score: 0.9,
      probability: 0.9,
    },
  ],
  ranking_score: 0.9,
  probability: 0.9,
  probability_status: "reference_calibrated",
  probability_scope: "bank",
  calibration: null,
  used_outputs: 1,
  diagnostics: [
    { index: 0, parsed_numbers: 3, minimum_numbers: 2, accepted: true, raw_out_of_range_count: 0 },
  ],
  sequence: { autocorrelation: 0.1, small_step_share: 0.2, model_like: true },
  method: "test",
  model_version: { base_sha256: "abc" },
  evidence: { insufficient: false, label: "ok", reason: "ok", threshold: null, method: "test" },
};

function sample(overrides: Partial<SdkSample> = {}): SdkSample {
  return {
    state: "complete",
    text: "1, 2, 3",
    raw_text: "1, 2, 3",
    count: 3,
    expected_count: 3,
    first_byte_ms: 12,
    response_model: "gpt-4o-2024",
    response_id: "resp",
    error: null,
    ...overrides,
  };
}

function fakeSdk(buildRequest?: FingerprintSdk["buildRequest"]): FingerprintSdk {
  return {
    async loadDetector() {
      throw new Error("not used");
    },
    generateChallenges: () => [],
    parseNumbers: (text) => (text.match(/\d+/g) ?? []).map(Number),
    buildRequest:
      buildRequest ??
      ((config) => ({
        url: `https://probe.test/${config.api}`,
        headers: { Authorization: `Bearer ${config.apiKey}` },
        body: { model: config.model },
      })),
    DEFAULT_DATA_URLS: [],
  };
}

function makeContext(options: {
  detect: DetectorLike["detect"];
  sdk?: FingerprintSdk;
  onSample?: (index: number, progress: SampleProgress) => void;
  setPhase?: (phase: RunView["phase"]) => void;
  signal?: AbortSignal;
}): ExecutorContext {
  return {
    detector: {
      builtAt: "built",
      analyze() {
        return analysis;
      },
      detect: options.detect,
    },
    sdk: options.sdk ?? fakeSdk(),
    signal: options.signal ?? new AbortController().signal,
    onSample: options.onSample ?? (() => {}),
    setPhase: options.setPhase ?? (() => {}),
  };
}

function resultFor(sampleList: SdkSample[], count: number): DetectResult {
  return {
    challenges: Array.from({ length: count }, (_, index) => ({
      id: `c-${index}`,
      expected_count: 3,
      prompt: "请按顺序写出数字",
    })),
    samples: sampleList,
    analysis,
    error: null,
  };
}

test("显式协议运行：清理 Bearer、透传配置、组装样本与脱敏", async () => {
  let seenConfig: DetectConfig | null = null;
  const progress: SampleProgress[] = [];
  const detect: DetectorLike["detect"] = async (config, options) => {
    seenConfig = config;
    options?.onSample?.(0, sample({ state: "queued", count: 0, first_byte_ms: null, response_model: null }));
    options?.onSample?.(0, sample({ state: "waiting", count: 0, first_byte_ms: null, response_model: null }));
    const finalSample = sample({
      raw_text: `1, 2, 3 ${"x".repeat(13_000)}`,
    });
    options?.onSample?.(0, finalSample);
    return resultFor([finalSample], 1);
  };
  const ctx = makeContext({
    detect,
    onSample: (_index, value) => progress.push(value),
  });
  const job: ExternalJob = {
    baseUrl: "https://api.example.com/v1",
    model: "gpt-4o",
    api: "chat_completions",
    apiKey: "  Bearer my-secret-key  ",
    effort: "low",
    stream: false,
    count: 1,
    timeoutSec: 45,
  };
  const result = await runExternal(job, ctx);
  assert.equal(result.error, null);
  assert.deepEqual(result.analysis, analysis);
  assert.deepEqual(seenConfig, {
    baseUrl: "https://api.example.com/v1",
    apiKey: "my-secret-key",
    model: "gpt-4o",
    api: "chat_completions",
    effort: "low",
    stream: false,
    count: 1,
    parallel: 1,
    timeout: 45,
  });
  assert.deepEqual(progress.map((item) => item.state), ["queued", "waiting", "complete"]);
  assert.equal(result.samples.length, 1);
  assert.equal(result.samples[0].raw_text.length, 12_000);
  assert.deepEqual(result.samples[0].parsed, [1, 2, 3]);
  assert.equal(result.samples[0].language, "zh");
  assert.equal(result.samples[0].prompt, "请按顺序写出数字");
  assert.equal(result.samples[0].first_byte_ms, 12);
  assert.equal(result.samples[0].response_model, "gpt-4o-2024");
  assert.equal(result.samples[0].error, null);
  assert.equal(JSON.stringify(result).includes("my-secret-key"), false);
  assert.equal(JSON.stringify(result).includes("Bearer"), false);
});

test("auto 协议：优先 detectedApi，其次 inferApi，均不发探测请求", async () => {
  let buildCalls = 0;
  let detectApi = "";
  let persisted: string[] = [];
  const sdk = fakeSdk((config) => {
    buildCalls += 1;
    return { url: "https://probe.test", headers: {}, body: { api: config.api } };
  });
  const detect: DetectorLike["detect"] = async (config) => {
    detectApi = config.api ?? "";
    return resultFor([sample()], config.count ?? 3);
  };

  const first = await runExternal(
    {
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
      api: "auto",
      apiKey: "k1",
      detectedApi: "messages",
      count: 1,
      persistDetectedApi: (api) => {
        persisted.push(api);
      },
    },
    makeContext({ detect, sdk }),
  );
  assert.equal(first.error, null);
  assert.equal(detectApi, "messages");
  assert.equal(first.resolvedApi, "messages");
  assert.equal(buildCalls, 0);
  assert.deepEqual(persisted, []);

  const second = await runExternal(
    {
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-4o",
      api: "auto",
      apiKey: "k2",
      detectedApi: null,
      count: 1,
      persistDetectedApi: (api) => {
        persisted.push(api);
      },
    },
    makeContext({ detect, sdk }),
  );
  assert.equal(second.error, null);
  assert.equal(detectApi, "responses");
  assert.equal(second.resolvedApi, "responses");
  assert.equal(buildCalls, 0);
  assert.deepEqual(persisted, ["responses"]);
});

test("auto 探测按 probeOrder 探测，成功后持久化 detectedApi", async () => {
  const sdk = fakeSdk((config) => ({
    url: `https://probe.test/${config.api}`,
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: { model: config.model, api: config.api },
  }));
  const fetches: { url: string; body: string; redirect?: RequestRedirect }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetches.push({ url: String(input), body: String(init?.body ?? ""), redirect: init?.redirect });
    if (String(input).endsWith("/chat_completions")) {
      return new Response("{}", { status: 404 });
    }
    return new Response("ok", { status: 200 });
  }) as typeof fetch;
  try {
    const phases: (string | null)[] = [];
    let seenApi = "";
    const persisted: string[] = [];
    const detect: DetectorLike["detect"] = async (config) => {
      seenApi = config.api ?? "";
      return resultFor([sample()], 1);
    };
    const result = await runExternal(
      {
        baseUrl: "https://example.test/v1",
        model: "some-model",
        api: "auto",
        apiKey: "probe-key",
        count: 1,
        persistDetectedApi: (api) => {
          persisted.push(api);
        },
      },
      makeContext({
        detect,
        sdk,
        setPhase: (phase) => phases.push(phase),
      }),
    );
    assert.equal(result.error, null);
    assert.equal(seenApi, "responses");
    assert.equal(result.resolvedApi, "responses");
    assert.deepEqual(persisted, ["responses"]);
    assert.deepEqual(fetches.map((item) => item.url), [
      "https://probe.test/chat_completions",
      "https://probe.test/responses",
    ]);
    assert.deepEqual(fetches.map((item) => item.redirect), ["error", "error"]);
    assert.deepEqual(phases, ["probing", "sampling"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("自动协议全部失败时返回汇总并脱敏，probeApi 记录每次尝试", async () => {
  const apiKey = "sk-probe-secret-1234567890";
  const sdk = fakeSdk((config) => ({
    url: `https://probe.test/${config.api}?key=${config.apiKey}`,
    headers: {},
    body: { model: config.model },
  }));
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  const redirects: (RequestRedirect | undefined)[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requested.push(url);
    redirects.push(init?.redirect);
    if (url.includes("/chat_completions")) return new Response("{}", { status: 404 });
    if (url.includes("/responses")) throw new Error(`network error with ${apiKey}`);
    if (url.includes("/messages")) return new Response("{}", { status: 500 });
    throw new Error("gemini failure");
  }) as typeof fetch;
  try {
    let detectCalled = false;
    const result = await runExternal(
      {
        baseUrl: "https://example.test/v1",
        model: "some-model",
        api: "auto",
        apiKey,
        count: 1,
      },
      makeContext({
        detect: async () => {
          detectCalled = true;
          return resultFor([sample()], 1);
        },
        sdk,
      }),
    );
    assert.equal(detectCalled, false);
    assert.ok(result.error);
    assert.match(result.error, /无法自动识别 API 协议/);
    assert.equal(result.error.includes(apiKey), false);
    assert.ok(result.error.includes(REDACTED));
    assert.equal(result.samples.length, 0);
    assert.equal(result.analysis, null);
    assert.deepEqual(requested.map((url) => new URL(url).pathname), [
      "/chat_completions",
      "/responses",
      "/messages",
      "/gemini",
    ]);
    assert.deepEqual(redirects, ["error", "error", "error", "error"]);

    const direct = await probeApi(
      { baseUrl: "https://example.test/v1", apiKey, model: "some-model", effort: "" },
      ["chat_completions", "responses", "messages", "gemini"],
      {
        fetch: globalThis.fetch,
        buildRequest: (config, prompt) => sdk.buildRequest(config, prompt),
        signal: new AbortController().signal,
      },
    );
    assert.equal(direct.api, null);
    assert.deepEqual(direct.attempts.map((attempt) => attempt.api), [
      "chat_completions",
      "responses",
      "messages",
      "gemini",
    ]);
    assert.deepEqual(direct.attempts.map((attempt) => attempt.status), [404, null, 500, null]);
    assert.equal(JSON.stringify(direct.attempts).includes(apiKey), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("onSample 回调抛异常被吞掉且不影响检测结果", async () => {
  let uncaught = false;
  const handler = () => {
    uncaught = true;
  };
  process.on("uncaughtException", handler);
  try {
    const detect: DetectorLike["detect"] = async (_config, options) => {
      options?.onSample?.(0, sample({ state: "queued", count: 0 }));
      options?.onSample?.(0, sample({ state: "streaming", count: 2 }));
      options?.onSample?.(0, sample({ state: "complete" }));
      return resultFor([sample()], 1);
    };
    const result = await runExternal(
      {
        baseUrl: "https://api.example.com/v1",
        model: "m",
        api: "responses",
        apiKey: "key",
        count: 1,
      },
      makeContext({
        detect,
        onSample: () => {
          throw new Error("outer listener broken");
        },
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(result.error, null);
    assert.equal(uncaught, false);
    assert.equal(result.samples[0].state, "complete");
  } finally {
    process.removeListener("uncaughtException", handler);
  }
});

test("错误文本中的 Key 被脱敏；env 缺失与环境变量解析", async () => {
  const apiKey = "sk-super-secret-key-1234567890";
  const detect: DetectorLike["detect"] = async () => ({
    challenges: [{ id: "c", expected_count: 3, prompt: "Write numbers" }],
    samples: [
      sample({
        state: "failed",
        error: `upstream rejected ${apiKey}`,
        raw_text: "",
      }),
    ],
    analysis: null,
    error: `request failed with ${apiKey}`,
  });
  const result = await runExternal(
    {
      baseUrl: "https://api.example.com/v1",
      model: "m",
      api: "responses",
      apiKey,
      count: 1,
    },
    makeContext({ detect }),
  );
  assert.ok(result.error);
  assert.equal(result.error.includes(apiKey), false);
  assert.ok(result.error.includes(REDACTED));
  assert.equal(result.samples[0].error?.includes(apiKey), false);
  assert.ok(result.samples[0].error?.includes(REDACTED));
  assert.equal(JSON.stringify(result).includes(apiKey), false);

  const previous = process.env.FP_TEST_SECRET;
  delete process.env.FP_TEST_SECRET;
  try {
    const missing = await runExternal(
      {
        baseUrl: "https://api.example.com/v1",
        model: "m",
        api: "responses",
        secret: { kind: "env", name: "FP_TEST_SECRET" },
        count: 1,
      },
      makeContext({ detect }),
    );
    assert.match(missing.error ?? "", /环境变量 FP_TEST_SECRET 未设置/);

    process.env.FP_TEST_SECRET = "Bearer env-secret-key";
    let seenKey = "";
    const envResult = await runExternal(
      {
        baseUrl: "https://api.example.com/v1",
        model: "m",
        api: "responses",
        secret: { kind: "env", name: "FP_TEST_SECRET" },
        count: 1,
      },
      makeContext({
        detect: async (config) => {
          seenKey = config.apiKey;
          return resultFor([sample()], 1);
        },
      }),
    );
    assert.equal(seenKey, "env-secret-key");
    assert.equal(envResult.error, null);
    assert.equal(JSON.stringify(envResult).includes("env-secret-key"), false);
  } finally {
    if (previous === undefined) delete process.env.FP_TEST_SECRET;
    else process.env.FP_TEST_SECRET = previous;
  }
});

test("上游回显自定义 Key 时进度、样本、分析、历史记录与导出均不泄露", async () => {
  const apiKey = "custom-secret-token-42";
  const leakAnalysis: SdkAnalysis = {
    ...analysis,
    prediction: "model-echo",
    prediction_name: `Echo ${apiKey}`,
  };
  const leakedSample = sample({
    raw_text: `1, 2, 3 echo ${apiKey}`,
    text: `1, 2, 3 echo ${apiKey}`,
    response_model: `echo-${apiKey}`,
    error: `upstream error ${apiKey}`,
  });
  const detect: DetectorLike["detect"] = async (_config, options) => {
    options?.onSample?.(0, leakedSample);
    return {
      challenges: [{ id: "c", expected_count: 3, prompt: "prompt" }],
      samples: [leakedSample],
      analysis: leakAnalysis,
      error: null,
    };
  };
  const progress: SampleProgress[] = [];
  const direct = await runExternal(
    { baseUrl: "https://api.example.com/v1", model: "m", api: "responses", apiKey, count: 1 },
    makeContext({ detect, onSample: (_i, value) => progress.push(value) }),
  );
  assert.equal(JSON.stringify(progress).includes(apiKey), false);
  assert.equal(JSON.stringify(direct).includes(apiKey), false);
  assert.ok(JSON.stringify(progress).includes(REDACTED));
  assert.ok(JSON.stringify(direct.samples).includes(REDACTED));
  assert.equal(direct.samples[0].response_model?.includes(apiKey), false);
  assert.equal(direct.analysis?.prediction_name.includes(apiKey), false);
  assert.ok(direct.analysis?.prediction_name.includes(REDACTED));
  assert.equal(direct.error, null);

  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "external-leak-"));
  const store = new FingerprintStore(dir);
  const detector: DetectorLike = {
    builtAt: "2026-12-01T00:00:00.000Z",
    analyze: () => analysis,
    detect,
  };
  let idCounter = 0;
  const queue = new RunQueue({
    store,
    bank: { get: async () => detector, getSdk: async () => fakeSdk() } as never,
    readSettings: async () => fingerprintSettings.schema.parse({}),
    executors: {
      paseo: async () => {
        throw new Error("unused");
      },
      external: async (job, context) => await runExternal(job, context),
    },
    notify: async () => ({ status: "sent", notificationId: "n" }) as never,
    now: () => new Date(),
    newId: () => `id-${++idCounter}`,
    sdk: async () => fakeSdk(),
  });
  const job: ResolvedJob = {
    trigger: "manual",
    target: {
      key: "external:https://api.example.com/v1|m",
      kind: "external",
      label: "leak",
      provider: null,
      model: "m",
      claimedModel: "m",
      endpoint: "https://api.example.com/v1",
      api: "responses",
    },
    candidates: ["m"],
    options: { count: 1, effort: "", stream: true, timeoutSec: 120 },
    external: {
      baseUrl: "https://api.example.com/v1",
      model: "m",
      api: "responses",
      apiKey,
      count: 1,
      timeoutSec: 120,
    },
  };
  const view = queue.enqueue(job);
  const started = Date.now();
  while (queue.snapshot().lastFinished?.runId !== view.runId) {
    if (Date.now() - started > 2000) throw new Error("waitFor timeout");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
  }
  const finished = queue.snapshot().lastFinished!;
  assert.equal(finished.state, "completed");
  assert.equal(JSON.stringify(finished).includes(apiKey), false);
  const records = (await store.history.list()).records;
  assert.equal(records.length, 1);
  assert.equal(JSON.stringify(records).includes(apiKey), false);
  const exportJson = JSON.stringify({
    schema: "paseo-plus.fingerprint.export.v1",
    exportedAt: new Date().toISOString(),
    records: stripSecrets(records, [apiKey]),
  });
  assert.equal(exportJson.includes(apiKey), false);
  await queue.close();
  await store.close();
});

test("短 API Key 脱敏保持结构字段完整、历史记录通过 schema 校验", async () => {
  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  for (const apiKey of ["x", "1"]) {
    const leakedSample = sample({
      raw_text: `echo ${apiKey} marker`,
      text: `echo ${apiKey} marker`,
      response_model: `upstream-${apiKey}-model`,
      error: `failed-${apiKey}-msg`,
    });
    const leakAnalysis: SdkAnalysis = {
      ...analysis,
      prediction: `pred-${apiKey}`,
      prediction_name: `Name-${apiKey}`,
      evidence: { ...analysis.evidence, reason: `reason-${apiKey}` },
    };
    const detect: DetectorLike["detect"] = async (_config, options) => {
      options?.onSample?.(0, { ...leakedSample, state: "streaming", count: 1 });
      options?.onSample?.(0, leakedSample);
      return {
        challenges: [{ id: "c", expected_count: 3, prompt: `prompt-${apiKey}` }],
        samples: [leakedSample],
        analysis: leakAnalysis,
        error: `run-${apiKey}-error`,
      };
    };
    const detectBox: DetectorLike = {
      builtAt: "2026-12-01T00:00:00.000Z",
      analyze: () => analysis,
      detect,
    };
    const dir = await mkdtemp(join(base, "external-short-key-"));
    const store = new FingerprintStore(dir);
    let idCounter = 0;
    const queue = new RunQueue({
      store,
      bank: { get: async () => detectBox, getSdk: async () => fakeSdk() } as never,
      readSettings: async () => fingerprintSettings.schema.parse({}),
      executors: {
        paseo: async () => {
          throw new Error("unused");
        },
        external: async (job, context) => await runExternal(job, context),
      },
      notify: async () => ({ status: "sent", notificationId: "n" }) as never,
      now: () => new Date(),
      newId: () => `id-${apiKey}-${++idCounter}`,
      sdk: async () => fakeSdk(),
    });
    const job: ResolvedJob = {
      trigger: "manual",
      target: {
        key: "external:https://api.example.com/v1|m",
        kind: "external",
        label: "Target",
        provider: null,
        model: "m",
        claimedModel: "m",
        endpoint: "https://api.example.com/v1",
        api: "responses",
      },
      candidates: ["m"],
      options: { count: 1, effort: "", stream: true, timeoutSec: 120 },
      external: {
        baseUrl: "https://api.example.com/v1",
        model: "m",
        api: "responses",
        apiKey,
        count: 1,
        timeoutSec: 120,
      },
    };
    const view = queue.enqueue(job);
    const started = Date.now();
    while (queue.snapshot().lastFinished?.runId !== view.runId) {
      if (Date.now() - started > 2000) throw new Error("waitFor timeout");
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
    }
    const finished = queue.snapshot().lastFinished!;
    assert.equal(finished.state, "failed");
    const records = (await store.history.list()).records;
    assert.equal(records.length, 1);
    const record = DetectionRecordSchema.parse(records[0]);
    assert.equal(record.target.kind, "external");
    assert.equal(record.target.key, job.target.key);
    assert.equal(record.target.endpoint, job.target.endpoint);
    assert.equal(record.id, `id-${apiKey}-2`);
    assert.equal(new Date(record.createdAt).toISOString(), record.createdAt);
    assert.equal(new Date(record.finishedAt).toISOString(), record.finishedAt);
    assert.equal(record.status, "failed");
    assert.equal(record.samples[0].state, "complete");
    assert.ok(record.samples[0].raw_text.includes(REDACTED));
    assert.equal(record.samples[0].raw_text.includes(apiKey), false);
    assert.equal(record.samples[0].response_model, `upstream-${REDACTED}-model`);
    assert.equal(record.samples[0].error, `failed-${REDACTED}-msg`);
    assert.equal(record.error, `run-${REDACTED}-error`);
    assert.equal(record.analysis?.prediction_name, `Name-${REDACTED}`);
    assert.equal(record.analysis?.evidence.reason, `reason-${REDACTED}`);
    await queue.close();
    await store.close();
  }
});
