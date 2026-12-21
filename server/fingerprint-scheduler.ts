import type {
  RunView,
  SchedulerStatus,
} from "../shared/fingerprint-schema.ts";
import type { FingerprintSettings } from "../shared/settings.ts";
import type { ResolvedJob, RunQueue } from "./fingerprint-runner.ts";
import type { FingerprintStore } from "./fingerprint-store.ts";

export function dueTargets(
  keys: readonly string[],
  lastRuns: Record<string, string>,
  intervalHours: number,
  now: number,
): string[] {
  const intervalMs = intervalHours * 3_600_000;
  return keys.filter((key) => {
    const at = lastRuns[key];
    if (at === undefined) return true;
    const last = Date.parse(at);
    if (Number.isNaN(last)) return true;
    if (now < last) return true;
    return now - last >= intervalMs;
  });
}

function lastRunsOf(state: { lastRuns: Record<string, { at: string }> }): Record<string, string> {
  const lastRuns: Record<string, string> = {};
  for (const [key, entry] of Object.entries(state.lastRuns)) {
    lastRuns[key] = entry.at;
  }
  return lastRuns;
}

function isDue(
  key: string,
  settings: FingerprintSettings,
  state: { lastRuns: Record<string, { at: string }> },
  now: Date,
): boolean {
  return (
    dueTargets(
      [key],
      lastRunsOf(state),
      settings.scheduleIntervalHours,
      now.getTime(),
    ).length > 0
  );
}

export interface SchedulerDeps {
  readSettings(): Promise<FingerprintSettings>;
  store: FingerprintStore;
  queue: RunQueue;
  resolve(key: string): Promise<ResolvedJob | "missing" | "needs_host">;
  now(): Date;
  setTimer?: (fn: () => void, ms: number) => unknown;
  tickMs?: number;
}

interface TargetStatus {
  key: string;
  label: string | null;
  missing: boolean;
  lastRunAt: string | null;
  lastVerdict: SchedulerStatus["targets"][number]["lastVerdict"];
}

export class Scheduler {
  private readonly deps: SchedulerDeps;
  private timer: unknown = null;
  private closed = false;
  private ticking = false;
  private busy = false;
  private waitingForHost = false;
  private nextDueAt: string | null = null;
  private settings: FingerprintSettings | null = null;
  private targets: TargetStatus[] = [];
  private readonly waiters = new Set<() => void>();
  private readonly listeners = new Set<() => void>();

  constructor(deps: SchedulerDeps) {
    this.deps = deps;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    if (this.closed || this.timer !== null) return;
    const register =
      this.deps.setTimer ??
      ((fn: () => void, ms: number) => setInterval(fn, ms));
    const handle = register(() => {
      void this.tick().catch((error) => {
        console.error("fingerprint: scheduler tick failed", error);
      });
    }, this.deps.tickMs ?? 60_000);
    this.timer = handle;
    if (
      handle !== null &&
      handle !== undefined &&
      typeof (handle as { unref?: () => void }).unref === "function"
    ) {
      (handle as { unref: () => void }).unref();
    }
  }

