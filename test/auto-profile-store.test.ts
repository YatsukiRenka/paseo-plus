import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import contribute from "../index.server.ts";
import { AutoProfileStateStore } from "../server/auto-profile-store.ts";
import {
  getAutoProfileStateRpc,
  setLastSelectedProfileRpc,
  watchAutoProfileStateSubscription,
  type AutoProfileState,
} from "../shared/auto-profile-rpc.ts";
import {
  autoProfileSettings,
  fingerprintSettings,
  worktreePlacementSettings,
} from "../shared/settings.ts";

async function fixture(prefix = "state-") {
  const base = resolve(".temp", "auto-profile-tests");
  await mkdir(base, { recursive: true });
  return mkdtemp(join(base, prefix));
}

test("状态文件缺失时默认无记忆，路径位于 paseo-plus 插件数据目录", async () => {
  const root = await fixture();
  const store = new AutoProfileStateStore(root);
  assert.equal(store.filePath, join(root, "plugin-data", "paseo-plus", "auto-profile.json"));
  assert.deepEqual(await store.get(), { lastSelectedProfileId: null });
  await store.close();
});

test("原子写入、重新加载、取消订阅与相同值不通知", async () => {
  const root = await fixture();
  const store = new AutoProfileStateStore(root);
  const received: AutoProfileState[] = [];
  const stop = store.subscribe((state) => { received.push(state); });
  await store.setLastSelectedProfileId("lead");
  assert.deepEqual(JSON.parse(await readFile(store.filePath, "utf8")), { lastSelectedProfileId: "lead" });
  assert.deepEqual(await readdir(dirname(store.filePath)), ["auto-profile.json"]);
  const restored = new AutoProfileStateStore(root);
  assert.deepEqual(await restored.get(), { lastSelectedProfileId: "lead" });
  await restored.close();
  stop();
  await store.setLastSelectedProfileId("lead");
  await store.setLastSelectedProfileId(null);
  assert.deepEqual(received, [{ lastSelectedProfileId: "lead" }]);
  await store.close();
});

test("并发写入串行执行并按顺序广播", async () => {
  const root = await fixture();
  const store = new AutoProfileStateStore(root);
  const received: AutoProfileState[] = [];
  store.subscribe((state) => { received.push(state); });
  await Promise.all([store.setLastSelectedProfileId("lead"), store.setLastSelectedProfileId("reviewer")]);
  assert.deepEqual(received, [{ lastSelectedProfileId: "lead" }, { lastSelectedProfileId: "reviewer" }]);
  assert.deepEqual(await store.get(), { lastSelectedProfileId: "reviewer" });
  await store.close();
});

test("订阅者同步或异步抛错不影响提交与其他订阅者", async () => {
  const root = await fixture();
  const store = new AutoProfileStateStore(root);
  const asyncFailure = new Error("disconnected");
  const syncFailure = new Error("closed");
  const logs: unknown[][] = [];
  const originalError = console.error;
  console.error = (...args: unknown[]) => { logs.push(args); };
  const listener: AutoProfileState[] = [];
  try {
    store.subscribe(async () => { throw asyncFailure; });
    store.subscribe(() => { throw syncFailure; });
    store.subscribe((state) => { listener.push(state); });
    await store.setLastSelectedProfileId("lead");
    await store.setLastSelectedProfileId("reviewer");
    assert.deepEqual(JSON.parse(await readFile(store.filePath, "utf8")), { lastSelectedProfileId: "reviewer" });
    assert.deepEqual(listener, [{ lastSelectedProfileId: "lead" }, { lastSelectedProfileId: "reviewer" }]);
    const failures = logs.filter(([message]) => message === "auto-profile: state subscription push failed");
    assert.equal(failures.length, 4);
    assert.ok(failures.some(([, reason]) => reason === asyncFailure));
    assert.ok(failures.some(([, reason]) => reason === syncFailure));
  } finally {
    console.error = originalError;
    await store.close();
  }
});

test("旧版自动配置文件作为回退读取，下次写入迁移到新路径", async () => {
  const root = await fixture();
  const legacyPath = join(root, "plugin-data", "auto-profile", "state.json");
  await mkdir(dirname(legacyPath), { recursive: true });
  await writeFile(legacyPath, JSON.stringify({ lastSelectedProfileId: "legacy" }));
  const store = new AutoProfileStateStore(root);
  assert.deepEqual(await store.get(), { lastSelectedProfileId: "legacy" });
  await store.setLastSelectedProfileId("next");
  assert.deepEqual(JSON.parse(await readFile(store.filePath, "utf8")), { lastSelectedProfileId: "next" });
  assert.equal(await readFile(legacyPath, "utf8"), JSON.stringify({ lastSelectedProfileId: "legacy" }));
  const restored = new AutoProfileStateStore(root);
  assert.deepEqual(await restored.get(), { lastSelectedProfileId: "next" });
  await restored.close();
  await store.close();
});

