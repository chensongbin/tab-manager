// T01/T02/T04/T07/T28:首页、跨窗口网站聚合、键盘搜索和图标。

import { expect, test, type Locator } from '@playwright/test';
import { getSnapshot, launchWithExtension, openInNewWindow, openNewtab, send, startTestServers, type ExtContext, type TestServer } from './helpers';

let ext: ExtContext;
let servers: TestServer;

test.beforeAll(async () => {
  ext = await launchWithExtension('zh-CN');
  servers = await startTestServers();
});

test.afterAll(async () => {
  await servers.close();
  await ext.context.close();
});

test('T01 加载扩展并打开两个窗口,新标签页显示当前标签、Workspaces 与搜索', async () => {
  // 第一个窗口:新建标签 + 测试页
  const page1 = await openNewtab(ext.context, ext.extId);
  const win1Page = await ext.context.newPage();
  await win1Page.goto(servers.urlA);
  // 第二个真实窗口
  const win2Page = await openInNewWindow(ext.context, win1Page, servers.urlB);

  const page2 = await openNewtab(ext.context, ext.extId);
  await expect(page2.getByRole('heading', { name: 'Open Tabs' })).toBeVisible();
  await expect(page2.getByRole('heading', { name: 'Workspaces' })).toBeVisible();
  await expect(page2.locator('.panel-right')).toHaveCSS('border-inline-start-width', '1px');
  await expect(page2.getByRole('combobox', { name: 'Search tabs, history, and the web' })).toBeVisible();
  await expect(page2.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page2).toHaveTitle('New Tab');
  expect(await page2.evaluate(() => navigator.language)).toBe('zh-CN');

  const snap = await getSnapshot(page2);
  const normalWindows = snap.windows.filter((w) => w.type === 'normal');
  expect(normalWindows.length).toBeGreaterThanOrEqual(2);
  const urls = snap.tabs.map((t) => t.url);
  expect(urls.some((u) => u.startsWith('http://localhost:3000'))).toBe(true);
  expect(urls.some((u) => u.startsWith('http://localhost:5173'))).toBe(true);
  // 扩展自身页面从列表排除
  expect(urls.some((u) => u.includes(ext.extId))).toBe(false);
  await page1.close();
  await page2.close();
  await win1Page.close();
  await win2Page.close();
});

