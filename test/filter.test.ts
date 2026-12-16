import assert from "node:assert/strict";
import test from "node:test";
import { directoryActivity, enrichAgents } from "../shared/activity.ts";
import { countByStatus, statusKey } from "../shared/filter.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter } from "../shared/types.ts";

const filter: TeamFilter = { query: "", status: "all", showBackground: false };
function agent(fields: Partial<PluginAgentSnapshot>) {
  return { status: "idle", workspaceId: "main", metadata: {}, ...fields } as PluginAgentSnapshot;
}

test("empty host has a zero for each chip", () => {
  assert.deepEqual(countByStatus([], filter), {
    all: 0, idle: 0, attention: 0, closed: 0, error: 0, running: 0, waiting: 0, initializing: 0,
  });
});

test("attention requires both the flag and permission or finished", () => {
  for (const attentionReason of ["permission", "finished"] as const) {
    assert.equal(statusKey(agent({ requiresAttention: true, attentionReason })), "attention");
    assert.equal(statusKey(agent({ requiresAttention: false, attentionReason })), "idle");
  }
  assert.equal(statusKey(agent({ status: "error", requiresAttention: true, attentionReason: "error" })), "error");
  assert.equal(statusKey(agent({ status: "running", requiresAttention: true, attentionReason: null })), "running");
});

test("counts ignore selected status but honor query and background visibility", () => {
  const agents = [
    agent({ title: "Build", status: "running" }),
    agent({ title: "build", status: "closed", background: true }),
    agent({ metadata: { "auto-profile.profileName": "Builder" }, status: "initializing" }),
    agent({ model: "build", metadata: { "auto-profile.profileId": "build" } }),
  ];
  const search = { ...filter, query: " BUild ", status: "running" as const };
  assert.deepEqual(countByStatus(agents, search), {
    all: 2, idle: 0, attention: 0, closed: 0, error: 0, running: 1, waiting: 0, initializing: 1,
  });
  assert.equal(countByStatus(agents, { ...search, showBackground: true }).all, 3);
});

test("branch search counts agents in their own workspace", () => {
  const ws = { id: "main", branch: "Feat/x" } as PluginWorkspaceSnapshot;
  const agents = [agent({ title: null }), agent({ workspaceId: "other" })];
  assert.equal(countByStatus(agents, { ...filter, query: "feat" }, [ws]).all, 1);
});

test("等待数为零时不回退，缺省时优先读取运行中的后台任务", () => {
  const entry = { pendingPermissions: [], backgroundWork: { count: 3, runningCount: 1 } };
  assert.equal(directoryActivity({ ...entry, waitingOn: 0 }), undefined);
  assert.equal(directoryActivity(entry), "waiting");
  assert.equal(directoryActivity({ ...entry, backgroundWork: { count: 3, runningCount: 0 } }), undefined);
  assert.equal(directoryActivity({ pendingPermissions: [], backgroundWork: { count: 1 } }), "waiting");
  assert.equal(directoryActivity({ pendingPermissions: [] }), undefined);
  assert.equal(directoryActivity({ pendingPermissions: [{}], waitingOn: 1 }), "permission");
});

test("等待只覆盖空闲，保留授权、错误、运行、启动、关闭和完成未读语义", () => {
  const waiting = agent({ activity: "waiting", attentionReason: "finished", requiresAttention: true });
  assert.equal(statusKey(waiting), "waiting");
  assert.equal(statusKey({ ...waiting, activity: undefined }), "attention");
  assert.equal(statusKey({ ...waiting, attentionReason: "permission" }), "attention");
  assert.equal(statusKey(agent({ activity: "permission", status: "running" })), "attention");
  assert.equal(statusKey(agent({ activity: "permission", status: "closed" })), "closed");
  assert.equal(statusKey(agent({ activity: "waiting", attentionReason: "error" })), "error");
  for (const status of ["running", "initializing", "error", "closed"] as const) {
    assert.equal(statusKey({ ...waiting, status }), status);
  }
});

test("同 ID 不同主机独立进入和退出等待，计数同步", () => {
  const agents = ["one", "two"].map(hostId => agent({ hostId, id: "same" }));
  const waiting = enrichAgents(agents, new Map([["two", new Map([["same", "waiting" as const]])]]));
  assert.deepEqual(waiting.map(statusKey), ["idle", "waiting"]);
  assert.equal(countByStatus(waiting, filter).waiting, 1);
  const cleared = enrichAgents(agents, new Map());
  assert.equal(countByStatus(cleared, filter).idle, 2);
  assert.equal(countByStatus(cleared, filter).waiting, 0);
});
