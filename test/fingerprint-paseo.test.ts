import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import type { PaseoApi } from "@getpaseo/client";
import {
  PROBE_LABELS,
  listPaseoTargets,
  runPaseo,
  sweepOrphans,
  type PaseoJob,
} from "../server/fingerprint-paseo.ts";
import type {
  ExecutorContext,
  FingerprintSdk,
  SdkAnalysis,
  SdkChallenge,
  SdkSample,
} from "../server/fingerprint-sdk.ts";
import type { RunView, SampleProgress } from "../shared/fingerprint-schema.ts";

const analysis: SdkAnalysis = {
  decision: "scored",
  prediction: "sonnet",
  prediction_name: "Sonnet",
  family_prediction: "claude",
  family_prediction_name: "Claude",
  results: [
    {
      model: "sonnet",
      display_name: "Sonnet",
      family: "claude",
      family_name: "Claude",
      score: 0.9,
      probability: 0.9,
    },
  ],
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
};

const challenges: SdkChallenge[] = [
  { id: "c1", expected_count: 3, prompt: "Write three numbers" },
  { id: "c2", expected_count: 3, prompt: "Écris les nombres entiers" },
  { id: "c3", expected_count: 2, prompt: "请写出两个数字" },
];

function makeSdk(): FingerprintSdk {
  return {
    async loadDetector() {
      throw new Error("not used");
    },
    generateChallenges: (count) => challenges.slice(0, count),
    parseNumbers: (text) => (text.match(/\d+/g) ?? []).map(Number),
    buildRequest: () => ({ error: "not used" }),
    DEFAULT_DATA_URLS: [],
  };
}

async function sandbox(prefix = "paseo-") {
  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  return await mkdtemp(join(base, prefix));
}

function makeContext(options: {
  sdk?: FingerprintSdk;
  signal?: AbortSignal;
  analyzeCalls?: unknown[][];
  progress?: SampleProgress[];
  phases?: (RunView["phase"])[];
}): ExecutorContext {
  return {
    detector: {
      builtAt: "2026-12-01T00:00:00.000Z",
      analyze(outputs) {
        options.analyzeCalls?.push(outputs);
        return analysis;
      },
      async detect() {
        throw new Error("not used");
      },
    },
    sdk: options.sdk ?? makeSdk(),
    signal: options.signal ?? new AbortController().signal,
    onSample: (_index, progress) => {
      options.progress?.push({ ...progress });
    },
    setPhase: (phase) => {
      options.phases?.push(phase);
    },
  };
}

