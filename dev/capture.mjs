import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const shots = fileURLToPath(new URL('../.temp/details-check/', import.meta.url));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const wide = { width: 1440, height: 900 };
const desktop = { width: 1920, height: 1080 };
const medium = { width: 960, height: 700 };
const tight = { width: 880, height: 700 };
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
  const dashboard = page.getByTestId('dashboard');
  const summary = dashboard.locator('[aria-label*="项目汇总"]');
  const project = name => dashboard.locator(`[aria-label*="项目汇总"][aria-label*="${name}"]`);
  const chip = (label, n) => page.getByRole('button', { name: new RegExp(`^${label}\\D*${n}\\D*$`) })
    .or(page.getByText(new RegExp(`^${label}\\s*${n}$`))).first();
  async function open(viewport = wide, theme = 'light', scenario = '') {
    await page.setViewportSize(viewport);
    await page.goto(`${url}?theme=${theme}&case=${scenario}`);
    if (scenario.startsWith('stats-composer')) await page.getByTestId('message-input-root').first().waitFor();
    else if (!['host-empty', 'loading', 'no-state'].includes(scenario)) await row('布局设计').waitFor();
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
  assert.equal(await summary.count(), 0);
  await shot('filter-empty');
  await text('清除筛选').click();
  await row('布局设计').waitFor();
  await open(wide, 'light', 'host-empty');
  await page.getByText(/所有主机暂无智能体/).waitFor();
  assert.equal(await summary.count(), 0);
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

  const substitute = 'Architect · 替补模型';
  const labels = [
    ['布局设计', '界面设计'], ['模块设计', 'Architect (Fable)'], ['接口规划', substitute],
    ['验收核对', '未标记'], ['导出预览', '未标记'],
  ];
  async function checkLabels(failed = false) {
    await chip('全部', labels.length).waitFor();
    for (const [title, label] of labels) {
      const expected = failed && title !== '布局设计' ? '未标记' : label;
      const item = row(title).filter({ hasText: expected });
      await item.waitFor();
      assert.equal((await item.getAttribute('aria-label')).split('，')[3], expected, title);
    }
    assert.doesNotMatch(await page.locator('body').innerText(), /划分海图模块边界|核对验收清单|你是海图项目/);
  }
  for (const [name, viewport, theme] of [
    ['wide-light', wide, 'light'], ['960-dark', medium, 'dark'],
    ['880-dark', tight, 'dark'], ['compact-dark', compact, 'dark'],
  ]) {
    await open(viewport, theme, 'roles');
    await checkLabels();
    if (viewport === medium || viewport === tight) {
      const clipped = await row('接口规划').evaluate(item => [...item.querySelectorAll('*')].some(el =>
        /Architect|替补模型/.test(el.textContent) && el.scrollWidth > el.clientWidth));
      assert.equal(clipped, false, `${substitute} 在 ${viewport.width} 像素下被截断`);
    }
    if (viewport === tight) {
      const title = row('接口规划').getByText('接口规划', { exact: true });
      assert.ok(await title.evaluate(el => el.scrollWidth <= el.clientWidth), '接口规划 在 880 像素下被截断');
    }
    await shot(`roles/${name}`);
  }
  await row('接口规划').click();
  const detail = page.getByTestId('detail').filter({ hasText: substitute });
  await detail.waitFor();
  assert.doesNotMatch(await detail.innerText(), /划分海图模块边界/);
  await shot('roles/detail-compact');

  await open(wide, 'light', 'roles');
  await checkLabels();
  await search.fill('替补模型');
  await chip('全部', 1).waitFor();
  await row('接口规划').filter({ hasText: substitute }).waitFor();
  await row('模块设计').waitFor({ state: 'hidden' });
  await shot('roles/filter-substitute');
  await search.fill('Fable');
  await row('模块设计').waitFor();
  await row('接口规划').waitFor({ state: 'hidden' });
  await chip('全部', 1).waitFor();
  await text('配置').click();
  await row('界面设计').filter({ hasText: '使用中 1' }).waitFor();
  await row('Architect').filter({ hasText: '使用中 0' }).waitFor();
  await row('Architect (Fable)').filter({ hasText: '使用中 1' }).click();
  const users = page.locator('[aria-label^="打开会话，"]');
  async function checkUsage(count) {
    const inList = page.getByRole('button', { name: new RegExp(`使用中 ${count}$`) });
    const displayed = (await page.getByTestId('dashboard').innerText()).match(new RegExp(`使用中\\s*${count}\\b`, 'g'));
    assert.equal(displayed?.length, await inList.count() + 1, `配置详情使用中 ${count}`);
    assert.equal(await users.count(), count);
  }
  await page.getByRole('button', { name: '打开会话，模块设计', exact: true }).waitFor();
  await checkUsage(1);
  await text('划分海图模块边界。').waitFor();
  await shot('roles/profiles-wide');
  await row('Architect').click();
  await users.waitFor({ state: 'hidden' });
  await checkUsage(0);

  await open(wide, 'light', 'roles-late');
  await row('接口规划').filter({ hasText: substitute }).waitFor();
  await row('模块设计').filter({ hasText: '启动中' }).filter({ hasText: '未标记' }).waitFor();
  await page.evaluate(() => window.preview.finishInitialization());
  await row('模块设计').filter({ hasText: '运行中' }).waitFor();
  await checkLabels();

  await open(wide, 'light', 'roles-error');
  await page.waitForFunction(() => performance.getEntriesByName('preview-inference-failed').length > 0);
  await checkLabels(true);

  const layout = ['12轮 38步', '42 t/s', '1.24M', '87%'];
  const audit = ['4轮 9步', '≈7.5 t/s', '212K', '50%'];
  const colors = ['2轮 3步', '11 t/s', '58K', '60%'];
  const docs = ['5轮 11步', '≈30 t/s', '40.5K', '75%'];
  const atlas = ['18轮 50步', '≈17 t/s', '1.51M', '80%'];
  const studio = project('海图工作室');
  const manual = project('航线手册');
  async function checkRow(name, values, item = row(name)) {
    const boxes = [];
    for (const value of values) {
      const cell = item.getByText(value, { exact: true });
      await cell.waitFor();
      const box = await cell.evaluate(el => {
        const { top, right } = el.getBoundingClientRect();
        return { top, right, clipped: el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight };
      });
      assert.ok(!box.clipped && box.right <= page.viewportSize().width, name + ' ' + value);
      boxes.push(box);
    }
    assert.ok(boxes.every(b => Math.abs(b.top - boxes[0].top) <= 1), name + ' 统计条换行');
    return boxes.map(box => box.right);
  }
  async function checkStudio(values) {
    return checkRow('海图工作室', values, studio);
  }
  function aligned(actual, expected, name) {
    assert.ok(actual.every((right, i) => Math.abs(right - expected[i]) <= 1), name + ' 数字列未右对齐');
  }
  function checkFields(content, fields) {
    const values = content.match(/\d{1,3}(?:,\d{3})+(?: \/ \d{1,3}(?:,\d{3})+)?/g) ?? [];
    for (const field of fields) {
      const found = field.includes(',') ? values.includes(field) : content.includes(field);
      assert.ok(found, field + ' 缺失于 ' + content);
    }
  }
  async function checkDetail(screen, total, fields) {
    await screen.getByText('会话用量', { exact: true }).waitFor();
    await screen.getByText(new RegExp(total)).first().waitFor();
    const content = (await screen.innerText()).split('会话用量').at(-1);
    checkFields(content, [total, '输入总量', '缓存读取', '输出', ...fields]);
    return content;
  }
  const mainFolder = row('主工作区');
  const disclosure = title => dashboard.getByRole('button', { name: new RegExp(`^(收起|展开) ${title} 的子智能体$`) });
  const parent = disclosure('布局设计');
  const child = disclosure('图例审查');
  async function expanded(button, value) {
    assert.equal(await button.getAttribute('aria-expanded'), String(value));
  }
  async function hidden(...names) {
    for (const name of names) {
      assert.equal(await row(name).count(), 0, name);
    }
  }
  await open(wide, 'light', 'stats');
  await checkStudio(atlas);
  await expanded(studio, true);
  const summaryText = await studio.innerText();
  await studio.click();
  await expanded(studio, false);
  await hidden('主工作区', '布局设计', '图例审查', '配色校验');
  assert.equal(await studio.innerText(), summaryText);
  await row('使用说明').waitFor();
  await chip('全部', 4).waitFor();
  await shot('collapse-project-1440-light');
  await studio.click();
  await mainFolder.focus();
  await page.keyboard.press('Tab');
  assert.ok(await parent.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineWidth === '2px'));
  await shot('collapse-focus-1440-light');
  await page.keyboard.press('Space');
  await expanded(parent, false);
  await hidden('图例审查', '配色校验');
  assert.equal(await row('布局设计').getAttribute('aria-selected'), 'true');
  await checkDetail(dashboard, '1,240,512', ['解码速度']);
  await shot('collapse-agent-1440-light');
  await page.keyboard.press('Enter');
  await expanded(parent, true);
  assert.equal(await row('配色校验').locator('..').locator('[aria-expanded]').count(), 0);
  await child.click();
  await parent.click();
  await parent.click();
  await expanded(child, false);
  await hidden('配色校验');
  await shot('collapse-nested-1440-light');
  await search.fill('配色');
  await chip('全部', 1).waitFor();
  await expanded(child, true);
  await row('配色校验').waitFor();
  await checkStudio(colors);
  await shot('collapse-filter-1440-light');
  await parent.click();
  await hidden('图例审查', '配色校验');
  await search.fill('');
  await expanded(parent, true);
  await expanded(child, false);
  await chip('空闲', 3).click();
  await row('配色校验').waitFor();
  await mainFolder.click();
  await hidden('布局设计', '图例审查', '配色校验');
  await chip('全部', 4).click();
  await expanded(child, false);
  await child.click();
  await row('配色校验').click();
  await parent.click();
  await checkDetail(dashboard, '58,000', ['18,000']);
  await page.evaluate(() => window.preview.usage.refresh());
  await checkStudio(['19轮 52步', '≈17 t/s', '1.53M', '80%']);
  await expanded(parent, false);
  await hidden('图例审查', '配色校验');
  await checkDetail(dashboard, '58,000', ['18,000']);
  await shot('collapse-refresh');
  await dashboard.getByRole('button', { name: '打开会话，布局设计' }).click();
  assert.deepEqual(await page.evaluate(() => window.preview.visits.map(item => item.agentId)), ['20000000-0000-4000-8000-000000000001']);
  await expanded(parent, false);

  await open(wide, 'dark', 'stats');
  await mainFolder.click();
  await expanded(mainFolder, false);
  await hidden('布局设计', '图例审查', '配色校验');
  await checkDetail(dashboard, '1,240,512', ['解码速度']);
  await shot('collapse-ws-1440-dark');
  await open();
  await row('地图面板').click();
  await hidden('瓦片加载', '标注检查');
  await mainFolder.click();
  await page.evaluate(() => window.preview.finishLayout());
  await chip('运行中', 1).waitFor();
  await hidden('地图面板', '布局设计');
  await mainFolder.click();
  await expanded(row('地图面板'), false);
  await hidden('瓦片加载', '标注检查');

  for (const theme of ['dark', 'light']) {
    await open(compact, theme, 'stats');
    await checkStudio(atlas);
    const box = await parent.boundingBox();
    assert.ok(box.width === 32 && box.height >= 44);
    await child.click();
    await hidden('配色校验');
    await checkRow('图例审查', audit);
    await shot(`collapse-390-${theme}`);
    await row('图例审查').click();
    await page.getByTestId('detail').waitFor();
  }

  for (const viewport of [compact, medium]) {
    await open(viewport, 'dark', 'stats-deep');
    const deepColumns = await checkStudio(atlas);
    for (const [name, values] of [['图例审查', audit], ['配色校验', colors]]) {
      aligned(await checkRow(name, values), deepColumns, name);
      const title = row(name).getByText(name, { exact: true });
      assert.ok(await title.evaluate(el => el.scrollWidth <= el.clientWidth), name + ' 名称截断');
    }
    await shot(`collapse-deep-${viewport.width}-dark`);
    await child.click();
    await hidden('配色校验');
    await expanded(child, false);
  }

  for (const viewport of [compact, tight, medium, wide, desktop]) {
    for (const theme of ['light', 'dark']) {
      await open(viewport, theme, 'stats');
      const totals = await checkStudio(atlas);
      const guide = await checkRow('航线手册', docs, manual);
      assert.equal(await summary.count(), 2);
      assert.match(await studio.getAttribute('aria-label'), /轮次18.*步数50.*151万.*80%/);
      assert.equal(await dashboard.getByText('23轮 61步', { exact: true }).count(), 0);
      const right = await checkRow('布局设计', layout);
      for (const [name, values] of [['图例审查', audit], ['配色校验', colors]]) {
        aligned(await checkRow(name, values), right, name);
      }
      const guideRow = await checkRow('使用说明', docs);
      if (viewport === desktop) {
        aligned(totals, right, '海图工作室');
        aligned(guide, guideRow, '航线手册');
      }
      assert.match(await row('布局设计').getAttribute('aria-label'), /轮次12，步数38，输出每秒42 token，累计124万 token，缓存命中87%/);
      await shot('stats/' + viewport.width + '-' + theme);
      if (viewport !== compact && viewport !== desktop) continue;
      const screen = viewport === compact ? page.getByTestId('detail') : dashboard;
      await row('使用说明').click();
      const turn = await checkDetail(screen, '40,500', ['轮次用时（含工具）', '轮均输出速度', '工具用时', '首 Token 平均', '9,000', '27,000', '4,500']);
      assert.doesNotMatch(turn, /模型用时|缓存写入|1,240,512/);
      await text('缓存读取').scrollIntoViewIfNeeded();
      await shot(`stats/detail-${viewport.width}-${theme}`);
      await screen.getByRole('button', { name: '布局设计', exact: true }).click();
      await checkDetail(screen, '1,240,512', ['模型用时', '解码速度', '计时输出', '4,200 / 240,512', '1,000,000', '870,000', '120,000', '10,000', '240,512']);
      const calls = await page.evaluate(() => window.preview.usage.calls);
      if (viewport === compact) {
        assert.deepEqual(calls.at(-1).agentIds, ['20000000-0000-4000-8000-000000000001']);
        assert.ok(calls.some(call => call.agentIds.length === 1 && call.agentIds[0].endsWith('0004')));
        await page.getByText(/^返回/).first().click();
        await checkStudio(atlas);
      } else {
        assert.ok(calls.every(call => call.agentIds.length > 1), '宽屏详情应复用列表请求');
      }
    }
  }

  await row('图例审查').click();
  const claude = await checkDetail(dashboard, '212,000', ['平均输出速度', '工具用时', '95,000', '5,000', '12,000']);
  assert.doesNotMatch(claude, /首 Token 平均|1,240,512/);
  await row('配色校验').click();
  const pi = await checkDetail(dashboard, '58,000', ['平均输出速度', '工具用时', '18,000', '2,000', '8,000']);
  assert.doesNotMatch(pi, /首 Token 平均|212,000/);
  await chip('空闲', 3).click();
  await checkStudio(['6轮 12步', '≈8.7 t/s', '270K', '52%']);
  await checkRow('航线手册', docs, manual);
  await chip('全部', 4).click();
  await search.fill('配色校验');
  await chip('全部', 1).waitFor();
  await row('布局设计').waitFor();
  await row('图例审查').waitFor();
  await checkStudio(colors);
  assert.equal(await summary.count(), 1);
  await shot('stats/nested-filter');
  await text('配置').click();
  await text('界面设计').waitFor();
  assert.equal(await summary.count(), 0);

  await open(wide, 'light', 'stats-boundaries');
  await checkStudio(atlas);
  await row('说明副本').waitFor();
  await row('归档校对').waitFor();
  await row('离线检查').waitFor();
  assert.equal(await manual.count(), 2, '同名项目应分别汇总');
  await checkRow('航线手册', docs, manual.filter({ hasText: docs[0] }));
  await checkRow('航线手册', colors, manual.filter({ hasText: colors[0] }));
  await checkRow('工作区不可用', docs, project('工作区不可用'));
  await page.getByRole('switch').click();
  await row('后台索引').waitFor();
  await checkStudio(['23轮 61步', '≈21 t/s', '1.55M', '80%']);
  await shot('stats/project-boundaries');

  await open(wide, 'light', 'stats-partial');
  await checkStudio(['16轮 47步', '≈19 t/s', '1.45M', '81%']);
  await studio.getByText(/2\s*\/\s*3/).waitFor();
  assert.match(await studio.getAttribute('aria-label'), /2\s*\/\s*3|3\D+2|2\D+3/);
  assert.match(await row('配色校验').getAttribute('aria-label'), /未知/);
  await row('配色校验').click();
  await text('此会话暂无用量记录。').waitFor();
  await shot('stats/partial');
  await open(medium, 'dark', 'stats-unknown');
  await page.locator('[aria-label^="布局设计，"][aria-label*="未知"]').waitFor();
  assert.equal(await studio.getByText('—', { exact: true }).count(), 4);
  await text('此会话暂无用量记录。').waitFor();
  await shot('stats/unknown');

  await open(wide, 'light', 'stats-loading');
  await page.waitForFunction(() => window.preview.usage.calls.length > 0);
  await row('布局设计').click();
  await text('正在加载用量…').waitFor();
  assert.equal(await studio.getByText('…', { exact: true }).count(), 4);
  await shot('stats/loading');
  await page.evaluate(() => window.preview.usage.resume());
  await checkStudio(atlas);
  await checkDetail(dashboard, '1,240,512', ['解码速度']);
  await open(wide, 'dark', 'stats-error');
  await row('布局设计').click();
  const error = text('用量统计暂不可用，正在重试。');
  await error.waitFor();
  assert.equal(await text('重试').count(), 0);
  await shot('stats/error');
  await page.evaluate(() => window.preview.usage.resume());
  await checkStudio(atlas);
  await checkDetail(dashboard, '1,240,512', ['解码速度']);
  assert.equal(await error.count(), 0);
  await shot('stats/retry');
  await page.evaluate(() => window.preview.usage.refresh());
  await checkStudio(['19轮 52步', '≈17 t/s', '1.53M', '80%']);
  await checkDetail(dashboard, '1,260,512', ['260,512']);
  await checkRow('布局设计', ['13轮 40步', '42 t/s', '1.26M', '87%']);
  const times = await page.evaluate(() => window.preview.usage.calls.map(call => call.time));
  assert.ok(times.length >= 3 && times.slice(1).every((t, i) => t - times[i] >= 1500 && t - times[i] < 4000),
    '用量轮询时间 ' + times);
  await shot('stats/refresh');

  const panes = page.getByTestId('workspace-pane-preview');
  const left = panes.first();
  const activity = '会话统计';
  const tokensName = 'Token 用量';
  const trigger = (pane, name) => pane.getByRole('button', { name: new RegExp(name) });
  const dialogs = page.getByRole('dialog');
  async function checkFooter(pane, [turns, speed, tokens, cache]) {
    const buttons = [trigger(pane, activity), trigger(pane, tokensName)];
    await buttons[0].filter({ hasText: turns }).waitFor();
    await buttons[1].filter({ hasText: tokens }).waitFor();
    const [counts, usage] = await Promise.all(buttons.map(button => button.innerText()));
    assert.ok(counts.includes(speed), counts);
    assert.ok(usage.includes('tokens') && usage.includes('缓存') && usage.includes(cache), usage);
    for (const button of buttons) {
      assert.equal(await button.getAttribute('aria-haspopup'), 'dialog');
      assert.equal(await button.getAttribute('aria-expanded'), 'false');
    }
    const root = pane.getByTestId('message-input-root');
    const input = await pane.locator('textarea').boundingBox();
    const bounds = await root.boundingBox();
    for (const button of buttons) {
      const box = await button.boundingBox();
      assert.ok(box.y >= bounds.y + bounds.height - 1 && box.x >= bounds.x - 1 &&
        box.x + box.width <= bounds.x + bounds.width + 1, '统计必须在当前窗格输入区域正下方');
      assert.ok(box.y >= input.y + input.height - 1, '统计必须位于输入框下方');
      assert.ok(box.x >= 0 && box.x + box.width <= page.viewportSize().width && box.y + box.height <= page.viewportSize().height);
    }
    const paneText = await pane.innerText();
    assert.equal(paneText.match(/t\/s/g)?.length, 1);
    assert.deepEqual(paneText.match(/\d+轮 \d+步/g), [turns], '窗格只能出现当前会话的统计');
  }
  async function show(pane, name, fields, key) {
    const button = trigger(pane, name);
    if (key) await button.press(key);
    else await button.click();
    const panel = page.getByRole('dialog', { name, exact: true });
    await panel.waitFor();
    assert.equal(await dialogs.count(), 1, '只能打开一个面板');
    assert.equal(await button.getAttribute('aria-expanded'), 'true');
    assert.equal(await trigger(pane, name === activity ? tokensName : activity).getAttribute('aria-expanded'), 'false');
    const id = await panel.getAttribute('id');
    assert.ok(id && id === await button.getAttribute('aria-controls'));
    assert.equal(await panel.getAttribute('aria-live'), null);
    checkFields(await panel.innerText(), fields);
    const box = await panel.boundingBox();
    const bounds = await pane.boundingBox();
    const { width, height } = page.viewportSize();
    assert.ok(box.x >= Math.max(0, bounds.x) + 7 && box.y >= Math.max(0, bounds.y) + 7 &&
      box.x + box.width <= Math.min(width, bounds.x + bounds.width) - 7 &&
      box.y + box.height <= Math.min(height, bounds.y + bounds.height) - 7, name + ' 越出窗格');
    return panel;
  }
  async function closed() {
    await dialogs.waitFor({ state: 'hidden' });
  }
  async function checkRefresh(panel, value) {
    const original = await panel.elementHandle();
    try {
      await page.evaluate(() => window.preview.usage.refresh());
      await panel.filter({ hasText: value }).waitFor();
      assert.ok(await original.evaluate(el => el.isConnected), '轮询期间面板应原地更新');
    } finally {
      await original.dispose();
    }
  }
  const decode = ['12轮 38步', '模型用时', '首 Token 平均', '解码速度', '42 t/s', '计时输出', '4,200 / 240,512'];
  const breakdown = ['1,240,512', '缓存命中率', '输入总量', '1,000,000', '未缓存输入', '120,000',
    '缓存读取', '870,000', '缓存写入', '10,000', '输出', '240,512'];
  for (const viewport of [desktop, compact]) {
    for (const theme of ['light', 'dark']) {
      await open(viewport, theme, viewport === compact ? 'stats-composer-dock-single' : 'stats-composer');
      await checkFooter(left, layout);
      if (viewport === compact && theme === 'dark') await shot('stats/current-mobile');
      const button = trigger(left, activity);
      await show(left, activity, decode, 'Enter');
      await shot(`stats/activity-${viewport.width}-${theme}`);
      await page.keyboard.press('Escape');
      await closed();
      assert.ok(await button.evaluate(el => document.activeElement === el), 'Escape 应恢复焦点');
      await show(left, activity, decode, 'Space');
      const usagePanel = await show(left, tokensName, breakdown);
      assert.match(await usagePanel.innerText(), /87(?:\.0+)?%/);
      await shot(`stats/tokens-${viewport.width}-${theme}`);
      if (viewport === compact && theme === 'dark') {
        await checkRefresh(usagePanel, '1,260,512');
        await shot('stats/current-refresh');
      }
      await trigger(left, tokensName).click();
      await closed();
    }
  }
  await checkFooter(left, ['13轮 40步', '42 t/s', '1.26M', '87%']);
  await show(left, activity, ['13轮 40步']);
  await left.locator('textarea').focus();
  await closed();
  await show(left, tokensName, ['1,260,512']);
  await left.click({ position: { x: 4, y: 4 } });
  await closed();
  await left.getByRole('tab', { name: '使用说明' }).click();
  await checkFooter(left, docs);
  const turnPanel = await show(left, activity, ['轮次用时（含工具）', '轮均输出速度', '工具用时', '首 Token 平均', '≈30 t/s']);
  assert.doesNotMatch(await turnPanel.innerText(), /模型用时|计时输出/);
  const turnTokens = await show(left, tokensName, ['40,500', '36,000', '9,000', '27,000', '4,500']);
  assert.doesNotMatch(await turnTokens.innerText(), /缓存写入/);
  await page.evaluate(() => window.preview.usage.fail());
  await error.waitFor();
  await closed();
  assert.equal(await left.getByRole('button', { name: /会话统计|Token 用量/ }).count(), 0);
  await page.evaluate(() => window.preview.usage.resume());
  await checkFooter(left, docs);

  async function checkButtonsClear(panel) {
    const box = await panel.boundingBox();
    for (const name of [activity, tokensName]) {
      const button = await trigger(left, name).boundingBox();
      assert.ok(box.x + box.width <= button.x || button.x + button.width <= box.x ||
        box.y + box.height <= button.y || button.y + button.height <= box.y, '面板遮挡' + name + '按钮');
    }
  }
  await open({ width: 320, height: 568 }, 'light', 'stats-composer-dock-single');
  await checkFooter(left, layout);
  const narrowActivity = await show(left, activity, decode);
  await checkButtonsClear(narrowActivity);
  await checkRefresh(narrowActivity, '13轮 40步');
  await checkButtonsClear(narrowActivity);
  await checkButtonsClear(await show(left, tokensName, ['1,260,512']));
  await shot('stats/dock-narrow');
  await checkButtonsClear(await show(left, activity, ['13轮 40步', '计时输出', '4,200 / 260,512']));
  await open(compact, 'light', 'stats-composer-unknown');
  await text('暂无用量数据').waitFor();
  assert.equal(await left.getByRole('button', { name: /会话统计|Token 用量/ }).count(), 0);

  await open(wide, 'light', 'stats-composer-split');
  const right = panes.nth(1);
  await checkFooter(left, layout);
  await checkFooter(right, colors);
  await shot('stats/current-split');
  await show(left, tokensName, breakdown);
  await left.getByRole('tab', { name: '图例审查' }).click();
  await closed();
  await checkFooter(left, audit);
  await checkFooter(right, colors);
  await shot('stats/switch');
  await show(right, tokensName, ['58,000', '18,000', '2,000']);
  await right.getByText('切换主机').click();
  await closed();
  await checkFooter(right, layout);
  await checkFooter(left, audit);
  await shot('stats/host-switch');
  await left.getByText('关闭会话').click();
  await left.getByText(/t\/s/).waitFor({ state: 'hidden' });
  await checkFooter(right, layout);
  await shot('stats/no-session');

  await open(wide, 'dark', 'stats-composer-dock');
  const track = panes.getByTestId('composer-track-scroll');
  assert.equal(await track.count(), 2);
  assert.equal(await panes.getByTestId('message-input-root').getByTestId('composer-track-scroll').count(), 0);
  await checkFooter(left, layout);
  await checkFooter(right, colors);
  assert.deepEqual(await track.allTextContents(), ['', '']);
  await shot('stats/dock-split');
  await show(right, activity, ['2轮 3步', '平均输出速度', '工具用时', '11 t/s']);
  await show(left, tokensName, breakdown);
  await shot('stats/dock-dialog');
  await left.getByRole('tab', { name: '图例审查' }).click();
  await closed();
  await show(right, tokensName, ['58,000']);
  await right.getByText('切换主机').click();
  await closed();
  await checkFooter(left, audit);
  await checkFooter(right, layout);
  await shot('stats/dock-switch');
  await show(left, activity, ['4轮 9步', '平均输出速度', '≈7.5 t/s', '工具用时']);
  await left.getByText('关闭会话').click();
  await closed();
  await left.getByRole('button', { name: /会话统计|Token 用量/ }).first().waitFor({ state: 'detached' });
  await checkFooter(right, layout);

  await open(medium, 'dark', 'stats-composer-delay');
  await page.waitForFunction(() => window.preview.usage.calls.length === 1);
  await text('…').waitFor();
  assert.equal(await left.getByRole('button', { name: /会话统计|Token 用量/ }).count(), 0);
  await left.getByRole('tab', { name: '图例审查' }).click();
  await checkFooter(left, audit);
  await page.evaluate(() => window.preview.usage.resume());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await checkFooter(left, audit);
  const requests = await page.evaluate(() => window.preview.usage.calls);
  assert.ok(requests.every(call => call.hostId === 'preview' && call.agentIds.length === 1));
  assert.notEqual(requests[0].agentIds[0], requests[1].agentIds[0]);
  await shot('stats/late-response');

  // 多主机场景：宽屏侧栏与看板、首台主机同时折叠、混合/专用目录与子会话、第二主机同 ID 导航、窄屏深色第二主机详情。
  await open(wide, 'light', 'hosts');
  const sidebarHost = name => page.getByRole('button', { name: new RegExp(`^${name}，\\d+ 个工作区`) });
  const sidebarSession = name => page.locator(`[aria-label^="侧栏会话：${name}"]`);
  const sidebarProject = name => page.getByRole('button', { name: new RegExp(`^${name}，\\d+ 个工作区`) });
  const dashboardHost = name => dashboard.getByRole('button', { name: new RegExp(`^${name}，\\d+ 个会话`) });
  const paddingLeft = locator => locator.evaluate(el => parseFloat(getComputedStyle(el).paddingLeft));
  await sidebarHost('演示主机').waitFor();
  await sidebarHost('第二主机').waitFor();
  await dashboardHost('演示主机').waitFor();
  await dashboardHost('第二主机').waitFor();
  assert.match(await sidebarHost('演示主机').getAttribute('aria-label'), /^演示主机，4 个工作区，已展开$/);
  assert.match(await sidebarHost('第二主机').getAttribute('aria-label'), /^第二主机，1 个工作区，已展开$/);
  assert.match(await dashboardHost('演示主机').getAttribute('aria-label'), /^演示主机，11 个会话，已展开$/);
  assert.match(await dashboardHost('第二主机').getAttribute('aria-label'), /^第二主机，2 个会话，已展开$/);
  assert.equal(await page.locator('[aria-label^="混合目录，feat/mixed"]').count(), 1);
  assert.equal(await dashboard.locator('[aria-label^="混合目录，feat/mixed"]').count(), 1);
  for (const prefix of ['子代理草稿，feat/sub', '子代理空目录，feat/empty', '后台工作区，chore/bg']) {
    assert.equal(await page.locator(`[aria-label^="${prefix}"]`).count(), 0, prefix);
  }
  assert.equal(await page.locator('[aria-label^="侧栏工作区：空闲工作区"]').count(), 0, '零会话空工作区不出现行');
  assert.equal(await page.locator('[aria-label^="侧栏工作区：Studio core"]').count(), 0, '已归档空工作树不出现行');
  assert.equal(await page.locator('[aria-label^="core，"]').count(), 0, '已归档空工作树不出现项目头');
  await sidebarProject('海图工作室').waitFor();
  await sidebarProject('航线手册').waitFor();
  assert.equal(await page.locator('[aria-label^="子代理空目录"]').count(), 0);
  assert.equal(await page.locator('[aria-label^="后台工作区"]').count(), 0);
  assert.equal(await sidebarSession('子代理草稿').count(), 1);
  assert.ok(await paddingLeft(sidebarSession('子代理草稿').first()) > await paddingLeft(sidebarSession('布局设计').first()),
    '隐藏目录的子会话缩进到父会话下');
  const childSession = dashboard.locator('[aria-label^="子代理草稿，"]');
  assert.equal(await childSession.count(), 1);
  assert.match(await childSession.getAttribute('aria-label'), /^子代理草稿，空闲，/);
  await row('混合子会话').waitFor();
  await shot('hosts-wide');

  await page.getByRole('button', { name: '海图工作室，3 个工作区，已展开', exact: true }).click();
  assert.equal(await page.getByRole('button', { name: '海图工作室，3 个工作区，已折叠', exact: true })
    .getAttribute('aria-expanded'), 'false');
  await sidebarSession('布局设计').waitFor({ state: 'hidden' });
  await row('布局设计').waitFor();
  await page.getByRole('button', { name: '海图工作室，3 个工作区，已折叠', exact: true }).click();
  await sidebarSession('布局设计').waitFor();

  await page.getByRole('button', { name: '在第二主机项目中新建工作区', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.preview.visits.at(-1)), { projectId: 'atlas', serverId: 'second' });
  await sidebarSession('第二主机布局').click();
  assert.deepEqual(await page.evaluate(() => window.preview.visits.at(-1)), { agentId: 'layout', serverId: 'second' });
  assert.equal(await page.locator('[aria-label^="侧栏工作区：空闲工作区"]').count(), 0);

  await search.fill('子代理草稿');
  await dashboardHost('演示主机').filter({ hasText: '1 个会话' }).waitFor();
  assert.match(await dashboardHost('演示主机').getAttribute('aria-label'), /^演示主机，1 个会话，/);
  await row('布局设计').waitFor();
  await search.fill('');
  await dashboardHost('演示主机').filter({ hasText: '11 个会话' }).waitFor();

  await sidebarHost('演示主机').click();
  await dashboardHost('演示主机').click();
  assert.equal(await sidebarHost('演示主机').getAttribute('aria-expanded'), 'false');
  assert.equal(await dashboardHost('演示主机').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.locator('[aria-label^="海图工作室，"]').count(), 0);
  await page.getByRole('button', { name: '第二主机项目，1 个工作区，已展开', exact: true }).waitFor();
  assert.equal(await project('海图工作室').count(), 0);
  await project('第二主机项目').waitFor();
  await row('布局设计').waitFor({ state: 'hidden' });
  await row('第二主机布局').waitFor();
  await shot('hosts-collapsed');

  await row('第二主机布局').click();
  assert.equal(await row('第二主机布局').getAttribute('aria-selected'), 'true');
  await text('此会话属于其他主机，切换主机后查看用量。').waitFor();
  await dashboard.getByRole('button', { name: '打开会话，第二主机布局' }).click();
  assert.deepEqual(await page.evaluate(() => window.preview.visits.at(-1)), { agentId: 'layout', serverId: 'second' });
  const visits = await page.evaluate(() => window.preview.visits.length);
  await sidebarSession('第二主机布局').hover();
  await page.locator('[aria-label="第二主机布局的1个子会话，已展开"]').click();
  await sidebarSession('第二主机子会话').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.preview.visits.length), visits, '折叠子会话不应导航');
  await sidebarSession('第二主机布局').hover();
  await page.locator('[aria-label="第二主机布局的1个子会话，已折叠"]').click();
  await sidebarSession('第二主机子会话').waitFor();
  assert.equal(await page.evaluate(() => window.preview.visits.length), visits, '展开子会话不应导航');

  await open(compact, 'dark', 'hosts');
  await row('第二主机布局').click();
  await page.getByTestId('detail').waitFor();
  await text('第二主机布局').waitFor();
  await text('打开会话').waitFor();
  await shot('hosts-compact-dark-detail');

  await open(wide, 'dark', 'hosts');
  await sidebarHost('演示主机').waitFor();
  await sidebarSession('子代理草稿').waitFor();
  await shot('hosts-wide-dark');

  // 侧栏悬停操作只在悬停或键盘聚焦时显示；右键菜单支持置顶、会话归档与工作区整体归档。
  {
    const button = name => page.getByRole('button', { name, exact: true });
    const pin = name => button(`置顶会话树：${name}`);
    const unpin = name => button(`取消置顶会话树：${name}`);
    const opacity = locator => locator.evaluate(el => getComputedStyle(el.parentElement).opacity);
    const menu = page.getByTestId('sidebar-context-menu');
    const menuItem = name => menu.getByRole('menuitem', { name, exact: true });
    const workspaceArchiveCalls = () => page.evaluate(() => window.preview.workspaceArchiveCalls);
    const archiveCalls = () => page.evaluate(() => window.preview.archiveCalls);
    const prompt = page.getByTestId('sidebar-archive-confirm');

    await open(wide, 'light', 'hosts');
    await sidebarSession('混合根会话').click();
    await page.mouse.move(0, 0);
    assert.equal(await opacity(pin('混合根会话')), '0', '点击会话行后移开指针，悬停操作应隐藏');
    await sidebarSession('混合根会话').hover();
    assert.equal(await opacity(pin('混合根会话')), '1', '悬停会话行时悬停操作应显示');
    await shot('sidebar-hover-actions');
    await page.mouse.move(0, 0);
    assert.equal(await opacity(pin('混合根会话')), '0');

    await sidebarSession('混合根会话').click({ button: 'right' });
    await menu.waitFor();
    const menuBox = await menu.boundingBox();
    assert.ok(menuBox.x >= 8 && menuBox.y >= 8 &&
      menuBox.x + menuBox.width <= wide.width - 8 && menuBox.y + menuBox.height <= wide.height - 8,
      '右键菜单应夹在视口内');
    const menuText = await menu.innerText();
    assert.match(menuText, /混合根会话/);
    assert.match(menuText, /工作区：混合目录/);
    assert.equal(await menuItem('置顶会话树').isDisabled(), false);
    assert.equal(await menuItem('归档会话…').isDisabled(), false);
    assert.equal(await menuItem('归档整个工作区…').isDisabled(), true, '同工作区有运行中会话时禁用整体归档');
    await shot('sidebar-context-menu-disabled-workspace');
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });

    await sidebarSession('混合根会话').click({ button: 'right' });
    await menuItem('置顶会话树').click();
    await menu.waitFor({ state: 'hidden' });
    await unpin('混合根会话').waitFor();
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots),
      ['["preview","30000000-0000-4000-8000-000000000002"]']);
    await sidebarSession('混合根会话').click({ button: 'right' });
    await menuItem('取消置顶会话树').waitFor();
    await shot('sidebar-context-menu-unpin');
    await menuItem('取消置顶会话树').click();
    await pin('混合根会话').waitFor();
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots), []);

    await open(wide, 'light', 'sidebar');
    await sidebarSession('使用说明').focus();
    assert.equal(await sidebarSession('使用说明').getAttribute('aria-keyshortcuts'), null, '默认不启用快捷键');
    await sidebarSession('使用说明').press('w');
    await page.waitForTimeout(50);
    assert.equal(await prompt.count(), 0, '默认关闭快捷键时不响应 W');
    assert.equal(await page.getByText(/聚焦标题后/).count(), 0, '侧栏不显示底部快捷键提示');

    await sidebarSession('使用说明').click({ button: 'right' });
    await menu.waitFor();
    assert.equal(await menuItem('归档整个工作区…').isDisabled(), false);
    assert.equal(await menuItem('归档会话…').isDisabled(), false);
    await shot('sidebar-context-menu');
    await menuItem('归档整个工作区…').click();
    await menu.waitFor({ state: 'hidden' });
    await prompt.waitFor();
    assert.match(await prompt.innerText(),
      /归档整个工作区「指南」？\s*主机：演示主机（preview）\s*将一并归档该工作区内的 2 个会话。/);
    await shot('sidebar-workspace-archive-confirm');
    await prompt.getByRole('button', { name: '确认归档', exact: true }).click();
    await prompt.waitFor({ state: 'hidden' });
    await sidebarSession('使用说明').waitFor({ state: 'hidden' });
    await sidebarSession('归档校对').waitFor({ state: 'hidden' });
    await row('使用说明').waitFor({ state: 'hidden' });
    await row('归档校对').waitFor({ state: 'hidden' });
    assert.match(await sidebarHost('演示主机').getAttribute('aria-label'), /^演示主机，2 个工作区，已展开$/);
    assert.deepEqual(await workspaceArchiveCalls(), [{ serverId: 'preview', workspaceId: 'guide' }]);
    assert.deepEqual(await archiveCalls(), []);
    await shot('sidebar-workspace-archived');

    await open(wide, 'light', 'sidebar');
    await sidebarSession('归档校对').click({ button: 'right' });
    await menuItem('归档会话…').click();
    await prompt.waitFor();
    assert.match(await prompt.innerText(), /归档「归档校对」？/);
    assert.doesNotMatch(await prompt.innerText(), /最后一个会话/);
    await prompt.getByRole('button', { name: '确认归档', exact: true }).click();
    await prompt.waitFor({ state: 'hidden' });
    await sidebarSession('归档校对').waitFor({ state: 'hidden' });
    assert.deepEqual(await archiveCalls(), [{ serverId: 'preview', agentId: 'archive' }]);
    assert.deepEqual(await workspaceArchiveCalls(), []);

    await sidebarSession('使用说明').click({ button: 'right' });
    await menuItem('归档会话…').click();
    await prompt.waitFor();
    assert.match(await prompt.innerText(),
      /归档「使用说明」？\s*主机：演示主机（preview）\s*这是工作区「指南」中的最后一个会话，将一并归档该工作区。/);
    await shot('sidebar-archive-confirm-last-session');
    await prompt.getByRole('button', { name: '确认归档', exact: true }).click();
    await prompt.waitFor({ state: 'hidden' });
    await sidebarSession('使用说明').waitFor({ state: 'hidden' });
    assert.deepEqual(await archiveCalls(), [
      { serverId: 'preview', agentId: 'archive' },
      { serverId: 'preview', agentId: 'docs' },
    ]);
    assert.deepEqual(await workspaceArchiveCalls(), [{ serverId: 'preview', workspaceId: 'guide' }]);
    assert.equal(await page.locator('[aria-label^="侧栏工作区：指南"]').count(), 0);
    await shot('sidebar-last-session-archived');

    await open(wide, 'light', 'sidebar&archiveError=1');
    await sidebarSession('使用说明').click({ button: 'right' });
    await menuItem('归档整个工作区…').click();
    await prompt.getByRole('button', { name: '确认归档', exact: true }).click();
    await text('归档工作区「指南」失败：演示主机工作区归档失败').waitFor();
    assert.deepEqual(await workspaceArchiveCalls(), [{ serverId: 'preview', workspaceId: 'guide' }]);
    await sidebarSession('使用说明').waitFor();
    await row('使用说明').waitFor();
    await shot('sidebar-workspace-archive-error');
  }

  // 运行时悬停/触摸模式切换应自动卸载或恢复内联操作按钮。
  {
    await open(wide, 'light', 'sidebar');
    const inlineActions = page.getByRole('button',
      { name: /置顶会话树：|取消置顶会话树：|归档会话：|归档工作区：/ });
    assert.equal(await page.evaluate(() => matchMedia('(hover: hover)').matches), true);
    assert.ok(await inlineActions.count() > 0, '桌面悬停模式应渲染内联操作按钮');
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride',
        { width: wide.width, height: wide.height, deviceScaleFactor: 1, mobile: true });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
      await page.waitForFunction(() => matchMedia('(hover: none)').matches);
      await page.waitForFunction(() => document.querySelectorAll(
        '[aria-label^="置顶会话树："], [aria-label^="取消置顶会话树："], [aria-label^="归档会话："], [aria-label^="归档工作区："]'
      ).length === 0);
      assert.equal(await inlineActions.count(), 0, '切换触摸模式后内联操作按钮应自动卸载');
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 });
      await cdp.send('Emulation.setDeviceMetricsOverride',
        { width: wide.width, height: wide.height, deviceScaleFactor: 1, mobile: false });
      await page.waitForFunction(() => matchMedia('(hover: hover)').matches);
      await page.waitForFunction(() => document.querySelectorAll(
        '[aria-label^="置顶会话树："], [aria-label^="取消置顶会话树："], [aria-label^="归档会话："], [aria-label^="归档工作区："]'
      ).length > 0);
      assert.ok(await inlineActions.count() > 0, '切回桌面模式后内联操作按钮应自动恢复');
    } finally {
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false, maxTouchPoints: 1 }).catch(() => {});
      await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {});
      await cdp.detach();
    }
  }

  // 活动状态与会话树共享同一份分页目录，侧栏操作只写入预览数据。
  {
    const sessions = page.locator('[aria-label^="侧栏会话："]');
    const boardRows = dashboard.locator('[aria-selected][aria-label]');
    const titles = rows => rows.evaluateAll(nodes => nodes.map(node =>
      node.getAttribute('aria-label').replace(/^侧栏会话：/, '').split('，')[0]));
    const button = name => page.getByRole('button', { name, exact: true });
    const opacity = action => action.evaluate(el => getComputedStyle(el.parentElement).opacity);
    const leading = ['布局设计', '图例审查', '地图校对', '瓦片加载', '草稿同步', '素材整理'];
    async function checkOrder(expected) {
      for (const rows of [sessions, boardRows]) {
        assert.deepEqual((await titles(rows)).slice(0, expected.length), expected);
      }
    }
    async function checkStatus(name, status, glyph) {
      for (const item of [sidebarSession(name), row(name)]) {
        const mark = item.locator(`[aria-label="${status}"]`);
        await mark.locator(glyph).waitFor();
        assert.ok((await item.getAttribute('aria-label')).includes(`${name}，${status}`));
      }
    }
    for (const theme of ['light', 'dark']) {
      await open(wide, theme, 'activity');
      await checkStatus('布局设计', '等待中', '.lucide-hourglass');
      await checkStatus('草稿同步', '等待中', '.lucide-hourglass');
      await checkStatus('地图校对', '空闲', ':scope > div');
      await checkStatus('瓦片加载', '运行中', '[role="progressbar"]');
      await checkStatus('目录授权', '待授权', '.lucide-triangle-alert');
      await checkStatus('导出预览', '出错', '.lucide-circle-x');
      await checkStatus('归档校对', '已关闭', '.lucide-circle-minus');
      const dot = (name, status) => sidebarSession(name).locator(`[aria-label="${status}"] > div`)
        .evaluate(el => getComputedStyle(el).backgroundColor);
      assert.notEqual(await dot('地图校对', '空闲'), await dot('标注检查', '待查看'));
      await checkOrder(leading);
      await shot(`activity-status-${theme}`);
      await chip('等待中', 2).click();
      await row('地图校对').waitFor({ state: 'hidden' });
      assert.deepEqual(await titles(boardRows), ['布局设计', '草稿同步']);
      await chip('全部', 10).click();
      await row('布局设计').click();
      for (const name of ['布局设计', '地图校对']) {
        await sidebarSession(name).hover();
        await button(`${name}的1个子会话，已展开`).click();
        await button(`收起 ${name} 的子智能体`).click();
      }
      await checkOrder(['布局设计', '地图校对', '草稿同步', '素材整理']);
      await page.getByTestId('toggle-activity').click();
      await checkStatus('布局设计', '空闲', ':scope > div');
      await chip('等待中', 1).waitFor();
      await checkOrder(['地图校对', '草稿同步', '素材整理', '布局设计']);
      assert.equal(await row('布局设计').getAttribute('aria-selected'), 'true');
      for (const name of ['布局设计', '地图校对']) {
        await sidebarSession(name).hover();
        await button(`${name}的1个子会话，已折叠`).click();
        await button(`展开 ${name} 的子智能体`).click();
      }
      await checkOrder(['地图校对', '瓦片加载', '草稿同步', '素材整理', '布局设计', '图例审查']);
    }

    await open(compact, 'dark', 'activity');
    await row('布局设计').locator('.lucide-hourglass').waitFor();
    await chip('等待中', 2).waitFor();
    await shot('activity-compact-dark');

    await page.setViewportSize(compact);
    assert.equal(await page.evaluate(() => matchMedia('(hover: hover)').matches), true, '桌面浏览器应支持悬停');
    await page.goto(`${url}?theme=light&case=sidebar-compact`);
    const compactSession = sidebarSession('布局设计');
    await compactSession.waitFor();
    const compactPin = button('置顶会话树：布局设计');
    assert.equal(await opacity(compactPin), '0', '紧凑窗口未悬停仍隐藏操作按钮');
    assert.equal(await compactPin.locator('..').evaluate(el => el.getBoundingClientRect().width), 0,
      '紧凑窗口未悬停操作区宽度仍为 0');

    await open(wide, 'light', 'activity');
    const quiet = sidebarSession('素材整理');
    const prompt = page.getByTestId('sidebar-archive-confirm');
    const archiveCalls = () => page.evaluate(() => window.preview.archiveCalls);
    const calls = [{ serverId: 'preview', agentId: 'quiet' }];
    const original = await titles(sessions);
    const workspaces = page.locator('[aria-label^="侧栏工作区："], [aria-label*=" 个工作区，"]');
    const workspaceLabels = () => workspaces.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    const before = await workspaceLabels();
    assert.equal(await page.getByText(/聚焦标题后/).count(), 0, '侧栏底部不显示快捷键提示');
    assert.equal(await quiet.getAttribute('aria-keyshortcuts'), null, '默认关闭单键快捷键');
    await quiet.press('p');
    await quiet.press('a');
    await page.waitForTimeout(50);
    assert.equal(await button('取消置顶会话树：素材整理').count(), 0, '默认关闭时 P 不置顶');
    assert.equal(await prompt.count(), 0, '默认关闭时 A 不打开归档确认');
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots), []);
    assert.deepEqual(await archiveCalls(), []);
    assert.deepEqual(await titles(sessions), original);
    const frameBox = await quiet.locator('..').boundingBox();
    const quietBox = await quiet.boundingBox();
    assert.ok(frameBox && quietBox, '会话行应可见');
    assert.ok(frameBox.x + frameBox.width - (quietBox.x + quietBox.width) <= 12,
      '未悬停时会话行标题延伸至行尾');
    const quietActions = button('归档会话：素材整理').locator('..');
    assert.equal(await quietActions.evaluate(el => el.getBoundingClientRect().width), 0, '未悬停操作区宽度为 0');
    assert.equal(await quietActions.evaluate(el => getComputedStyle(el).pointerEvents), 'none', '未悬停操作区不接收指针');
    await search.pressSequentially('pa');
    assert.equal(await search.inputValue(), 'pa');
    assert.equal(await prompt.count(), 0);
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots), []);
    await search.fill('');
    await row('素材整理').waitFor();

    const pin = button('置顶会话树：地图校对');
    assert.equal(await opacity(pin), '0');
    await sidebarSession('地图校对').hover();
    assert.equal(await opacity(pin), '1');
    const pinBox = await pin.boundingBox();
    assert.ok(pinBox && pinBox.width >= 20, '悬停后操作按钮具有可点击宽度');
    await shot('activity-hover-pin');
    await pin.click();
    await sidebarSession('地图校对').hover();
    await button('取消置顶会话树：地图校对').waitFor();
    assert.deepEqual((await titles(sessions)).slice(0, 3), ['地图校对', '瓦片加载', '布局设计']);
    assert.equal(await button('置顶会话树：瓦片加载').count(), 0);
    await button('取消置顶会话树：地图校对').click();
    await pin.waitFor();
    await checkOrder(leading);
    assert.deepEqual(await page.evaluate(() => window.preview.visits), []);

    for (const name of ['布局设计', '地图校对', '瓦片加载', '草稿同步', '目录授权']) {
      assert.ok(await button(`归档会话：${name}`).isDisabled(), name);
      await sidebarSession(name).press('a');
      assert.equal(await prompt.count(), 0, name);
    }
    await quiet.hover();
    const archive = button('归档会话：素材整理');
    assert.equal(await opacity(archive), '1');
    await archive.click();
    await prompt.waitFor();
    assert.match(await prompt.getByRole('alert').innerText(), /归档「素材整理」？\s*主机：演示主机（preview）/);
    assert.deepEqual(await archiveCalls(), []);
    await shot('activity-archive-confirm');
    await prompt.getByRole('button', { name: '取消', exact: true }).click();
    await prompt.waitFor({ state: 'hidden' });
    assert.deepEqual(await archiveCalls(), []);
    assert.deepEqual(await titles(sessions), original);
    await quiet.hover();
    await archive.click();
    const confirm = prompt.getByRole('button', { name: '确认归档', exact: true });
    await confirm.waitFor();
    assert.deepEqual(await archiveCalls(), []);
    await confirm.click();
    await quiet.waitFor({ state: 'hidden' });
    await row('素材整理').waitFor({ state: 'hidden' });
    assert.deepEqual(await archiveCalls(), calls);
    for (const rows of [sessions, boardRows]) {
      assert.deepEqual(await titles(rows), original.filter(name => name !== '素材整理'));
    }
    assert.deepEqual(await workspaceLabels(), before);
    assert.deepEqual(await page.evaluate(() => window.preview.visits), []);

    await open(wide, 'dark', 'activity&archiveError=1');
    await quiet.hover();
    await archive.click();
    await prompt.waitFor();
    await confirm.click();
    await text('归档「素材整理」失败：演示主机归档失败').waitFor();
    assert.deepEqual(await archiveCalls(), calls);
    assert.deepEqual(await titles(sessions), original);
    await row('素材整理').waitFor();
    assert.equal(await prompt.count(), 0);
  }

  // 设置页场景：settings、settings-loading、settings-error、settings-invalid、settings-save-error。
  {
    const settingsSwitch = id => page.getByTestId(id);
    const switchValue = id => settingsSwitch(id).getAttribute('aria-checked');
    const devToggle = page.getByTestId('preview-toggle-route');
    const openDashboard = async () => { await devToggle.click(); await dashboard.waitFor(); };
    const openSettings = async () => { await devToggle.click(); await page.getByTestId('disclosure-settings').waitFor(); };

    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=dark&case=settings`);
    await page.getByTestId('disclosure-settings').waitFor();
    assert.equal(await switchValue('settings-collapse-subagents'), 'true');
    assert.equal(await switchValue('settings-collapse-hosts'), 'false');
    assert.equal(await switchValue('settings-collapse-projects'), 'false');
    await shot('settings-wide-dark');

    await page.setViewportSize(compact);
    await page.goto(`${url}?theme=dark&case=settings`);
    await page.getByTestId('disclosure-settings').waitFor();
    assert.equal(await switchValue('settings-collapse-subagents'), 'true');
    await shot('settings-compact-dark');

    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=light&case=settings`);
    await page.getByTestId('disclosure-settings').waitFor();
    await shot('settings-wide-light');
    await openDashboard();
    await row('布局设计').waitFor();
    await sidebarHost('演示主机').waitFor();
    await sidebarSession('布局设计').waitFor();
    assert.equal(await disclosure('布局设计').getAttribute('aria-expanded'), 'false');
    assert.equal(await row('图例审查').count(), 0, '看板默认收起子代理');
    assert.equal(await page.locator('[aria-label^="侧栏会话：图例审查"]').count(), 0, '侧栏默认收起子代理');
    assert.equal(await page.locator('[aria-label="布局设计的2个子会话，已折叠"]').count(), 1);
    await shot('settings-default-folds');
    await disclosure('布局设计').click();
    await row('图例审查').waitFor();
    assert.equal(await disclosure('图例审查').getAttribute('aria-expanded'), 'false');
    assert.equal(await row('配色校验').count(), 0);
    assert.equal(await page.locator('[aria-label^="侧栏会话：图例审查"]').count(), 0, '手动展开只影响当前视图');
    await search.fill('配色');
    await row('配色校验').waitFor();
    await search.fill('');
    await row('配色校验').waitFor({ state: 'hidden' });
    await row('图例审查').waitFor();
    assert.equal(await disclosure('布局设计').getAttribute('aria-expanded'), 'true', '清空搜索恢复手动展开');

    await openSettings();
    await settingsSwitch('settings-collapse-subagents').click();
    await page.locator('[data-testid="settings-collapse-subagents"][aria-checked="false"]').waitFor();
    await openDashboard();
    await sidebarSession('图例审查').waitFor();
    await row('图例审查').waitFor();
    await sidebarSession('配色校验').waitFor();
    await row('配色校验').waitFor();
    await openSettings();
    assert.equal(await switchValue('settings-collapse-subagents'), 'false', '重新挂载后保留子代理默认值');

    await settingsSwitch('settings-collapse-hosts').click();
    await page.locator('[data-testid="settings-collapse-hosts"][aria-checked="true"]').waitFor();
    await openDashboard();
    await dashboardHost('演示主机').waitFor();
    assert.equal(await sidebarHost('演示主机').getAttribute('aria-expanded'), 'false');
    assert.equal(await dashboardHost('演示主机').getAttribute('aria-expanded'), 'false');
    assert.equal(await page.locator('[aria-label^="侧栏会话：布局设计"]').count(), 0);
    assert.equal(await row('布局设计').count(), 0);
    await openSettings();
    assert.equal(await switchValue('settings-collapse-subagents'), 'false', '重新挂载后保留已保存的开关');
    assert.equal(await switchValue('settings-collapse-hosts'), 'true');
    assert.equal(await switchValue('settings-collapse-projects'), 'false');
    await text('收起父会话下的子代理，点击箭头可展开。').waitFor();
    await text('侧栏和看板共用默认值，分别在本机记住主机、项目和工作区的折叠状态。子代理和筛选时的手动调整不保存。').waitFor();

    await settingsSwitch('settings-collapse-hosts').click();
    await page.locator('[data-testid="settings-collapse-hosts"][aria-checked="false"]').waitFor();
    await settingsSwitch('settings-collapse-projects').click();
    await page.locator('[data-testid="settings-collapse-projects"][aria-checked="true"]').waitFor();
    await openDashboard();
    await sidebarProject('海图工作室').waitFor();
    await project('海图工作室').waitFor();
    assert.equal(await sidebarHost('演示主机').getAttribute('aria-expanded'), 'true');
    assert.equal(await dashboardHost('演示主机').getAttribute('aria-expanded'), 'true');
    assert.equal(await sidebarProject('海图工作室').getAttribute('aria-expanded'), 'false');
    assert.equal(await project('海图工作室').getAttribute('aria-expanded'), 'false');
    assert.equal(await sidebarSession('布局设计').count(), 0);
    assert.equal(await row('布局设计').count(), 0);

    const revisions = () => page.evaluate(() => ['sidebar-folders', 'dashboard-folders', 'disclosure', 'sidebar-pins']
      .map(id => window.preview.settingsSnapshot(id).revision));
    const remount = async () => { await openSettings(); await openDashboard(); };
    const sideHost = sidebarHost('演示主机');
    const teamHost = dashboardHost('演示主机');
    const sideGuide = sidebarProject('航线手册');
    const sideStudio = sidebarProject('海图工作室');
    const initial = await revisions();
    assert.deepEqual(initial.slice(0, 2), ['1', '1'], '挂载、默认值、子代理与搜索不写文件夹文档');
    await sideGuide.click();
    await sideHost.click();
    await studio.click();
    await parent.click();
    await expanded(parent, false);
    await mainFolder.click();
    const beforeRemount = await revisions();
    await remount();
    await expanded(sideHost, false);
    await expanded(teamHost, true);
    await expanded(studio, true);
    await expanded(project('航线手册'), false);
    await expanded(mainFolder, false);
    assert.deepEqual(await revisions(), beforeRemount, '恢复文件夹时不写入');
    await sideHost.click();
    await expanded(sideGuide, true);
    await expanded(sideStudio, false);
    await sidebarSession('使用说明').waitFor();
    await hidden('布局设计');
    await shot('folder-restored');

    const restored = await revisions();
    assert.deepEqual(restored.slice(2), initial.slice(2), '文件夹不改默认值或置顶');
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('dashboard-folders').values.collapsed),
      { 'p:preview:atlas': false, 'w:preview:main': true });
    await search.fill('布局设计');
    await row('布局设计').waitFor();
    await expanded(mainFolder, true);
    await studio.click();
    await expanded(studio, false);
    await search.fill('');
    await expanded(studio, true);
    await expanded(mainFolder, false);
    await chip('运行中', 2).click();
    await row('布局设计').waitFor();
    await teamHost.click();
    await expanded(teamHost, false);
    await chip('全部', 8).click();
    await expanded(teamHost, true);
    await expanded(mainFolder, false);
    assert.deepEqual(await revisions(), restored, '搜索与状态筛选内的折叠只在当前筛选生效');
    await page.evaluate(() => window.preview.appendSession());
    await chip('全部', 9).waitFor();
    await expanded(mainFolder, false);
    await hidden('图例绘制');
    assert.deepEqual(await revisions(), restored, '刷新会话不写入');
    await mainFolder.click();
    await row('图例绘制').waitFor();
    await expanded(parent, true);
    await teamHost.click();
    await remount();
    await expanded(teamHost, false);
    await expanded(sideHost, true);
    await teamHost.click();
    await expanded(mainFolder, true);
    await openSettings();
    await settingsSwitch('settings-collapse-projects').click();
    await page.locator('[data-testid="settings-collapse-projects"][aria-checked="false"]').waitFor();
    await openDashboard();
    await expanded(studio, true);
    await expanded(sideGuide, true);
    await expanded(sideStudio, true);
    await expanded(project('航线手册'), true);

    await page.goto(`${url}?theme=light&case=settings-save-error`);
    await page.getByTestId('disclosure-settings').waitFor();
    assert.equal(await switchValue('settings-collapse-hosts'), 'false');
    await settingsSwitch('settings-collapse-hosts').click();
    await text('无法保存折叠设置，请检查主机连接。').waitFor();
    assert.equal(await switchValue('settings-collapse-hosts'), 'false', '保存失败不改变开关');
    assert.equal(await switchValue('settings-collapse-subagents'), 'true');
    await page.getByRole('button', { name: '重新读取', exact: true }).waitFor();
    await openDashboard();
    await sideHost.click();
    await teamHost.click();
    const folderFailure = '文件夹折叠设置失败：无法保存折叠设置，请检查主机连接。';
    await dashboard.getByText(folderFailure).waitFor();
    assert.equal(await page.getByText(folderFailure).count(), 2);
    await expanded(sideHost, true);
    await expanded(teamHost, true);
    assert.deepEqual((await revisions()).slice(0, 2), ['1', '1']);

    await page.goto(`${url}?theme=light&case=settings-loading`);
    await text('正在读取设置…').waitFor();
    await page.goto(`${url}?theme=light&case=settings-error`);
    await text('无法读取折叠设置。').waitFor();
    await page.getByRole('button', { name: '重新读取', exact: true }).waitFor();
    await page.goto(`${url}?theme=light&case=settings-invalid`);
    await text('已保存的折叠设置无法解析。').waitFor();
    await page.getByRole('button', { name: '恢复默认设置', exact: true }).waitFor();

    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=light&case=settings`);
    const shortcutsSection = page.getByTestId('shortcuts-settings');
    await shortcutsSection.waitFor();
    const shortcutsSwitch = settingsSwitch('settings-shortcuts-enabled');
    const pinInput = page.getByTestId('settings-shortcut-pin');
    const archiveInput = page.getByTestId('settings-shortcut-archive-session');
    const workspaceInput = page.getByTestId('settings-shortcut-archive-workspace');
    assert.equal(await switchValue('settings-shortcuts-enabled'), 'false');
    assert.equal(await pinInput.inputValue(), 'P');
    assert.equal(await archiveInput.inputValue(), 'A');
    assert.equal(await workspaceInput.inputValue(), 'W');
    await shortcutsSection.getByText('仅保存在当前设备；开启后在侧边栏聚焦会话标题时按单键触发。', { exact: true }).waitFor();
    await shortcutsSection.getByText('侧边栏快捷键', { exact: true }).waitFor();
    await shortcutsSwitch.click();
    await page.locator('[data-testid="settings-shortcuts-enabled"][aria-checked="true"]').waitFor();
    await pinInput.fill('f');
    await page.waitForFunction(() => window.preview.settingsSnapshot('sidebar-shortcuts').values.pin === 'f');
    assert.equal(await pinInput.inputValue(), 'F');
    await shot('shortcuts-settings');
    await archiveInput.fill('f');
    await shortcutsSection.getByText('快捷键不能与其他操作重复', { exact: true }).waitFor();
    await page.waitForTimeout(50);
    const shortcutValues = await page.evaluate(() => window.preview.settingsSnapshot('sidebar-shortcuts').values);
    assert.equal(shortcutValues.pin, 'f');
    assert.equal(shortcutValues.archiveSession, 'a');
    assert.equal(shortcutValues.archiveWorkspace, 'w');
    assert.equal(await archiveInput.inputValue(), 'A');

    await openDashboard();
    const shortcutPrompt = page.getByTestId('sidebar-archive-confirm');
    await sidebarSession('使用说明').waitFor();
    await sidebarSession('使用说明').focus();
    assert.equal(await sidebarSession('使用说明').getAttribute('aria-keyshortcuts'), 'F A W');
    await sidebarSession('使用说明').press('w');
    await shortcutPrompt.waitFor();
    assert.match(await shortcutPrompt.innerText(), /归档整个工作区「指南」？/);
    await shortcutPrompt.getByRole('button', { name: '取消', exact: true }).click();
    await shortcutPrompt.waitFor({ state: 'hidden' });
    await sidebarSession('布局设计').focus();
    await sidebarSession('布局设计').press('f');
    await page.waitForFunction(() => window.preview.settingsSnapshot('sidebar-pins').values.roots.length === 1);
    assert.deepEqual(await page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots),
      ['["preview","layout"]']);
    assert.equal(await page.locator('[aria-label^="侧栏会话：布局设计"][aria-label*="已置顶"]').count(), 1);
  }

  // 自动配置：统一设置页、草稿会话自动应用/手动切换/模型偏离、紧凑运行中会话的配置标签与弹出层。
  {
    const autoProfileSwitch = page.getByTestId('settings-auto-profile-enabled');
    const autoProfileDefault = page.getByTestId('settings-auto-profile-default').locator('select');

    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=light&case=settings`);
    await autoProfileSwitch.waitFor();
    const autoProfileSection = page.getByTestId('auto-profile-settings');
    const disclosureSection = page.getByTestId('disclosure-settings');
    await autoProfileSection.getByText('自动配置', { exact: true }).waitFor();
    await disclosureSection.getByText('折叠默认值', { exact: true }).waitFor();
    assert.equal(await autoProfileSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(await autoProfileDefault.inputValue(), '__last__');
    await page.getByTestId('settings-auto-profile-remembered').getByText('界面设计', { exact: true }).waitFor();
    await autoProfileSwitch.click();
    await page.locator('[data-testid="settings-auto-profile-enabled"][aria-checked="false"]').waitFor();
    assert.equal(await autoProfileDefault.isDisabled(), true);
    await autoProfileSwitch.click();
    await page.locator('[data-testid="settings-auto-profile-enabled"][aria-checked="true"]').waitFor();
    assert.equal(await autoProfileDefault.isDisabled(), false);
    await autoProfileDefault.selectOption('review');
    await page.waitForFunction(() => window.preview.settingsSnapshot('auto-profile').values.defaultProfileId === 'review');
    assert.equal(await autoProfileDefault.inputValue(), 'review');
    await autoProfileDefault.selectOption('__last__');
    await page.waitForFunction(() => window.preview.settingsSnapshot('auto-profile').values.defaultProfileId === '__last__');
    await shot('auto-profile-settings-wide-light');

    await page.setViewportSize(compact);
    await page.goto(`${url}?theme=dark&case=settings`);
    await autoProfileSwitch.waitFor();
    await page.getByTestId('auto-profile-settings').getByText('自动配置', { exact: true }).waitFor();
    await page.getByTestId('disclosure-settings').getByText('折叠默认值', { exact: true }).waitFor();
    assert.equal(await autoProfileSwitch.getAttribute('aria-checked'), 'true');
    await page.getByTestId('settings-auto-profile-remembered').getByText('界面设计', { exact: true }).waitFor();
    await shot('auto-profile-settings-compact-dark');

    await page.setViewportSize(compact);
    await page.goto(`${url}?theme=light&case=auto-profile-composer`);
    const draftSelect = page.getByRole('combobox', { name: '配置文件', exact: true });
    await draftSelect.waitFor();
    await page.waitForFunction(() => window.preview.draftAgent()?.metadata?.['auto-profile.profileId'] === 'design');
    assert.equal(await draftSelect.inputValue(), 'design');
    assert.equal(await draftSelect.locator('option:checked').innerText(), '界面设计');
    const defaultAgent = await page.evaluate(() => window.preview.draftAgent());
    assert.equal(defaultAgent.metadata['auto-profile.draft'], true);
    assert.equal(defaultAgent.metadata['auto-profile.source'], 'default');
    assert.equal(defaultAgent.metadata['auto-profile.profileName'], '界面设计');
    assert.equal(defaultAgent.provider, 'codex');
    assert.equal(defaultAgent.model, 'gpt-5');
    assert.equal(defaultAgent.mode, 'default');
    assert.equal(defaultAgent.thinking, 'high');
    assert.equal(defaultAgent.options.reasoningEffort, 'high');
    await shot('auto-profile-draft-composer');

    await draftSelect.selectOption('review');
    await page.waitForFunction(() => {
      const agent = window.preview.draftAgent();
      return agent?.metadata?.['auto-profile.profileId'] === 'review'
        && agent.metadata['auto-profile.source'] === 'manual'
        && window.preview.autoProfileState().lastSelectedProfileId === 'review';
    });
    assert.equal(await draftSelect.inputValue(), 'review');
    assert.equal(await draftSelect.locator('option:checked').innerText(), '质量审查');
    const manualAgent = await page.evaluate(() => window.preview.draftAgent());
    assert.equal(manualAgent.metadata['auto-profile.profileName'], '质量审查');
    assert.equal(manualAgent.provider, 'claude');
    assert.equal(manualAgent.model, 'sonnet');
    assert.equal(manualAgent.mode, 'plan');
    assert.deepEqual(await page.evaluate(() => window.preview.autoProfileState()), { lastSelectedProfileId: 'review' });
    await shot('auto-profile-draft-manual');

    await page.getByTestId('draft-diverge-model').click();
    await page.waitForFunction(() => {
      const agent = window.preview.draftAgent();
      return agent?.metadata?.['auto-profile.profileId'] === '__none__' && agent.metadata['auto-profile.source'] === 'none';
    });
    assert.equal(await draftSelect.inputValue(), '__none__');
    assert.equal(await draftSelect.locator('option:checked').innerText(), '无配置');
    const divergedAgent = await page.evaluate(() => window.preview.draftAgent());
    assert.equal(divergedAgent.model, 'gpt-5-mini');
    assert.equal(divergedAgent.metadata['auto-profile.profileId'], '__none__');
    assert.equal(divergedAgent.metadata['auto-profile.source'], 'none');
    assert.deepEqual(await page.evaluate(() => window.preview.autoProfileState()), { lastSelectedProfileId: 'review' });
    await shot('auto-profile-draft-diverged');

    const runningPane = page.getByTestId('workspace-pane-preview');
    const profilePill = runningPane.getByRole('button', { name: '配置文件：界面设计', exact: true });
    await profilePill.waitFor();
    assert.match(await profilePill.innerText(), /界面设计/);
    const statsButtons = runningPane.getByRole('button', { name: /会话统计|Token 用量/ });
    await statsButtons.first().waitFor();
    assert.equal(await statsButtons.count(), 2);
    await shot('auto-profile-running-composer');

    await profilePill.click();
    const popover = page.getByTestId('composer-pill-popover');
    await popover.waitFor();
    assert.equal(await page.getByRole('dialog').count(), 1);
    await popover.getByText('界面设计', { exact: true }).waitFor();
    await popover.getByText('来源：默认', { exact: true }).waitFor();
    await popover.getByText('codex / gpt-5 / default / high', { exact: true }).waitFor();
    await popover.getByText('配置提示词仅在创建会话时生效。', { exact: true }).waitFor();
    await shot('auto-profile-pill-popover');
    await page.getByTestId('close-popover').click();
    await popover.waitFor({ state: 'hidden' });

    assert.equal(await page.getByTestId('draft-host-label').innerText(), '演示主机');
    await page.getByTestId('draft-switch-host').click();
    await page.waitForFunction(() => {
      const second = window.preview.draftAgent('second');
      return second?.metadata?.['auto-profile.profileId'] === 'docs'
        && second.metadata['auto-profile.source'] === 'default'
        && window.preview.draftAgent('preview')?.metadata?.['auto-profile.profileId'] === '__none__';
    });
    assert.equal(await page.getByTestId('draft-host-label').innerText(), '第二主机');
    assert.equal(await draftSelect.inputValue(), 'docs');
    assert.equal(await draftSelect.locator('option:checked').innerText(), '文档编辑');
    const secondAgent = await page.evaluate(() => window.preview.draftAgent('second'));
    assert.equal(secondAgent.metadata['auto-profile.profileName'], '文档编辑');
    assert.equal(secondAgent.provider, 'codex');
    assert.equal(secondAgent.model, 'gpt-5-mini');
    assert.equal(secondAgent.mode, 'default');
    assert.equal(secondAgent.thinking, null);
    assert.deepEqual(secondAgent.options, {});
    assert.deepEqual(await page.evaluate(() => window.preview.autoProfileState('second')), { lastSelectedProfileId: 'docs' });
    await shot('auto-profile-draft-host-switch');

    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=light&case=settings-auto-profile-subscribe-error`);
    await autoProfileSwitch.waitFor();
    await page.getByTestId('settings-auto-profile-remembered').getByText('界面设计', { exact: true }).waitFor();
    assert.equal(await autoProfileSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(await page.getByTestId('auto-profile-settings').getByText('无法读取自动配置。', { exact: true }).count(), 0);
    const observeCalls = () => page.evaluate(() => window.preview.autoProfileObserveCalls());
    assert.equal(await observeCalls(), 1);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(() => window.preview.autoProfileObserveCalls() >= 2);
    assert.equal(await page.getByTestId('settings-auto-profile-remembered').getByText('界面设计', { exact: true }).count(), 1);
    await shot('auto-profile-subscribe-error-recovered');
  }
}

async function checkMobileTouch(browser, url) {
  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  });
  try {
    const page = await mobileContext.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.stack));
    page.on('console', message => {
      if (message.type() === 'error') errors.push(message.text());
    });
    const sidebarSession = name => page.locator(`[aria-label^="侧栏会话：${name}"]`);
    const shot = async name => {
      await page.screenshot({ path: join(shots, `${name}.png`), animations: 'disabled' });
      console.log(name);
    };

    await page.goto(`${url}?theme=dark&case=sidebar`);
    const docs = sidebarSession('使用说明');
    await docs.waitFor();
    assert.equal(await page.evaluate(() => matchMedia('(hover: none)').matches), true, '移动触摸上下文应匹配 hover: none');
    assert.equal(await page.evaluate(() => matchMedia('(hover: hover)').matches), false);
    assert.equal(await page.getByRole('button', { name: /置顶会话树：|取消置顶会话树：|归档会话：|归档工作区：/ }).count(), 0,
      '触屏不渲染内联操作按钮');
    const frameBox = await docs.locator('..').boundingBox();
    const docsBox = await docs.boundingBox();
    assert.ok(frameBox && docsBox, '移动会话行应可见');
    assert.ok(frameBox.x + frameBox.width - (docsBox.x + docsBox.width) <= 12, '移动会话行延伸至行尾');

    const cdp = await mobileContext.newCDPSession(page);
    const sheet = page.getByRole('dialog', { name: '使用说明' });
    const sheetButton = name => sheet.getByRole('button', { name, exact: true });
    const pinRoots = () => page.evaluate(() => window.preview.settingsSnapshot('sidebar-pins').values.roots);
    async function startTouch(locator) {
      const box = await locator.boundingBox();
      assert.ok(box, '长按目标应可见');
      const touch = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2),
        radiusX: 4, radiusY: 4, force: 1, id: 1 };
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] });
    }
    async function endTouch() {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    async function longPress(locator) {
      await startTouch(locator);
      await page.waitForTimeout(700);
      await endTouch();
      await page.waitForTimeout(100);
    }

    await startTouch(docs);
    await page.waitForTimeout(700);
    await sheet.waitFor();
    await sheet.getByText('工作区：指南', { exact: true }).waitFor();
    await sheetButton('置顶会话树').waitFor();
    await sheetButton('归档会话…').waitFor();
    await sheetButton('归档整个工作区…').waitFor();
    await endTouch();
    await page.waitForTimeout(100);
    assert.equal(await sheet.isVisible(), true, '长按松手后弹层应保持打开');
    assert.deepEqual(await page.evaluate(() => window.preview.visits), [], '长按后抬手不应导航');
    assert.deepEqual(await pinRoots(), []);
    await sheetButton('置顶会话树').evaluate(target => target.dispatchEvent(new MouseEvent('click', {
      bubbles: true, cancelable: true, detail: 1,
    })));
    await page.waitForTimeout(100);
    assert.equal(await sheet.isVisible(), true, '幽灵点击不应关闭操作面板');
    assert.deepEqual(await pinRoots(), [], '幽灵点击不应触发布置顶');
    assert.deepEqual(await page.evaluate(() => window.preview.visits), []);
    await shot('sidebar-mobile-longpress-sheet');

    await page.getByRole('button', { name: '关闭弹层', exact: true }).tap();
    await sheet.waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => window.preview.visits), [], '关闭弹层不应导航');

    await startTouch(sidebarSession('使用说明'));
    await page.waitForTimeout(700);
    await sheet.waitFor();
    await endTouch();
    await page.waitForTimeout(100);
    assert.equal(await sheet.isVisible(), true, '第二次长按松手后弹层应保持打开');
    await sheetButton('置顶会话树').tap();
    await sheet.waitFor({ state: 'hidden' });
    await page.locator('[aria-label^="侧栏会话：使用说明"][aria-label*="，已置顶"]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.preview.visits), [], '操作面板置顶不应导航');

    await longPress(sidebarSession('使用说明'));
    await sheet.waitFor();
    await sheetButton('归档整个工作区…').tap();
    await sheet.waitFor({ state: 'hidden' });
    const prompt = page.getByTestId('sidebar-archive-confirm');
    await prompt.waitFor();
    await prompt.getByRole('button', { name: '取消', exact: true }).tap();
    await prompt.waitFor({ state: 'hidden' });

    await sidebarSession('使用说明').tap();
    await page.waitForFunction(() => window.preview.visits.length === 1);
    assert.deepEqual(await page.evaluate(() => window.preview.visits),
      [{ agentId: 'docs', serverId: 'preview' }]);
  } finally {
    await mobileContext.close();
  }
}

async function checkFingerprint(browser, url) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const folder = join(shots, 'fingerprint');
  const shot = async name => {
    await page.screenshot({ path: join(folder, `${name}.png`), animations: 'disabled' });
    console.log('fingerprint/' + name);
  };
  async function open(viewport, theme, scenarioName) {
    await page.setViewportSize(viewport);
    await page.goto(`${url}?theme=${theme}&case=${scenarioName}`);
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-bank-pill').first().waitFor();
  }
  async function assertNoOverflow(label) {
    const result = await page.evaluate(() => {
      const root = document.querySelector('[data-testid="fingerprint-screen"]');
      if (!root) return { docOverflow: false, clipped: [{ text: 'missing root' }] };
      const docOverflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const clipped = [];
      for (const el of root.querySelectorAll('*')) {
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1.5 || rect.left < -1.5) {
          clipped.push({ kind: 'viewport', tag: el.tagName, text: (el.textContent ?? '').slice(0, 80), right: rect.right, left: rect.left });
          if (clipped.length >= 8) break;
        }
        if (el.children.length === 0 && (el.textContent ?? '').trim().length > 0) {
          if (el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1) {
            clipped.push({ kind: 'scroll', tag: el.tagName, text: (el.textContent ?? '').slice(0, 80), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
            if (clipped.length >= 8) break;
          }
        }
      }
      return { docOverflow, clipped };
    });
    assert.equal(result.docOverflow, false, `${label} 页面横向溢出`);
    assert.deepEqual(result.clipped, [], `${label} 存在截断或越界`);
  }

  try {
    // 侧栏入口、未读角标、进入工作台后清零、99+、命令中心。
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize(wide);
      await page.goto(`${url}?theme=${theme}&case=fingerprint-sidebar`);
      const badge = page.getByTestId('fingerprint-badge');
      await badge.waitFor();
      assert.equal((await badge.innerText()).trim(), '2');
      assert.equal(await badge.getAttribute('aria-label'), '模型指纹异常 2');
      await shot(`fingerprint-sidebar-1440-${theme}`);
      await page.getByRole('button', { name: '模型指纹', exact: true }).first().click();
      await page.getByTestId('fingerprint-screen').waitFor();
      await badge.waitFor({ state: 'hidden' });
      assert.equal(await page.getByTestId('fingerprint-badge').count(), 0);
      let state = await page.evaluate(() => window.preview.fingerprint.state());
      assert.equal(state.unread, 0);
      assert.ok(state.ackCount >= 1, '进入工作台应确认未读');
      if (theme === 'light') {
        await page.evaluate(() => window.preview.fingerprint.alert());
        await page.waitForFunction(() => window.preview.fingerprint.state().unread === 0);
        state = await page.evaluate(() => window.preview.fingerprint.state());
        assert.ok(state.ackCount >= 2, '挂载期间未读增加应自动确认');
        assert.equal(await page.getByTestId('fingerprint-badge').count(), 0);
      }
    }
    await page.goto(`${url}?theme=light&case=fingerprint-sidebar`);
    await page.getByTestId('fingerprint-badge').waitFor();
    await page.evaluate(() => window.preview.fingerprint.alert(118));
    await page.waitForFunction(() => document.querySelector('[data-testid="fingerprint-badge"]')?.textContent?.trim() === '99+');
    assert.equal(await page.getByTestId('fingerprint-badge').getAttribute('aria-label'), '模型指纹异常 120');

    await page.goto(`${url}?theme=light&case=fingerprint-sidebar`);
    await page.getByTestId('fingerprint-badge').waitFor();
    await page.evaluate(() => window.preview.openCommand('open-fingerprint'));
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-badge').waitFor({ state: 'hidden' });

    const assertTargetList = async () => {
      await page.getByTestId('fingerprint-target-search').waitFor();
      await page.getByText('收藏 (2)', { exact: true }).waitFor();
      await page.getByText('Paseo 模型', { exact: true }).waitFor();
      await page.getByText('配置文件', { exact: true }).waitFor();
      await page.getByText('外部预设', { exact: true }).waitFor();
      await page.getByText('一次性外部 API（不保存密钥）', { exact: true }).waitFor();
      const duplicateTestIds = await page.evaluate(() => {
        const root = document.querySelector('[data-testid="fingerprint-screen"]');
        const counts = new Map();
        for (const el of root?.querySelectorAll('[data-testid]') ?? []) {
          const id = el.getAttribute('data-testid');
          if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        return [...counts.entries()].filter(([, count]) => count > 1).map(([id]) => id);
      });
      assert.deepEqual(duplicateTestIds, [], '目标列表 testID 不应重复');
      assert.ok(await page.getByTestId('fingerprint-target-paseo:claude/claude-sonnet-4-5').count() >= 1);
      assert.ok(await page.getByTestId('fingerprint-target-paseo:claude/claude-opus-4-1').count() >= 1);
      const codexRow = page.getByTestId('fingerprint-target-paseo:codex/gpt-5').first();
      await codexRow.waitFor();
      assert.equal(await codexRow.isDisabled(), true, '非 ready 提供商行应禁用');
      assert.match(await codexRow.innerText(), /加载中/);
      assert.ok(await page.getByTestId('fingerprint-target-profile:design').count() >= 1);
      assert.ok(await page.getByTestId('fingerprint-target-preset:official').count() >= 1);
    };

    // 默认检测页：三种视口 × 深浅主题。
    for (const viewport of [compact, medium, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint');
        await page.getByText('模型指纹', { exact: true }).first().waitFor();
        await page.getByText('检测', { exact: true }).first().waitFor();
        await page.getByText('历史', { exact: true }).first().waitFor();
        await page.getByText('设置', { exact: true }).first().waitFor();
        await page.getByText('参考库就绪', { exact: true }).waitFor();
        if (viewport.width < 880) {
          await page.getByText('点击上方「更换目标」选择检测对象，开始指纹检测。', { exact: true }).waitFor();
          await shot(`fingerprint-${viewport.width}-${theme}`);
          await page.getByTestId('fingerprint-target-toggle').click();
          await assertTargetList();
          if (theme === 'light') {
            await shot(`fingerprint-${viewport.width}-${theme}-targets`);
            const starBox = await page.getByTestId('fingerprint-favorite-paseo:claude/claude-opus-4-1').first().boundingBox();
            assert.ok(starBox && starBox.width >= 44 && starBox.height >= 44, '窄屏收藏按钮至少 44px');
            await page.getByTestId('fingerprint-target-paseo:claude/claude-sonnet-4-5').click();
            await page.getByTestId('fingerprint-target-search').waitFor({ state: 'hidden' });
            await page.getByText('当前目标：claude · claude-sonnet-4-5', { exact: true }).waitFor();
          }
        } else {
          await page.getByText('从左侧选择检测目标，或展开「一次性外部 API」开始检测。', { exact: true }).waitFor();
          await assertTargetList();
          await shot(`fingerprint-${viewport.width}-${theme}`);
        }
        await assertNoOverflow(`fingerprint ${viewport.width}-${theme}`);
        if (viewport === wide && theme === 'light') {
          const search = page.getByTestId('fingerprint-target-search');
          await search.fill('无匹配项');
          await page.getByText('没有符合条件的目标。', { exact: true }).waitFor();
          await page.getByRole('button', { name: '清除筛选', exact: true }).click();
          await page.getByTestId('fingerprint-target-paseo:claude/claude-sonnet-4-5').first().waitFor();
          await search.fill('');
          const favoriteButton = page.getByTestId('fingerprint-favorite-paseo:claude/claude-opus-4-1').first();
          await favoriteButton.click();
          await page.waitForFunction(() => window.preview.settingsSnapshot('fingerprint').values.favorites.includes('paseo:claude/claude-opus-4-1'));
          await page.getByTestId('fingerprint-favorite-paseo:claude/claude-opus-4-1').first().click();
          await page.waitForFunction(() => !window.preview.settingsSnapshot('fingerprint').values.favorites.includes('paseo:claude/claude-opus-4-1'));

          await page.getByTestId('fingerprint-target-paseo:claude/claude-sonnet-4-5').last().click();
          await page.getByText('当前目标：claude · claude-sonnet-4-5', { exact: true }).waitFor();
          await page.getByRole('button', { name: '低', exact: true }).click();
          await page.getByTestId('fingerprint-target-paseo:claude/claude-opus-4-1').first().click();
          await page.getByText('当前模型未提供低思考选项', { exact: true }).waitFor();
          await page.getByRole('button', { name: '默认', exact: true }).click();
          await page.getByText('当前模型未提供低思考选项', { exact: true }).waitFor({ state: 'hidden' });

          await page.getByTestId('fingerprint-external-toggle').click();
          const baseInput = page.getByTestId('fingerprint-external-base-url');
          const modelInput = page.getByTestId('fingerprint-external-model');
          const keyInput = page.getByTestId('fingerprint-external-api-key');
          await baseInput.fill('https://api.openai.com/v1');
          await modelInput.fill('gpt-4o-test');
          assert.equal(await keyInput.evaluate(el => el.tagName === 'INPUT' && el.type === 'password'), true, '一次性 API Key 应使用密码输入');
          const secret = 'sk-preview-secret-1234567890abcdef';
          await keyInput.fill(secret);
          await page.getByTestId('fingerprint-run').click();
          await page.getByTestId('fingerprint-cancel').waitFor();
          assert.equal(await keyInput.inputValue(), '', '入队后应立即清空 API Key');
          assert.doesNotMatch(await page.locator('body').innerText(), /sk-preview-secret-1234567890abcdef/);
          await page.evaluate(() => window.preview.fingerprint.advance());
          await page.getByTestId('fingerprint-sample-0').getByText('10/100', { exact: true }).waitFor();
          await page.evaluate(() => window.preview.fingerprint.finish('cross_family_substitution'));
          await page.getByTestId('fingerprint-verdict').waitFor();
          await assertNoOverflow('fingerprint external result');
        }
      }
    }

    // 目标列表为空时仍保留「外部预设 + 新建」入口。
    await open(medium, 'light', 'fingerprint-empty-targets');
    await page.getByText('外部预设', { exact: true }).waitFor();
    await page.getByTestId('fingerprint-preset-new').waitFor();
    assert.equal(await page.getByText('暂无可用目标。', { exact: true }).count(), 0);
    await page.getByTestId('fingerprint-target-search').fill('无匹配项');
    await page.getByText('没有符合条件的目标。', { exact: true }).waitFor();
    await page.getByRole('button', { name: '清除筛选', exact: true }).waitFor();
    assert.equal(await page.getByTestId('fingerprint-preset-new').count(), 0);
    await shot('fingerprint-empty-targets-960-light');
    await page.getByRole('button', { name: '清除筛选', exact: true }).click();
    await page.getByTestId('fingerprint-preset-new').waitFor();

    // 未读确认失败后重试必须重新执行 alerts.ack。
    await open(wide, 'light', 'fingerprint-ack-retry');
    await page.getByText('未读确认失败：演示未读确认失败', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.preview.fingerprint.state().ackCount), 0);
    await page.getByTestId('fingerprint-status-retry').click();
    await page.waitForFunction(() => window.preview.fingerprint.state().unread === 0);
    await page.getByText('未读确认失败：演示未读确认失败', { exact: true }).waitFor({ state: 'hidden' });
    assert.ok((await page.evaluate(() => window.preview.fingerprint.state().ackCount)) >= 1);

    // 未读 1 → 0 → 1 在首次 ack 在途期间发生，必须补一次 ack。
    await open(wide, 'light', 'fingerprint-ack-race');
    await page.waitForFunction(() => {
      const state = window.preview.fingerprint.state();
      return state.unread === 0 && state.ackCount >= 2;
    });
    assert.ok(
      (await page.evaluate(() => window.preview.fingerprint.state().ackCount)) >= 2,
      '在途 ack 期间的新未读提醒应触发补确认',
    );

    // 运行中：不同样本状态、取消与完成。
    for (const viewport of [compact, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint-running');
        await page.getByTestId('fingerprint-cancel').waitFor();
        await page.getByText('经 Paseo 编码代理运行，代理自带系统提示词和工具环境，可能改变输出分布，可信度低于直连 API。', { exact: true }).waitFor();
        const s0 = page.getByTestId('fingerprint-sample-0');
        const s1 = page.getByTestId('fingerprint-sample-1');
        const s2 = page.getByTestId('fingerprint-sample-2');
        await s0.waitFor();
        assert.match(await s0.innerText(), /已完成/);
        assert.match(await s0.innerText(), /100\/100/);
        assert.match(await s0.innerText(), /TTFB 420ms/);
        assert.match(await s1.innerText(), /接收中/);
        assert.match(await s1.innerText(), /48\/100/);
        assert.match(await s1.innerText(), /TTFB 510ms/);
        assert.match(await s2.innerText(), /等待响应/);
        assert.match(await s2.innerText(), /0\/100/);
        await shot(`fingerprint-running-${viewport.width}-${theme}`);
        await assertNoOverflow(`fingerprint-running ${viewport.width}-${theme}`);
        if (viewport === wide && theme === 'light') {
          const activeCard = page.getByTestId('fingerprint-active-run');
          await activeCard.getByText('运行中目标：claude / claude-sonnet-4-5', { exact: true }).waitFor();
          assert.equal(
            await page.getByTestId('fingerprint-cancel').getAttribute('aria-label'),
            '取消当前运行：claude / claude-sonnet-4-5',
          );
          await page.getByTestId('fingerprint-target-profile:design').click();
          await activeCard.getByText('当前选择的是其他目标；该运行的结果只会在其对应目标下显示。', { exact: true }).waitFor();
          assert.equal(await page.getByTestId('fingerprint-sample-0').count(), 0, '切换目标时不应显示其他目标的运行样本');
          await page.getByTestId('fingerprint-target-paseo:claude/claude-sonnet-4-5').click();
          await page.getByTestId('fingerprint-sample-0').waitFor();
          await page.evaluate(() => window.preview.fingerprint.advance());
          await page.getByTestId('fingerprint-sample-1').getByText('58/100', { exact: true }).waitFor();
          await page.evaluate(() => window.preview.fingerprint.finish('cross_family_substitution'));
          await page.getByTestId('fingerprint-verdict').waitFor();
          assert.match(await page.getByTestId('fingerprint-verdict').innerText(), /跨家族疑似替换/);
          await page.getByTestId('fingerprint-target-profile:design').click();
          await page.getByTestId('fingerprint-verdict').waitFor({ state: 'hidden' });
          assert.equal(await page.getByTestId('fingerprint-verdict').count(), 0, '切换目标后不应显示上一目标的判定');
        }
        if (viewport === compact && theme === 'dark') {
          await page.getByTestId('fingerprint-cancel').click();
          await page.getByTestId('fingerprint-cancel').waitFor({ state: 'hidden' });
          await page.getByText('已取消', { exact: true }).first().waitFor();
        }
        if (viewport === compact && theme === 'light') {
          await page.evaluate(() => window.preview.fingerprint.fail());
          await page.getByText('检测失败：连接超时', { exact: true }).waitFor();
          await page.getByTestId('fingerprint-cancel').waitFor({ state: 'hidden' });
        }
      }
    }

    // 结果态：判定横幅、比对、模型不一致提示、表格、展开样本与免责声明。
    for (const viewport of [compact, medium, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint-result');
        const verdict = page.getByTestId('fingerprint-verdict');
        await verdict.waitFor();
        assert.equal(await verdict.getAttribute('role'), 'alert');
        assert.match(await verdict.innerText(), /跨家族疑似替换/);
        assert.match(await verdict.innerText(), /较上次：判定变更（一致 → 跨家族疑似替换）/);
        assert.match(await verdict.innerText(), /上游返回模型与声明不一致：gpt-4o-2024-11-20/);
        await page.getByText('候选模型排名（Top 10）', { exact: true }).waitFor();
        await page.getByText('91.4%', { exact: true }).first().waitFor();
        await page.getByText('样本详情', { exact: true }).waitFor();
        await page.getByText('挑战原文', { exact: true }).waitFor();
        await page.getByText('解析数字', { exact: true }).waitFor();
        await page.getByText('原始回复', { exact: true }).waitFor();
        await page.getByText('诊断信息：无异常', { exact: true }).waitFor();
        await page.getByText('结果是 Dubias 参考库内的闭集统计排序，不是模型身份的密码学证明；库外模型无法识别。', { exact: true }).waitFor();
        assert.match(await page.locator('body').innerText(), /请写出 100 个 1 到 100 之间的互不相同的整数/);
        await shot(`fingerprint-result-${viewport.width}-${theme}`);
        await assertNoOverflow(`fingerprint-result ${viewport.width}-${theme}`);
        if (viewport.width < 880) {
          const sampleToggle = page.locator('[aria-expanded="true"]').filter({ hasText: '样本 1' }).first();
          const toggleBox = await sampleToggle.boundingBox();
          assert.ok(toggleBox && toggleBox.height >= 44, '窄屏样本折叠头高度至少 44px');
        }
        await page.getByText('样本详情', { exact: true }).scrollIntoViewIfNeeded();
        await shot(`fingerprint-result-${viewport.width}-${theme}-samples`);
      }
    }

    // 外部预设新建/编辑弹窗。
    for (const viewport of [compact, medium, wide]) {
      await open(viewport, 'light', 'fingerprint-preset-modal');
      if (viewport.width < 880) await page.getByTestId('fingerprint-target-toggle').click();
      await page.getByTestId('fingerprint-preset-new').click();
      const createDialog = page.getByRole('dialog', { name: '新建外部预设' });
      await createDialog.waitFor();
      await page.getByTestId('fingerprint-preset-api-key').waitFor();
      if (viewport.width < 880) {
        const inputBox = await page.getByTestId('fingerprint-preset-name').boundingBox();
        assert.ok(inputBox && inputBox.height >= 44, '窄屏输入框高度至少 44px');
      }
      assert.equal(await page.getByTestId('fingerprint-preset-api-key').evaluate(el => el.tagName === 'INPUT' && el.type === 'password'), true);
      await page.getByTestId('fingerprint-preset-secret-env').waitFor();
      await page.getByTestId('fingerprint-preset-secret-dpapi').waitFor();
      await page.getByTestId('fingerprint-preset-api-auto').waitFor();
      const saveBox = await page.getByTestId('fingerprint-preset-save').boundingBox();
      assert.ok(
        saveBox && saveBox.y >= 0 && saveBox.y + saveBox.height <= viewport.height + 0.5,
        `预设保存按钮在 ${viewport.width}x${viewport.height} 应完整可见`,
      );
      await shot(`fingerprint-preset-modal-${viewport.width}-light`);
      await assertNoOverflow(`fingerprint-preset-modal ${viewport.width}-light`);
      await page.getByTestId('fingerprint-preset-name').fill('测试预设');
      await page.getByTestId('fingerprint-preset-base-url').fill('https://api.example.com/v1');
      await page.getByTestId('fingerprint-preset-model').fill('gpt-4o-mini');
      await page.getByTestId('fingerprint-preset-secret-env').click();
      await page.getByTestId('fingerprint-preset-env-name').waitFor();
      await page.getByTestId('fingerprint-preset-secret-dpapi').click();
      await page.getByTestId('fingerprint-preset-api-key').fill('sk-preview-secret-1234567890abcdef');
      await page.getByTestId('fingerprint-preset-save').click();
      await createDialog.waitFor({ state: 'hidden' });
      await page.getByText('测试预设', { exact: true }).first().waitFor();
      assert.doesNotMatch(await page.locator('body').innerText(), /sk-preview-secret-1234567890abcdef/);
      await page.getByRole('button', { name: '编辑预设 测试预设', exact: true }).click();
      const editDialog = page.getByRole('dialog', { name: '编辑外部预设' });
      await editDialog.waitFor();
      await page.getByTestId('fingerprint-preset-keep-secret').waitFor();
      if (viewport === wide) {
        await page.getByText('保持已保存密钥', { exact: true }).waitFor();
        await shot('fingerprint-preset-modal-edit-1440-light');
      }
      await editDialog.getByRole('button', { name: '取消', exact: true }).click();
      await editDialog.waitFor({ state: 'hidden' });
    }

    // 编辑已选预设后立即刷新目标信息，并隔离旧结果。
    await open(wide, 'light', 'fingerprint-preset-modal');
    await page.getByTestId('fingerprint-target-preset:official').click();
    await page.getByText('当前目标：官方生产 API · gpt-4o', { exact: true }).waitFor();
    await page.getByTestId('fingerprint-run').click();
    await page.getByTestId('fingerprint-cancel').waitFor();
    await page.evaluate(() => window.preview.fingerprint.finish('match'));
    await page.getByTestId('fingerprint-verdict').waitFor();
    assert.match(await page.getByTestId('fingerprint-verdict').innerText(), /一致/);
    await page.getByTestId('fingerprint-preset-edit-official').click();
    const editSelected = page.getByRole('dialog', { name: '编辑外部预设' });
    await editSelected.waitFor();
    await page.getByTestId('fingerprint-preset-name').fill('官方生产 API 改');
    await page.getByTestId('fingerprint-preset-base-url').fill('https://api.example.com/v2');
    await page.getByTestId('fingerprint-preset-model').fill('gpt-4o-mini');
    await page.getByTestId('fingerprint-preset-save').click();
    await editSelected.waitFor({ state: 'hidden' });
    await page.getByText('当前目标：官方生产 API 改 · gpt-4o-mini', { exact: true }).waitFor();
    await page.getByTestId('fingerprint-verdict').waitFor({ state: 'hidden' });
    assert.equal(await page.getByTestId('fingerprint-verdict').count(), 0, '编辑已选预设后旧结果应被隔离');

    // 历史：列表/详情、导出、筛选、清空确认。
    for (const viewport of [compact, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint-history');
        await page.getByTestId('fingerprint-tab-history').click();
        await page.getByTestId('fingerprint-history').waitFor();
        await page.getByText('跨家族疑似替换', { exact: true }).first().waitFor();
        await page.getByText('判定变更', { exact: true }).first().waitFor();
        await page.getByTestId('fingerprint-export').waitFor();
        if (viewport.width >= 880) {
          await page.getByTestId('fingerprint-verdict').waitFor();
          await page.getByText('目标：claude / claude-sonnet-4-5（Paseo 模型）', { exact: true }).waitFor();
          await page.getByText(/参考库版本：2026-12-01 · 告警：已发送/).waitFor();
          if (theme === 'light') {
            const historyStyles = await page.getByTestId('fingerprint-history-item-rec-cross').evaluate(el => {
              const outer = el.parentElement;
              const pillText = [...el.querySelectorAll('*')].find(node =>
                node.childElementCount === 0 && node.textContent?.trim() === '判定变更');
              let pill = pillText ?? null;
              while (pill && getComputedStyle(pill).borderTopWidth === '0px') pill = pill.parentElement;
              return {
                outer: outer ? getComputedStyle(outer).backgroundColor : '',
                inner: getComputedStyle(el).backgroundColor,
                pillBorder: pill ? getComputedStyle(pill).borderTopWidth : '',
                pillBackground: pill ? getComputedStyle(pill).backgroundColor : '',
              };
            });
            assert.notEqual(historyStyles.outer, 'rgba(0, 0, 0, 0)', '选中历史行应整行高亮');
            assert.equal(historyStyles.inner, 'rgba(0, 0, 0, 0)', '内层按钮背景应透明');
            assert.equal(historyStyles.pillBorder, '1px', '判定变更胶囊应有边框');
            assert.notEqual(historyStyles.pillBackground, historyStyles.outer, '判定变更胶囊应与选中行底色区分');
          }
          await shot(`fingerprint-history-${viewport.width}-${theme}`);
        } else {
          await shot(`fingerprint-history-${viewport.width}-${theme}`);
          await page.getByTestId('fingerprint-history-item-rec-cross').click();
          await page.getByTestId('fingerprint-history-back').waitFor();
          await page.getByTestId('fingerprint-verdict').waitFor();
          assert.match(await page.getByTestId('fingerprint-verdict').innerText(), /跨家族疑似替换/);
          await shot(`fingerprint-history-${viewport.width}-${theme}-detail`);
          await page.getByTestId('fingerprint-history-back').click();
          await page.getByTestId('fingerprint-history-item-rec-cross').waitFor();
        }
        await assertNoOverflow(`fingerprint-history ${viewport.width}-${theme}`);
        if (viewport === wide && theme === 'light') {
          await page.getByTestId('fingerprint-export').click();
          const message = page.getByTestId('fingerprint-export-message');
          await message.waitFor();
          assert.match(await message.innerText(), /^已导出 paseo-plus-fingerprint-\d{8}-\d{6}\.json$/);
          const exported = await page.evaluate(() => window.preview.fingerprint.lastExport);
          assert.equal(JSON.parse(exported.json).schema, 'paseo-plus.fingerprint.export.v1');
          assert.doesNotMatch(exported.json, /sk-preview-secret|apiKey|blob/i);
          await page.getByTestId('fingerprint-history-clear').click();
          const dialog = page.getByRole('dialog', { name: '清空检测历史' });
          await dialog.waitFor();
          assert.match(await dialog.innerText(), /将删除全部 3 条检测记录，此操作不可撤销。/);
          await shot('fingerprint-history-clear-1440-light');
          await dialog.getByRole('button', { name: '取消', exact: true }).click();
          await dialog.waitFor({ state: 'hidden' });
          await page.getByTestId('fingerprint-history-filter').click();
          await page.getByTestId('fingerprint-history-filter-preset:official').click();
          await page.getByTestId('fingerprint-history-item-rec-match').waitFor();
          await page.getByText('一致', { exact: true }).first().waitFor();
          assert.equal(await page.getByTestId('fingerprint-verdict').getAttribute('role'), 'status');
          assert.equal(await page.getByTestId('fingerprint-history-item-rec-cross').count(), 0);
          await page.getByTestId('fingerprint-history-filter').click();
          await page.getByTestId('fingerprint-history-filter-all').click();
          await page.getByTestId('fingerprint-history-item-rec-cross').waitFor();
          await page.getByTestId('fingerprint-history-clear').click();
          const confirmDialog = page.getByRole('dialog', { name: '清空检测历史' });
          await confirmDialog.getByRole('button', { name: '确认清空', exact: true }).click();
          await confirmDialog.waitFor({ state: 'hidden' });
          await page.getByText('暂无检测历史。完成一次检测后记录将自动保存在此处。', { exact: true }).waitFor();
        }
        if (viewport === compact && theme === 'light') {
          await page.getByTestId('fingerprint-history-clear').click();
          const dialog = page.getByRole('dialog', { name: '清空检测历史' });
          await dialog.waitFor();
          await shot('fingerprint-history-clear-390-light');
          await dialog.getByRole('button', { name: '取消', exact: true }).click();
          await dialog.waitFor({ state: 'hidden' });
        }
      }
    }

    // 设置页：参考库、离线目录校验、定时体检、缺失目标、告警。
    for (const viewport of [compact, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint-settings');
        await page.getByTestId('fingerprint-tab-settings').click();
        await page.getByTestId('fingerprint-settings').waitFor();
        await page.getByText('参考库', { exact: true }).waitFor();
        await page.getByText('定时体检', { exact: true }).waitFor();
        await page.getByText('异常告警', { exact: true }).waitFor();
        await page.getByText('已删除目标 old-preset · 目标已缺失', { exact: true }).waitFor();
        await page.getByText(/已选 2 项/).waitFor();
        await page.getByText('同家族疑似降级时告警', { exact: true }).waitFor();
        await page.getByText('跨家族疑似替换时告警', { exact: true }).waitFor();
        await page.getByText('非模型输出时告警', { exact: true }).waitFor();
        await page.getByText(/就绪 · 来源：缓存 · 构建：2026-12-01/).waitFor();
        await shot(`fingerprint-settings-${viewport.width}-${theme}`);
        await assertNoOverflow(`fingerprint-settings ${viewport.width}-${theme}`);
        if (viewport === wide && theme === 'light') {
          const dirInput = page.getByTestId('fingerprint-settings-offline-dir');
          await dirInput.fill('/path/to/missing');
          await page.getByTestId('fingerprint-settings-check-dir').click();
          await page.getByText('目录缺少必需文件：unified_bank.json', { exact: true }).waitFor();
          await dirInput.fill('/path/to/bank');
          await page.getByTestId('fingerprint-settings-check-dir').click();
          await page.getByText('目录有效，已检测到参考库文件。', { exact: true }).waitFor();
          await shot('fingerprint-settings-checkdir-1440-light');
          const notModel = page.getByTestId('fingerprint-settings-alert-not_model');
          await notModel.click();
          await page.waitForFunction(() => window.preview.settingsSnapshot('fingerprint').values.alertVerdicts.includes('not_model'));
          await page.getByTestId('fingerprint-settings-add-target').click();
          const addDialog = page.getByRole('dialog', { name: '添加体检目标' });
          await addDialog.waitFor();
          await addDialog.getByRole('button', { name: /^添加 / }).first().click();
          await addDialog.waitFor({ state: 'hidden' });
          assert.equal(await page.evaluate(() => window.preview.settingsSnapshot('fingerprint').values.scheduleTargetKeys.length), 4);
          await page.getByTestId('fingerprint-settings-remove-missing-preset:old-preset').click();
          await page.waitForFunction(() => !window.preview.settingsSnapshot('fingerprint').values.scheduleTargetKeys.includes('preset:old-preset'));
          await page.getByText('已删除目标 old-preset · 目标已缺失', { exact: true }).waitFor({ state: 'hidden' });
        }
      }
    }

    // 错误态：参考库不可用 + 状态订阅中断，重试恢复。
    for (const viewport of [compact, wide]) {
      for (const theme of ['light', 'dark']) {
        await open(viewport, theme, 'fingerprint-error');
        await page.getByText('实时状态连接中断：演示主机状态订阅中断', { exact: true }).waitFor();
        await page.getByText('参考库不可用：在线加载参考库失败，且未配置离线目录。请检查网络连接或在「设置」中配置离线目录。', { exact: true }).waitFor();
        await page.getByRole('button', { name: '前往设置', exact: true }).waitFor();
        await page.getByRole('button', { name: '立即刷新', exact: true }).waitFor();
        await shot(`fingerprint-error-${viewport.width}-${theme}`);
        await assertNoOverflow(`fingerprint-error ${viewport.width}-${theme}`);
        await page.getByTestId('fingerprint-status-retry').click();
        await page.getByText('实时状态连接中断：演示主机状态订阅中断', { exact: true }).waitFor({ state: 'hidden' });
        await page.getByText('参考库就绪', { exact: true }).waitFor();
        if (viewport === wide && theme === 'light') await shot('fingerprint-error-1440-light-recovered');
      }
    }
    await open(wide, 'light', 'fingerprint-error');
    await page.getByTestId('fingerprint-bank-settings').click();
    await page.getByTestId('fingerprint-settings').waitFor();
    await page.getByText('参考库', { exact: true }).waitFor();
  } finally {
    await page.close();
  }
}

async function checkEnglish(browser, url) {
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.stack));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  const folder = join(shots, 'en');
  const shot = async name => {
    await page.screenshot({ path: join(folder, `${name}-en.png`), animations: 'disabled' });
    console.log('en/' + name + '-en');
  };
  async function open(theme, scenarioName) {
    await page.setViewportSize(wide);
    await page.goto(`${url}?theme=${theme}&case=${scenarioName}&lang=en`);
  }
  async function assertNoChinese(label) {
    const bodyText = await page.locator('body').innerText();
    assert.doesNotMatch(bodyText, /[\u4e00-\u9fff]/, `${label} 不应出现中文字符`);
  }
  try {
    await open('dark', 'hosts');
    await page.getByTestId('dashboard').waitFor();
    await page.getByText('Demo Host', { exact: true }).first().waitFor();
    await page.getByText('Subagent Draft', { exact: true }).first().waitFor();
    await assertNoChinese('sidebar-dashboard-en');
    await shot('sidebar-dashboard');

    await open('light', 'sidebar');
    const releaseGuide = page.locator('[aria-label^="Sidebar session: Release Guide"]').first();
    await releaseGuide.waitFor();
    await releaseGuide.click({ button: 'right' });
    await page.getByTestId('sidebar-context-menu').waitFor();
    await assertNoChinese('sidebar-context-menu-en');
    await shot('sidebar-context-menu');

    await open('dark', 'stats');
    await page.getByTestId('dashboard').waitFor();
    await page.locator('[aria-label^="Layout Design"]').first().click();
    await page.getByText('Session Usage', { exact: true }).first().waitFor();
    await assertNoChinese('usage-stats-en');
    await shot('usage-stats');

    await open('light', '');
    await page.getByTestId('dashboard').waitFor();
    await page.getByText('Profiles', { exact: true }).first().click();
    await page.getByText('UI Designer', { exact: true }).first().click();
    await page.getByText('Atlas Studio · UI & interaction', { exact: true }).waitFor();
    await assertNoChinese('profiles-view-en');
    await shot('profiles-view');

    await open('dark', 'fingerprint-result');
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-verdict').waitFor();
    await assertNoChinese('fingerprint-workbench-en');
    await shot('fingerprint-workbench');

    await open('dark', 'fingerprint-running');
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-cancel').waitFor();
    await assertNoChinese('fingerprint-running-en');
    await shot('fingerprint-running');

    await open('dark', 'fingerprint-history');
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-tab-history').click();
    await page.getByTestId('fingerprint-history').waitFor();
    await page.getByTestId('fingerprint-verdict').waitFor();
    await assertNoChinese('fingerprint-history-en');
    await shot('fingerprint-history');

    await open('dark', 'fingerprint-settings');
    await page.getByTestId('fingerprint-screen').waitFor();
    await page.getByTestId('fingerprint-tab-settings').click();
    await page.getByTestId('fingerprint-settings').waitFor();
    await page.getByText('Reference bank', { exact: true }).waitFor();
    await assertNoChinese('fingerprint-settings-en');
    await shot('fingerprint-settings');
  } finally {
    await page.close();
  }
}

await mkdir(join(shots, 'roles'), { recursive: true });
await mkdir(join(shots, 'stats'), { recursive: true });
await mkdir(join(shots, 'fingerprint'), { recursive: true });
await mkdir(join(shots, 'en'), { recursive: true });
const server = await createServer({
  root: fileURLToPath(new URL('./', import.meta.url)),
  server: { host: '127.0.0.1', port: 0 },
});
try {
  await server.listen();
  const browser = await chromium.launch({ channel: existsSync(edge) ? 'msedge' : 'chrome' });
  try {
    const url = server.resolvedUrls.local[0];
    await check(await browser.newPage(), url);
    await checkMobileTouch(browser, url);
    await checkFingerprint(browser, url);
    await checkEnglish(browser, url);
    assert.deepEqual(errors, []);
    console.log('检查通过', shots);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
  if (errors.length) console.error(errors);
}
