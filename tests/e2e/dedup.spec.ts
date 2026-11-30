// T05:跨窗口同 URL 去重预览与执行;固定页受保护。

import { expect, test } from '@playwright/test';
import { getSnapshot, launchWithExtension, openInNewWindow, openNewtab, send, startTestServers, type ExtContext, type TestServer } from './helpers';

let ext: ExtContext;
let servers: TestServer;

test.beforeAll(async () => {
  ext = await launchWithExtension();
  servers = await startTestServers();
});

test.afterAll(async () => {
  await servers.close();
  await ext.context.close();
});

test('T05 跨窗口重复页:预览指明保留与关闭,执行只关闭核对通过的', async ({ }, testInfo) => {
  testInfo.setTimeout(120_000);
  const page1 = await openNewtab(ext.context, ext.extId);
  const a1 = await ext.context.newPage();
  await a1.goto(servers.url('/dup?title=%E9%87%8D%E5%A4%8D%E9%A1%B5', 3000));
  const win2 = await openInNewWindow(ext.context, a1, servers.url('/dup?title=%E9%87%8D%E5%A4%8D%E9%A1%B5', 3000));

  const preview = await send(page1, { type: 'dedupPreview' });
  const groups = (preview.data as { preview: { groups: { url: string; keep: { id: number }[]; closeCandidates: { id: number; url: string }[] }[]; totalClosable: number } }).preview;
  const dupGroup = groups.groups.find((g) => g.url.includes('/dup?'));
  expect(dupGroup).toBeTruthy();
  expect(dupGroup!.closeCandidates).toHaveLength(1);

  // 预览后新开第三个同 URL 页:执行不应触碰它
  const a3 = await ext.context.newPage();
  await a3.goto(servers.url('/dup?title=%E9%87%8D%E5%A4%8D%E9%A1%B5', 3000));

  const exec = await send(page1, { type: 'dedupExecute', targets: dupGroup!.closeCandidates.map((t) => ({ tabId: t.id, url: t.url })) });
  const results = (exec.data as { result: { results: { tabId: number; outcome: string }[] } }).result.results;
  expect(results).toHaveLength(1);
  expect(results[0].outcome).toBe('closed');

  const snap = await getSnapshot(page1);
  const remain = snap.tabs.filter((t) => t.url.includes('/dup?'));
  expect(remain).toHaveLength(2); // 保留项 + 新开的第三页
  await page1.close();
  await a1.close();
  await a3.close();
  await win2.close();
});

test('T05 首页显示重复数并一键关闭跨窗口的额外副本', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const url = servers.url('/one-click?title=Duplicate%20fixture', 3000);
  const keeper = await openInNewWindow(ext.context, page, url);
  const windowId = await page.evaluate(async () => (await chrome.windows.getCurrent()).id!);
  const uniqueUrls = [url + '#other', url + '&different=1', url.replace(':3000', ':5173')];
  const otherDomainUrl = url.replace('localhost', '127.0.0.1');
  const createdIds = await page.evaluate(async ({ urls, windowId }) => {
    return Promise.all(urls.map(async (url) => (await chrome.tabs.create({ url, windowId, active: false })).id!));
  }, { urls: [url, url, ...uniqueUrls, otherDomainUrl, otherDomainUrl], windowId });
  const site = page.getByRole('region', { name: 'localhost', exact: true });
  const button = site.locator('.site-head').getByRole('button', { name: 'Close 2 duplicates' });
  await expect(button).toBeVisible();
  await expect(button).toHaveText('Close 2 duplicates');
  await expect(button).toHaveAttribute('title', 'Close 2 duplicates');
  await expect(site.getByText('(3x)', { exact: true })).toHaveCount(1);
  const keptId = (await getSnapshot(page)).tabs.find((tab) => tab.url === url && tab.windowId !== windowId)!.id;
  await button.click();
  await expect(page.getByRole('status')).toHaveText('Closed 2 tabs');
  await expect(site.getByRole('button', { name: /Close \d+ duplicates?/ })).toHaveCount(0);
  await expect(site.getByText('(3x)', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '127.0.0.1' }).getByRole('button', { name: 'Close 1 duplicate' })).toBeVisible();

  const snapshot = await getSnapshot(page);
  expect(snapshot.tabs.filter((tab) => tab.url === url).map((tab) => tab.id)).toEqual([keptId]);
  expect(snapshot.tabs.filter((tab) => uniqueUrls.includes(tab.url)).map((tab) => tab.id).sort())
    .toEqual(createdIds.slice(2, 5).sort());
  expect(snapshot.tabs.filter((tab) => tab.url === otherDomainUrl)).toHaveLength(2);
  await page.evaluate((ids) => chrome.tabs.remove(ids), createdIds.slice(2));
  await keeper.close();
  await page.close();
});

