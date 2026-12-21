import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { FingerprintStore, toPresetView } from "../server/fingerprint-store.ts";
import { JsonFile, renameWithRetry } from "../server/fingerprint-json-file.ts";
import type {
  DetectionRecord,
  FingerprintState,
  StoredPreset,
} from "../shared/fingerprint-schema.ts";

async function fixture(prefix = "store-") {
  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  return await mkdtemp(join(base, prefix));
}

function record(id: string): DetectionRecord {
  return {
    id,
    version: 1,
    trigger: "manual",
    createdAt: "2026-12-20T10:00:00.000Z",
    finishedAt: "2026-12-20T10:00:10.000Z",
    target: {
      key: "preset:p1",
      kind: "preset",
      label: "P1",
      provider: null,
      model: "gpt-4o",
      claimedModel: "gpt-4o",
      endpoint: "https://api.example.com/v1",
      api: "responses",
    },
    options: { count: 3, effort: "", stream: true, timeoutSec: 120 },
    status: "completed",
    error: null,
    bankBuiltAt: "2026-12-01T00:00:00.000Z",
    samples: [],
    analysis: null,
    verdict: null,
    comparison: null,
    alert: { raised: false, notification: null },
  };
}

test("原子写入不残留临时文件，且数据可重新读取", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const saved = await store.presets.upsert(
    {
      id: "p1",
      name: "Preset 1",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
      api: "auto",
      claimedModel: "gpt-4o",
      effort: "low",
    },
    { kind: "env", name: "OPENAI_API_KEY" },
  );
  assert.equal(saved.id, "p1");
  assert.equal(saved.detectedApi, null);
  await store.history.insert(record("r1"));
  await store.state.recordAlert("2026-12-20T10:00:00.000Z");
  assert.deepEqual((await readdir(dir)).sort(), ["history.json", "presets.json", "state.json"]);
  const presets = JSON.parse(await readFile(join(dir, "presets.json"), "utf8"));
  assert.equal(presets.version, 1);
  assert.equal(presets.presets[0].secret.name, "OPENAI_API_KEY");
  const history = JSON.parse(await readFile(join(dir, "history.json"), "utf8"));
  assert.equal(history.records[0].id, "r1");
  const state = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  assert.equal(state.unread, 1);
  assert.equal(state.lastAlertAt, "2026-12-20T10:00:00.000Z");
  await store.close();

  const restored = new FingerprintStore(dir);
  assert.deepEqual((await restored.presets.list()).map((preset) => preset.id), ["p1"]);
  assert.deepEqual((await restored.history.list()).records.map((item) => item.id), ["r1"]);
  assert.deepEqual(await restored.state.get(), {
    version: 1,
    unread: 1,
    lastAlertAt: "2026-12-20T10:00:00.000Z",
    lastRuns: {},
  });
  await restored.close();
});

test("并发 update 串行执行，最终状态与文件一致", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const events: string[] = [];
  store.state.subscribeAlerts((event) => {
    events.push(`${event.unread}:${event.lastAlertAt}`);
  });
  await Promise.all(
    Array.from({ length: 15 }, (_, index) =>
      store.state.recordAlert(`2026-12-20T10:00:${String(index).padStart(2, "0")}.000Z`),
    ),
  );
  await Promise.all(
    Array.from({ length: 10 }, (_, index) =>
      store.presets.upsert(
        {
          id: `p${index}`,
          name: `Preset ${index}`,
          baseUrl: "https://api.example.com/v1",
          model: "model",
          api: "responses",
        },
        { kind: "env", name: "KEY" },
      ),
    ),
  );
  assert.equal((await store.state.get()).unread, 15);
  assert.equal(events.length, 15);
  assert.equal(new Set(events.map((item) => item.split(":")[0])).size, 15);
  assert.equal((await store.presets.list()).length, 10);
  const stateFile = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
  assert.equal(stateFile.unread, 15);
  assert.deepEqual((await readdir(dir)).filter((name) => name.endsWith(".tmp")), []);
  await store.close();
});

