// T08/T09/T10/T12:项目管理、保存、保存并关闭、并发一致。
// 每个用例自带数据(项目名唯一),互不依赖,失败不产生连锁。

import { expect, test } from '@playwright/test';
import { getSnapshot, launchWithExtension, openNewtab, send, startTestServers, type ExtContext, type TestServer } from './helpers';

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

async function setupTabs(count: number, titles: string[]) {
  const pages = [];
  for (let i = 0; i < count; i++) {
    const p = await ext.context.newPage();
    await p.goto(servers.url(`/${i}?title=${encodeURIComponent(titles[i])}`, 3000));
    pages.push(p);
  }
  return pages;
}

async function createProject(page: Awaited<ReturnType<typeof openNewtab>>, name: string): Promise<string> {
  const created = await send(page, { type: 'createProject', name });
  expect(created.ok).toBe(true);
  const snap = await getSnapshot(page);
  const pid = snap.projects.find((p) => p.name === name)?.id;
  expect(pid).toBeTruthy();
  return pid!;
}

test('T08 新建、改名工作区并拖拽收藏排序', async ({ }) => {
  const page = await openNewtab(ext.context, ext.extId);
  const pid = await createProject(page, '浏览器插件');

  await send(page, { type: 'renameProject', projectId: pid, name: '资料调研' });
  await send(page, { type: 'addFavoriteLink', projectId: pid, link: { url: servers.urlA, title: '仓库首页' } });
  await send(page, { type: 'addFavoriteLink', projectId: pid, link: { url: servers.urlB, title: '接口文档' } });
  const untitledUrl = servers.url('/untitled?private=fixture', 5173);
  await send(page, { type: 'addFavoriteLink', projectId: pid, link: { url: untitledUrl, title: '' } });

  const proj = (await getSnapshot(page)).projects.find((p) => p.id === pid)!;
  expect(proj.name).toBe('资料调研');

  const projectCard = (current: typeof page) => current.locator('.proj-card').filter({
    has: current.getByText('资料调研', { exact: true }),
  });
  const card = projectCard(page);
  const titles = card.locator('.favorite-row .tab-title');
  await expect(titles).toHaveText(['仓库首页', '接口文档', 'localhost:5173']);
  await expect(card).not.toContainText(/private=fixture|localhost:\d+\//);
  await expect(card.getByRole('button', { name: /move up|move down|add link/i })).toHaveCount(0);
  const untitledRow = card.locator('.favorite-row').filter({ hasText: 'localhost:5173' });
  await expect(untitledRow).toHaveAttribute('title', `localhost:5173\n${untitledUrl}`);

  const repoRow = card.locator('.favorite-row').filter({ hasText: '仓库首页' });
  const bounds = (await untitledRow.boundingBox())!;
  await repoRow.locator('.favorite-grip').dragTo(untitledRow, { targetPosition: { x: 35, y: bounds.height - 5 } });
  await expect(titles).toHaveText(['接口文档', 'localhost:5173', '仓库首页']);
  await repoRow.locator('.favorite-grip').dragTo(untitledRow, { targetPosition: { x: 35, y: 5 } });
  await expect(titles).toHaveText(['接口文档', '仓库首页', 'localhost:5173']);
  await repoRow.getByRole('button', { name: '仓库首页', exact: true }).press('Alt+ArrowDown');
  await expect(titles).toHaveText(['接口文档', 'localhost:5173', '仓库首页']);

  const otherId = await createProject(page, 'Another workspace');
  const other = page.getByRole('region', { name: 'Another workspace', exact: true });
  await repoRow.locator('.favorite-grip').dragTo(other);
  await expect(titles).toHaveText(['接口文档', 'localhost:5173', '仓库首页']);
  expect((await getSnapshot(page)).projects.find((p) => p.id === otherId)!.favorites).toHaveLength(0);

  const [openTab] = await setupTabs(1, ['T08 拖入项目']);
  const tab = page.locator('.panel-left .tab-open').filter({ hasText: 'T08 拖入项目' });
  await tab.dragTo(repoRow);
  const finalOrder = ['接口文档', 'localhost:5173', '仓库首页', 'T08 拖入项目'];
  await expect(titles).toHaveText(finalOrder);
  expect(openTab.isClosed()).toBe(false);

  const page2 = await openNewtab(ext.context, ext.extId);
  await expect(projectCard(page2).locator('.favorite-row .tab-title')).toHaveText(finalOrder);
  await openTab.close();
  await page.close();
  await page2.close();
});

test('T09 拖放和菜单保存按 Workspace 内的 URL 去重', async () => {
  const page = await openNewtab(ext.context, ext.extId);
  const name = 'T09 Workspace';
  const projectId = await createProject(page, name);
  const [existingTab, newTab] = await setupTabs(2, ['仓库首页', '新 PR']);
  const savedTitle = '已收藏的仓库首页';
  expect((await send(page, {
    type: 'addFavoriteLink', projectId, link: { url: existingTab.url(), title: savedTitle },
  })).ok).toBe(true);

  const card = page.getByRole('region', { name, exact: true });
  const titles = card.locator('.favorite-row .tab-title');
  const openRow = page.locator('.panel-left .tab-open').filter({ hasText: '仓库首页' });
  const duplicateNotice = `1 link already in “${name}”`;
  await openRow.dragTo(card.getByRole('button', { name: savedTitle, exact: true }));
  await expect(page.getByRole('status')).toHaveText(duplicateNotice);
  await expect(titles).toHaveText([savedTitle]);

  await openRow.press('Shift+Space');
  await page.locator('.panel-left .tab-open').filter({ hasText: '新 PR' }).press('Shift+Space');
  await page.getByRole('button', { name: 'Save…', exact: true }).click();
  await page.locator('.menu-pop').getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('status').last()).toHaveText(`Saved 1 link to “${name}”, ${duplicateNotice}`);
  await expect(titles).toHaveText([savedTitle, '新 PR']);
  expect(existingTab.isClosed()).toBe(false);
  expect(newTab.isClosed()).toBe(false);

  const otherId = await createProject(page, 'A second workspace');
  await openRow.dragTo(page.getByRole('region', { name: 'A second workspace', exact: true }));
  await expect(page.getByRole('status').last()).toHaveText('Saved 1 link to “A second workspace”');
  const { projects } = await getSnapshot(page);
  expect(projects.find((p) => p.id === otherId)!.favorites.map((link) => link.url)).toEqual([existingTab.url()]);
  expect(projects.find((p) => p.id === projectId)!.favorites.map((link) => link.url)).toEqual([existingTab.url(), newTab.url()]);
  await existingTab.close();
  await newTab.close();
  await page.close();
});