test("listPaseoTargets 归一化模型、思考选项与配置文件默认模型", async () => {
  let refreshCalls = 0;
  const paseo = {
    providers: {
      refresh: async () => {
        refreshCalls += 1;
      },
      snapshot: async () => ({
        entries: [
          {
            provider: "claude",
            label: "Claude",
            status: "ready",
            enabled: true,
            models: [
              {
                id: "sonnet",
                label: "Sonnet",
                aliases: ["sonnet-latest"],
                isSelectable: true,
                isDefault: true,
                thinkingOptions: [
                  { id: "high", label: "High", isDefault: true },
                  { id: "low", label: "Low" },
                ],
              },
              { id: "hidden", label: "Hidden", isSelectable: false },
            ],
          },
          { provider: "lp", status: "loading", enabled: false, models: [] },
          {
            provider: "empty",
            status: "ready",
            enabled: true,
            models: [{ id: "only-model", label: "Only Model", isSelectable: false }],
          },
        ],
      }),
    },
    config: {
      get: async () => ({
        config: {
          agentProfiles: [
            { id: "p1", name: "Profile 1", provider: "claude", model: "sonnet", thinkingOptionId: "high" },
            { id: "p2", name: "Profile Default", provider: "claude", model: null },
            { id: "p3", name: "No Default", provider: "empty" },
            { id: "p4", name: "Missing Provider", provider: "ghost" },
            { id: "p5", name: "Explicit", provider: "claude", model: "custom-model" },
          ],
        },
      }),
    },
  } as unknown as PaseoApi;

  const result = await listPaseoTargets(paseo, false);
  assert.equal(refreshCalls, 0);
  assert.equal(result.error, null);
  assert.equal(result.providersLoading, true);
  assert.equal(result.models.length, 1);
  assert.deepEqual(result.models[0], {
    key: "paseo:claude/sonnet",
    provider: "claude",
    providerLabel: "Claude",
    providerStatus: "ready",
    enabled: true,
    model: "sonnet",
    modelLabel: "Sonnet",
    aliases: ["sonnet-latest"],
    thinkingOptions: [
      { id: "high", label: "High", isDefault: true },
      { id: "low", label: "Low", isDefault: false },
    ],
    lowThinkingId: "low",
  });
  const byId = new Map(result.profiles.map((profile) => [profile.profileId, profile]));
  assert.deepEqual(byId.get("p1"), {
    key: "profile:p1",
    profileId: "p1",
    name: "Profile 1",
    provider: "claude",
    model: "sonnet",
    resolvedModel: "sonnet",
    thinkingOptionId: "high",
    error: null,
  });
  assert.equal(byId.get("p2")?.model, null);
  assert.equal(byId.get("p2")?.resolvedModel, "sonnet");
  assert.equal(byId.get("p2")?.error, null);
  assert.equal(byId.get("p3")?.resolvedModel, null);
  assert.match(byId.get("p3")?.error ?? "", /没有默认模型/);
  assert.match(byId.get("p4")?.error ?? "", /未找到提供商/);
  assert.equal(byId.get("p5")?.resolvedModel, "custom-model");
  assert.equal(byId.get("p5")?.error, null);

  await listPaseoTargets(paseo, true);
  assert.equal(refreshCalls, 1);

  const failing = {
    providers: {
      refresh: async () => {
        throw new Error("refresh failed");
      },
      snapshot: async () => {
        throw new Error("snapshot failed");
      },
    },
    config: {
      get: async () => {
        throw new Error("config failed");
      },
    },
  } as unknown as PaseoApi;
  const failed = await listPaseoTargets(failing, true);
  assert.deepEqual(failed.models, []);
  assert.deepEqual(failed.profiles, []);
  assert.equal(failed.providersLoading, false);
  assert.match(failed.error ?? "", /refresh failed/);
  assert.match(failed.error ?? "", /snapshot failed/);
  assert.match(failed.error ?? "", /config failed/);
});

test("runPaseo 创建参数、成功样本、归档代理与工作区、analyze 输入", async () => {
  const dir = await sandbox("paseo-run-");
  const created: any[] = [];
  const archivedAgents: number[] = [];
  const archivedWorkspaces: string[] = [];
  const waitTimeouts: (number | undefined)[] = [];
  const messages = ["1, 2, 3", "1, 2, 3, 4, 5", "1, 2"];
  let counter = 0;
  const paseo = {
    agents: {
      create: async (options: any) => {
        const index = counter;
        counter += 1;
        created.push(options);
        return {
          workspaceId: "ws-1",
          current: () => ({ workspaceId: "ws-1" }),
          waitForFinish: async (timeoutMs?: number) => {
            waitTimeouts.push(timeoutMs);
            return {
              status: "idle",
              lastMessage: messages[index],
              final: { runtimeInfo: { model: "upstream-model" } },
              error: null,
            };
          },
          archive: async () => {
            archivedAgents.push(index);
          },
        };
      },
      list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
    },
    workspaces: {
      ref: (id: string) => ({
        directory: `${dir}/`,
        archive: async () => {
          archivedWorkspaces.push(id);
        },
      }),
    },
  } as unknown as PaseoApi;
  const progress: SampleProgress[] = [];
  const phases: RunView["phase"][] = [];
  const analyzeCalls: unknown[][] = [];
  const job: PaseoJob = {
    provider: "claude",
    model: "sonnet",
    modeId: "profile-mode",
    thinkingOptionId: "low",
    options: { fast: true },
    count: 3,
  };
  const result = await runPaseo(job, {
    ...makeContext({ progress, phases, analyzeCalls }),
    paseo,
    sandboxDir: dir,
  });

  assert.equal(created.length, 3);
  for (let index = 0; index < 3; index += 1) {
    const options = created[index];
    assert.equal(options.background, true);
    assert.equal(options.cwd, dir);
    assert.equal(options.prompt, challenges[index].prompt);
    assert.equal(options.title, `Paseo Plus 指纹检测 ${index + 1}/3`);
    assert.deepEqual(options.labels, PROBE_LABELS);
    assert.equal("systemPrompt" in options, false);
    assert.equal("systemPrompt" in options.config, false);
    assert.equal(options.config.provider, "claude/sonnet");
    assert.equal(options.config.modeId, "profile-mode");
    assert.equal(options.config.thinkingOptionId, "low");
    assert.deepEqual(options.config.options, { fast: true });
    assert.deepEqual(options.config.toolPolicy, {
      preapproved: [],
      unmatched: "deny",
      denyMessage: "本次检测禁用工具，请直接用文字回答。",
    });
  }
  assert.deepEqual(waitTimeouts, [300_000, 300_000, 300_000]);
  assert.deepEqual([...archivedAgents].sort((a, b) => a - b), [0, 1, 2]);
  assert.deepEqual(archivedWorkspaces, ["ws-1"]);

  assert.equal(result.error, null);
  assert.equal(result.analysis, analysis);
  assert.equal(result.samples.length, 3);
  assert.deepEqual(result.samples.map((item) => item.state), ["complete", "truncated", "complete"]);
  assert.deepEqual(result.samples.map((item) => item.count), [3, 3, 2]);
  assert.deepEqual(result.samples.map((item) => item.parsed), [[1, 2, 3], [1, 2, 3, 4, 5], [1, 2]]);
  assert.deepEqual(result.samples.map((item) => item.expected_count), [3, 3, 2]);
  assert.deepEqual(result.samples.map((item) => item.response_model), [
    "upstream-model",
    "upstream-model",
    "upstream-model",
  ]);
  assert.deepEqual(result.samples.map((item) => item.first_byte_ms), [null, null, null]);
  assert.ok(result.samples.every((item) => typeof item.duration_ms === "number"));
  assert.deepEqual(result.samples.map((item) => item.language), ["en", "fr", "zh"]);
  assert.deepEqual(result.samples.map((item) => item.prompt), challenges.map((c) => c.prompt));

  assert.equal(analyzeCalls.length, 1);
  assert.deepEqual(analyzeCalls[0], [
    { text: "1, 2, 3", expected_count: 3 },
    { text: "1, 2, 3, 4, 5", expected_count: 3 },
    { text: "1, 2", expected_count: 2 },
  ]);
  assert.deepEqual(phases, ["scoring"]);

  const firstStates = progress.filter((item) => item.index === 0).map((item) => item.state);
  assert.deepEqual(firstStates, ["queued", "waiting", "complete"]);
  assert.equal(progress.filter((item) => item.state === "queued").length, 3);
});

