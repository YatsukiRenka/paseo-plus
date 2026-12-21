import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import { join, resolve } from "node:path";
import test from "node:test";
import { registerFingerprint } from "../server/fingerprint.ts";
import {
  ackFingerprintAlertsRpc,
  watchFingerprintAlertsSubscription,
  watchFingerprintStatusSubscription,
} from "../shared/fingerprint-rpc.ts";
import type { AlertsEvent, StatusEvent } from "../shared/fingerprint-schema.ts";
import { fingerprintSettings } from "../shared/settings.ts";

type Handler = (input: unknown, context: Record<string, unknown>) => unknown;

async function setup() {
  const base = resolve(".temp", "fingerprint-tests");
  await mkdir(base, { recursive: true });
  const dir = await mkdtemp(join(base, "subscriptions-"));
  const handlers = new Map<unknown, Handler>();
  const server = {
    registerSettings() {
      return {
        async read() {
          return { status: "ready" as const, values: fingerprintSettings.schema.parse({}) };
        },
      };
    },
    handle(contract: unknown, handler: Handler) {
      handlers.set(contract, handler);
      return () => {};
    },
    notifications: {
      async send() {
        return { status: "sent" as const, notificationId: "n" };
      },
    },
  };
  const cleanup = registerFingerprint(server as never, { paseoHome: dir });
  return { handlers, cleanup };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timeout");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2));
  }
}

test("alerts.watch 在初始快照推送期间注册监听并合并队列事件", async () => {
  const { handlers, cleanup } = await setup();
  const alertHandler = handlers.get(watchFingerprintAlertsSubscription);
  const ackHandler = handlers.get(ackFingerprintAlertsRpc);
  assert.ok(alertHandler);
  assert.ok(ackHandler);
  const pushes: AlertsEvent[] = [];
  let releaseInitial = () => {};
  const initialGate = new Promise<void>((resolvePromise) => {
    releaseInitial = resolvePromise;
  });
  const push = async (event: AlertsEvent) => {
    pushes.push(event);
    if (pushes.length === 1) await initialGate;
  };
  const controller = new AbortController();
  const pending = Promise.resolve(alertHandler({}, { push, signal: controller.signal }));
  await waitFor(() => pushes.length === 1);
  await ackHandler({}, { paseo: undefined });
  releaseInitial();
  const stop = await pending;
  await waitFor(() => pushes.length >= 2);
  assert.equal(pushes.length, 2);
  assert.deepEqual(pushes[0], { unread: 0, lastAlertAt: null });
  assert.deepEqual(pushes[1], { unread: 0, lastAlertAt: null });
  if (typeof stop === "function") stop();
  await cleanup();
});

test("status.watch 在初始快照推送期间不丢失事件且失败时清理监听", async () => {
  const { handlers, cleanup } = await setup();
  const statusHandler = handlers.get(watchFingerprintStatusSubscription);
  const alertHandler = handlers.get(watchFingerprintAlertsSubscription);
  const ackHandler = handlers.get(ackFingerprintAlertsRpc);
  assert.ok(statusHandler);
  assert.ok(alertHandler);
  assert.ok(ackHandler);
  const pushes: StatusEvent[] = [];
  let releaseInitial = () => {};
  const initialGate = new Promise<void>((resolvePromise) => {
    releaseInitial = resolvePromise;
  });
  const push = async (event: StatusEvent) => {
    pushes.push(event);
    if (pushes.length === 1) await initialGate;
  };
  const controller = new AbortController();
  const pending = Promise.resolve(statusHandler({}, { push, signal: controller.signal }));
  await waitFor(() => pushes.length === 1);
  await ackHandler({}, { paseo: undefined });
  releaseInitial();
  const stop = await pending;
  await waitFor(() => pushes.length >= 2);
  assert.equal(pushes.length, 2);
  if (typeof stop === "function") stop();
  controller.abort();
  await cleanup();

  const originalError = console.error;
  console.error = () => {};
  try {
    const second = await setup();
    const failingStatus = second.handlers.get(watchFingerprintStatusSubscription);
    const failingAlerts = second.handlers.get(watchFingerprintAlertsSubscription);
    const failingAck = second.handlers.get(ackFingerprintAlertsRpc);
    assert.ok(failingStatus);
    assert.ok(failingAlerts);
    assert.ok(failingAck);
    for (const [contract, handler] of [
      [watchFingerprintStatusSubscription, failingStatus],
      [watchFingerprintAlertsSubscription, failingAlerts],
    ] as const) {
      let pushCalls = 0;
      const secret = "sk-secret-1234567890abcdef";
      let rejected: unknown;
      try {
        await handler(
          {},
          {
            push: async () => {
              pushCalls += 1;
              throw new Error(`broken push ${String(contract)} ${secret}`);
            },
            signal: new AbortController().signal,
          },
        );
      } catch (error) {
        rejected = error;
      }
      assert.ok(rejected instanceof Error);
      assert.match(rejected.message, /broken push/);
      assert.equal(rejected.message.includes(secret), false);
      assert.ok(rejected.message.includes("[REDACTED]"));
      await failingAck({}, { paseo: undefined });
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
      assert.equal(pushCalls, 1);
    }
    await second.cleanup();
  } finally {
    console.error = originalError;
  }
});
