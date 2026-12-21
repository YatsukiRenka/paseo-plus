import { randomUUID } from "node:crypto";
import { rename, stat } from "node:fs/promises";
import { join } from "node:path";
import type { BankStatus } from "../shared/fingerprint-schema.ts";
import type { FingerprintSettings } from "../shared/settings.ts";
import type { DetectorLike, FingerprintSdk } from "./fingerprint-sdk.ts";

export interface BankFs {
  stat(path: string): Promise<{ mtimeMs?: number; mtime?: Date; isFile?: () => boolean }>;
  rename(from: string, to: string): Promise<void>;
}

const defaultFs: BankFs = {
  async stat(path) {
    return await stat(path);
  },
  async rename(from, to) {
    await rename(from, to);
  },
};

const REQUIRED_BANK_FILES = ["unified_bank.json", "shared_detector.bin"] as const;
const AUTO_UPDATE_INTERVAL_MS = 86_400_000;
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]+:/;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mtimeOf(info: { mtimeMs?: number; mtime?: Date }): number | null {
  if (typeof info.mtimeMs === "number" && Number.isFinite(info.mtimeMs)) return info.mtimeMs;
  if (info.mtime instanceof Date) return info.mtime.getTime();
  return null;
}

function localDirectory(input: string): string {
  const dir = input.trim();
  if (!dir) throw new Error("未配置离线参考库目录");
  if (/^[\\/]{2}/.test(dir)) {
    throw new Error("离线参考库目录不能使用网络共享路径");
  }
  if (URL_SCHEME.test(dir)) {
    throw new Error("离线参考库目录必须是本机路径，不能使用 URL");
  }
  return dir;
}

export class BankManager {
  private readonly sdkLoader: () => Promise<FingerprintSdk>;
  private readonly cachePath: string;
  private readonly fs: BankFs;
  private readonly now: () => number;
  private sdkPromise: Promise<FingerprintSdk> | null = null;
  private detector: DetectorLike | null = null;
  private loadedKey: string | null = null;
  private lastCheckedAt: number | null = null;
  private state: BankStatus["state"] = "unloaded";
  private sourceKind: BankStatus["sourceKind"] = null;
  private builtAt: string | null = null;
  private cacheUpdatedAt: string | null = null;
  private cacheMtimeMs: number | null = null;
  private refreshing = false;
  private refreshPending = 0;
  private error: string | null = null;
  private sources: string[] = [];
  private operation: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<() => void>();

  constructor(deps: {
    sdk: () => Promise<FingerprintSdk>;
    cachePath: string;
    fs?: BankFs;
    now?: () => number;
  }) {
    this.sdkLoader = deps.sdk;
    this.cachePath = deps.cachePath;
    this.fs = deps.fs ?? defaultFs;
    this.now = deps.now ?? Date.now;
  }

  async getSdk(): Promise<FingerprintSdk> {
    if (!this.sdkPromise) this.sdkPromise = this.sdkLoader();
    return this.sdkPromise;
  }

  status(s: FingerprintSettings): BankStatus {
    return {
      state: this.state,
      mode: s.bankMode,
      sourceKind: this.sourceKind,
      builtAt: this.builtAt,
      cacheUpdatedAt: this.cacheUpdatedAt,
      offlineDir: s.bankOfflineDir,
      autoUpdate: s.bankAutoUpdate,
      refreshing: this.refreshing,
      error: this.error,
      sources: [...this.sources],
    };
  }

  async get(s: FingerprintSettings): Promise<DetectorLike> {
    return await this.serialize(() => this.getLoaded(s));
  }

  async refresh(s: FingerprintSettings): Promise<BankStatus> {
    this.refreshPending += 1;
    this.refreshing = true;
    this.error = null;
    this.emit();
    try {
      await this.serialize(async () => {
        try {
          if (s.bankMode === "offline") {
            await this.refreshOffline(s);
          } else {
            await this.refreshOnline(s);
          }
        } catch (error) {
          this.error = `参考库刷新失败：${errorMessage(error)}`;
          if (!this.detector) this.state = "error";
        }
      });
    } finally {
      this.refreshPending -= 1;
      this.refreshing = this.refreshPending > 0;
      this.emit();
    }
    return this.status(s);
  }