test('T05 顶部一键关闭跨站点和窗口的重复页，保留固定页和唯一页', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const url = servers.url('/global-dedup?title=Shared', 3000);
  const otherDomain = url.replace('localhost', '127.0.0.1');
  const unique = url + '#unique';
  const keeper = await openInNewWindow(ext.context, page, url);
  const [extra, otherExtra, pinned, uniqueId] = await page.evaluate(async ({ url, otherDomain, unique }) => {
    const windowId = (await chrome.tabs.getCurrent())!.windowId;
    return Promise.all([
      { url }, { url: otherDomain }, { url: otherDomain, pinned: true }, { url: unique },
    ].map(async (options) => (await chrome.tabs.create({ ...options, windowId, active: false })).id!));
  }, { url, otherDomain, unique });

  const header = page.locator('.open-tabs-header');
  const allDuplicates = header.getByRole('button', { name: /^Close all duplicates/ });
  await expect(allDuplicates).toHaveText('Close all duplicates (2)');
  await expect(header.getByRole('button', { name: 'Close all 5 tabs', exact: true })).toBeVisible();
  await allDuplicates.click();
  await expect(page.getByRole('status')).toHaveText('Closed 2 tabs');
  await expect(allDuplicates).toHaveCount(0);
  const { tabs } = await getSnapshot(page);
  expect(tabs.some((tab) => tab.id === extra || tab.id === otherExtra)).toBe(false);
  expect(tabs.filter((tab) => tab.url === url)).toHaveLength(1);
  expect(keeper.isClosed()).toBe(false);
  expect(tabs).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: pinned, url: otherDomain, pinned: true }),
    expect.objectContaining({ id: uniqueId, url: unique }),
  ]));

  await page.evaluate((ids) => chrome.tabs.remove(ids), [pinned, uniqueId]);
  await keeper.close();
  await page.close();
});

test('T05b 固定页受保护,多个固定副本共存', async ({ }, testInfo) => {
  testInfo.setTimeout(120_000);
  const page = await openNewtab(ext.context, ext.extId);
  const t1 = await ext.context.newPage();
  await t1.goto(servers.url('/pinned?title=%E5%9B%BA%E5%AE%9A%E9%A1%B5', 3000));
  const t2 = await ext.context.newPage();
  await t2.goto(servers.url('/pinned?title=%E5%9B%BA%E5%AE%9A%E9%A1%B5', 3000));

  // 固定两个副本
  const snap = await getSnapshot(page);
  const ids = snap.tabs.filter((t) => t.url.includes('/pinned?')).map((t) => t.id);
  expect(ids).toHaveLength(2);
  await page.evaluate(async (tabIds) => {
    for (const id of tabIds) {
      await (chrome.tabs as unknown as { update: (id: number, p: { pinned: boolean }) => Promise<unknown> }).update(id, { pinned: true });
    }
  }, ids);
  const preview = await send(page, { type: 'dedupPreview' });
  const groups = (preview.data as { preview: { groups: { url: string; keep: { id: number }[]; closeCandidates: { id: number }[] }[]; totalClosable: number } }).preview;
  const pinnedGroup = groups.groups.find((g) => g.url.includes('/pinned?'));
  expect(pinnedGroup).toBeUndefined(); // 两个副本都受保护,无可关闭项
  await expect(page.getByText('(2x)', { exact: true })).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Close all duplicates/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Close \d+ duplicates?/ })).toHaveCount(0);

  const third = await ext.context.newPage();
  await third.goto(t1.url());
  const button = page.getByRole('button', { name: 'Close 1 duplicate' });
  await expect(button).toBeVisible();
  await expect(page.getByText('(3x)', { exact: true })).toHaveCount(1);
  await button.click();
  await expect(page.getByRole('status')).toHaveText('Closed 1 tab');
  await expect(page.getByText('(2x)', { exact: true })).toHaveCount(1);
  expect(third.isClosed()).toBe(true);
  await page.close();
  await t1.close();
  await t2.close();
});