  async tick(): Promise<void> {
    if (this.closed || this.ticking) return;
    this.ticking = true;
    this.busy = true;
    this.emit();
    try {
      let settings = await this.readFreshSettings();
      if (!settings || this.closed) return;
      if (!settings.scheduleEnabled) {
        this.waitingForHost = false;
        this.nextDueAt = null;
        this.refreshTargets(settings, { lastRuns: {} });
        this.emit();
        return;
      }
      const snapshot = this.deps.queue.snapshot();
      const hasScheduled =
        snapshot.active?.trigger === "scheduled" ||
        snapshot.queued.some((run) => run.trigger === "scheduled");
      if (hasScheduled) return;
      const state = await this.deps.store.state.get();
      if (this.closed) return;
      this.refreshTargets(settings, state);
      this.waitingForHost = false;
      this.emit();
      const processed = new Set<string>();
      for (;;) {
        if (this.closed) break;
        const beforeResolve = await this.readFreshSettings();
        if (!beforeResolve || this.closed) return;
        if (!beforeResolve.scheduleEnabled) {
          this.waitingForHost = false;
          this.nextDueAt = null;
          this.refreshTargets(beforeResolve, { lastRuns: {} });
          this.emit();
          return;
        }
        const currentState = await this.deps.store.state.get();
        if (this.closed) return;
        const dueNow = dueTargets(
          beforeResolve.scheduleTargetKeys,
          lastRunsOf(currentState),
          beforeResolve.scheduleIntervalHours,
          this.deps.now().getTime(),
        );
        const key = dueNow.find((candidate) => !processed.has(candidate));
        if (!key) {
          this.refreshTargets(beforeResolve, currentState);
          break;
        }
        processed.add(key);
        let resolved: ResolvedJob | "missing" | "needs_host";
        try {
          resolved = await this.deps.resolve(key);
        } catch (error) {
          console.error("fingerprint: resolve scheduled target failed", error);
          continue;
        }
        if (this.closed) break;
        const beforeEnqueue = await this.readFreshSettings();
        if (!beforeEnqueue || this.closed) return;
        if (!beforeEnqueue.scheduleEnabled) {
          this.waitingForHost = false;
          this.nextDueAt = null;
          this.refreshTargets(beforeEnqueue, { lastRuns: {} });
          this.emit();
          return;
        }
        const enqueueState = await this.deps.store.state.get();
        if (this.closed) return;
        if (
          !beforeEnqueue.scheduleTargetKeys.includes(key) ||
          !isDue(key, beforeEnqueue, enqueueState, this.deps.now())
        ) {
          this.refreshTargets(beforeEnqueue, enqueueState);
          this.emit();
          continue;
        }
        if (resolved === "missing") {
          this.updateTarget(key, { missing: true, label: null });
          this.emit();
          continue;
        }
        if (resolved === "needs_host") {
          this.waitingForHost = true;
          this.updateTarget(key, { missing: false });
          this.emit();
          continue;
        }
        this.updateTarget(key, { label: resolved.target.label, missing: false });
        this.emit();
        const job: ResolvedJob = {
          ...resolved,
          trigger: "scheduled",
          options: {
            ...resolved.options,
            count: 3,
            effort: "",
          },
        };
        let runView: RunView;
        try {
          runView = this.deps.queue.enqueue(job);
        } catch (error) {
          console.error("fingerprint: enqueue scheduled run failed", error);
          break;
        }
        const finished = await this.waitForRun(runView.runId);
        if (this.closed) break;
        if (!finished || finished.state === "cancelled") continue;
        const at = finished.finishedAt ?? this.deps.now().toISOString();
        await this.deps.store.state.setLastRun(key, at, finished.verdict);
        this.updateTarget(key, { lastRunAt: at, lastVerdict: finished.verdict });
        this.emit();
      }
      if (!this.closed) {
        settings = await this.readFreshSettings();
        if (!settings || this.closed) return;
        const latest = await this.deps.store.state.get();
        this.refreshTargets(settings, latest);
        this.computeNextDue(settings, latest);
        this.emit();
      }
    } finally {
      this.ticking = false;
      this.busy = false;
      this.emit();
    }
  }