test("工作区目录不等于沙箱时不归档工作区", async () => {
  const dir = await sandbox("paseo-ws-");
  const archivedWorkspaces: string[] = [];
  const paseo = {
    agents: {
      create: async () => ({
        workspaceId: "ws-other",
        waitForFinish: async () => ({
          status: "idle",
          lastMessage: "1, 2",
          final: { runtimeInfo: { model: "m" } },
          error: null,
        }),
        archive: async () => {},
      }),
      list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
    },
    workspaces: {
      ref: () => ({
        directory: `${dir}-other`,
        archive: async () => {
          archivedWorkspaces.push("ws-other");
        },
      }),
    },
  } as unknown as PaseoApi;
  const result = await runPaseo(
    { provider: "claude", model: "sonnet", count: 1 },
    { ...makeContext({}), paseo, sandboxDir: dir },
  );
  assert.equal(result.error, null);
  assert.equal(result.samples[0].state, "complete");
  assert.deepEqual(archivedWorkspaces, []);
});

test("timeout、error、permission、abort 路径都标记失败/取消并归档代理", async () => {
  const dir = await sandbox("paseo-paths-");
  const cases: { status: "timeout" | "error" | "permission"; error: string | null; expected: RegExp }[] = [
    { status: "timeout", error: null, expected: /等待代理回答超时/ },
    { status: "error", error: "boom", expected: /boom/ },
    { status: "permission", error: "needs tool", expected: /权限/ },
  ];
  for (const item of cases) {
    let archived = 0;
    const paseo = {
      agents: {
        create: async () => ({
          workspaces: undefined,
          waitForFinish: async () => ({
            status: item.status,
            lastMessage: null,
            final: { runtimeInfo: { model: "up-model" } },
            error: item.error,
          }),
          archive: async () => {
            archived += 1;
          },
        }),
        list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
      },
      workspaces: { ref: () => ({ directory: null }) },
    } as unknown as PaseoApi;
    let analyzeCalled = false;
    const result = await runPaseo(
      { provider: "claude", model: "sonnet", count: 1 },
      {
        ...makeContext({
          analyzeCalls: [],
        }),
        detector: {
          builtAt: "b",
          analyze() {
            analyzeCalled = true;
            return analysis;
          },
          async detect() {
            throw new Error("not used");
          },
        },
        paseo,
        sandboxDir: dir,
      },
    );
    assert.equal(archived, 1, item.status);
    assert.equal(analyzeCalled, false, item.status);
    assert.equal(result.analysis, null);
    assert.equal(result.error, "没有有效样本，本轮未评分");
    assert.equal(result.samples[0].state, "failed");
    assert.equal(result.samples[0].response_model, "up-model");
    assert.match(result.samples[0].error ?? "", item.expected);
  }

  let archivedAbort = 0;
  let created = 0;
  let signal: AbortSignal = new AbortController().signal;
  const controller = new AbortController();
  signal = controller.signal;
  const paseo = {
    agents: {
      create: async () => {
        created += 1;
        return {
          workspaceId: "ws-abort",
          waitForFinish: () => new Promise(() => {}),
          archive: async () => {
            archivedAbort += 1;
          },
        };
      },
      list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
    },
    workspaces: {
      ref: () => ({
        directory: dir,
        archive: async () => {},
      }),
    },
  } as unknown as PaseoApi;
  const promise = runPaseo(
    { provider: "claude", model: "sonnet", count: 1 },
    { ...makeContext({ signal }), paseo, sandboxDir: dir },
  );
  for (let i = 0; i < 100 && created === 0; i += 1) {
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 1));
  }
  assert.equal(created, 1);
  controller.abort();
  const aborted = await promise;
  assert.equal(archivedAbort, 1);
  assert.equal(aborted.samples[0].state, "cancelled");
  assert.equal(aborted.analysis, null);
});

