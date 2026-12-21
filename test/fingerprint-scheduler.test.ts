import assert from "node:assert/strict";
import test from "node:test";
import type { RunView, SchedulerStatus } from "../shared/fingerprint-schema.ts";
import { fingerprintSettings } from "../shared/settings.ts";
import type { FingerprintStore } from "../server/fingerprint-store.ts";
import type { ResolvedJob, RunQueue } from "../server/fingerprint-runner.ts";
import { Scheduler, dueTargets } from "../server/fingerprint-scheduler.ts";

function makeJob(key: string, label: string): ResolvedJob {
  const kind = key.startsWith("preset:")
    ? "preset"
    : key.startsWith("paseo:")
      ? "paseo"
      : key.startsWith("profile:")
        ? "profile"
        : "external";
  return {
    trigger: "scheduled",
    target: {
      key,
      kind,
      label,
      provider: null,
      model: "m",
      claimedModel: "m",
      endpoint: null,
      api: null,
    },
    candidates: ["m"],
    options: { count: 1, effort: "high", stream: false, timeoutSec: 77 },
    external: { baseUrl: "https://api.test/v1", model: "m", api: "responses" },
  };
}

class FakeQueue {
  active: RunView | null = null;
  queued: RunView[] = [];
  lastFinished: RunView | null = null;
  jobs: ResolvedJob[] = [];
  private listeners = new Set<() => void>();
  private counter = 0;

  enqueue(job: ResolvedJob): RunView {
    this.jobs.push(job);
    const view: RunView = {
      runId: `run-${++this.counter}`,
      trigger: job.trigger,
      target: structuredClone(job.target),
      options: { ...job.options },
      state: "running",
      phase: "resolving",
      queuedAt: "2026-12-20T10:00:00.000Z",
      startedAt: "2026-12-20T10:00:00.000Z",
      finishedAt: null,
      samples: [],
      recordId: null,
      verdict: null,
      error: null,
    };
    this.active = view;
    this.notify();
    return structuredClone(view);
  }

  finish(
    runId: string,
    state: "completed" | "failed" | "cancelled",
    verdict: RunView["verdict"] = null,
    finishedAt = "2026-12-20T10:00:00.000Z",
  ): void {
    if (!this.active || this.active.runId !== runId) {
      throw new Error(`unexpected finish for ${runId}`);
    }
    const finished: RunView = {
      ...this.active,
      state,
      phase: null,
      finishedAt,
      verdict,
      recordId: state === "cancelled" ? null : `record-${runId}`,
    };
    this.active = null;
    this.lastFinished = finished;
    this.notify();
  }