test("损坏文件隔离为 .corrupt-* 并从空数据开始，warning 非空", async () => {
  const dir = await fixture("corrupt-");
  await writeFile(join(dir, "history.json"), "{broken json");
  await writeFile(join(dir, "state.json"), JSON.stringify({ version: 1, unread: -1 }));
  const store = new FingerprintStore(dir);
  const listed = await store.history.list();
  assert.deepEqual(listed.records, []);
  assert.ok(listed.warning && listed.warning.length > 0);
  const files = await readdir(dir);
  assert.ok(files.some((name) => name.startsWith("history.json.corrupt-")));
  assert.equal(files.includes("history.json"), false);
  const state = await store.state.get();
  assert.equal(state.unread, 0);
  assert.ok((await readdir(dir)).some((name) => name.startsWith("state.json.corrupt-")));
  await store.history.insert(record("after-corrupt"));
  assert.equal((await store.history.get("after-corrupt"))?.id, "after-corrupt");
  await store.close();
});

test("预设视图不含 blob，修改协议清空 detectedApi，env/dpapi 往返", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const saved = await store.presets.upsert(
    {
      id: "p-dpapi",
      name: "DPAPI Preset",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
      api: "responses",
      claimedModel: "gpt-4o",
      effort: "low",
    },
    { kind: "dpapi", blob: "SUPER-SECRET-BLOB" },
  );
  assert.equal(saved.secret.kind, "dpapi");
  const view = toPresetView(saved);
  assert.deepEqual(view, {
    id: "p-dpapi",
    key: "preset:p-dpapi",
    name: "DPAPI Preset",
    baseUrl: "https://api.example.com/v1",
    model: "gpt-4o",
    api: "responses",
    detectedApi: null,
    claimedModel: "gpt-4o",
    effort: "low",
    secret: { kind: "dpapi" },
    updatedAt: saved.updatedAt,
  });
  assert.equal("blob" in view.secret, false);
  assert.equal(JSON.stringify(view).includes("SUPER-SECRET-BLOB"), false);

  await store.presets.setDetectedApi("p-dpapi", "responses");
  assert.equal((await store.presets.get("p-dpapi"))?.detectedApi, "responses");
  const sameApi = await store.presets.upsert(
    {
      id: "p-dpapi",
      name: "DPAPI Preset 2",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
      api: "responses",
    },
    { kind: "dpapi", blob: "SUPER-SECRET-BLOB" },
  );
  assert.equal(sameApi.detectedApi, "responses");
  const changedModel = await store.presets.upsert(
    {
      id: "p-dpapi",
      name: "DPAPI Preset 2",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o-mini",
      api: "responses",
    },
    { kind: "dpapi", blob: "SUPER-SECRET-BLOB" },
  );
  assert.equal(changedModel.detectedApi, null);
  await store.presets.setDetectedApi("p-dpapi", "responses", changedModel.updatedAt);
  assert.equal((await store.presets.get("p-dpapi"))?.detectedApi, "responses");
  const changedApi = await store.presets.upsert(
    {
      id: "p-dpapi",
      name: "DPAPI Preset 3",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o-mini",
      api: "chat_completions",
    },
    { kind: "dpapi", blob: "SUPER-SECRET-BLOB" },
  );
  assert.equal(changedApi.detectedApi, null);

  const envSaved = await store.presets.upsert(
    { name: "Env Preset", baseUrl: "https://api.example.com/v1", model: "m", api: "auto" },
    { kind: "env", name: "MY_KEY" },
  );
  assert.deepEqual(toPresetView(envSaved).secret, { kind: "env", name: "MY_KEY" });
  assert.deepEqual(await store.presets.list().then((list) => list.map((p) => p.id)), [
    "p-dpapi",
    envSaved.id,
  ]);
  assert.equal(await store.presets.remove(envSaved.id), true);
  assert.equal(await store.presets.remove(envSaved.id), false);
  assert.equal((await store.presets.get(envSaved.id)), null);
  await store.close();
});