  private async readFreshSettings(): Promise<FingerprintSettings | null> {
    let settings: FingerprintSettings;
    try {
      settings = await this.deps.readSettings();
    } catch {
      this.settings = null;
      this.waitingForHost = false;
      this.nextDueAt = null;
      this.targets = [];
      this.emit();
      return null;
    }
    this.settings = settings;
    return settings;
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("fingerprint: scheduler status push failed", error);
      }
    }
  }

  status(): SchedulerStatus {
    return {
      enabled: this.settings?.scheduleEnabled ?? false,
      intervalHours: this.settings?.scheduleIntervalHours ?? 24,
      running: this.busy,
      waitingForHost: this.waitingForHost,
      nextDueAt: this.nextDueAt,
      targets: this.targets.map((target) => ({ ...target })),
    };
  }

  close(): void {
    this.closed = true;
    if (this.timer !== null) {
      const handle = this.timer as { clear?: () => void };
      if (handle && typeof handle.clear === "function") {
        handle.clear();
      } else {
        try {
          clearInterval(this.timer as ReturnType<typeof setInterval>);
        } catch {
          // Ignore injected timer handles that cannot be cleared globally.
        }
      }
      this.timer = null;
    }
    for (const release of [...this.waiters]) release();
    this.waiters.clear();
  }

  private waitForRun(runId: string): Promise<RunView | null> {
    const initial = this.deps.queue.snapshot();
    if (initial.lastFinished?.runId === runId) return Promise.resolve(initial.lastFinished);
    if (this.closed) return Promise.resolve(null);
    return new Promise<RunView | null>((resolve) => {
      let settled = false;
      let stop: (() => void) | null = null;
      const finish = (value: RunView | null) => {
        if (settled) return;
        settled = true;
        stop?.();
        this.waiters.delete(onClose);
        resolve(value);
      };
      const onClose = () => finish(null);
      this.waiters.add(onClose);
      stop = this.deps.queue.subscribe(() => {
        const snapshot = this.deps.queue.snapshot();
        if (snapshot.lastFinished?.runId === runId) finish(snapshot.lastFinished);
      });
      const recheck = this.deps.queue.snapshot();
      if (recheck.lastFinished?.runId === runId) finish(recheck.lastFinished);
    });
  }

  private refreshTargets(
    settings: FingerprintSettings,
    state: { lastRuns: Record<string, { at: string; verdict: SchedulerStatus["targets"][number]["lastVerdict"] }> },
  ): void {
    const previous = new Map(this.targets.map((target) => [target.key, target]));
    this.targets = settings.scheduleTargetKeys.map((key) => {
      const prior = previous.get(key);
      const run = state.lastRuns[key];
      return {
        key,
        label: prior?.label ?? null,
        missing: prior?.missing ?? false,
        lastRunAt: run?.at ?? null,
        lastVerdict: run?.verdict ?? null,
      };
    });
  }

  private updateTarget(key: string, patch: Partial<TargetStatus>): void {
    const index = this.targets.findIndex((target) => target.key === key);
    if (index >= 0) {
      this.targets[index] = { ...this.targets[index], ...patch };
    } else {
      this.targets.push({
        key,
        label: null,
        missing: false,
        lastRunAt: null,
        lastVerdict: null,
        ...patch,
      });
    }
  }

  private computeNextDue(
    settings: FingerprintSettings,
    state: { lastRuns: Record<string, { at: string; verdict: SchedulerStatus["targets"][number]["lastVerdict"] }> },
  ): void {
    if (!settings.scheduleEnabled || settings.scheduleTargetKeys.length === 0) {
      this.nextDueAt = null;
      return;
    }
    const intervalMs = settings.scheduleIntervalHours * 3_600_000;
    const nowMs = this.deps.now().getTime();
    const missing = new Set(this.targets.filter((target) => target.missing).map((target) => target.key));
    let earliest = Number.POSITIVE_INFINITY;
    for (const key of settings.scheduleTargetKeys) {
      if (missing.has(key)) continue;
      const at = state.lastRuns[key]?.at;
      const last = at ? Date.parse(at) : Number.NaN;
      const dueAt = Number.isNaN(last) ? nowMs : nowMs < last ? nowMs : last + intervalMs;
      if (dueAt < earliest) earliest = dueAt;
    }
    this.nextDueAt = Number.isFinite(earliest) ? new Date(earliest).toISOString() : null;
  }
}