  snapshot(): { active: RunView | null; queued: RunView[]; lastFinished: RunView | null } {
    return {
      active: this.active ? structuredClone(this.active) : null,
      queued: this.queued.map((view) => structuredClone(view)),
      lastFinished: this.lastFinished ? structuredClone(this.lastFinished) : null,
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

function createFakeStore() {
  const state: {
    version: 1;
    unread: number;
    lastAlertAt: string | null;
    lastRuns: Record<string, { at: string; verdict: RunView["verdict"] }>;
  } = { version: 1, unread: 0, lastAlertAt: null, lastRuns: {} };
  const setLastRunCalls: { key: string; at: string; verdict: RunView["verdict"] }[] = [];
  const store = {
    state: {
      get: async () => structuredClone(state),
      recordAlert: async () => ({ unread: 0, lastAlertAt: null }),
      ack: async () => ({ unread: 0, lastAlertAt: null }),
      setLastRun: async (key: string, at: string, verdict: RunView["verdict"]) => {
        state.lastRuns[key] = { at, verdict };
        setLastRunCalls.push({ key, at, verdict });
      },
      subscribeAlerts: () => () => {},
    },
  } as unknown as FingerprintStore;
  return { store, state, setLastRunCalls };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
  }
}

test("dueTargets 处理无记录、刚好到期、未到期、时钟回拨与非法时间", () => {
  const now = Date.parse("2026-12-20T12:00:00.000Z");
  const hours = 6;
  assert.deepEqual(dueTargets(["a"], {}, hours, now), ["a"]);
  assert.deepEqual(
    dueTargets(["a"], { a: "2026-12-20T06:00:00.000Z" }, hours, now),
    ["a"],
  );
  assert.deepEqual(
    dueTargets(["a"], { a: "2026-12-20T06:00:00.001Z" }, hours, now),
    [],
  );
  assert.deepEqual(
    dueTargets(["a"], { a: "2026-12-20T13:00:00.000Z" }, hours, now),
    ["a"],
  );
  assert.deepEqual(dueTargets(["a"], { a: "not-a-date" }, hours, now), ["a"]);
  assert.deepEqual(
    dueTargets(["a", "b", "c"], { a: "2026-12-20T10:00:00.000Z", b: "2026-12-20T05:00:00.000Z" }, 6, now),
    ["b", "c"],
  );
});

test("未启用、设置无效或队列已有定时任务时 tick 直接返回", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  let resolveCalls = 0;
  const disabledSettings = fingerprintSettings.schema.parse({
    scheduleEnabled: false,
    scheduleTargetKeys: ["preset:a"],
  });
  const disabled = new Scheduler({
    readSettings: async () => disabledSettings,
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async () => {
      resolveCalls += 1;
      return makeJob("preset:a", "A");
    },
    now: () => new Date("2026-12-20T12:00:00.000Z"),
  });
  await disabled.tick();
  assert.equal(resolveCalls, 0);
  assert.equal(queue.jobs.length, 0);
  const disabledStatus = disabled.status();
  assert.equal(disabledStatus.enabled, false);
  assert.equal(disabledStatus.intervalHours, 24);
  assert.equal(disabledStatus.running, false);
  assert.equal(disabledStatus.nextDueAt, null);
  assert.equal(disabledStatus.targets.length, 1);
  assert.equal(disabledStatus.targets[0].key, "preset:a");

  const invalid = new Scheduler({
    readSettings: async () => {
      throw new Error("settings invalid");
    },
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async () => {
      resolveCalls += 1;
      return makeJob("preset:a", "A");
    },
    now: () => new Date("2026-12-20T12:00:00.000Z"),
  });
  await invalid.tick();
  assert.equal(invalid.status().enabled, false);
  assert.deepEqual(invalid.status().targets, []);
  assert.equal(invalid.status().nextDueAt, null);

  const activeQueue = new FakeQueue();
  activeQueue.active = {
    runId: "existing",
    trigger: "scheduled",
    target: makeJob("preset:a", "A").target,
    options: { count: 3, effort: "", stream: true, timeoutSec: 120 },
    state: "running",
    phase: "sampling",
    queuedAt: "2026-12-20T12:00:00.000Z",
    startedAt: "2026-12-20T12:00:00.000Z",
    finishedAt: null,
    samples: [],
    recordId: null,
    verdict: null,
    error: null,
  };
  const enabledWithActive = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleTargetKeys: ["preset:a"],
  });
  const blocked = new Scheduler({
    readSettings: async () => enabledWithActive,
    store: fakeStore.store,
    queue: activeQueue as unknown as RunQueue,
    resolve: async () => {
      resolveCalls += 1;
      return makeJob("preset:a", "A");
    },
    now: () => new Date("2026-12-20T12:00:00.000Z"),
  });
  await blocked.tick();
  assert.equal(resolveCalls, 0);
  assert.equal(activeQueue.jobs.length, 0);
});

