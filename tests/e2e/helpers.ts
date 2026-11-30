// E2E 公共设施:本地测试页服务、加载扩展的持久上下文、快照检查通道。

import { createServer, type Server } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import type { Snapshot } from '../../src/shared/types';

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../dist');

export interface TestServer {
  close(): Promise<void>;
  urlA: string;
  urlB: string;
  url(path: string, port: 3000 | 5173): string;
}

/** 两个 localhost 端口(T02 要求),页面标题可用查询参数定制。 */
export async function startTestServers(): Promise<TestServer> {
  const servers: Server[] = [];
  const icons = new Map([
    ['red', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGN4JmdEU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULABTe2D1z8fMrAAAAAElFTkSuQmCC', 'base64')],
    ['blue', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGOQc3tGU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAEDvKEwuqrPEAAAAAElFTkSuQmCC', 'base64')],
  ]);
  const makeHandler = () => (req: { url?: string }, res: { end: (s: string | Buffer) => void; setHeader: (k: string, v: string) => void }) => {
    const u = new URL(req.url ?? '/', 'http://localhost');
    const icon = u.searchParams.get('icon') ?? '';
    const image = icons.get(icon);
    if (u.pathname === '/test-favicon.png' && image) {
      res.setHeader('content-type', 'image/png');
      res.end(image);
      return;
    }
    const title = u.searchParams.get('title') ?? '测试页';
    const favicon = image ? `<link rel="icon" href="/test-favicon.png?icon=${icon}">` : '';
    const body = `<!doctype html><html><head><title>${title}</title>${favicon}</head><body><h1>${title}</h1></body></html>`;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(body);
  };
  const listen = (port: number) =>
    new Promise<void>((done) => {
      const s = createServer(makeHandler());
      servers.push(s);
      s.listen(port, done);
    });
  await Promise.all([listen(3000), listen(5173)]);
  return {
    async close() {
      await Promise.all(servers.map((server) => new Promise<void>((resolve) => {
        server.close(() => resolve());
        // Chrome can keep an unused preconnect open after the last test page closes.
        server.closeAllConnections();
      })));
    },
    urlA: 'http://localhost:3000/page?title=%E4%BB%93%E5%BA%93%E9%A6%96%E9%A1%B5',
    urlB: 'http://localhost:5173/doc?title=%E6%8E%A5%E5%8F%A3%E6%96%87%E6%A1%A3',
    url(path, port) {
      return `http://localhost:${port}${path}`;
    },
  };
}

export interface ExtContext {
  context: BrowserContext;
  userDataDir: string;
  extId: string;
}

/** 可通过环境变量指定 Chrome for Testing 可执行文件(Chrome 137+ 正式版不支持 --load-extension)。 */
export function chromeLaunchOptions() {
  const executablePath = process.env.CHROME_FOR_TESTING;
  return executablePath ? { executablePath } : { channel: 'chrome' as const };
}

export async function launchWithExtension(locale?: string): Promise<ExtContext> {
  const userDataDir = mkdtempSync(join(tmpdir(), "tab-manager-e2e-"));
  console.log("[launch] userDataDir:", userDataDir);
  const context = await chromium.launchPersistentContext(userDataDir, {
    ...chromeLaunchOptions(),
    headless: true,
    locale,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      '--no-first-run',
      '--no-default-browser-check',
    ],
  });
  let extId = '';
  for (let i = 0; i < 30; i++) {
    const sw = context.serviceWorkers().find((w) => w.url().includes('background.js'));
    if (sw) {
      extId = new URL(sw.url()).host;
      break;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  if (!extId) throw new Error('service worker 未启动,扩展可能未加载');
  return { context, userDataDir, extId };
}

export async function openNewtab(context: BrowserContext, extId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extId}/newtab.html`);
  await page.waitForSelector('.app');
  return page;
}

export interface SnapshotResult {
  ok: boolean;
  data?: unknown;
  error?: string;
}

/** 在扩展页面上下文里向 service worker 请求快照(检查通道)。 */
export async function getSnapshot(page: Page): Promise<Snapshot> {
  const resp = await page.evaluate(async () => {
    return await (chrome.runtime as unknown as { sendMessage: (m: unknown) => Promise<{ ok: boolean; data?: { kind?: string; snapshot?: unknown } | { error?: string }; error?: string }> }).sendMessage({ type: 'getSnapshot' });
  });
  const r = resp as { ok: boolean; data?: { kind?: string; snapshot?: unknown }; error?: string };
  if (!r.ok || !r.data || r.data.kind !== 'snapshot') throw new Error(`getSnapshot 失败: ${r.error ?? 'unknown'}`);
  return r.data.snapshot as Snapshot;
}

export async function send(page: Page, req: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  return (await page.evaluate(async (message) => {
    return await (chrome.runtime as unknown as { sendMessage: (m: unknown) => Promise<unknown> }).sendMessage(message);
  }, req)) as never;
}

/** 通过 CDP 新开一个真实的浏览器窗口。 */
export async function openInNewWindow(context: BrowserContext, page: Page, url: string): Promise<Page> {
  const cdp = await context.newCDPSession(page);
  const pagePromise = context.waitForEvent('page', { timeout: 10_000 });
  await cdp.send('Target.createTarget', { url, newWindow: true });
  const found = await pagePromise;
  await cdp.detach().catch(() => undefined);
  await found.waitForLoadState('load').catch(() => undefined);
  return found;
}
