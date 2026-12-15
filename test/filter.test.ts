import assert from "node:assert/strict";
import test from "node:test";
import { countByStatus, statusKey } from "../shared/filter.ts";
import type { PluginAgentSnapshot, PluginWorkspaceSnapshot, TeamFilter } from "../shared/types.ts";

const filter: TeamFilter = { query: "", status: "all", showBackground: false };
function agent(fields: Partial<PluginAgentSnapshot>) {
  return { status: "idle", workspaceId: "main", metadata: {}, ...fields } as PluginAgentSnapshot;
}

test("empty host has a zero for each chip", () => {
  assert.deepEqual(countByStatus([], filter), {
    all: 0, idle: 0, attention: 0, closed: 0, error: 0, running: 0, initializing: 0,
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
    all: 2, idle: 0, attention: 0, closed: 0, error: 0, running: 1, initializing: 1,
  });
  assert.equal(countByStatus(agents, { ...search, showBackground: true }).all, 3);
});

test("branch search counts agents in their own workspace", () => {
  const ws = { id: "main", branch: "Feat/x" } as PluginWorkspaceSnapshot;
  const agents = [agent({ title: null }), agent({ workspaceId: "other" })];
  assert.equal(countByStatus(agents, { ...filter, query: "feat" }, [ws]).all, 1);
});