test("到期目标串行入队，完成/失败更新 lastRunAt，取消不更新", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  const settings = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleIntervalHours: 6,
    scheduleTargetKeys: ["preset:a", "preset:b", "preset:c", "preset:d"],
  });
  const scheduler = new Scheduler({
    readSettings: async () => settings,
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async (key) => makeJob(key, `Label ${key}`),
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const tickPromise = scheduler.tick();
  await waitFor(() => queue.jobs.length === 1);
  assert.equal(queue.jobs[0].target.key, "preset:a");
  assert.equal(queue.jobs[0].trigger, "scheduled");
  assert.equal(queue.jobs[0].options.count, 3);
  assert.equal(queue.jobs[0].options.effort, "");
  assert.equal(queue.jobs[0].options.timeoutSec, 77);
  assert.equal(queue.jobs[0].options.stream, false);
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  assert.equal(queue.jobs.length, 1, "下一个目标需等上一个完成");
  assert.equal(scheduler.status().running, true);

  queue.finish(queue.active!.runId, "completed", "match");
  await waitFor(() => queue.jobs.length === 2);
  assert.equal(queue.jobs[1].target.key, "preset:b");
  assert.deepEqual(fakeStore.setLastRunCalls[0], {
    key: "preset:a",
    at: "2026-12-20T10:00:00.000Z",
    verdict: "match",
  });

  queue.finish(queue.active!.runId, "failed", null);
  await waitFor(() => queue.jobs.length === 3);
  assert.equal(queue.jobs[2].target.key, "preset:c");
  assert.equal(fakeStore.setLastRunCalls[1].key, "preset:b");
  assert.equal(fakeStore.setLastRunCalls[1].verdict, null);

  queue.finish(queue.active!.runId, "cancelled", null);
  await waitFor(() => queue.jobs.length === 4);
  assert.equal(queue.jobs[3].target.key, "preset:d");
  assert.deepEqual(fakeStore.setLastRunCalls.map((item) => item.key), ["preset:a", "preset:b"]);

  queue.finish(queue.active!.runId, "completed", "same_family_downgrade");
  await tickPromise;
  assert.deepEqual(fakeStore.setLastRunCalls.map((item) => item.key), [
    "preset:a",
    "preset:b",
    "preset:d",
  ]);
  assert.deepEqual(fakeStore.setLastRunCalls[2], {
    key: "preset:d",
    at: "2026-12-20T10:00:00.000Z",
    verdict: "same_family_downgrade",
  });
  const status = scheduler.status();
  assert.equal(status.enabled, true);
  assert.equal(status.intervalHours, 6);
  assert.equal(status.running, false);
  assert.equal(status.waitingForHost, false);
  assert.equal(status.nextDueAt, "2026-12-20T10:00:00.000Z");
  assert.deepEqual(
    status.targets.map((target) => [target.key, target.label, target.missing, target.lastVerdict]),
    [
      ["preset:a", "Label preset:a", false, "match"],
      ["preset:b", "Label preset:b", false, null],
      ["preset:c", "Label preset:c", false, null],
      ["preset:d", "Label preset:d", false, "same_family_downgrade"],
    ],
  );
});

test("missing 跳过并标记，needs_host 置 waitingForHost 且不更新 lastRunAt，其余照常执行", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  const settings = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleTargetKeys: ["paseo:claude/sonnet", "preset:gone", "preset:ok"],
  });
  const scheduler = new Scheduler({
    readSettings: async () => settings,
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async (key) => {
      if (key === "paseo:claude/sonnet") return "needs_host";
      if (key === "preset:gone") return "missing";
      return makeJob(key, "OK Preset");
    },
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const tickPromise = scheduler.tick();
  await waitFor(() => queue.jobs.length === 1);
  assert.equal(queue.jobs[0].target.key, "preset:ok");
  queue.finish(queue.active!.runId, "completed", "match");
  await tickPromise;
  assert.deepEqual(fakeStore.setLastRunCalls.map((item) => item.key), ["preset:ok"]);
  assert.deepEqual(fakeStore.setLastRunCalls[0].key, "preset:ok");
  assert.equal("paseo:claude/sonnet" in fakeStore.state.lastRuns, false);
  assert.equal("preset:gone" in fakeStore.state.lastRuns, false);
  const status = scheduler.status();
  assert.equal(status.waitingForHost, true);
  const byKey = new Map(status.targets.map((target) => [target.key, target]));
  assert.equal(byKey.get("paseo:claude/sonnet")?.missing, false);
  assert.equal(byKey.get("paseo:claude/sonnet")?.lastRunAt, null);
  assert.equal(byKey.get("preset:gone")?.missing, true);
  assert.equal(byKey.get("preset:ok")?.label, "OK Preset");
  assert.equal(byKey.get("preset:ok")?.lastRunAt, "2026-12-20T10:00:00.000Z");
  assert.equal(byKey.get("preset:ok")?.lastVerdict, "match");
});

