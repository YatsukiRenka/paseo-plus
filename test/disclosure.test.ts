import assert from "node:assert/strict";
import test from "node:test";
import { createFolderSaves } from "../client/folder-saves.ts";
import {
  agentDisclosureKey, clearChangedDefaults, isDisclosureCollapsed, projectDisclosureKey,
  toggleDisclosureOverride, workspaceDisclosureKey, type DisclosureDefaults,
} from "../shared/disclosure.ts";
import {
  defaultSidebarShortcuts, disclosureDefaults, disclosureSettings, folderSettings, hasDuplicateShortcuts,
  normalizeShortcutKey, sidebarShortcutsSettings,
} from "../shared/settings.ts";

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

test("侧栏和看板各自使用设备文档，只接受主机、项目和工作区的布尔状态", () => {
  const { sidebar, dashboard } = folderSettings;
  assert.equal(new Set([sidebar.id, dashboard.id, disclosureSettings.id, "sidebar-pins"]).size, 4);
  for (const { scope, schema } of [sidebar, dashboard]) {
    assert.equal(scope, "device");
    assert.deepEqual(schema.parse({}), { collapsed: {} });
    for (const collapsed of [{ "a:h:a": true }, { "h:": true }, { "w:h:w": "false" }, { p: false }]) {
      assert.throws(() => schema.parse({ collapsed }));
    }
  }
});

test("跨主机同名项目和工作区独立保存，重新加载后修改默认值不反转已保存状态", async () => {
  const queue = createFolderSaves();
  const project = projectDisclosureKey("h1", "same");
  const other = projectDisclosureKey("h2", "same");
  const workspace = workspaceDisclosureKey("h1", "same");
  const before = { ...defaults, projects: true };
  queue.toggle(project, true);
  queue.toggle(workspace, false);
  queue.toggle("h:h1", false);
  const previous = { [other]: false };
  let saved = folderSettings.dashboard.schema.parse({});
  await queue.flush(previous, before, "r1", async (values, revision) => {
    assert.equal(revision, "r1");
    saved = folderSettings.dashboard.schema.parse(JSON.parse(JSON.stringify(values)));
    return true;
  });
  assert.deepEqual(saved.collapsed, { [project]: false, [other]: false, [workspace]: true, "h:h1": true });
  assert.deepEqual(previous, { [other]: false });
  const next = createFolderSaves();
  await next.flush(saved.collapsed, defaults, "r2", async () => assert.fail("加载时不应写入"));
  next.toggle(workspace, saved.collapsed[workspace]);
  await next.flush(saved.collapsed, defaults, "r2", async values => {
    assert.deepEqual(values.collapsed, { [project]: false, [other]: false, "h:h1": true });
    return true;
  });
});

test("保存期间的连点合并到下一修订，已确认的键不会覆盖后续操作", async () => {
  const queue = createFolderSaves();
  const key = "h:h1";
  const workspace = "w:h1:w";
  queue.toggle(key, false);
  let finish!: (ok: boolean) => void;
  const first = queue.flush({}, defaults, "r1", async ({ collapsed }, revision) => {
    assert.equal(revision, "r1");
    assert.deepEqual(collapsed, { [key]: true });
    return new Promise<boolean>(resolve => { finish = resolve; });
  });
  queue.toggle(key, false);
  queue.toggle(workspace, false);
  queue.toggle(workspace, false);
  queue.toggle(workspace, false);
  await queue.flush({}, defaults, "r1", async () => assert.fail("不可并行写入"));
  finish(true);
  await first;
  assert.deepEqual(queue.getSnapshot(), { [key]: false, [workspace]: true });
  await queue.flush({ [key]: true }, defaults, "r2", async ({ collapsed }, revision) => {
    assert.equal(revision, "r2");
    assert.deepEqual(collapsed, { [workspace]: true });
    return true;
  });
  assert.deepEqual(queue.getSnapshot(), {});
});

test("保存失败回退到已加载的状态，刷新时不自动重试", async () => {
  const queue = createFolderSaves();
  queue.toggle("h:h1", false);
  await queue.flush({}, defaults, "r1", async () => false);
  assert.deepEqual(queue.getSnapshot(), {});
  await queue.flush({}, defaults, "r1", async () => assert.fail("刷新时不应写入"));
});

test("侧边栏快捷键默认关闭并使用设备范围与单字符配置", () => {
  assert.equal(sidebarShortcutsSettings.id, "sidebar-shortcuts");
  assert.equal(sidebarShortcutsSettings.scope, "device");
  assert.deepEqual(sidebarShortcutsSettings.schema.parse({}), {
    enabled: false, pin: "p", archiveSession: "a", archiveWorkspace: "w",
  });
  assert.deepEqual(defaultSidebarShortcuts, {
    enabled: false, pin: "p", archiveSession: "a", archiveWorkspace: "w",
  });
  assert.deepEqual(sidebarShortcutsSettings.schema.parse({ enabled: true, pin: "" }), {
    enabled: true, pin: "", archiveSession: "a", archiveWorkspace: "w",
  });
  const duplicate = sidebarShortcutsSettings.schema.safeParse({
    enabled: true, pin: "a", archiveSession: "a", archiveWorkspace: "w",
  });
  assert.equal(duplicate.success, false);
  assert.equal(duplicate.error?.issues[0]?.message, "快捷键不能与其他操作重复");
  assert.equal(sidebarShortcutsSettings.schema.safeParse({
    enabled: true, pin: "", archiveSession: "", archiveWorkspace: "w",
  }).success, true);
  assert.equal(sidebarShortcutsSettings.schema.safeParse({
    enabled: true, pin: "a", archiveSession: "a", archiveWorkspace: "a",
  }).success, false);
  assert.throws(() => sidebarShortcutsSettings.schema.parse({ pin: "pp" }));
  assert.throws(() => sidebarShortcutsSettings.schema.parse({ pin: "P" }));
  assert.throws(() => sidebarShortcutsSettings.schema.parse({ pin: "!" }));
});

test("侧边栏快捷键输入规范化为单个小写字母或数字并拦截非法字符", () => {
  assert.equal(normalizeShortcutKey("f", "p"), "f");
  assert.equal(normalizeShortcutKey("pa", "p"), "a");
  assert.equal(normalizeShortcutKey("ap", "p"), "a");
  assert.equal(normalizeShortcutKey("  F  "), "f");
  assert.equal(normalizeShortcutKey("", "p"), "");
  assert.equal(normalizeShortcutKey("   ", "p"), "");
  assert.equal(normalizeShortcutKey("p", "p"), "p");
  assert.equal(normalizeShortcutKey("P", "p"), "p");
  assert.equal(normalizeShortcutKey("!", "p"), null);
  assert.equal(normalizeShortcutKey("ab", "p"), null);
});

test("侧边栏快捷键重复检查忽略留空项", () => {
  assert.equal(hasDuplicateShortcuts({ pin: "p", archiveSession: "a", archiveWorkspace: "w" }), false);
  assert.equal(hasDuplicateShortcuts({ pin: "p", archiveSession: "p", archiveWorkspace: "w" }), true);
  assert.equal(hasDuplicateShortcuts({ pin: "p", archiveSession: "a", archiveWorkspace: "p" }), true);
  assert.equal(hasDuplicateShortcuts({ pin: "a", archiveSession: "a", archiveWorkspace: "a" }), true);
  assert.equal(hasDuplicateShortcuts({ pin: "", archiveSession: "", archiveWorkspace: "" }), false);
  assert.equal(hasDuplicateShortcuts({ pin: "p", archiveSession: "", archiveWorkspace: "p" }), true);
});