test('T02 网站卡片收起完整地址并保留端口和跨窗口操作', async () => {
  const a = await ext.context.newPage();
  await a.goto(servers.urlA);
  const b = await openInNewWindow(ext.context, a, servers.urlB);
  const page = await openNewtab(ext.context, ext.extId);
  const site = page.getByRole('region', { name: 'localhost', exact: true });
  await expect(site).toHaveCount(1);
  await expect(site.getByRole('heading', { name: 'localhost', exact: true })).toBeVisible();
  const left = site.locator('.tab-row').filter({ hasText: '3000 仓库首页' });
  const right = site.locator('.tab-row').filter({ hasText: '5173 接口文档' });
  await expect(left.getByRole('button', { name: '3000 仓库首页', exact: true })).toBeVisible();
  await expect(right.getByRole('button', { name: '5173 接口文档', exact: true })).toBeVisible();
  await expect(site).not.toContainText(/localhost:\d+\/|[?]title=|Window \d+/);
  await expect(left).toHaveAttribute('title', /Window \d+$/);
  await expect(right).toHaveAttribute('title', /Window \d+$/);
  const leftDetails = (await left.getAttribute('title'))!.split('\n');
  const rightDetails = (await right.getAttribute('title'))!.split('\n');
  expect(leftDetails[1]).toBe(servers.urlA);
  expect(rightDetails[1]).toBe(servers.urlB);
  expect(leftDetails[2]).not.toBe(rightDetails[2]);
  await left.locator('.tab-open').click({ modifiers: ['ControlOrMeta'] });
  await right.locator('.tab-open').press('Shift+Space');
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  const workspaceName = 'T02 tabs';
  expect((await send(page, { type: 'createProject', name: workspaceName })).ok).toBe(true);
  const project = (await getSnapshot(page)).projects.find((item) => item.name === workspaceName)!;
  const workspace = page.getByRole('region', { name: workspaceName, exact: true });
  const savedLinks = async () => (await getSnapshot(page)).projects.find((item) => item.id === project.id)!.favorites;
  await page.getByRole('button', { name: 'Save…', exact: true }).click();
  await expect(page.locator('.menu-pop button')).toHaveText([workspaceName]);
  await page.locator('.menu-pop').getByRole('button', { name: workspaceName, exact: true }).click();
  await expect.poll(async () => (await savedLinks()).map((link) => link.url).sort()).toEqual([servers.urlA, servers.urlB].sort());
  for (const link of await savedLinks()) {
    await send(page, { type: 'removeFavoriteLink', projectId: project.id, linkId: link.id });
  }

  await left.locator('.tab-open').dragTo(workspace);
  await expect.poll(async () => (await savedLinks()).map((link) => link.url)).toEqual([servers.urlA]);
  const [saved] = await savedLinks();
  await send(page, { type: 'removeFavoriteLink', projectId: project.id, linkId: saved.id });

  const rawTitlePage = await ext.context.newPage();
  const rawTitle = servers.url('/raw-url?private=example', 3000);
  const rawTitleUrl = servers.url('/fixtures/untitled-example?title=' + encodeURIComponent(rawTitle), 3000);
  await rawTitlePage.goto(rawTitleUrl);
  const fallback = site.locator('.tab-row').filter({ hasText: 'untitled-example' });
  await expect(fallback.locator('.tab-title')).toHaveText('3000 untitled-example');
  await expect(fallback).not.toContainText('private=example');
  await expect(fallback.getByRole('button', { name: /for later/ })).toHaveCount(0);
  await fallback.locator('.tab-open').click({ modifiers: ['ControlOrMeta'] });
  await page.getByRole('button', { name: 'Save and close…', exact: true }).click();
  await page.locator('.menu-pop').getByRole('button', { name: workspaceName, exact: true }).click();
  await expect(fallback).toHaveCount(0);
  expect(rawTitlePage.isClosed()).toBe(true);
  await expect.poll(async () => (await savedLinks()).map((link) => link.url)).toEqual([rawTitleUrl]);
  await send(page, { type: 'deleteProject', projectId: project.id });
  await right.getByRole('button', { name: 'Close 5173 接口文档' }).click();
  await expect(right).toHaveCount(0);
  expect(b.isClosed()).toBe(true);
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('.panel-right')).toHaveCSS('border-inline-start-width', '0px');
  await expect(page.locator('.panel-right')).toHaveCSS('border-block-start-width', '1px');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.close();
  await a.close();
});

