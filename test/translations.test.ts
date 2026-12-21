import assert from "node:assert/strict";
import test from "node:test";
import { isZhLocale, resources } from "../client/translations-data.ts";

type Resource = { readonly [key: string]: string | Resource };

function flatten(resource: Resource, prefix = ""): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, value] of Object.entries(resource)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") result.set(path, value);
    else for (const [childPath, childValue] of flatten(value, path)) result.set(childPath, childValue);
  }
  return result;
}

function placeholders(value: string): string[] {
  return [...new Set([...value.matchAll(/{{-?\s*([^},\s]+)(?:[^}]*)}}/g)].map(match => match[1]))].sort();
}

const english = flatten(resources.en);
const chinese = flatten(resources["zh-CN"]);

test("英文与简体中文翻译资源具有完全一致的嵌套键集合和非空字符串", () => {
  assert.deepEqual([...chinese.keys()].sort(), [...english.keys()].sort());
  for (const [locale, entries] of [["en", english], ["zh-CN", chinese]] as const) {
    for (const [key, value] of entries) {
      assert.equal(typeof value, "string", `${locale}:${key}`);
      assert.ok(value.length > 0, `${locale}:${key} 不能为空`);
    }
  }
});

test("英文与简体中文翻译资源的插值占位符完全一致", () => {
  for (const [key, value] of english) {
    assert.deepEqual(placeholders(chinese.get(key)!), placeholders(value), key);
  }
});

test("中文区域设置判断覆盖常见变体", () => {
  assert.equal(isZhLocale("zh-CN"), true);
  assert.equal(isZhLocale("zh"), true);
  assert.equal(isZhLocale("zh-TW"), true);
  assert.equal(isZhLocale("en"), false);
  assert.equal(isZhLocale("en-US"), false);
});
