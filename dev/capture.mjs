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
  await page.getByText(/此主机暂无智能体/).waitFor();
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
}

await mkdir(join(shots, 'roles'), { recursive: true });
await mkdir(join(shots, 'stats'), { recursive: true });
const server = await createServer({
  root: fileURLToPath(new URL('./', import.meta.url)),
  server: { host: '127.0.0.1', port: 0 },
});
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