test("损坏或非法的旧版状态被忽略，新文件损坏时仍抛出", async () => {
  for (const raw of ["broken JSON", JSON.stringify({ lastSelectedProfileId: 1 })]) {
    const root = await fixture("legacy-bad-");
    const legacyPath = join(root, "plugin-data", "auto-profile", "state.json");
    await mkdir(dirname(legacyPath), { recursive: true });
    await writeFile(legacyPath, raw);
    const store = new AutoProfileStateStore(root);
    assert.deepEqual(await store.get(), { lastSelectedProfileId: null });
    await store.setLastSelectedProfileId("lead");
    assert.deepEqual(JSON.parse(await readFile(store.filePath, "utf8")), { lastSelectedProfileId: "lead" });
    await store.close();
  }

  for (const raw of ["broken JSON", JSON.stringify({ lastSelectedProfileId: 1 })]) {
    const root = await fixture("primary-bad-");
    const filePath = join(root, "plugin-data", "paseo-plus", "auto-profile.json");
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(filePath, raw);
    const store = new AutoProfileStateStore(root);
    await assert.rejects(store.get());
    await assert.rejects(store.setLastSelectedProfileId("lead"));
    await store.close();
    assert.equal(await readFile(filePath, "utf8"), raw);
  }
});

test("写入文件系统失败时抛出错误并仍可安全关闭", async () => {
  const root = await fixture();
  const store = new AutoProfileStateStore(root);
  await store.get();
  await writeFile(join(root, "plugin-data"), "not a directory");
  await assert.rejects(store.setLastSelectedProfileId("lead"));
  assert.deepEqual(await store.get(), { lastSelectedProfileId: null });
  await store.close();

  const secondRoot = await fixture("closed-");
  const second = new AutoProfileStateStore(secondRoot);
  await second.get();
  const listener: AutoProfileState[] = [];
  second.subscribe((state) => { listener.push(state); });
  await writeFile(join(secondRoot, "plugin-data"), "not a directory");
  await assert.rejects(second.setLastSelectedProfileId("lead"));
  await second.close();
  assert.equal(listener.length, 0);
  assert.equal((second as unknown as { listeners: Set<unknown> }).listeners.size, 0);
});

test("index.server 注册自动配置 RPC、钩子并正确清理预中止与实时订阅", async () => {
  for (const aborted of [true, false]) {
    const root = await fixture(aborted ? "server-aborted-" : "server-live-");
    const previousHome = process.env.PASEO_HOME;
    process.env.PASEO_HOME = root;
    try {
      const handles: { contract: unknown; handler: (...args: unknown[]) => unknown }[] = [];
      const pushed: AutoProfileState[] = [];
      const registered: unknown[] = [];
      const hookNames: string[] = [];
      let removeHookCalls = 0;
      const server = {
        registerSettings(definition: unknown) {
          registered.push(definition);
          const parsed = definition === autoProfileSettings
            ? autoProfileSettings.schema.parse({})
            : definition === worktreePlacementSettings
              ? worktreePlacementSettings.schema.parse({})
              : fingerprintSettings.schema.parse({});
          return {
            read: async () => ({ status: "ready" as const, revision: "1", values: parsed }),
            subscribe: () => () => {},
          };
        },
        handle(contract: unknown, handler: (...args: unknown[]) => unknown) {
          handles.push({ contract, handler });
        },
        addHook(name: string, _handler: unknown) {
          hookNames.push(name);
          return () => { removeHookCalls++; };
        },
      };
      const cleanup = contribute(server as unknown as PluginServerContext);
      assert.equal(typeof cleanup, "function");
      assert.deepEqual(registered, [autoProfileSettings, worktreePlacementSettings, fingerprintSettings]);
      assert.deepEqual(hookNames, ["agent.create.before", "worktree.create.before"]);
      assert.equal(removeHookCalls, 0);
      const contractOf = (contract: unknown) => handles.find(({ contract: item }) => item === contract)?.handler;
      const watch = contractOf(watchAutoProfileStateSubscription);
      const getState = contractOf(getAutoProfileStateRpc);
      const setLastSelected = contractOf(setLastSelectedProfileRpc);
      assert.equal(typeof watch, "function");
      assert.equal(typeof getState, "function");
      assert.equal(typeof setLastSelected, "function");

      const controller = new AbortController();
      if (aborted) controller.abort();
      const push = async (state: AutoProfileState) => { pushed.push(state); };
      watch!({}, { push, signal: controller.signal });

      if (aborted) {
        await setLastSelected!({ profileId: "lead" });
        assert.deepEqual(pushed, []);
      } else {
        assert.deepEqual(await getState!({}), { lastSelectedProfileId: null });
        await setLastSelected!({ profileId: "lead" });
        assert.deepEqual(pushed, [{ lastSelectedProfileId: "lead" }]);
        controller.abort();
        await setLastSelected!({ profileId: "reviewer" });
        assert.deepEqual(pushed, [{ lastSelectedProfileId: "lead" }]);
        assert.deepEqual(await getState!({}), { lastSelectedProfileId: "reviewer" });
      }

      await cleanup();
      assert.equal(removeHookCalls, 2);
    } finally {
      if (previousHome === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = previousHome;
    }
  }
});