test('T04 键盘跨结果组选择和打开，保留点击及中文标题搜索', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const keyword = '键盘检索';
  const title = (name: string) => keyword + ' ' + name;
  const tabUrl = servers.url('/keyboard-tab?title=' + encodeURIComponent(title('当前页')), 3000);
  const favoriteUrl = servers.url('/keyboard-favorite?title=' + encodeURIComponent(title('收藏')), 5173);
  const secondUrl = servers.url('/keyboard-second?title=' + encodeURIComponent(title('第二条')), 5173);
  const target = await openInNewWindow(ext.context, page, tabUrl);
  const openTab = (await getSnapshot(page)).tabs.find((t) => t.url === tabUrl)!;
  const siblingId = await page.evaluate(async (windowId) => {
    return (await chrome.tabs.create({ windowId, url: 'about:blank', active: true })).id!;
  }, openTab.windowId);
  expect((await send(page, { type: 'createProject', name: 'T04 项目' })).ok).toBe(true);
  const project = (await getSnapshot(page)).projects.find((p) => p.name === 'T04 项目')!;
  expect((await send(page, { type: 'addFavoriteLink', projectId: project.id, link: { url: favoriteUrl, title: title('收藏') } })).ok).toBe(true);
  expect((await send(page, { type: 'addFavoriteLink', projectId: project.id, link: { url: secondUrl, title: title('第二条') } })).ok).toBe(true);

  const input = page.getByRole('combobox');
  const selected = page.getByRole('option', { selected: true });
  const openTabs = page.getByRole('group', { name: 'Open Tabs' });
  const workspaces = page.getByRole('group', { name: 'Workspaces' });
  await input.fill(keyword);
  await expect(openTabs.getByRole('option')).toHaveCount(1);
  await expect(workspaces.getByRole('option')).toHaveCount(2);
  await expect(selected).toContainText('Search Google');
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('当前页'));
  await input.press('ArrowDown');
  await expect(selected).toContainText('T04 项目');
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('第二条'));
  await input.press('ArrowUp');
  await input.press('ArrowUp');

  await input.press('Escape');
  await expect(input).toHaveAttribute('aria-expanded', 'false');
  await input.press('Enter');
  await expect(input).toHaveValue(keyword);
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('当前页'));
  await input.dispatchEvent('compositionstart', { data: '键' });
  await input.press('ArrowDown');
  await input.press('Enter');
  await expect(selected).toContainText(title('当前页'));
  expect(await page.evaluate(async (tabId) => (await chrome.tabs.get(tabId)).active, openTab.id)).toBe(false);
  await input.dispatchEvent('compositionend', { data: '键' });

  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect.poll(() => page.evaluate(async (tabId) => ({
    active: (await chrome.tabs.get(tabId)).active,
    windowId: (await chrome.windows.getLastFocused()).id,
  }), openTab.id)).toEqual({ active: true, windowId: openTab.windowId });

  await input.fill(keyword);
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('当前页'));
  await target.close();
  await expect(openTabs).toHaveCount(0);
  await expect(workspaces.getByRole('option')).toHaveCount(2);
  await expect(selected).toHaveCount(0);
  await input.press('Enter');
  await expect(input).toHaveValue(keyword);
  expect((await getSnapshot(page)).tabs.some((t) => t.url === favoriteUrl || t.url === secondUrl)).toBe(false);
  await input.press('ArrowDown');
  await expect(selected).toContainText('Search Google');
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('收藏'));
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect.poll(async () => (await getSnapshot(page)).tabs.some((t) => t.url === favoriteUrl)).toBe(true);

  await input.fill('keyboard-second');
  await input.press('ArrowDown');
  await expect(selected).toContainText(title('第二条'));
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect.poll(async () => (await getSnapshot(page)).tabs.some((t) => t.url === secondUrl)).toBe(true);

  await input.fill('keyboard-favorite');
  await page.getByRole('option').filter({ hasText: 'T04 项目' }).click();
  await expect(input).toHaveValue('');
  await page.evaluate(async ({ urls, siblingId }) => {
    const tabs = await chrome.tabs.query({});
    await chrome.tabs.remove(tabs.filter((t) => t.id === siblingId || t.url && urls.includes(t.url)).map((t) => t.id!));
  }, { urls: [secondUrl, favoriteUrl], siblingId });
  await send(page, { type: 'deleteProject', projectId: project.id });
  await page.close();
});

