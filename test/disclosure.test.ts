import assert from "node:assert/strict";
import test from "node:test";
import {
  agentDisclosureKey, clearChangedDefaults, isDisclosureCollapsed, projectDisclosureKey,
  toggleDisclosureOverride, workspaceDisclosureKey, type DisclosureDefaults,
} from "../shared/disclosure.ts";
import { disclosureDefaults, disclosureSettings } from "../shared/settings.ts";

const defaults: DisclosureDefaults = { hosts: false, projects: false, subagents: true };

test("设置文档解析出三个默认值，并接受显式覆盖、拒绝非布尔值", () => {
  assert.deepEqual(disclosureSettings.schema.parse({}), {
    collapseSubagents: true, collapseHosts: false, collapseProjects: false,
  });
  assert.deepEqual(disclosureSettings.schema.parse({ collapseSubagents: false, collapseProjects: true }), {
    collapseSubagents: false, collapseHosts: false, collapseProjects: true,
  });
  assert.throws(() => disclosureSettings.schema.parse({ collapseHosts: "yes" }));
});

test("默认值映射到折叠层级，未加载设置时使用文档默认值", () => {
  assert.deepEqual(disclosureDefaults({ collapseSubagents: false, collapseHosts: true, collapseProjects: true }),
    { hosts: true, projects: true, subagents: false });
  assert.deepEqual(disclosureDefaults(null), { hosts: false, projects: false, subagents: true });
});

test("空覆盖集按层级默认折叠，工作区从不默认折叠", () => {
  const overrides = new Set<string>();
  assert.equal(isDisclosureCollapsed(agentDisclosureKey("h1", "a"), overrides, defaults), true);
  assert.equal(isDisclosureCollapsed(projectDisclosureKey("h1", "p"), overrides, defaults), false);
  assert.equal(isDisclosureCollapsed("h:h1", overrides, defaults), false);
  assert.equal(isDisclosureCollapsed(workspaceDisclosureKey("h1", "w"), overrides, defaults), false);
});

test("手动覆盖与默认值相反，切换两次恢复空集", () => {
  const key = agentDisclosureKey("h1", "a");
  const expanded = toggleDisclosureOverride(new Set<string>(), key);
  assert.equal(isDisclosureCollapsed(key, expanded, defaults), false);
  const restored = toggleDisclosureOverride(expanded, key);
  assert.equal(restored.size, 0);
  assert.equal(isDisclosureCollapsed(key, restored, defaults), true);
});

test("同一 ID 在不同主机上的项目和会话互相独立", () => {
  const first = agentDisclosureKey("h1", "same");
  const second = agentDisclosureKey("h2", "same");
  assert.notEqual(first, second);
  assert.notEqual(projectDisclosureKey("h1", "same"), projectDisclosureKey("h2", "same"));
  const overrides = new Set([first]);
  assert.equal(isDisclosureCollapsed(first, overrides, defaults), false);
  assert.equal(isDisclosureCollapsed(second, overrides, defaults), true);
});

test("父子层级分别记录，折叠父级不改变子级的覆盖", () => {
  const parent = agentDisclosureKey("h1", "parent");
  const child = agentDisclosureKey("h1", "child");
  let overrides = toggleDisclosureOverride(new Set<string>(), parent);
  overrides = toggleDisclosureOverride(overrides, child);
  assert.equal(isDisclosureCollapsed(parent, overrides, defaults), false);
  assert.equal(isDisclosureCollapsed(child, overrides, defaults), false);
  overrides = toggleDisclosureOverride(overrides, parent);
  assert.equal(isDisclosureCollapsed(parent, overrides, defaults), true);
  assert.equal(isDisclosureCollapsed(child, overrides, defaults), false);
});

test("修改某项默认值只清除该层级的覆盖，其他层级与工作区保留", () => {
  const agent = agentDisclosureKey("h1", "a");
  const project = projectDisclosureKey("h1", "p");
  const workspace = workspaceDisclosureKey("h1", "w");
  const overrides = new Set([agent, project, workspace]);
  const subagents = clearChangedDefaults(overrides, defaults, { ...defaults, subagents: false });
  assert.deepEqual([...subagents], [project, workspace]);
  const folders = clearChangedDefaults(overrides, defaults, { ...defaults, hosts: true, projects: true });
  assert.deepEqual([...folders], [agent, workspace]);
});

test("默认值没有变化时保持同一覆盖集，避免无意义的状态写入", () => {
  const overrides = new Set([agentDisclosureKey("h1", "a")]);
  assert.equal(clearChangedDefaults(overrides, defaults, { ...defaults }), overrides);
});
