import assert from "node:assert/strict";
import test from "node:test";
import { inferProfilesRpc, MAX_BATCH } from "../shared/infer-rpc.ts";
import { inferProfile, roleName } from "../shared/match.ts";
import type { ProfileView } from "../shared/types.ts";

const launch = {
  provider: "example", model: "base", modeId: "plan", thinkingOptionId: "high",
  systemPrompt: "  第一行\n第二行\n",
};
const architect: ProfileView = { ...launch, id: "a", name: "Architect", options: [] };
const fable = { ...architect, id: "f", name: "Architect (Fable)", model: "fable" };
const profiles = [architect, fable];
const substitute = { ...launch, model: "other" };

test("角色名只去掉末尾一组半角或全角括号，并清理首尾空白", () => {
  assert.equal(roleName(" Architect (Fable)  "), "Architect");
  assert.equal(roleName(" 架构师（备用）"), "架构师");
  assert.equal(roleName("Architect (UI) (Fable)"), "Architect (UI)");
  assert.equal(roleName("  (UI) Architect  "), "(UI) Architect");
  assert.equal(roleName("Architect (Fable）"), "Architect (Fable）");
});

test("共享提示词时，唯一完整匹配优先于角色推断", () => {
  const reviewer = { ...architect, id: "r", name: "Reviewer", model: "fable", modeId: "review" };
  assert.deepEqual(inferProfile({ ...launch, model: "fable" }, [reviewer, ...profiles]), {
    kind: "exact", profileId: "f", profileName: "Architect (Fable)",
  });
});

test("可选启动字段同时缺失也能精确匹配", () => {
  const minimal = { provider: launch.provider, systemPrompt: launch.systemPrompt };
  const profile = { ...minimal, id: "m", name: "Minimal", options: [] };
  assert.deepEqual(inferProfile(minimal, [profile]), {
    kind: "exact", profileId: "m", profileName: "Minimal",
  });
});

test("多个完整匹配、仅模式或思考设置不同均不标记", () => {
  assert.equal(inferProfile(launch, [...profiles, { ...architect, id: "duplicate" }]), null);
  assert.equal(inferProfile({ ...launch, modeId: "other" }, profiles), null);
  assert.equal(inferProfile({ ...launch, thinkingOptionId: undefined }, profiles), null);
});

test("同一提供商下，启动记录缺少模型时不推断替补", () => {
  assert.equal(inferProfile({ ...launch, model: undefined }, profiles), null);
});

test("同一提供商下，候选缺少模型时不推断替补", () => {
  assert.equal(inferProfile(substitute, [{ ...architect, model: undefined }]), null);
});

test("同一提供商下，已知模型与缺失模型的候选混合时不推断替补", () => {
  assert.equal(inferProfile(substitute, [fable, { ...architect, model: undefined }]), null);
});

test("模型或提供商变化时只返回共同角色和替补标志", () => {
  const expected = { kind: "role", role: "Architect", substitute: true };
  assert.deepEqual(inferProfile(substitute, [fable, architect]), expected);
  assert.deepEqual(inferProfile({ ...launch, provider: "other" }, profiles), expected);
  const otherProvider = { ...launch, provider: "other", model: undefined };
  assert.deepEqual(inferProfile(otherProvider, [{ ...architect, model: undefined }]), expected);
  assert.deepEqual(inferProfile(substitute, [fable]), expected);
});

test("角色冲突或角色名为空时无法推断替补", () => {
  const reviewer = { ...architect, id: "r", name: "Reviewer" };
  assert.equal(inferProfile(substitute, [...profiles, reviewer]), null);
  assert.equal(inferProfile(substitute, [{ ...fable, name: "（备用）" }]), null);
});

test("提示词必须非空且逐字相等", () => {
  for (const systemPrompt of [undefined, "", " \n\t"]) {
    assert.equal(inferProfile({ ...launch, systemPrompt }, [{ ...architect, systemPrompt }]), null);
  }
  assert.equal(inferProfile({ ...launch, systemPrompt: launch.systemPrompt.trim() }, profiles), null);
  assert.equal(inferProfile(substitute, [{ ...architect, systemPrompt: "other" }]), null);
  assert.equal(inferProfile(launch, []), null);
});

const agentId = "12345678-1234-4123-8123-123456789abc";

test("RPC 每批最多接受 200 个 UUID", () => {
  const { input } = inferProfilesRpc;
  assert.equal(MAX_BATCH, 200);
  assert.ok(input.safeParse({ agentIds: Array(MAX_BATCH).fill(agentId) }).success);
  assert.ok(!input.safeParse({ agentIds: Array(MAX_BATCH + 1).fill(agentId) }).success);
  assert.ok(!input.safeParse({ agentIds: [agentId, "../invalid"] }).success);
});

test("RPC 输出只保留标识与匹配结果", () => {
  const matches = [inferProfile(launch, profiles), inferProfile(substitute, profiles), null];
  for (const match of matches) {
    const result = { agentId, match: match && { ...match, systemPrompt: launch.systemPrompt } };
    assert.deepEqual(inferProfilesRpc.output.parse({ results: [result] }), { results: [{ agentId, match }] });
  }
});
