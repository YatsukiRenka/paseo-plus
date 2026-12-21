import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { BankManager, type BankFs } from "../server/fingerprint-bank.ts";
import type {
  DetectorLike,
  FingerprintSdk,
  LoadOptions,
} from "../server/fingerprint-sdk.ts";
import { fingerprintSettings } from "../shared/settings.ts";

const cachePath = "/data/fp/bank-cache.bin";
const defaultUrls = ["https://primary.test/data/", "https://mirror.test/data/"];

function fakeDetector(builtAt: string): DetectorLike {
  return {
    builtAt,
    analyze() {
      throw new Error("not used");
    },
    async detect() {
      throw new Error("not used");
    },
  };
}

function settings(overrides: Record<string, unknown> = {}) {
  return fingerprintSettings.schema.parse(overrides);
}

function createSdk(
  loadDetector: (options: LoadOptions) => Promise<DetectorLike>,
): { sdk: FingerprintSdk; calls: LoadOptions[] } {
  const calls: LoadOptions[] = [];
  const sdk: FingerprintSdk = {
    async loadDetector(options) {
      calls.push(options);
      return await loadDetector(options);
    },
    generateChallenges: () => [],
    parseNumbers: () => [],
    buildRequest: () => ({ error: "not used" }),
    DEFAULT_DATA_URLS: defaultUrls,
  };
  return { sdk, calls };
}

function createFakeFs(initial: Record<string, number> = {}) {
  const files = new Map<string, number>(Object.entries(initial));
  const renames: { from: string; to: string }[] = [];
  const stats: string[] = [];
  const fs: BankFs = {
    async stat(path) {
      stats.push(path);
      if (!files.has(path)) {
        throw Object.assign(new Error(`ENOENT: ${path}`), { code: "ENOENT" });
      }
      return { mtimeMs: files.get(path)!, isFile: () => true };
    },
    async rename(from, to) {
      renames.push({ from, to });
      if (!files.has(from)) {
        throw Object.assign(new Error(`ENOENT: ${from}`), { code: "ENOENT" });
      }
      const mtime = files.get(from)!;
      files.delete(from);
      files.set(to, mtime);
    },
  };
  return { fs, files, renames, stats };
}

test("offline 模式不访问网络源，使用离线目录与 ttl 映射", async () => {
  const detector = fakeDetector("2026-12-01T00:00:00.000Z");
  const { sdk, calls } = createSdk(async () => detector);
  const fake = createFakeFs({ [cachePath]: 1000 });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings({
    bankMode: "offline",
    bankOfflineDir: "/offline/bank",
    bankAutoUpdate: true,
  });
  assert.equal(await manager.get(state), detector);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, "/offline/bank");
  assert.equal(calls[0].cache, cachePath);
  assert.equal(calls[0].ttl, 86_400);
  const status = manager.status(state);
  assert.equal(status.state, "ready");
  assert.equal(status.mode, "offline");
  assert.equal(status.sourceKind, "offline_dir");
  assert.equal(status.builtAt, detector.builtAt);
  assert.equal(status.cacheUpdatedAt, new Date(1000).toISOString());
  assert.equal(status.offlineDir, "/offline/bank");
  assert.equal(status.error, null);
  assert.deepEqual(status.sources, ["/offline/bank"]);

  const { sdk: sdk2, calls: calls2 } = createSdk(async () => detector);
  const manager2 = new BankManager({
    sdk: async () => sdk2,
    cachePath,
    fs: createFakeFs().fs,
  });
  await manager2.get(settings({ bankMode: "offline", bankOfflineDir: "/offline", bankAutoUpdate: false }));
  assert.equal(calls2[0].ttl, 3_153_600_000);

  const { sdk: sdk3, calls: calls3 } = createSdk(async () => detector);
  const manager3 = new BankManager({ sdk: async () => sdk3, cachePath, fs: createFakeFs().fs });
  await assert.rejects(
    manager3.get(settings({ bankMode: "offline", bankOfflineDir: "  " })),
    /未配置离线参考库目录/,
  );
  assert.equal(calls3.length, 0);
  assert.equal(manager3.status(settings({ bankMode: "offline" })).state, "error");
});

