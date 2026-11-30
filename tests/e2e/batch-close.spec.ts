// T03/T06:点击聚焦、动态变化、批量关闭前的实际状态核对。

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

test('T03 点击另一窗口的标签会聚焦原窗口的具体标签', async ({ }, testInfo) => {
  testInfo.setTimeout(120_000);
  const page1 = await openNewtab(ext.context, ext.extId);
  const a = await ext.context.newPage();
  await a.goto(servers.url('/w1a?title=%E7%AA%97%E4%B8%80%E9%A1%B5', 3000));
  const b = await openInNewWindow(ext.context, a, servers.url('/w2b?title=%E7%AA%97%E4%BA%8C%E9%A1%B5', 3000));

  const snap = await getSnapshot(page1);
  const bTab = snap.tabs.find((t) => t.url.includes('/w2b?'))!;
  const bWindowId = bTab.windowId;

  await page1.getByRole('button', { name: '3000 窗二页', exact: true }).click();
  await expect.poll(() => page1.evaluate(async (tabId) => {
    const tab = await chrome.tabs.get(tabId);
    const win = await chrome.windows.get(tab.windowId);
    return { active: tab.active, windowId: tab.windowId, winFocused: win.focused };
  }, bTab.id)).toEqual({ active: true, windowId: bWindowId, winFocused: true });
  await page1.close();
  await a.close();
  await b.close();
});

test('T06 批量关闭前核对:已关闭与已换址的目标跳过', async ({ }, testInfo) => {
  testInfo.setTimeout(120_000);
  const page = await openNewtab(ext.context, ext.extId);
  const p1 = await ext.context.newPage();
  await p1.goto(servers.url('/close1?title=%E5%85%B3%E4%B8%80', 3000));
  const p2 = await ext.context.newPage();
  await p2.goto(servers.url('/close2?title=%E5%85%B3%E4%BA%8C', 3000));
  await page.reload();
  const snap = await getSnapshot(page);
  const t1 = snap.tabs.find((t) => t.url.includes('/close1?'))!;
  const t2 = snap.tabs.find((t) => t.url.includes('/close2?'))!;
  expect(t1 && t2).toBeTruthy();

  // 确认对话框出现之前:第一项被用户关闭,第二项导航到新地址
  p1.close();
  await p2.goto(servers.url('/close2-moved?title=%E5%B7%B2%E6%8D%A2%E5%9D%80', 3000));

  const r = await send(page, { type: 'closeTabs', targets: [
    { tabId: t1.id, url: t1.url },
    { tabId: t2.id, url: t2.url },
  ] });
  const results = (r.data as { results: { tabId: number; outcome: string; reason?: string }[] }).results;
  const byId = new Map(results.map((x) => [x.tabId, x]));
  expect(byId.get(t1.id)!.outcome).toBe('skipped'); // 已关闭
  expect(byId.get(t2.id)!.outcome).toBe('skipped'); // 已换址
  // 换址后的页面仍在,可继续浏览
  const snap2 = await getSnapshot(page);
  expect(snap2.tabs.some((t) => t.url.includes('/close2-moved?'))).toBe(true);
  await page.close();
  await p2.close();
});
