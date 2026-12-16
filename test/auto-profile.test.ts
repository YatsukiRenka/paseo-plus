import assert from "node:assert/strict";
import test from "node:test";
import {
  LAST_SELECTED_PROFILE_ID,
  doesConfigMatchProfile,
  matchProfileByConfig,
  parseAgentProfiles,
  profileSummary,
  resolveDefaultProfile,
  type AgentProfile,
} from "../shared/auto-profile.ts";

const lead: AgentProfile = {
  id: "lead", name: "Lead", provider: "codex", model: "gpt-5", modeId: "plan",
  thinkingOptionId: "high", systemPrompt: "Lead instructions", options: { fast: true },
};
const reviewer: AgentProfile = {
  ...lead, id: "reviewer", name: "Reviewer", systemPrompt: "Review instructions",
};

test("解析配置文件保留扩展字段与完整 options，缺失返回空数组，坏记录抛错", () => {
  const parsed = parseAgentProfiles([{
    ...lead, extra: "kept", options: { fast: true, temperature: 0, nested: { enabled: false } },
  }]);
  assert.deepEqual(parsed, [{
    ...lead, extra: "kept", options: { fast: true, temperature: 0, nested: { enabled: false } },
  }]);
  assert.deepEqual(parseAgentProfiles(undefined), []);
  assert.deepEqual(parseAgentProfiles([]), []);
  assert.throws(() => parseAgentProfiles([{ id: "broken" }]));
  assert.throws(() => parseAgentProfiles("not-an-array"));
});

test("默认配置文件解析覆盖显式、上次选择、缺失与已删除", () => {
  assert.deepEqual(resolveDefaultProfile([lead, reviewer], "lead", null), lead);
  assert.deepEqual(resolveDefaultProfile([lead, reviewer], "reviewer", "lead"), reviewer);
  assert.deepEqual(resolveDefaultProfile([lead], LAST_SELECTED_PROFILE_ID, "lead"), lead);
  assert.equal(resolveDefaultProfile([lead], LAST_SELECTED_PROFILE_ID, null), null);
  assert.equal(resolveDefaultProfile([lead], LAST_SELECTED_PROFILE_ID, "deleted"), null);
  assert.equal(resolveDefaultProfile([lead], "deleted", "lead"), null);
});

test("配置匹配检查提供商、模型、模式与思考设置，忽略配置中的空字段", () => {
  const base = { provider: "codex", model: "gpt-5", modeId: "plan", thinkingOptionId: "high" };
  assert.equal(doesConfigMatchProfile(base, lead), true);
  for (const changes of [
    { provider: "claude" }, { model: "other" }, { modeId: "build" }, { thinkingOptionId: "low" },
  ]) {
    assert.equal(doesConfigMatchProfile({ ...base, ...changes }, lead), false);
  }
  assert.equal(doesConfigMatchProfile(
    { provider: "codex", model: "other", modeId: null },
    { id: "x", name: "X", provider: "codex", model: null, modeId: " " },
  ), true);
});

test("按配置匹配配置文件区分精确提示词、唯一提示词、提供商模型和歧义", () => {
  const exact = {
    provider: "codex", model: "gpt-5", modeId: "plan", thinkingOptionId: "high", systemPrompt: "Review instructions",
  };
  assert.deepEqual(matchProfileByConfig([lead, reviewer], exact), reviewer);
  assert.deepEqual(matchProfileByConfig([lead, reviewer], {
    provider: "codex", model: "gpt-5", modeId: "build", thinkingOptionId: "low", systemPrompt: "Lead instructions",
  }), lead);
  assert.equal(matchProfileByConfig([lead], {
    provider: "claude", model: "gpt-5", systemPrompt: "Lead instructions",
  }), null);
  assert.equal(matchProfileByConfig([lead], {
    provider: "codex", model: "other", systemPrompt: "Lead instructions",
  }), null);
  const noPrompt = { ...lead, systemPrompt: null };
  const fullConfig = { provider: "codex", model: "gpt-5", modeId: "plan", thinkingOptionId: "high" };
  assert.deepEqual(matchProfileByConfig([noPrompt], fullConfig), noPrompt);
  assert.equal(matchProfileByConfig([
    { ...noPrompt, id: "a" }, { ...noPrompt, id: "b" },
  ], fullConfig), null);
  assert.equal(matchProfileByConfig([lead, { ...lead, id: "lead-copy" }], {
    provider: "codex", model: "gpt-5", modeId: "plan", thinkingOptionId: "high", systemPrompt: "Lead instructions",
  }), null);
  assert.equal(matchProfileByConfig([reviewer], { provider: "codex", model: "gpt-5", systemPrompt: "Lead instructions" }), null);
});

test("配置文件摘要只拼接非空字段", () => {
  assert.equal(profileSummary(lead), "codex / gpt-5 / plan / high");
  assert.equal(profileSummary({ id: "x", name: "X", provider: "claude", model: null, modeId: " ", thinkingOptionId: "low" }),
    "claude / low");
  assert.equal(profileSummary({ id: "x", name: "X", provider: "codex" }), "codex");
});