test("online 模式显式传 cache 与 ttl，无缓存成功为 remote 来源", async () => {
  const detector = fakeDetector("built-1");
  const fake = createFakeFs();
  const { sdk, calls } = createSdk(async (options) => {
    if (typeof options.cache === "string") fake.files.set(options.cache, 1234);
    return detector;
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings();
  assert.equal(await manager.get(state), detector);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].source, defaultUrls);
  assert.equal(calls[0].cache, cachePath);
  assert.equal(calls[0].ttl, 86_400);
  const status = manager.status(state);
  assert.equal(status.state, "ready");
  assert.equal(status.sourceKind, "remote");
  assert.equal(status.builtAt, "built-1");
  assert.equal(status.cacheUpdatedAt, new Date(1234).toISOString());
  assert.equal(status.error, null);
  assert.deepEqual(status.sources, defaultUrls);

  const { sdk: sdk2, calls: calls2 } = createSdk(async () => detector);
  const manager2 = new BankManager({ sdk: async () => sdk2, cachePath, fs: createFakeFs().fs });
  await manager2.get(settings({ bankAutoUpdate: false }));
  assert.equal(calls2[0].ttl, 3_153_600_000);
});

test("online 下载失败时回退离线目录，两者都失败则报错", async () => {
  const offlineDetector = fakeDetector("offline-built");
  const fake = createFakeFs();
  const { sdk, calls } = createSdk(async (options) => {
    if (Array.isArray(options.source)) throw new Error("network down");
    if (options.source === "/offline/dir") return offlineDetector;
    throw new Error("offline missing");
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings({ bankMode: "online", bankOfflineDir: "/offline/dir" });
  const detector = await manager.get(state);
  assert.equal(detector, offlineDetector);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].source, defaultUrls);
  assert.equal(calls[0].cache, cachePath);
  assert.equal(calls[1].source, "/offline/dir");
  assert.equal(calls[1].cache, cachePath);
  const status = manager.status(state);
  assert.equal(status.sourceKind, "offline_dir");
  assert.equal(status.builtAt, "offline-built");
  assert.equal(status.error, null);
  assert.equal(status.state, "ready");

  const { sdk: failingSdk } = createSdk(async () => {
    throw new Error("all failed");
  });
  const failing = new BankManager({
    sdk: async () => failingSdk,
    cachePath,
    fs: createFakeFs().fs,
  });
  await assert.rejects(
    failing.get(settings({ bankOfflineDir: "/offline/dir" })),
    /在线参考库加载失败.*离线目录加载失败/,
  );
  const failedStatus = failing.status(settings({ bankOfflineDir: "/offline/dir" }));
  assert.equal(failedStatus.state, "error");
  assert.match(failedStatus.error ?? "", /all failed/);
  assert.equal(failedStatus.builtAt, null);
});

