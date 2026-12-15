import assert from "node:assert/strict";
import test from "node:test";
import { linkedProfile, parseProfiles, profileLabel } from "../shared/profiles.ts";

const profile = { id: "design", name: "设计者", provider: "example", model: "demo" };
const profiles = parseProfiles([profile]);
const idKey = "auto-profile.profileId";
const nameKey = "auto-profile.profileName";

test("空值和非数组配置返回空列表", () => {
  for (const input of [[], undefined, null, 1, "", {}, { profiles: [] }]) {
    assert.deepEqual(parseProfiles(input), []);
  }
});

test("跳过坏记录和重复 ID，保留有效配置及提示词原文", () => {
  const systemPrompt = "  第一行\n第二行\n";
  const result = parseProfiles([
    null, false, [], {}, { ...profile, id: 42 }, { ...profile, name: "  " }, { ...profile, provider: null },
    { ...profile, modeId: "plan", thinkingOptionId: "high", notes: "备注", systemPrompt },
    { ...profile, name: "重复" },
    { ...profile, id: "other", model: {}, notes: [], systemPrompt: 1, options: null },
  ]);
  assert.deepEqual(result.map(p => p.id), ["design", "other"]);
  assert.deepEqual(result[0], { ...profile, modeId: "plan", thinkingOptionId: "high", notes: "备注", systemPrompt, options: [] });
  assert.equal(result[1].model, undefined);
  assert.equal(result[1].systemPrompt, undefined);
  assert.equal(result[1].notes, undefined);
  assert.deepEqual(result[1].options, []);
});

test("只保留公开的标量模型选项，保留 0 和 false", () => {
  const options = {
    temperature: 0, fastMode: false, reasoningEffort: "high", topP: Infinity, topK: [1], maxTokens: {},
    arbitrary: "unknown", token: "synthetic", env: { key: "synthetic" },
  };
  const [parsed] = parseProfiles([{ ...profile, options, extra: "unknown" }]);
  assert.deepEqual(parsed.options, [["temperature", "0"], ["reasoningEffort", "high"], ["fastMode", "false"]]);
  assert.ok(!("extra" in parsed));
});

test("提供商和模型一致但没有有效标记时，归属为空", () => {
  const agent = { provider: profile.provider, model: profile.model, metadata: {} };
  assert.equal(profileLabel(agent, profiles), null);
  assert.equal(profileLabel({ metadata: { [idKey]: true, [nameKey]: "  " } }, profiles), null);
});

test("明确 ID 优先，旧名称可显示但失效 ID 不计入同名配置", () => {
  const tagged = { metadata: { [idKey]: profile.id, [nameKey]: "旧名称" } };
  assert.equal(profileLabel(tagged, profiles), profile.name);
  assert.equal(linkedProfile(tagged, profiles)?.id, profile.id);
  const stale = { metadata: { [idKey]: "obsolete", [nameKey]: profile.name } };
  assert.equal(profileLabel(stale, profiles), profile.name);
  assert.equal(linkedProfile(stale, profiles), undefined);
});

test("仅有名称时只计入唯一同名配置，搜索不能消除歧义", () => {
  const named = { metadata: { [nameKey]: profile.name } };
  assert.equal(linkedProfile(named, profiles)?.id, profile.id);
  const duplicates = parseProfiles([profile, { ...profile, id: "other", model: "another" }]);
  assert.equal(linkedProfile(named, duplicates), undefined);
  assert.equal(profileLabel(named, duplicates), profile.name);
});