test("start 注册每 60 秒计时器并调用 unref，close 清理计时器", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  let capturedFn: (() => void) | null = null;
  let capturedMs = 0;
  let unrefCalls = 0;
  let clearCalls = 0;
  const handle = {
    unref() {
      unrefCalls += 1;
    },
    clear() {
      clearCalls += 1;
    },
  };
  const scheduler = new Scheduler({
    readSettings: async () => fingerprintSettings.schema.parse({}),
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async () => "missing",
    now: () => new Date("2026-12-20T10:00:00.000Z"),
    setTimer: (fn, ms) => {
      capturedFn = fn;
      capturedMs = ms;
      return handle;
    },
  });
  scheduler.start();
  scheduler.start();
  assert.equal(typeof capturedFn, "function");
  assert.equal(capturedMs, 60_000);
  assert.equal(unrefCalls, 1);
  capturedFn?.();
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
  scheduler.close();
  assert.equal(clearCalls, 1);
});

test("串行入队前重新读取设置：禁用、移除目标与周期调整立即生效", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  fakeStore.state.lastRuns["preset:b"] = { at: "2026-12-20T00:00:00.000Z", verdict: null };
  let current = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleIntervalHours: 6,
    scheduleTargetKeys: ["preset:a", "preset:b", "preset:c", "preset:d"],
  });
  const scheduler = new Scheduler({
    readSettings: async () => current,
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async (key) => makeJob(key, `Label ${key}`),
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const tickPromise = scheduler.tick();
  await waitFor(() => queue.jobs.length === 1);
  assert.equal(queue.jobs[0].target.key, "preset:a");
  current = {
    ...current,
    scheduleIntervalHours: 24,
    scheduleTargetKeys: ["preset:a", "preset:b", "preset:c"],
  };
  queue.finish(queue.active!.runId, "completed", "match");
  await waitFor(() => queue.jobs.length === 2);
  assert.equal(queue.jobs[1].target.key, "preset:c");
  queue.finish(queue.active!.runId, "completed", "match");
  await tickPromise;
  assert.deepEqual(queue.jobs.map((job) => job.target.key), ["preset:a", "preset:c"]);

  const disabledStore = createFakeStore();
  const disabledQueue = new FakeQueue();
  let enabled = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleTargetKeys: ["preset:a", "preset:b"],
  });
  const disabledScheduler = new Scheduler({
    readSettings: async () => enabled,
    store: disabledStore.store,
    queue: disabledQueue as unknown as RunQueue,
    resolve: async (key) => makeJob(key, `Label ${key}`),
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const disabledTick = disabledScheduler.tick();
  await waitFor(() => disabledQueue.jobs.length === 1);
  enabled = { ...enabled, scheduleEnabled: false };
  disabledQueue.finish(disabledQueue.active!.runId, "completed", "match");
  await disabledTick;
  assert.deepEqual(disabledQueue.jobs.map((job) => job.target.key), ["preset:a"]);
  assert.equal(disabledScheduler.status().enabled, false);
  assert.equal(disabledScheduler.status().nextDueAt, null);
});

test("Scheduler.subscribe 主动推送 running、targets、nextDueAt 与 finally 状态变化", async () => {
  const fakeStore = createFakeStore();
  const queue = new FakeQueue();
  let current = fingerprintSettings.schema.parse({
    scheduleEnabled: true,
    scheduleIntervalHours: 6,
    scheduleTargetKeys: ["preset:a"],
  });
  const scheduler = new Scheduler({
    readSettings: async () => current,
    store: fakeStore.store,
    queue: queue as unknown as RunQueue,
    resolve: async (key) => makeJob(key, "Target A"),
    now: () => new Date("2026-12-20T10:00:00.000Z"),
  });
  const snapshots: SchedulerStatus[] = [];
  const stop = scheduler.subscribe(() => snapshots.push(scheduler.status()));
  const tickPromise = scheduler.tick();
  await waitFor(() => queue.jobs.length === 1);
  assert.ok(snapshots.some((snapshot) => snapshot.running === true));
  assert.ok(snapshots.some((snapshot) => snapshot.targets.some((target) => target.label === "Target A")));
  queue.finish(queue.active!.runId, "completed", "match");
  await tickPromise;
  const last = snapshots[snapshots.length - 1];
  assert.equal(last.running, false);
  assert.equal(last.nextDueAt, "2026-12-20T16:00:00.000Z");
  assert.equal(last.targets[0]?.lastRunAt, "2026-12-20T10:00:00.000Z");
  assert.equal(last.targets[0]?.lastVerdict, "match");
  const count = snapshots.length;
  stop();
  current = fingerprintSettings.schema.parse({ scheduleEnabled: false });
  await scheduler.tick();
  assert.equal(snapshots.length, count);
});