test('T04 输入后可授权浏览历史，直接回车提交 Google 或访问网址', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  try {
    const input = page.getByRole('combobox');
    await input.click();
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await input.fill('history authorization fixture');
    const enableHistory = page.getByRole('option', { name: 'Enable browsing history' });
    await expect(enableHistory).toBeVisible();
    await input.press('ArrowDown');
    await expect(enableHistory).toHaveAttribute('aria-selected', 'true');
    await input.press('Escape');
    await expect(enableHistory).toBeHidden();

    const term = 'C++ & 中文';
    const sample = await ext.context.newPage();
    try {
      await sample.goto(servers.url('/search-same-name?title=' + encodeURIComponent(term), 3000));
      await page.route('https://www.google.com/search?**', (route) => route.fulfill({
        contentType: 'text/html', body: '<title>Google search destination</title>',
      }));
      await input.fill(term);
      await expect(page.getByRole('group', { name: 'Open Tabs' }).getByRole('option')).toContainText(term);
      await input.press('Enter');
      await expect(page).toHaveTitle('Google search destination');
      expect(new URL(page.url()).searchParams.get('q')).toBe(term);
      expect(sample.isClosed()).toBe(false);
    } finally {
      await sample.close();
    }

    await page.goBack();
    const url = servers.url('/direct-address?title=Direct+address', 3000);
    await input.fill(url.replace('http://', ''));
    await input.press('Enter');
    await expect(page).toHaveURL(url);
    await expect(page).toHaveTitle('Direct address');
  } finally {
    await page.close();
  }
});

test('T04 键盘高亮滚入可见区域', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const links = Array.from({ length: 18 }, (_, i) => ({
    id: 'long-search-' + i,
    title: 'Scroll fixture ' + (i + 1),
    url: 'https://example.com/scroll/' + i,
    savedAt: 0,
  }));
  await send(page, { type: 'createProject', name: 'Scroll workspace' });
  const project = (await getSnapshot(page)).projects.find((item) => item.name === 'Scroll workspace')!;
  await page.evaluate(async ({ links, projectId }) => {
    const { store } = await chrome.storage.local.get('store');
    await chrome.storage.local.set({ store: { ...store, favorites: { ...store.favorites, [projectId]: links } } });
  }, { links, projectId: project.id });
  await page.reload();
  const input = page.getByRole('combobox');
  await input.fill('Scroll fixture');
  await expect(page.getByRole('group', { name: 'Workspaces' }).getByRole('option')).toHaveCount(links.length);
  for (let i = 0; i < links.length; i++) await input.press('ArrowDown');
  const selected = page.getByRole('option', { selected: true });
  await expect(selected).toContainText(links.at(-1)!.title);
  await expect.poll(() => selected.evaluate((option) => {
    const list = option.closest('.search-results')!;
    const row = option.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    return list.scrollTop > 0 && row.top >= bounds.top && row.bottom <= bounds.bottom;
  })).toBe(true);
  await send(page, { type: 'deleteProject', projectId: project.id });
  await page.close();
});

