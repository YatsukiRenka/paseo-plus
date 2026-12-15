import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const shots = fileURLToPath(new URL('../.temp/shots/', import.meta.url));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const wide = { width: 1440, height: 900 };
const medium = { width: 960, height: 700 };
const compact = { width: 390, height: 844 };
const errors = [];

async function check(page, url) {
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const text = value => page.getByText(value, { exact: true }).first();
  const row = title => page.locator(`[aria-label^="${title}，"]`);
  const search = page.locator('input').first();
  const chip = (label, n) => page.getByRole('button', { name: new RegExp(`^${label}\\D*${n}\\D*$`) })
    .or(page.getByText(new RegExp(`^${label}\\s*${n}$`))).first();
  async function open(viewport = wide, theme = 'light', scenario = '') {
    await page.setViewportSize(viewport);
    await page.goto(`${url}?theme=${theme}&case=${scenario}`);
    if (!['host-empty', 'loading', 'no-state'].includes(scenario)) await row('布局设计').waitFor();
  }
  async function shot(name) {
    await page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' });
    console.log(name);
  }
  async function selectProfile() {
    await text('配置').click();
    await text('界面设计').click();
    await text('展开全文').waitFor();
  }
  for (const [name, viewport, theme] of [
    ['wide-light', wide, 'light'], ['wide-dark', wide, 'dark'],
    ['960-light', medium, 'light'], ['960-dark', medium, 'dark'],
  ]) {
    await open(viewport, theme);
    await row('布局设计').click();
    await text('打开会话').waitFor();
    await shot(name);
  }
  await open(compact, 'dark');
  await shot('compact-dark');
  await row('布局设计').click();
  await page.getByTestId('detail').waitFor();
  await text('打开会话').waitFor();
  await shot('detail-compact');
  await page.getByText(/^返回/).first().click();
  await page.getByTestId('dashboard').waitFor();

  await open();
  await selectProfile();
  await shot('profiles-wide');
  await text('展开全文').click();
  await text('收起').waitFor();
  await shot('prompt-expanded');
  await text('收起').click();
  await text('展开全文').waitFor();
  await page.evaluate(() => window.preview.renameProfile());
  await text('手册编辑').waitFor();
  await page.evaluate(() => window.preview.renameProfileOffline());
  await text('手册编辑').waitFor();
  await page.evaluate(() => window.preview.reconnect());
  await text('手册校对').waitFor();

  await open();
  await search.fill('无匹配项');
  await text('没有符合条件的智能体。').waitFor();
  await shot('filter-empty');
  await text('清除筛选').click();
  await row('布局设计').waitFor();
  await open(wide, 'light', 'host-empty');
  await page.getByText(/此主机暂无智能体/).waitFor();
  await shot('host-empty');
  await open(wide, 'light', 'profiles-error');
  await text('配置').click();
  await page.getByText(/无法读取配置文件/).waitFor();
  await shot('profiles-error');
  await page.evaluate(() => window.preview.recover());
  await text('重试').click();
  await text('界面设计').waitFor();
  await open(wide, 'light', 'sidebar');
  await shot('sidebar-count');

  await open();
  for (const [label, n] of [['全部', 8], ['运行中', 2], ['待处理', 2], ['空闲', 2], ['出错', 1], ['已关闭', 1]]) {
    await chip(label, n).waitFor();
  }
  for (const name of ['布局设计', '图例审查', '配色校验', '瓦片加载', '标注检查', '导出预览', '使用说明', '归档校对']) {
    assert.equal(await row(name).count(), 1, name);
  }
  await chip('待处理', 2).click();
  await row('图例审查').waitFor();
  await row('标注检查').waitFor();
  await row('瓦片加载').waitFor({ state: 'hidden' });
  await chip('全部', 8).click();
  await search.fill('feat');
  await chip('全部', 3).waitFor();
  await row('瓦片加载').waitFor();
  await row('配色校验').waitFor({ state: 'hidden' });
  await search.fill('');
  await page.getByRole('switch').click();
  await chip('全部', 9).waitFor();
  await row('后台索引').waitFor();

  await open();
  await row('布局设计').click();
  await text('打开会话').click();
  await text('打开工作区').click();
  const [agent, workspace] = await page.evaluate(() => window.preview.visits);
  assert.equal(agent.agentId, 'layout');
  assert.equal(agent.serverId, 'preview');
  assert.equal(workspace.workspaceId, 'main');
  assert.equal(workspace.serverId, 'preview');
  await page.evaluate(() => window.preview.finishLayout());
  await page.locator('[aria-label^="布局设计，空闲，"]').waitFor({ timeout: 1000 });
  await chip('运行中', 1).waitFor();

  await row('图例审查').click();
  await page.evaluate(() => window.preview.appendSession());
  await row('图例绘制').waitFor();
  await text('打开会话').click();
  assert.equal(await page.evaluate(() => window.preview.visits.at(-1).agentId), 'audit');

  await open(wide, 'light', 'no-navigation');
  await row('布局设计').click();
  await text('当前版本不支持跳转').waitFor();
  for (const name of ['打开会话', '打开工作区']) assert.ok(await text(name).isDisabled(), name);
  await open(wide, 'light', 'profiles-empty');
  await text('配置').click();
  await page.getByText(/此主机尚无配置文件/).waitFor();
  await open(wide, 'light', 'loading');
  await page.getByText(/正在加载/).waitFor();
  await open(wide, 'light', 'no-state');
  await page.getByText(/当前 Paseo 版本不提供实时数据/).waitFor();
}

await mkdir(shots, { recursive: true });
const server = await createServer({ server: { host: '127.0.0.1', port: 0 } });
try {
  await server.listen();
  const browser = await chromium.launch({ channel: existsSync(edge) ? 'msedge' : 'chrome' });
  try {
    await check(await browser.newPage(), server.resolvedUrls.local[0]);
    assert.deepEqual(errors, []);
    console.log('检查通过', shots);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
  if (errors.length) console.error(errors);
}
