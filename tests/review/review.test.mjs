import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { expect } from '@playwright/test';
import { ensureChromeForTesting } from '../../scripts/chrome-for-testing.mjs';
import { startReview } from '../../scripts/review.mjs';

const toolbar = (page) => page.getByRole('complementary', { name: '交互评审' });
const closeAll = (page) => page.locator('[data-review-anchor="open-tabs.close-all"]');

test('reviews real extension controls, preserves pending feedback across a rebuild, and exports once', { timeout: 60000 }, async () => {
  const source = process.cwd();
  const chromeBinary = ensureChromeForTesting(source);
  const root = await mkdtemp(join(tmpdir(), 'tab-manager-review-e2e-'));
  let session;
  try {
    for (const input of ['src', 'public', 'newtab.html', 'vite.config.ts', 'tsconfig.json', 'package.json', 'package-lock.json']) {
      await cp(join(source, input), join(root, input), { recursive: true });
    }
    const manifestPath = join(root, 'public/manifest.json');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    // This isolated test profile exercises Chrome History after consent.
    manifest.permissions.push('history');
    delete manifest.optional_permissions;
    await writeFile(manifestPath, JSON.stringify(manifest));
    await mkdir(join(root, 'docs/changes'), { recursive: true });
    await symlink(join(source, 'node_modules'), join(root, 'node_modules'), 'junction');
    session = await startReview({ root, headless: true, chromeBinary });
    await expect.poll(() => Boolean(session.page), { timeout: 15000 }).toBe(true);
    const first = session.page;
    const controls = toolbar(first);
    await expect(controls.getByRole('status')).toContainText('已同步');
    const originalBuild = await first.locator('html').getAttribute('data-review-build');
    const search = first.getByRole('combobox');
    await first.evaluate(async () => {
      await chrome.history.addUrl({ url: 'https://www.bilfixture.test/' });
      for (let index = 0; index < 14; index++) {
        await chrome.history.addUrl({ url: 'https://example.test/later-fixture-binary-' + index });
      }
    });
    await search.click();
    await search.press('ArrowDown');
    await expect(first.getByRole('listbox')).toHaveCount(0);
    await search.fill('   ');
    await expect(first.getByRole('listbox')).toHaveCount(0);
    await search.fill('google');
    const history = first.getByRole('group', { name: 'Browsing History' });
    await expect(history.getByRole('option').filter({ hasText: 'Google Chrome shortcuts' }))
      .toContainText('google.com/search?q=Google+Chrome+shortcuts');
    await expect(history.getByRole('option').filter({ hasText: 'Google Search Help' })).toBeVisible();
    await expect(first.getByRole('listbox').getByRole('group')).toHaveCount(1);
    await search.fill('bi');
    await expect(history.getByRole('option').first()).toContainText('bilfixture.test');
    await search.fill('bil');
    await expect(history.getByRole('option')).toContainText('bilfixture.test');
    await search.fill('later-fixture');
    await expect(history.getByRole('option')).toHaveCount(12);
    await search.clear();
    await expect(first.getByRole('listbox')).toHaveCount(0);
    await search.fill('Review guide');
    const results = first.getByRole('listbox');
    const workspaceResults = results.getByRole('group', { name: 'Workspaces' });
    await expect(workspaceResults.getByRole('option')).toHaveCount(1);
    await controls.getByRole('button', { name: '批注模式' }).click();
    await expect(search).toHaveAttribute('aria-expanded', 'true');
    await workspaceResults.getByRole('option').first().click();
    await controls.getByRole('textbox', { name: '批注内容' }).fill('搜索结果应跨分组连续选择。');
    await controls.getByRole('button', { name: '添加批注' }).click();

    const getTabs = () => first.evaluate(async () => (await chrome.tabs.query({})).length);
    const tabCount = await getTabs();
    await closeAll(first).click();
    await expect(first.getByRole('dialog')).toHaveCount(0);
    assert.equal(await getTabs(), tabCount);
    await controls.getByRole('textbox', { name: '批注内容' }).fill('批量关闭前展示标签总数。');

    const draftPath = join(root, '.review', 'draft.json');
    await expect.poll(async () => JSON.parse(await readFile(draftPath, 'utf8')).draft.pending?.text)
      .toBe('批量关闭前展示标签总数。');
    const mainFile = join(root, 'src/newtab/main.tsx');
    const originalSource = await readFile(mainFile, 'utf8');
    await writeFile(mainFile, originalSource + '\nconst malformed = \n');
    await expect(controls.getByRole('status')).toHaveText('构建或加载失败', { timeout: 15000 });
    await assert.rejects(first.evaluate(() => window.tabManagerReview('export')), /有新版本正在构建/);

    await writeFile(mainFile, originalSource + "\ndocument.documentElement.dataset.reviewProbe = 'new';\n");
    await writeFile(join(root, 'public/review-probe.txt'), 'static resource from same build');
    await expect(controls.getByRole('status')).toHaveText('新版待应用', { timeout: 15000 });
    assert.equal(session.page, first);
    await first.reload();
    await expect(controls.getByRole('textbox', { name: '批注内容' })).toHaveValue('批量关闭前展示标签总数。');
    await controls.getByRole('button', { name: '添加批注' }).click();

    await expect.poll(() => session.page !== first, { timeout: 15000 }).toBe(true);
    const updated = session.page;
    const updatedControls = toolbar(updated);
    await expect(updatedControls.getByRole('status')).toContainText('已同步');
    const currentBuild = await updated.locator('html').getAttribute('data-review-build');
    assert.notEqual(currentBuild, originalBuild);
    await expect(updated.locator('html')).toHaveAttribute('data-review-probe', 'new');
    assert.equal(await updated.evaluate(() => chrome.runtime.sendMessage({ type: 'tabManagerReviewBuild' })), currentBuild);
    assert.equal(await updated.evaluate(async () => (await fetch('/review-probe.txt')).text()), 'static resource from same build');
    await expect(updatedControls.getByText('搜索结果应跨分组连续选择。')).toBeVisible();
    await expect(updatedControls.getByText('批量关闭前展示标签总数。')).toBeVisible();
    const exportButton = updatedControls.getByRole('button', { name: '生成交接单' });
    await exportButton.click();
    await expect(updatedControls.getByText('已生成交接单')).toBeVisible();
    await expect(exportButton).toHaveCount(0);
    await assert.rejects(updated.evaluate(() => window.tabManagerReview('export')), /请先保存/);
    const changes = join(root, 'docs/changes');
    const files = await readdir(changes);
    assert.equal(files.length, 1);
    const handoff = await readFile(join(changes, files[0]), 'utf8');
    assert.match(handoff, /search\.result/);
    assert.match(handoff, /搜索 "Review guide"，结果展开/);
    assert.match(handoff, /open-tabs\.close-all/);
    assert.match(handoff, /搜索结果应跨分组连续选择。/);
    assert.match(handoff, /批量关闭前展示标签总数。/);
    assert.match(handoff, new RegExp(originalBuild));
    assert.match(handoff, new RegExp(currentBuild));
    await closeAll(updated).click();
    await expect(updated.getByText('Open a page to see it here.')).toBeVisible();
  } finally {
    if (session) {
      session.stop();
      await session.done;
    }
    await rm(root, { recursive: true, force: true });
  }
});