test('T28 从 Chrome 缓存显示真实 favicon，内部页有占位，首页无外部请求', async () => {
  const redUrl = servers.url('/icons-red?title=Red%20icon&icon=red', 3000);
  const blueUrl = servers.url('/icons-blue?title=Blue%20icon&icon=blue', 5173);
  const red = await ext.context.newPage();
  const blue = await ext.context.newPage();
  const internal = await ext.context.newPage();
  await red.goto(redUrl);
  await blue.goto(blueUrl);
  await internal.goto('chrome://version/');
  const page = await ext.context.newPage();
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    if (/^https?:/.test(request.url())) externalRequests.push(request.url());
  });
  await page.goto('chrome-extension://' + ext.extId + '/newtab.html');
  await send(page, { type: 'createProject', name: 'Favicon workspace' });
  const project = (await getSnapshot(page)).projects.find((item) => item.name === 'Favicon workspace')!;
  expect((await send(page, { type: 'addFavoriteLink', projectId: project.id, link: { url: redUrl, title: 'Red saved icon' } })).ok).toBe(true);
  const cachedPixel = (image: Locator) => image.evaluate((element) => {
    const icon = element as HTMLImageElement;
    if (!icon.complete || !icon.naturalWidth) return null;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(icon, 0, 0, 1, 1);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data);
  });
  const openIcon = (title: string) => page.locator('.tab-row').filter({ hasText: title }).locator('.page-icon img');
  await expect.poll(() => cachedPixel(openIcon('Red icon'))).toEqual([230, 30, 50, 255]);
  await expect.poll(() => cachedPixel(openIcon('Blue icon'))).toEqual([30, 70, 230, 255]);

  const late = await ext.context.newPage();
  await late.goto(servers.url('/icons-late?title=Late%20icon', 3000).replace('localhost', '127.0.0.1'));
  const lateIcon = openIcon('Late icon');
  await expect.poll(() => cachedPixel(lateIcon)).not.toBeNull();
  expect(await cachedPixel(lateIcon)).not.toEqual([230, 30, 50, 255]);
  await late.evaluate(() => {
    const icon = document.createElement('link');
    icon.rel = 'icon';
    icon.href = '/test-favicon.png?icon=red';
    document.head.append(icon);
  });
  await expect.poll(() => cachedPixel(lateIcon)).toEqual([230, 30, 50, 255]);

  await red.close();
  await expect(page.locator('.tab-row').filter({ hasText: 'Red icon' })).toHaveCount(0);
  const savedRow = page.locator('.link-row').filter({ hasText: 'Red saved icon' });
  await expect.poll(() => cachedPixel(savedRow.locator('img'))).toEqual([230, 30, 50, 255]);
  await page.getByRole('combobox').fill('icons-red');
  await expect.poll(() => cachedPixel(page.getByRole('option').filter({ hasText: 'Red saved icon' }).locator('img'))).toEqual([230, 30, 50, 255]);
  await expect(page.locator('.tab-row[title*="chrome://version/"]')).toHaveCount(0);
  await page.getByRole('combobox').fill('chrome://version/');
  await expect(page.getByRole('group', { name: 'Open Tabs' }).getByRole('option').locator('.page-icon-placeholder')).toBeVisible();
  const sharedStyles = await page.evaluate(async () => {
    const fonts = await document.fonts.load('600 15px "DM Sans"');
    const headings = [...document.querySelectorAll('.panel-head h2')];
    const palettes = ['.site-group', '.proj-card'].map((selector) => {
      const style = getComputedStyle(document.querySelector(selector)!);
      return [style.backgroundColor, style.borderColor, style.borderRadius];
    });
    return { fontCount: fonts.length, fonts: headings.map((el) => getComputedStyle(el).fontFamily), palettes };
  });
  expect(sharedStyles.fontCount).toBe(1);
  expect(sharedStyles.fonts).toHaveLength(2);
  expect(sharedStyles.fonts.every((font) => font.startsWith('"DM Sans"'))).toBe(true);
  expect(sharedStyles.palettes[0]).toEqual(sharedStyles.palettes[1]);
  expect(externalRequests).toEqual([]);
  await send(page, { type: 'deleteProject', projectId: project.id });
  await page.close();
  await late.close();
  await blue.close();
  await internal.close();
});

test('T07 Chrome 内部页可查看但不可保存', async () => {
  const internal = await ext.context.newPage();
  await internal.goto('chrome://version/');
  const page = await openNewtab(ext.context, ext.extId);

  const snap = await getSnapshot(page);
  expect(snap.tabs.some((t) => t.url.startsWith('chrome://version'))).toBe(true);

  const created = await send(page, { type: 'createProject', name: 'T07 项目' });
  expect(created.ok).toBe(true);
  const snap2 = await getSnapshot(page);
  const chromeTab = snap2.tabs.find((t) => t.url.startsWith('chrome://version'))!;
  const saveResp = await send(page, {
    type: 'saveTabs',
    target: { kind: 'project', projectId: snap2.projects[0].id },
    tabIds: [chromeTab.id],
    close: false,
  });
  expect(saveResp.ok).toBe(true);
  const result = (saveResp.data as { result: { saved: number; skip: { reason: string }[] } }).result;
  expect(result.saved).toBe(0);
  expect(result.skip[0].reason).toBe('notSaveable');
  await page.close();
  await internal.close();
});