test("部分有效样本时 analyze 对失败样本传空文本", async () => {
  const dir = await sandbox("paseo-partial-");
  let call = 0;
  const paseo = {
    agents: {
      create: async () => {
        const index = call;
        call += 1;
        return {
          workspaceId: null,
          waitForFinish: async () =>
            index === 0
              ? {
                  status: "idle",
                  lastMessage: "1, 2",
                  final: { runtimeInfo: { model: "up" } },
                  error: null,
                }
              : { status: "timeout", lastMessage: null, final: null, error: null },
          archive: async () => {},
        };
      },
      list: async () => ({ entries: [], pageInfo: { hasMore: false, nextCursor: null } }),
    },
    workspaces: { ref: () => ({ directory: null }) },
  } as unknown as PaseoApi;
  const analyzeCalls: unknown[][] = [];
  const result = await runPaseo(
    { provider: "claude", model: "sonnet", count: 2 },
    { ...makeContext({ analyzeCalls }), paseo, sandboxDir: dir },
  );
  assert.equal(result.error, null);
  assert.equal(result.analysis, analysis);
  assert.deepEqual(result.samples.map((item) => item.state), ["complete", "failed"]);
  assert.deepEqual(analyzeCalls[0], [
    { text: "1, 2", expected_count: 3 },
    { text: "", expected_count: 3 },
  ]);
});

test("sweepOrphans 只归档带检测标签的未归档代理并处理分页", async () => {
  const archived: string[] = [];
  const listOptions: unknown[] = [];
  const paseo = {
    agents: {
      list: async (options: any) => {
        listOptions.push(options);
        if (options.page.cursor === "next") {
          return {
            entries: [{ agent: { id: "a3", labels: PROBE_LABELS, archivedAt: null } }],
            pageInfo: { hasMore: false, nextCursor: null },
          };
        }
        return {
          entries: [
            { agent: { id: "a1", labels: PROBE_LABELS, archivedAt: null } },
            { agent: { id: "other", labels: { "paseo-plus-fingerprint": "0" }, archivedAt: null } },
            { agent: { id: "a2", labels: PROBE_LABELS, archivedAt: "2026-01-01" } },
          ],
          pageInfo: { hasMore: true, nextCursor: "next" },
        };
      },
      ref: (id: string) => ({
        archive: async () => {
          archived.push(id);
        },
      }),
    },
  } as unknown as PaseoApi;
  assert.equal(await sweepOrphans(paseo), 2);
  assert.deepEqual(archived, ["a1", "a3"]);
  assert.equal(listOptions.length, 2);
  const first = listOptions[0] as any;
  assert.deepEqual(first.filter.labels, PROBE_LABELS);
  assert.equal(first.filter.includeArchived, false);
  assert.equal(first.filter.includeBackground, true);
  const second = listOptions[1] as any;
  assert.equal(second.page.cursor, "next");
});