test('T10 保存并关闭:可保存项先写入再关闭,内部页跳过', async ({ }) => {
  const page = await openNewtab(ext.context, ext.extId);
  const pid = await createProject(page, 'T10 项目');
  const pages = await setupTabs(2, ['保存并关A', '保存并关B']);
  const internal = await ext.context.newPage();
  await internal.goto('chrome://version/');
  await page.reload();
  const snap = await getSnapshot(page);
  const ids = snap.tabs.filter((t) => t.url.includes('localhost:3000')).map((t) => t.id);
  const chromeId = snap.tabs.find((t) => t.url.startsWith('chrome://'))?.id;
  expect(ids.length).toBe(2);

  const r = await send(page, { type: 'saveTabs', target: { kind: 'project', projectId: pid }, tabIds: chromeId ? [...ids, chromeId] : ids, close: true });
  const result = (r.data as { result: { saved: number; closeResults: { outcome: string }[] } }).result;
  expect(result.saved).toBe(2);
  expect(result.closeResults).toHaveLength(2);
  expect(result.closeResults.every((c) => c.outcome === 'closed')).toBe(true);
  // 关闭后的标签确实消失
  const snap2 = await getSnapshot(page);
  expect(snap2.tabs.filter((t) => t.url.includes('localhost:3000')).length).toBe(0);
  expect(snap2.projects.find((p) => p.id === pid)!.favorites).toHaveLength(2);
  await internal.close();
});

test('T12 两个首页并发保存同一链接只增加一条', async ({ }) => {
  const page1 = await openNewtab(ext.context, ext.extId);
  const page2 = await openNewtab(ext.context, ext.extId);
  const pid = await createProject(page1, 'T12 项目');
  const target = await ext.context.newPage();
  await target.goto(servers.url('/dup?title=%E5%B9%B6%E5%8F%91%E9%A1%B5', 3000));
  await page1.reload();
  const snap = await getSnapshot(page1);
  const tabId = snap.tabs.find((t) => t.url.includes('/dup?'))!.id;

  const [r1, r2] = await Promise.all([
    send(page1, { type: 'saveTabs', target: { kind: 'project', projectId: pid }, tabIds: [tabId], close: false }),
    send(page2, { type: 'saveTabs', target: { kind: 'project', projectId: pid }, tabIds: [tabId], close: false }),
  ]);
  expect(r1.ok && r2.ok).toBe(true);
  const savedTotal = (r1.data as { result: { saved: number } }).result.saved + (r2.data as { result: { saved: number } }).result.saved;
  expect(savedTotal).toBe(1); // 只有一条新增
  const snap2 = await getSnapshot(page1);
  expect(snap2.projects.find((p) => p.id === pid)!.favorites.filter((l) => (l as { url: string }).url.includes('/dup?'))).toHaveLength(1);
  await page1.close();
  await page2.close();
  await target.close();
});
