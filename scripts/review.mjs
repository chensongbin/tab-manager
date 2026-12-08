import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { ensureChromeForTesting } from './chrome-for-testing.mjs';

const buildInputs = [
  'src', 'public', 'tests', 'newtab.html', 'vite.config.ts', 'tsconfig.json',
  'playwright.config.ts', 'package.json', 'package-lock.json',
  '.env', '.env.local', '.env.review', '.env.review.local',
];

async function readSource(root) {
  const files = new Map();
  async function collect(relativePath) {
    const absolutePath = join(root, relativePath);
    const contents = await readdir(absolutePath).catch((error) => {
      if (error.code === 'ENOTDIR' || error.code === 'ENOENT') return null;
      throw error;
    });
    if (contents) {
      for (const name of contents.sort()) await collect(join(relativePath, name));
      return;
    }
    const bytes = await readFile(absolutePath).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (bytes) files.set(relativePath, bytes);
  }
  for (const input of buildInputs) await collect(input);
  const hash = createHash('sha256');
  for (const [path, bytes] of files) {
    hash.update(JSON.stringify([path, bytes.length]));
    hash.update(bytes);
  }
  return { id: hash.digest('hex'), files };
}

async function buildExtension(root, runDir, source) {
  const directory = await mkdtemp(join(runDir, 'build-'));
  const dist = join(directory, 'dist');
  try {
    // Build the exact input bytes used for the version comparison.
    await symlink(join(root, 'node_modules'), join(directory, 'node_modules'), 'junction');
    for (const [path, bytes] of source.files) {
      const target = join(directory, path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes);
    }
    await new Promise((resolveBuild, rejectBuild) => {
      const child = spawn('npm', ['run', 'build', '--', '--mode', 'review'], {
        cwd: directory,
        stdio: 'inherit',
        env: { ...process.env, TAB_MANAGER_REVIEW_BUILD_ID: source.id },
      });
      child.once('error', rejectBuild);
      child.once('exit', (code) => {
        if (code === 0) resolveBuild();
        else rejectBuild(new Error('构建失败，保存修正后会自动重试。请查看终端输出。'));
      });
    });
    return { id: source.id, directory, dist };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

const samples = {
  '/google-help': 'Google Search Help · review example',
  '/guide': 'Review guide',
  '/spec': 'Review workspace brief',
  '/later': 'Review reading list',
};

async function serveSamples() {
  const server = createServer((request, response) => {
    if (!Object.hasOwn(samples, request.url)) {
      response.writeHead(404).end();
      return;
    }
    const title = samples[request.url];
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>' + title + '</title><h1>' + title + '</h1></html>');
  });
  await new Promise((ready, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', ready);
  });
  return { server, port: server.address().port };
}

async function seedSampleHistory(context, port) {
  const tab = await context.newPage();
  try {
    // Record a realistic search URL in the isolated profile without contacting Google.
    await tab.route('https://www.google.com/**', (route) => route.fulfill({
      contentType: 'text/html', body: '<title>Google Chrome shortcuts</title>',
    }));
    await tab.goto('https://www.google.com/search?q=Google+Chrome+shortcuts');
    await tab.goto('http://127.0.0.1:' + port + '/google-help');
  } finally {
    await tab.close();
  }
}

async function seedSampleTabs(page, port) {
  await page.evaluate(async (port) => {
    async function request(message) {
      const reply = await chrome.runtime.sendMessage(message);
      if (!reply.ok) throw new Error(reply.error);
      return reply.data;
    }
    const host = 'http://127.0.0.1:' + port;
    const guide = { title: 'Review guide', url: host + '/guide' };
    for (const url of [guide.url, guide.url, host + '/spec']) {
      await chrome.tabs.create({ url, active: false });
    }
    const workspaces = [
      { name: 'Reading', title: 'Reading list', path: '/later' },
      { name: 'Design', title: 'Workspace brief', path: '/spec' },
      { name: 'Reference', title: 'Guide', path: '/guide' },
      { name: 'Research', title: 'Research brief', path: '/spec' },
      { name: 'Review workspace', title: 'Review guide · workspace tab', path: '/spec' },
    ];
    for (const workspace of workspaces) await request({ type: 'createProject', name: workspace.name });
    const { snapshot } = await request({ type: 'getSnapshot' });
    for (const workspace of workspaces) {
      const project = snapshot.projects.find(({ name }) => name === workspace.name);
      await request({
        type: 'addFavoriteLink',
        projectId: project.id,
        link: { title: workspace.title, url: host + workspace.path },
      });
    }
  }, port);
}

function newDraft() {
  return { id: new Date().toISOString().slice(0, 10) + '-' + randomUUID().slice(0, 8), notes: [], pending: null };
}

function describeNotes(draft, build) {
  const lines = [
    '# 页面交互评审', '',
    '**状态** 待实现', '',
    '**下一棒** 实现 Agent 逐条复现下列批注，统一修改，并在本文件回填验证结果。', '',
    '**提交时的构建** ' + build, '',
    '使用 ' + (draft.notes.some(({ scenario }) => scenario === 'empty')
      ? 'npm run review 打开示例场景，或用 npm run review -- --empty 打开空态。'
      : 'npm run review 打开示例场景。') + ' 当前可从工作区重建，原始批注保留了各自的构建编号。', '',
    '## 批注', '',
  ];
  for (const [index, note] of draft.notes.entries()) {
    const { target } = note;
    lines.push(
      '### ' + (index + 1) + '. ' + target.label.replace(/\s+/g, ' '), '',
      '- 目标 ' + JSON.stringify(target.selector) + '（同类元素第 ' + (target.index + 1) + ' 个）',
      '- 场景 ' + (note.scenario === 'empty' ? '空态' : '示例数据') + '，视口 ' + target.viewport,
      '- 搜索 ' + (target.search ? JSON.stringify(target.search) : '空') + '，结果' + (target.searchExpanded ? '展开' : '收起'),
      ...(target.overlays ? ['- 打开的浮层 ' + JSON.stringify(target.overlays)] : []),
      '- 位置 ' + [target.rect.x, target.rect.y, target.rect.width, target.rect.height].join(' / '),
      '- 批注创建时的构建 ' + note.build, '',
      ...note.text.trim().split(/\r?\n/).map((line) => '> ' + line), '',
    );
  }
  return lines.concat('## 实现与验证', '', '按批注编号回填改动、复现步骤和测试结果。', '').join('\n');
}

async function writeAtomic(path, content, exclusive = false) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx' });
    if (exclusive) await link(temp, path);
    else await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

async function takeLock(directory) {
  const path = join(directory, 'launcher.pid');
  try {
    await writeFile(path, String(process.pid), { flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = Number(await readFile(path, 'utf8'));
    if (!Number.isSafeInteger(previous) || previous < 1) throw new Error('评审启动锁正在写入，请重试。');
    try {
      process.kill(previous, 0);
      throw new Error('这个工作区已打开评审模式。');
    } catch (checkError) {
      if (checkError.code !== 'ESRCH') throw checkError;
    }
    await rm(path);
    await writeFile(path, String(process.pid), { flag: 'wx' });
  }
  return () => rm(path, { force: true });
}

export async function startReview({ root = process.cwd(), headless = false, empty = false, chromeBinary } = {}) {
  const reviewDir = join(root, '.review');
  await mkdir(reviewDir, { recursive: true });
  const releaseLock = await takeLock(reviewDir);
  const draftPath = join(reviewDir, 'draft.json');
  let runDir;
  let sampleServer;
  let active;
  let candidate;
  let stopping = false;
  let status = { phase: 'building' };
  let failedBuild;
  let writes = Promise.resolve();
  const scenario = empty ? 'empty' : 'sample';
  const cleanUp = async () => {
    await writes;
    await active?.context.close();
    sampleServer?.server.close();
    if (runDir) await rm(runDir, { recursive: true, force: true });
    await releaseLock();
  };

  let state;
  try {
    state = JSON.parse(await readFile(draftPath, 'utf8').catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return 'null';
    })) ?? { draft: newDraft() };
    runDir = await mkdtemp(join(reviewDir, 'session-'));
    chromeBinary ??= ensureChromeForTesting(root);
    if (!empty) sampleServer = await serveSamples();
  } catch (error) {
    await cleanUp();
    throw error;
  }

  async function setStatus(phase, detail) {
    if (status.phase === phase && status.detail === detail) return;
    status = { phase, detail };
    await active?.page.evaluate((status) => {
      window.dispatchEvent(new CustomEvent('tab-manager-review-status', { detail: status }));
    }, status).catch(() => undefined);
  }

  async function store(next) {
    await writeAtomic(draftPath, JSON.stringify(next));
    state = next;
  }

  async function handleAction(view, action, draft) {
    if (action === 'load') {
      await writes;
      return { ...state, status, scenario };
    }
    const result = writes.then(async () => {
      if (view !== active) throw new Error('这个评审窗口已经切换。');
      if (action === 'save') {
        if (draft?.id !== state.draft.id) throw new Error('当前批注轮次已变化。');
        await store({ ...state, draft });
        return;
      }
      if (action !== 'export') throw new Error('未知的评审操作。');
      if (stopping || status.phase !== 'ready' || (await readSource(root)).id !== view.build.id || view !== active) {
        throw new Error('有新版本正在构建，请在界面显示「已同步」后提交。');
      }
      if (state.draft.pending || !state.draft.notes.length) throw new Error('请先保存当前留言，再提交批注。');
      const path = 'docs/changes/review-' + state.draft.id + '.md';
      await writeAtomic(join(root, path), describeNotes(state.draft, view.build.id), true).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
      const next = { draft: newDraft(), lastExport: path };
      await store(next);
      console.log('[review] ' + path);
      return { draft: next.draft, path };
    });
    writes = result.catch(() => undefined);
    return result;
  }

  async function openBuild(build) {
    const profile = await mkdtemp(join(build.directory, 'profile-'));
    const context = await chromium.launchPersistentContext(profile, {
      executablePath: chromeBinary,
      headless,
      viewport: null,
      ignoreDefaultArgs: ['--disable-extensions'],
      args: ['--no-first-run', '--no-default-browser-check',
        '--disable-extensions-except=' + build.dist, '--load-extension=' + build.dist],
    });
    try {
      const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10000 });
      const page = context.pages()[0] ?? await context.newPage();
      const url = new URL('/newtab.html', worker.url()).href;
      const view = { context, page, build };
      await page.exposeBinding('tabManagerReview', ({ frame }, action, draft) => {
        if (frame !== page.mainFrame() || frame.url() !== url) throw new Error('仅当前评审页可以访问本地草稿。');
        return handleAction(view, action, draft);
      });
      await page.goto(url, { timeout: 10000 });
      await page.waitForSelector('.app', { timeout: 10000 });
      await page.waitForFunction((id) => document.documentElement.dataset.reviewBuild === id, build.id, { timeout: 10000 });
      const workerBuild = await page.evaluate(async () => Promise.race([
        chrome.runtime.sendMessage({ type: 'tabManagerReviewBuild' }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('后台未响应版本检查。')), 5000)),
      ]));
      if (workerBuild !== build.id) throw new Error('首页与后台构建编号不一致。');
      if (sampleServer) {
        await seedSampleHistory(context, sampleServer.port);
        await seedSampleTabs(page, sampleServer.port);
      }
      page.on('close', () => {
        if (active === view) stopping = true;
      });
      return view;
    } catch (error) {
      await context.close();
      await rm(profile, { recursive: true, force: true });
      throw error;
    }
  }

  async function refresh() {
    const source = await readSource(root);
    if (source.id === active?.build.id) {
      failedBuild = undefined;
      await setStatus('ready');
      return;
    }
    if (failedBuild === source.id) return;
    try {
      if (candidate?.id !== source.id) {
        if (candidate) await rm(candidate.directory, { recursive: true, force: true });
        candidate = undefined;
        await setStatus('building');
        candidate = await buildExtension(root, runDir, source);
      }
      if (stopping || (await readSource(root)).id !== source.id) return;
      await setStatus('updating');
      if (active) {
        if (state.draft.pending) return;
        const busy = await active.page.evaluate(() => document.documentElement.dataset.reviewBusy === 'true');
        if (busy) return;
      }
      await writes;
      const previous = active;
      const next = await openBuild(candidate);
      if (stopping || (await readSource(root)).id !== source.id) {
        await next.context.close();
        return;
      }
      active = next;
      candidate = undefined;
      await setStatus('ready');
      console.log('[review] 已同步 ' + source.id.slice(0, 12));
      if (previous) {
        await previous.context.close();
        await rm(previous.build.directory, { recursive: true, force: true });
      }
    } catch (error) {
      failedBuild = source.id;
      console.error('[review] ' + error.message);
      await setStatus('failed', error.message);
    }
  }

  const done = (async () => {
    try {
      while (!stopping) {
        await refresh();
        if (!stopping) await delay(450);
      }
    } finally {
      stopping = true;
      await cleanUp();
    }
  })();

  return { done, get page() { return active?.page; }, stop: () => { stopping = true; } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const session = await startReview({ empty: process.argv.includes('--empty') });
    process.once('SIGINT', session.stop);
    process.once('SIGTERM', session.stop);
    await session.done;
  } catch (error) {
    console.error('[review] ' + error.message);
    process.exitCode = 1;
  }
}