test("未读计数增加/清零/订阅推送，setLastRun 持久化", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const events: { unread: number; lastAlertAt: string | null }[] = [];
  const stop = store.state.subscribeAlerts((event) => {
    events.push(event);
  });
  const first = await store.state.recordAlert("2026-12-20T10:00:00.000Z");
  assert.deepEqual(first, { unread: 1, lastAlertAt: "2026-12-20T10:00:00.000Z" });
  const second = await store.state.recordAlert("2026-12-20T11:00:00.000Z");
  assert.deepEqual(second, { unread: 2, lastAlertAt: "2026-12-20T11:00:00.000Z" });
  const acked = await store.state.ack();
  assert.deepEqual(acked, { unread: 0, lastAlertAt: "2026-12-20T11:00:00.000Z" });
  assert.deepEqual(events, [
    { unread: 1, lastAlertAt: "2026-12-20T10:00:00.000Z" },
    { unread: 2, lastAlertAt: "2026-12-20T11:00:00.000Z" },
    { unread: 0, lastAlertAt: "2026-12-20T11:00:00.000Z" },
  ]);
  stop();
  await store.state.recordAlert("2026-12-20T12:00:00.000Z");
  assert.equal(events.length, 3);
  await store.state.setLastRun("preset:p1", "2026-12-20T12:00:00.000Z", "cross_family_substitution");
  const state: FingerprintState = await store.state.get();
  assert.equal(state.unread, 1);
  assert.equal(state.lastAlertAt, "2026-12-20T12:00:00.000Z");
  assert.deepEqual(state.lastRuns, {
    "preset:p1": { at: "2026-12-20T12:00:00.000Z", verdict: "cross_family_substitution" },
  });
  const stored: StoredPreset | null = await store.presets.get("missing");
  assert.equal(stored, null);
  await store.close();
});

test("历史删除按 ID 与全部清空", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  for (const id of ["r1", "r2", "r3"]) await store.history.insert(record(id));
  assert.equal(await store.history.remove({ ids: ["r2", "missing"] }), 1);
  assert.deepEqual((await store.history.list()).records.map((item) => item.id), ["r3", "r1"]);
  assert.equal(await store.history.remove({ all: true }), 2);
  assert.deepEqual((await store.history.list()).records, []);
  await store.close();
});

test("预设 Base URL 拒绝凭据、查询串、片段与非 HTTP(S)，错误不回显原始地址", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const cases: [string, RegExp, string][] = [
    ["https://user:pass-secret@api.example.com/v1", /用户名或密码/, "pass-secret"],
    ["https://api.example.com/v1?token=query-secret", /查询串/, "query-secret"],
    ["https://api.example.com/v1#frag-secret", /片段/, "frag-secret"],
    ["ftp://api.example.com/v1", /http 或 https/, "ftp://api.example.com/v1"],
    ["not a url-secret", /有效的 HTTP/, "not a url-secret"],
  ];
  for (const [baseUrl, pattern, rawToken] of cases) {
    let caught: unknown;
    try {
      await store.presets.upsert(
        { name: "Bad", baseUrl, model: "m", api: "auto" },
        { kind: "env", name: "KEY" },
      );
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof Error, baseUrl);
    assert.match(caught.message, pattern);
    assert.equal(caught.message.includes(rawToken), false, baseUrl);
  }
  assert.deepEqual(await store.presets.list(), []);
  const saved = await store.presets.upsert(
    { name: "OK", baseUrl: "http://127.0.0.1:8080/v1", model: "m", api: "auto" },
    { kind: "env", name: "KEY" },
  );
  assert.equal(saved.baseUrl, "http://127.0.0.1:8080/v1");
  await store.close();
});

test("地址变化清空 detectedApi，过期版本的 setDetectedApi 写回被忽略", async () => {
  const dir = await fixture();
  const store = new FingerprintStore(dir);
  const first = await store.presets.upsert(
    {
      id: "p-version",
      name: "Versioned",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
      api: "responses",
    },
    { kind: "env", name: "KEY" },
  );
  await store.presets.setDetectedApi("p-version", "responses", first.updatedAt);
  assert.equal((await store.presets.get("p-version"))?.detectedApi, "responses");
  const renamed = await store.presets.upsert(
    {
      id: "p-version",
      name: "Versioned 2",
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o",
      api: "responses",
    },
    { kind: "env", name: "KEY" },
  );
  assert.equal(renamed.detectedApi, "responses");
  assert.notEqual(renamed.updatedAt, first.updatedAt);
  const changedUrl = await store.presets.upsert(
    {
      id: "p-version",
      name: "Versioned 2",
      baseUrl: "https://api.example.com/v2",
      model: "gpt-4o",
      api: "responses",
    },
    { kind: "env", name: "KEY" },
  );
  assert.equal(changedUrl.detectedApi, null);
  await store.presets.setDetectedApi("p-version", "messages", renamed.updatedAt);
  assert.equal((await store.presets.get("p-version"))?.detectedApi, null);
  await store.presets.setDetectedApi("p-version", "messages", changedUrl.updatedAt);
  assert.equal((await store.presets.get("p-version"))?.detectedApi, "messages");
  await store.close();
});