  async checkDir(dir: string): Promise<{ ok: boolean; missing: string[] }> {
    const local = localDirectory(dir);
    const missing: string[] = [];
    for (const name of REQUIRED_BANK_FILES) {
      try {
        const info = await this.fs.stat(join(local, name));
        if (typeof info.isFile === "function" && !info.isFile()) {
          missing.push(name);
        }
      } catch {
        missing.push(name);
      }
    }
    return { ok: missing.length === 0, missing };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private serialize<T>(task: () => Promise<T>): Promise<T> {
    const run = this.operation.then(task, task);
    this.operation = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async getLoaded(s: FingerprintSettings): Promise<DetectorLike> {
    const key = this.keyFor(s);
    if (this.detector && this.loadedKey === key) {
      const due =
        s.bankAutoUpdate &&
        this.lastCheckedAt !== null &&
        this.now() - this.lastCheckedAt >= AUTO_UPDATE_INTERVAL_MS;
      if (due) {
        return s.bankMode === "offline" ? await this.loadOffline(s) : await this.loadOnline(s);
      }
      if (s.bankMode === "online" && s.bankAutoUpdate) {
        const mtime = await this.cacheMtimeMsOf();
        if (mtime !== null && mtime !== this.cacheMtimeMs) {
          return await this.loadOnline(s);
        }
      }
      return this.detector;
    }
    if (s.bankMode === "offline") return await this.loadOffline(s);
    return await this.loadOnline(s);
  }

  private keyFor(s: FingerprintSettings): string {
    return `${s.bankMode}|${s.bankAutoUpdate ? "auto" : "manual"}|${s.bankOfflineDir.trim()}|${this.sourceKind ?? "none"}`;
  }

  private ttlFor(s: FingerprintSettings): number {
    return s.bankAutoUpdate ? 86_400 : 3_153_600_000;
  }

  private async cacheMtimeMsOf(): Promise<number | null> {
    try {
      const info = await this.fs.stat(this.cachePath);
      return mtimeOf(info);
    } catch {
      return null;
    }
  }

  private async loadOnline(s: FingerprintSettings): Promise<DetectorLike> {
    const sdk = await this.getSdk();
    const sources = [...sdk.DEFAULT_DATA_URLS];
    const ttl = this.ttlFor(s);
    const before = await this.cacheMtimeMsOf();
    const hadCache = before !== null;
    this.state = "loading";
    this.error = null;
    this.sources = sources;
    this.lastCheckedAt = this.now();
    this.emit();
    try {
      const detector = await sdk.loadDetector({ source: sources, cache: this.cachePath, ttl });
      const after = await this.cacheMtimeMsOf();
      this.detector = detector;
      this.state = "ready";
      this.sourceKind = hadCache ? "cache" : "remote";
      this.loadedKey = this.keyFor(s);
      this.builtAt = detector.builtAt;
      const effectiveMtime = after ?? before;
      this.cacheMtimeMs = effectiveMtime;
      this.cacheUpdatedAt =
        effectiveMtime !== null
          ? new Date(effectiveMtime).toISOString()
          : new Date(this.now()).toISOString();
      this.error = null;
      this.emit();
      return detector;
    } catch (onlineError) {
      const rawOfflineDir = s.bankOfflineDir.trim();
      if (rawOfflineDir) {
        try {
          const offlineDir = localDirectory(rawOfflineDir);
          const detector = await sdk.loadDetector({ source: offlineDir, cache: this.cachePath, ttl });
          const mtime = await this.cacheMtimeMsOf();
          this.detector = detector;
          this.state = "ready";
          this.sourceKind = "offline_dir";
          this.loadedKey = this.keyFor(s);
          this.lastCheckedAt = this.now();
          this.builtAt = detector.builtAt;
          const effectiveMtime = mtime ?? before;
          this.cacheMtimeMs = effectiveMtime;
          this.cacheUpdatedAt =
            effectiveMtime !== null ? new Date(effectiveMtime).toISOString() : null;
          this.sources = [offlineDir];
          this.error = null;
          this.emit();
          return detector;
        } catch (offlineError) {
          const message = `在线参考库加载失败：${errorMessage(onlineError)}；离线目录加载失败：${errorMessage(offlineError)}`;
          this.state = "error";
          this.error = message;
          this.emit();
          throw new Error(message);
        }
      }
      const message = `在线参考库加载失败：${errorMessage(onlineError)}`;
      this.state = "error";
      this.error = message;
      this.emit();
      throw new Error(message);
    }
  }

  private async loadOffline(s: FingerprintSettings): Promise<DetectorLike> {
    let dir: string;
    try {
      dir = localDirectory(s.bankOfflineDir);
    } catch (error) {
      const message = errorMessage(error);
      this.sources = [];
      this.error = message;
      this.state = "error";
      this.emit();
      throw new Error(message);
    }
    this.sources = [dir];
    this.error = null;
    const sdk = await this.getSdk();
    const ttl = this.ttlFor(s);
    this.state = "loading";
    this.lastCheckedAt = this.now();
    this.emit();
    try {
      const detector = await sdk.loadDetector({ source: dir, cache: this.cachePath, ttl });
      const mtime = await this.cacheMtimeMsOf();
      this.detector = detector;
      this.state = "ready";
      this.sourceKind = "offline_dir";
      this.loadedKey = this.keyFor(s);
      this.builtAt = detector.builtAt;
      this.cacheMtimeMs = mtime;
      this.cacheUpdatedAt = mtime !== null ? new Date(mtime).toISOString() : null;
      this.error = null;
      this.emit();
      return detector;
    } catch (error) {
      const message = `离线参考库加载失败：${errorMessage(error)}`;
      this.state = "error";
      this.error = message;
      this.emit();
      throw new Error(message);
    }
  }

  private async refreshOffline(s: FingerprintSettings): Promise<void> {
    const dir = localDirectory(s.bankOfflineDir);
    const sdk = await this.getSdk();
    const ttl = this.ttlFor(s);
    this.lastCheckedAt = this.now();
    const detector = await sdk.loadDetector({ source: dir, cache: this.cachePath, ttl });
    const mtime = await this.cacheMtimeMsOf();
    this.detector = detector;
    this.state = "ready";
    this.sourceKind = "offline_dir";
    this.loadedKey = this.keyFor(s);
    this.builtAt = detector.builtAt;
    this.cacheMtimeMs = mtime;
    this.cacheUpdatedAt = mtime !== null ? new Date(mtime).toISOString() : null;
    this.sources = [dir];
    this.error = null;
  }

  private async refreshOnline(s: FingerprintSettings): Promise<void> {
    const sdk = await this.getSdk();
    const sources = [...sdk.DEFAULT_DATA_URLS];
    const staging = `${this.cachePath}.staging-${randomUUID()}`;
    this.lastCheckedAt = this.now();
    const detector = await sdk.loadDetector({
      source: sources,
      cache: staging,
      ttl: this.ttlFor(s),
    });
    await this.fs.rename(staging, this.cachePath);
    const mtime = await this.cacheMtimeMsOf();
    this.detector = detector;
    this.state = "ready";
    this.sourceKind = "remote";
    this.loadedKey = this.keyFor(s);
    this.builtAt = detector.builtAt;
    this.cacheMtimeMs = mtime;
    this.cacheUpdatedAt = new Date(mtime ?? this.now()).toISOString();
    this.sources = sources;
    this.error = null;
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        console.error("fingerprint: bank status push failed", error);
      }
    }
  }
}