test('T05 展开站点卡片的第九项及之后的页面，分别关闭站点和全部页面', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const urls = Array.from({ length: 10 }, (_, i) => servers.url('/overflow/' + i + '?title=Overflow%20' + i, 3000));
  const other = servers.url('/outside?title=Outside', 3000).replace('localhost', '127.0.0.1');
  await page.evaluate(async (urls) => {
    await Promise.all(urls.map((url) => chrome.tabs.create({ url, active: false })));
  }, [...urls, other]);

  const site = page.getByRole('region', { name: 'localhost', exact: true });
  const globalActions = page.locator('.open-tabs-header');
  await expect(globalActions.getByRole('button', { name: 'Close all 11 tabs', exact: true })).toHaveText('Close all 11 tabs');
  await expect(site.getByText('10 tabs', { exact: true })).toBeVisible();
  await expect(site.locator('.tab-row')).toHaveCount(8);
  await site.getByRole('button', { name: '+2 more', exact: true }).click();
  await expect(site.locator('.tab-row')).toHaveCount(10);
  const closeSite = site.locator('.site-head').getByRole('button', { name: 'Close all 10 tabs', exact: true });
  await expect(closeSite).toHaveText('');
  await expect(closeSite).toHaveAttribute('title', 'Close all 10 tabs');
  await closeSite.click();
  await expect(site).toHaveCount(0);
  expect((await getSnapshot(page)).tabs.some((tab) => tab.url === other)).toBe(true);

  await globalActions.getByRole('button', { name: 'Close all 1 tab', exact: true }).click();
  await expect(page.getByRole('region', { name: '127.0.0.1' })).toHaveCount(0);
  expect((await getSnapshot(page)).tabs.some((tab) => tab.url === other)).toBe(false);
  await page.close();
});

test('T05 新标签页跨窗口检测并清理，保留发起清理的首页', async () => {
  const keeper = await openNewtab(ext.context, ext.extId);
  const region = keeper.getByRole('region', { name: 'Duplicate New Tab pages' });
  await expect(region).toHaveCount(0);
  const newPage = ext.context.waitForEvent('page');
  await keeper.evaluate(() => chrome.tabs.create({ active: false }));
  const nativeTab = await newPage;
  await expect(region).toContainText('2 New Tab pages open');
  const otherWindow = await openInNewWindow(ext.context, keeper, 'chrome://newtab/');
  await expect(otherWindow.getByRole('heading', { name: 'Open Tabs' })).toBeVisible();
  await expect(region).toContainText('3 New Tab pages open');
  await expect(keeper.getByRole('button', { name: /^Close \d+ duplicates?$/ })).toHaveCount(0);
  await region.getByRole('button', { name: 'Close 2 extra New Tab pages' }).click();
  await expect(keeper.getByRole('status')).toHaveText('Closed 2 tabs');
  await expect(region).toHaveCount(0);
  expect(nativeTab.isClosed()).toBe(true);
  expect(otherWindow.isClosed()).toBe(true);
  expect((await getSnapshot(keeper)).newTabDuplicates).toEqual({ totalOpen: 1, closeTargets: [] });
  await keeper.close();
});