test("JsonFile 原子重命名遇到瞬态 EPERM 会有限重试并成功", async () => {
  const dir = await fixture("rename-retry-");
  const file = join(dir, "state.json");
  let attempts = 0;
  const delays: number[] = [];
  const flakyRename = async (from: string, to: string) => {
    attempts += 1;
    if (attempts <= 2) {
      throw Object.assign(new Error(`EPERM: operation not permitted, rename ${from} -> ${to}`), {
        code: "EPERM",
      });
    }
    await rename(from, to);
  };
  const json = new JsonFile<{ count: number }>(
    file,
    { parse: (value: unknown) => value } as never,
    () => ({ count: 0 }),
    {
      rename: flakyRename,
      wait: async (ms: number) => {
        delays.push(ms);
      },
    },
  );
  assert.deepEqual(await json.update((current) => ({ count: current.count + 1 })), { count: 1 });
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [15, 30]);
  assert.deepEqual(JSON.parse(await readFile(file, "utf8")), { count: 1 });
  await json.whenIdle();
});

test("JsonFile 损坏文件隔离同样重试瞬态 EPERM", async () => {
  const dir = await fixture("corrupt-retry-");
  const file = join(dir, "history.json");
  await writeFile(file, "{broken json");
  let attempts = 0;
  const delays: number[] = [];
  const flakyRename = async (from: string, to: string) => {
    attempts += 1;
    if (attempts === 1) {
      throw Object.assign(new Error("EPERM: transient lock"), { code: "EPERM" });
    }
    await rename(from, to);
  };
  const json = new JsonFile<{ records: string[] }>(
    file,
    { parse: (value: unknown) => value } as never,
    () => ({ records: [] }),
    {
      rename: flakyRename,
      wait: async (ms: number) => {
        delays.push(ms);
      },
    },
  );
  const listed = await json.read();
  assert.deepEqual(listed.value, { records: [] });
  assert.ok(listed.warning && listed.warning.includes("已损坏"));
  assert.equal(attempts, 2);
  assert.deepEqual(delays, [15]);
  const files = await readdir(dir);
  assert.ok(files.some((name) => name.startsWith("history.json.corrupt-")));
  assert.equal(files.includes("history.json"), false);
});

test("renameWithRetry 只重试 EPERM/EBUSY/EACCES，最多 5 次并保留非瞬时错误", async () => {
  const delays: number[] = [];
  const locked = Object.assign(new Error("locked"), { code: "EPERM" });
  await assert.rejects(
    renameWithRetry("a", "b", {
      rename: async () => {
        throw locked;
      },
      wait: async (ms: number) => {
        delays.push(ms);
      },
    }),
    /locked/,
  );
  assert.deepEqual(delays, [15, 30, 60, 120, 240]);

  const failedCodes: string[] = [];
  for (const code of ["EBUSY", "EACCES"]) {
    let attempt = 0;
    await renameWithRetry("a", "b", {
      rename: async () => {
        attempt += 1;
        if (attempt === 1) throw Object.assign(new Error(code), { code });
      },
      wait: async () => {},
    });
    failedCodes.push(code);
    assert.equal(attempt, 2, code);
  }
  assert.deepEqual(failedCodes, ["EBUSY", "EACCES"]);

  let calls = 0;
  await assert.rejects(
    renameWithRetry("a", "b", {
      rename: async () => {
        calls += 1;
        throw Object.assign(new Error("not found"), { code: "ENOENT" });
      },
      wait: async () => {},
    }),
    /not found/,
  );
  assert.equal(calls, 1);
});