test("已有缓存来源为 cache；autoUpdate 开启时 mtime 变化触发重载，关闭时不重载", async () => {
  const fake = createFakeFs({ [cachePath]: 1000 });
  let count = 0;
  const { sdk, calls } = createSdk(async () => {
    count += 1;
    return fakeDetector(`built-${count}`);
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings();
  const first = await manager.get(state);
  assert.equal(first.builtAt, "built-1");
  assert.equal(calls.length, 1);
  const status = manager.status(state);
  assert.equal(status.sourceKind, "cache");
  assert.equal(status.cacheUpdatedAt, new Date(1000).toISOString());

  fake.files.set(cachePath, 2000);
  const second = await manager.get(state);
  assert.equal(second.builtAt, "built-2");
  assert.equal(calls.length, 2);
  assert.equal(manager.status(state).cacheUpdatedAt, new Date(2000).toISOString());
  assert.equal(await manager.get(state), second);
  assert.equal(calls.length, 2);

  const fakeOff = createFakeFs({ [cachePath]: 1000 });
  let countOff = 0;
  const { sdk: sdkOff } = createSdk(async () => {
    countOff += 1;
    return fakeDetector(`off-${countOff}`);
  });
  const managerOff = new BankManager({ sdk: async () => sdkOff, cachePath, fs: fakeOff.fs });
  const offState = settings({ bankAutoUpdate: false });
  const a = await managerOff.get(offState);
  fakeOff.files.set(cachePath, 9999);
  const b = await managerOff.get(offState);
  assert.equal(a, b);
  assert.equal(countOff, 1);
});

test("强制刷新使用不存在的 staging 路径，成功后 rename 覆盖缓存", async () => {
  const fake = createFakeFs({ [cachePath]: 1000 });
  const { sdk, calls } = createSdk(async (options) => {
    if (typeof options.cache === "string" && options.cache !== cachePath) {
      fake.files.set(options.cache, 5000);
      return fakeDetector("refreshed-built");
    }
    return fakeDetector("old-built");
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings();
  await manager.get(state);
  assert.equal(calls.length, 1);
  const status = await manager.refresh(state);
  assert.equal(calls.length, 2);
  const stagingCall = calls[1];
  assert.notEqual(stagingCall.cache, cachePath);
  assert.match(String(stagingCall.cache), /^\/data\/fp\/bank-cache\.bin\.staging-/);
  assert.deepEqual(stagingCall.source, defaultUrls);
  assert.equal(stagingCall.ttl, 86_400);
  assert.equal(fake.renames.length, 1);
  assert.equal(fake.renames[0].from, stagingCall.cache);
  assert.equal(fake.renames[0].to, cachePath);
  assert.equal(status.error, null);
  assert.equal(status.builtAt, "refreshed-built");
  assert.equal(status.sourceKind, "remote");
  assert.equal(status.cacheUpdatedAt, new Date(5000).toISOString());
  assert.equal(status.refreshing, false);
  assert.equal(fake.files.get(cachePath), 5000);
});

test("强制刷新失败时保留旧数据与缓存文件并返回 error", async () => {
  const fake = createFakeFs({ [cachePath]: 1000 });
  let fail = false;
  const { sdk, calls } = createSdk(async () => {
    if (fail) throw new Error("download failed");
    return fakeDetector("old-built");
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings();
  const oldDetector = await manager.get(state);
  const beforeStatus = manager.status(state);
  fail = true;
  const status = await manager.refresh(state);
  assert.equal(calls.length, 2);
  assert.match(status.error ?? "", /下载失败|download failed/);
  assert.equal(status.builtAt, "old-built");
  assert.equal(status.cacheUpdatedAt, beforeStatus.cacheUpdatedAt);
  assert.equal(status.state, "ready");
  assert.equal(status.refreshing, false);
  assert.equal(fake.files.get(cachePath), 1000);
  assert.equal(fake.renames.length, 0);
  assert.equal(await manager.get(state), oldDetector);
});

test("checkDir 检查两个必备文件并返回缺失文件名", async () => {
  const fake = createFakeFs({ [join("/dir", "unified_bank.json")]: 1 });
  const manager = new BankManager({
    sdk: async () => createSdk(async () => fakeDetector("x")).sdk,
    cachePath,
    fs: fake.fs,
  });
  assert.deepEqual(await manager.checkDir("/dir"), {
    ok: false,
    missing: ["shared_detector.bin"],
  });
  fake.files.set(join("/dir", "shared_detector.bin"), 2);
  assert.deepEqual(await manager.checkDir("/dir"), { ok: true, missing: [] });
  assert.deepEqual(await manager.checkDir("/empty"), {
    ok: false,
    missing: ["unified_bank.json", "shared_detector.bin"],
  });
});

test("BankManager 订阅在加载时收到状态变化且可退订", async () => {
  const fake = createFakeFs();
  const { sdk } = createSdk(async () => fakeDetector("built"));
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  let calls = 0;
  const stop = manager.subscribe(() => {
    calls += 1;
  });
  await manager.get(settings());
  assert.ok(calls >= 2);
  const before = calls;
  stop();
  await manager.refresh(settings());
  assert.equal(calls, before);
});

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
  }
}

test("离线加载、刷新、目录检查与在线回退都拒绝 URL、scheme 与 UNC 路径", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error("network forbidden");
  }) as typeof fetch;
  try {
    const invalidDirs = [
      "https://example.invalid/bank",
      "http://example.invalid/bank",
      "file:///C:/bank",
      "//server/share/bank",
      "\\\\server\\share\\bank",
      "/\\host\\share",
      "\\/host/share",
    ];
    for (const bad of invalidDirs) {
      let loadCalls = 0;
      const manager = new BankManager({
        sdk: async () => {
          const { sdk } = createSdk(async () => {
            loadCalls += 1;
            return fakeDetector("unexpected");
          });
          return sdk;
        },
        cachePath,
        fs: createFakeFs().fs,
      });
      const state = settings({ bankMode: "offline", bankOfflineDir: bad });
      await assert.rejects(manager.get(state), /本机路径|网络共享路径/, bad);
      assert.equal(loadCalls, 0, bad);
      const refreshed = await manager.refresh(state);
      assert.equal(loadCalls, 0, bad);
      assert.match(refreshed.error ?? "", /参考库刷新失败/, bad);
      await assert.rejects(manager.checkDir(bad), /本机路径|网络共享路径/, bad);
    }
    const calls: LoadOptions[] = [];
    const { sdk } = createSdk(async () => {
      calls.push({ source: "loader-called" });
      throw new Error("online down");
    });
    const online = new BankManager({ sdk: async () => sdk, cachePath, fs: createFakeFs().fs });
    await assert.rejects(
      online.get(settings({ bankMode: "online", bankOfflineDir: "https://example.invalid/bank" })),
      /离线目录加载失败/,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls.some((call) => call.source === "https://example.invalid/bank"), false);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("autoUpdate 到期重新加载，设置变化或离线回退到期都会重新检查", async () => {
  let clock = 1_000_000;
  const fake = createFakeFs({ [cachePath]: 1000 });
  let count = 0;
  const { sdk, calls } = createSdk(async () => {
    count += 1;
    return fakeDetector(`built-${count}`);
  });
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs, now: () => clock });
  const state = settings({ bankAutoUpdate: true });
  const first = await manager.get(state);
  assert.equal(first.builtAt, "built-1");
  clock += 86_400_000 - 1;
  assert.equal(await manager.get(state), first);
  assert.equal(calls.length, 1);
  clock += 1;
  const second = await manager.get(state);
  assert.equal(second.builtAt, "built-2");
  assert.equal(calls.length, 2);

  const changedDir = settings({ bankAutoUpdate: true, bankOfflineDir: "/new/offline" });
  const third = await manager.get(changedDir);
  assert.equal(third.builtAt, "built-3");
  assert.equal(calls.length, 3);

  const manual = settings({ bankAutoUpdate: false });
  const fourth = await manager.get(manual);
  assert.equal(fourth.builtAt, "built-4");
  const manualCalls = calls.length;
  clock += 1_000_000_000;
  assert.equal(await manager.get(manual), fourth);
  assert.equal(calls.length, manualCalls);

  let onlineAttempts = 0;
  const fakeFallback = createFakeFs();
  const { sdk: fallbackSdk, calls: fallbackCalls } = createSdk(async (options) => {
    if (Array.isArray(options.source)) {
      onlineAttempts += 1;
      throw new Error("network down");
    }
    return fakeDetector("offline-built");
  });
  let fallbackClock = 10_000_000;
  const fallback = new BankManager({
    sdk: async () => fallbackSdk,
    cachePath,
    fs: fakeFallback.fs,
    now: () => fallbackClock,
  });
  const onlineState = settings({
    bankMode: "online",
    bankOfflineDir: "/offline/bank",
    bankAutoUpdate: true,
  });
  const offlineFirst = await fallback.get(onlineState);
  assert.equal(offlineFirst.builtAt, "offline-built");
  assert.equal(onlineAttempts, 1);
  assert.equal(fallbackCalls.length, 2);
  fallbackClock += 86_400_000 - 1;
  assert.equal(await fallback.get(onlineState), offlineFirst);
  assert.equal(onlineAttempts, 1);
  fallbackClock += 1;
  await fallback.get(onlineState);
  assert.equal(onlineAttempts, 2);
  assert.equal(fallbackCalls.length, 4);
});

test("并发加载与刷新串行执行，旧加载不覆盖新刷新且 refreshing 保持到最新刷新结束", async () => {
  const fake = createFakeFs();
  const pending: { options: LoadOptions; resolve: (detector: DetectorLike) => void }[] = [];
  const { sdk } = createSdk(
    async (options) =>
      await new Promise<DetectorLike>((resolve) => {
        pending.push({ options, resolve });
      }),
  );
  const manager = new BankManager({ sdk: async () => sdk, cachePath, fs: fake.fs });
  const state = settings();
  const getPromise = manager.get(state);
  await waitFor(() => pending.length === 1);
  assert.equal(manager.status(state).refreshing, false);
  const refreshPromise = manager.refresh(state);
  assert.equal(manager.status(state).refreshing, true);
  await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
  assert.equal(pending.length, 1, "刷新应等待前一个加载完成后再调用 SDK");
  pending[0].resolve(fakeDetector("stale-load"));
  const loaded = await getPromise;
  assert.equal(loaded.builtAt, "stale-load");
  await waitFor(() => pending.length === 2);
  assert.equal(manager.status(state).refreshing, true);
  const refreshOptions = pending[1].options;
  if (typeof refreshOptions.cache === "string") fake.files.set(refreshOptions.cache, 5000);
  pending[1].resolve(fakeDetector("fresh-refresh"));
  const refreshed = await refreshPromise;
  assert.equal(refreshed.builtAt, "fresh-refresh");
  assert.equal(refreshed.refreshing, false);
  assert.equal(manager.status(state).builtAt, "fresh-refresh");
  assert.equal((await manager.get(state)).builtAt, "fresh-refresh");
});
