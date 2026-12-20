import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLUGIN_VERSION } from "../shared/version.ts";

function readJson(relativePath: string) {
  return JSON.parse(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

test("插件版本为合法 semver，并与 package.json 和 package-lock.json 保持一致", () => {
  assert.match(PLUGIN_VERSION, /^\d+\.\d+\.\d+$/);

  const pkg = readJson("../package.json");
  const lock = readJson("../package-lock.json");
  assert.equal(PLUGIN_VERSION, pkg.version);
  assert.equal(PLUGIN_VERSION, lock.version);
  assert.equal(PLUGIN_VERSION, lock.packages[""].version);
});
