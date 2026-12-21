import assert from "node:assert/strict";
import test from "node:test";
import { REDACTED, redactText, stripSecrets } from "../shared/fingerprint-redact.ts";

test("redactText 替换已知密钥、控制字符外的前缀与三种格式片段", () => {
  const secret = "my$ecret(1)";
  assert.equal(
    redactText(`key=${secret} again ${secret}`, [secret]),
    `key=${REDACTED} again ${REDACTED}`,
  );
  assert.equal(redactText("use sk-abcdefghijklmnop1234 now", []), `use ${REDACTED} now`);
  assert.equal(redactText("sk-short", []), "sk-short");
  assert.equal(
    redactText("AIzaSyA1234567890abcdefghijklmnopqrstuv", []),
    REDACTED,
  );
  assert.equal(redactText("AIzaTooShort", []), "AIzaTooShort");
  assert.equal(redactText("Authorization: Bearer abc.def-123", []), `Authorization: ${REDACTED}`);
  assert.equal(redactText("plain text", ["", "absent"]), "plain text");
  assert.equal(redactText("keep", ["me"]), "keep");
});

test("stripSecrets 深拷贝、不修改入参并覆盖所有敏感字段名", () => {
  const input = {
    target: {
      key: "external:https://api.example.com/v1|gpt-4o",
      kind: "external",
      label: "Test",
    },
    apiKey: "secret-a",
    api_key: "secret-b",
    "api-key": "secret-c",
    apiToken: "secret-d",
    api_token: "secret-e",
    secret: { nested: "whole object" },
    blob: "dpapi-blob",
    token: "token-value",
    password: "pw",
    authorization: "Bearer abc",
    "x-api-key": "x-key",
    "x-goog-api-key": "x-goog",
    safe: "Bearer abc.def",
    nested: {
      items: [
        { apiKey: "in-array", note: "has sk-abcdefghijklmnop1234 inside" },
        "plain string",
        42,
        null,
      ],
    },
    known: "value with known-secret inside",
    list: ["known-secret", 7, false, null],
  };
  const snapshot = structuredClone(input);
  const result = stripSecrets(input, ["known-secret"]);

  assert.deepEqual(input, snapshot);
  assert.notEqual(result, input);
  assert.deepEqual(result.target, input.target);
  assert.equal(result.target.key, "external:https://api.example.com/v1|gpt-4o");
  for (const key of [
    "apiKey",
    "api_key",
    "api-key",
    "apiToken",
    "api_token",
    "secret",
    "blob",
    "token",
    "password",
    "authorization",
    "x-api-key",
    "x-goog-api-key",
  ]) {
    assert.equal((result as Record<string, unknown>)[key], REDACTED, key);
  }
  assert.equal(result.safe, REDACTED);
  assert.deepEqual(result.nested.items[0], {
    apiKey: REDACTED,
    note: `has ${REDACTED} inside`,
  });
  assert.equal(result.nested.items[1], "plain string");
  assert.equal(result.nested.items[2], 42);
  assert.equal(result.nested.items[3], null);
  assert.equal(result.known, `value with ${REDACTED} inside`);
  assert.deepEqual(result.list, [REDACTED, 7, false, null]);
  assert.equal(JSON.stringify(result).includes("known-secret"), false);
  assert.equal(JSON.stringify(result).includes("secret-a"), false);
});

test("stripSecrets 缺省密钥列表仍按模式脱敏", () => {
  const result = stripSecrets({
    target: { key: "preset:abc" },
    samples: [{ raw_text: "Bearer xyz", parsed: [1, 2] }],
  });
  assert.equal(result.target.key, "preset:abc");
  assert.equal(result.samples[0].raw_text, REDACTED);
  assert.deepEqual(result.samples[0].parsed, [1, 2]);
});
