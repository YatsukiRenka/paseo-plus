import assert from "node:assert/strict";
import test from "node:test";
import {
  detectChallengeLanguage,
  filterTargets,
  inferApi,
  normalizeEndpoint,
  parseTargetKey,
  pickLowThinking,
  probeOrder,
  targetKey,
} from "../shared/fingerprint-target.ts";

test("targetKey 与 parseTargetKey 往返，包括模型 ID 带斜杠", () => {
  const paseoKey = targetKey({ kind: "paseo", provider: "claude", model: "vendor/model-x" });
  assert.equal(paseoKey, "paseo:claude/vendor/model-x");
  assert.deepEqual(parseTargetKey(paseoKey), {
    kind: "paseo",
    provider: "claude",
    model: "vendor/model-x",
  });

  const profileKey = targetKey({ kind: "profile", profileId: "p1" });
  assert.equal(profileKey, "profile:p1");
  assert.deepEqual(parseTargetKey(profileKey), { kind: "profile", profileId: "p1" });

  const presetKey = targetKey({ kind: "preset", presetId: "preset 1" });
  assert.equal(presetKey, "preset:preset 1");
  assert.deepEqual(parseTargetKey(presetKey), { kind: "preset", presetId: "preset 1" });

  const externalKey = targetKey({
    kind: "external",
    baseUrl: "HTTPS://API.Example.COM:443/v1/?token=1#frag",
    model: "gpt-4o",
  });
  assert.equal(externalKey, "external:https://api.example.com/v1|gpt-4o");
  assert.deepEqual(parseTargetKey(externalKey), {
    kind: "external",
    endpoint: "https://api.example.com/v1",
    model: "gpt-4o",
  });
});

test("parseTargetKey 拒绝未知前缀、空值与残缺格式", () => {
  for (const key of [
    "",
    "unknown:abc",
    "paseo:",
    "paseo:provider/",
    "paseo:/model",
    "profile:",
    "preset:",
    "external:",
    "external:|model",
    "external:https://api.example.com|",
  ]) {
    assert.equal(parseTargetKey(key), null, key);
  }
  assert.equal(normalizeEndpoint("https://api.example.com/v1///"), "https://api.example.com/v1");
  assert.equal(normalizeEndpoint("https://api.example.com/"), "https://api.example.com");
});

test("pickLowThinking 优先 low，其次 minimal，否则 null", () => {
  assert.equal(pickLowThinking([{ id: "high" }, { id: "LOW" }]), "LOW");
  assert.equal(pickLowThinking([{ id: "minimal" }, { id: "low" }]), "low");
  assert.equal(pickLowThinking([{ id: "High" }, { id: "Minimal" }]), "Minimal");
  assert.equal(pickLowThinking([{ id: "high" }, { id: "medium" }]), null);
  assert.equal(pickLowThinking([]), null);
});

test("inferApi 覆盖全部路径、主机与未知情形", () => {
  const cases: [string, string, string | null][] = [
    ["https://example.com/v1/responses", "m", "responses"],
    ["https://example.com/v1/responses/", "m", "responses"],
    ["https://example.com/v1/chat/completions", "m", "chat_completions"],
    ["https://example.com/v1/messages", "m", "messages"],
    ["https://example.com/v1beta/models/gemini-2.5:generateContent", "m", "gemini"],
    ["https://example.com/v1beta/models/gemini-2.5:streamGenerateContent", "m", "gemini"],
    ["https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "m", "chat_completions"],
    ["https://generativelanguage.googleapis.com/anything", "m", "gemini"],
    ["https://api.anthropic.com/v1/unknown", "m", "messages"],
    ["https://api.openai.com/v1/unknown", "m", "responses"],
    ["https://example.com/v1/unknown", "m", null],
  ];
  for (const [url, model, expected] of cases) {
    assert.equal(inferApi(url, model), expected, url);
  }
  assert.equal(inferApi("not a url", "m"), null);
  assert.equal(inferApi("", "m"), null);
});

test("probeOrder 三个分支", () => {
  assert.deepEqual(probeOrder("https://example.com", "claude-3"), [
    "messages",
    "chat_completions",
    "responses",
    "gemini",
  ]);
  assert.deepEqual(probeOrder("https://anthropic-proxy.example.com", "other"), [
    "messages",
    "chat_completions",
    "responses",
    "gemini",
  ]);
  assert.deepEqual(probeOrder("https://example.com", "gemini-2.5"), [
    "gemini",
    "chat_completions",
    "responses",
    "messages",
  ]);
  assert.deepEqual(probeOrder("https://generativelanguage.example.com", "other"), [
    "gemini",
    "chat_completions",
    "responses",
    "messages",
  ]);
  assert.deepEqual(probeOrder("https://api.example.com", "gpt-4o"), [
    "chat_completions",
    "responses",
    "messages",
    "gemini",
  ]);
});

test("detectChallengeLanguage 识别五种语言与 unknown", () => {
  assert.equal(detectChallengeLanguage("숫자를 순서대로 써 주세요"), "ko");
  assert.equal(detectChallengeLanguage("数字を順番に書いてください"), "ja");
  assert.equal(detectChallengeLanguage("请按顺序写出数字"), "zh");
  assert.equal(detectChallengeLanguage("Écris les nombres entiers"), "fr");
  assert.equal(detectChallengeLanguage("Donne des entiers"), "fr");
  assert.equal(detectChallengeLanguage("Write the numbers in order"), "en");
  assert.equal(detectChallengeLanguage(""), "unknown");
  assert.equal(detectChallengeLanguage("   "), "unknown");
  assert.equal(detectChallengeLanguage("123 456"), "unknown");
  // 日文含汉字时优先判为日文
  assert.equal(detectChallengeLanguage("数字を書いて"), "ja");
});

test("filterTargets 空查询返回全部，忽略大小写与首尾空白且不修改输入", () => {
  const items = [
    { searchText: "Claude Sonnet 4.5" },
    { searchText: "GPT-4o" },
    { searchText: "gemini 2.5 pro" },
  ];
  assert.deepEqual(filterTargets(items, ""), items);
  assert.deepEqual(filterTargets(items, "   "), items);
  assert.notEqual(filterTargets(items, ""), items);
  assert.deepEqual(filterTargets(items, "  SONNET "), [items[0]]);
  assert.deepEqual(filterTargets(items, "gpt"), [items[1]]);
  assert.deepEqual(filterTargets(items, "missing"), []);
});
