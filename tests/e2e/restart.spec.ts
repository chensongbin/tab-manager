import { expect, test, chromium } from '@playwright/test';
import { chromeLaunchOptions, getSnapshot, launchWithExtension, send, startTestServers } from './helpers';
import { join } from 'node:path';

const REPO = { url: 'http://localhost:3000/repo?title=%E4%BB%93%E5%BA%93%E9%A6%96%E9%A1%B5', title: '仓库首页' };
const DOCS = { url: 'http://localhost:3000/docs?title=%E6%8E%A5%E5%8F%A3%E6%96%87%E6%A1%A3', title: '接口文档' };

async function launch(userDataDir: string, extId: string) {
  // CfT 137+ 每次启动都必须显式 --load-extension 才装载解包扩展(重启也不例外)。
  const DIST = join(process.cwd(), 'dist');
  const loadArgs = [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`];
  for (let attempt = 0; attempt < 4; attempt++) {
    const context = await chromium.launchPersistentContext(userDataDir, {
      ...chromeLaunchOptions(),
      headless: true,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: [
        ...loadArgs,
        '--no-first-run',
        '--no-default-browser-check',
        '--restore-last-session',
      ],
    });
    let page: import('@playwright/test').Page | null = null;
    for (let i = 0; i < 16; i++) {
      try {
        page = page ?? (await context.newPage());
        await page.goto(`chrome-extension://${extId}/newtab.html`, { timeout: 5_000 });
        await page.waitForSelector('.app', { timeout: 5_000 });
        return context;
      } catch (e) {
        if (i === 0 || i === 15) {
          console.log(`[restart-spec] 尝试 ${i}: ${(e as Error).message.split('\n')[0]}; 已有页面: ${context.pages().map((p) => p.url().slice(0, 60)).join(' | ') || '(无)'}`);
        }
        if (i === 2) {
          try {
            const diag = await context.newPage();
            await diag.goto('chrome://extensions/', { timeout: 5_000 });
            await new Promise((r) => setTimeout(r, 1_000));
            const list = await diag.evaluate(() => {
              const mgr = document.querySelector('extensions-manager');
              const items = mgr?.shadowRoot?.querySelector('extensions-item-list')?.shadowRoot?.querySelectorAll('extensions-item');
              return Array.from(items ?? []).map((it) => {
                const sr = it.shadowRoot;
                return { id: it.id, name: sr?.querySelector('#name')?.textContent?.trim(), enabled: !!sr?.querySelector('cr-toggle[checked]') };
              });
            });
            console.log('[restart-spec] 扩展列表:', JSON.stringify(list));
            const sws = context.serviceWorkers().map((w) => w.url());
            const bgs = context.backgroundPages().map((w) => w.url());
            console.log('[restart-spec] workers:', JSON.stringify({ sws, bgs }));
            await diag.close();
          } catch (diagErr) {
            console.log('[restart-spec] 诊断失败:', (diagErr as Error).message.split('\n')[0]);
          }
        }
        await new Promise((r) => setTimeout(r, 1_000));
      }
    }
    console.log(`[restart-spec] 第 ${attempt + 1} 次启动扩展未就绪,重试`);
    await context.close();
  }
  throw new Error('扩展页面在四次启动尝试后仍无法打开');
}

async function openExtPage(context: Awaited<ReturnType<typeof launch>>, extId: string) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/newtab.html`);
  await page.waitForSelector('.app');
  return page;
}

test('Chrome 重启后 Workspace 保存顺序仍在，重新打开时建立新的普通标签', async ({}, testInfo) => {
  testInfo.setTimeout(120_000);
  const servers = await startTestServers();
  try {
    const ext = await launchWithExtension();
    try {
      const page = await openExtPage(ext.context, ext.extId);
      await send(page, { type: 'createProject', name: 'Research' });
      const projectId = (await getSnapshot(page)).projects[0].id;
      for (const link of [REPO, DOCS]) await send(page, { type: 'addFavoriteLink', projectId, link });
      const opened = await send(page, { type: 'openWorkspace', projectId, windowId: (await getSnapshot(page)).currentWindowId, inNewWindow: true });
      expect(opened.ok, opened.error).toBe(true);
      await expect.poll(async () => Object.keys((await getSnapshot(page)).projects[0].activeTabs).length).toBe(2);
      expect((await send(page, { type: 'closeWorkspace', projectId })).ok).toBe(true);
    } finally {
      await ext.context.close();
    }

    const context = await launch(ext.userDataDir, ext.extId);
    try {
      const page = await openExtPage(context, ext.extId);
      const workspace = (await getSnapshot(page)).projects[0];
      expect(workspace.favorites.map((link) => link.url)).toEqual([REPO.url, DOCS.url]);
      expect(workspace.activeTabs).toEqual({});
      await page.getByRole('button', { name: 'Open workspace', exact: true }).click();
      await expect(page.locator('.workspace-card [data-open]')).toHaveCount(2);
      expect((await getSnapshot(page)).groups).toEqual([]);
    } finally {
      await context.close();
    }
  } finally {
    await servers.close();
  }
});
