import { expect, test } from '@playwright/test';
import { getSnapshot, launchWithExtension, openNewtab, send, startTestServers } from './helpers';

test('在名称输入框按 Enter 创建一个 Workspace', async () => {
  const ext = await launchWithExtension();
  try {
    const page = await openNewtab(ext.context, ext.extId);
    await page.getByRole('button', { name: '+ New workspace', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'New workspace' });
    const name = dialog.getByRole('textbox', { name: 'Name' });
    await name.fill('Keyboard workspace');
    await name.press('Enter');

    await expect(dialog).toBeHidden();
    await expect(page.getByRole('region', { name: 'Keyboard workspace', exact: true })).toBeVisible();
    expect((await getSnapshot(page)).projects.map((project) => project.name)).toEqual(['Keyboard workspace']);
  } finally {
    await ext.context.close();
  }
});

test('前三张 Workspace 展开，折叠卡片可预览和拖拽排序', async () => {
  const ext = await launchWithExtension();
  try {
    const page = await openNewtab(ext.context, ext.extId);
    for (const name of ['Contracts', 'Reading', 'Design', 'Research', 'Demo']) {
      expect((await send(page, { type: 'createProject', name })).ok).toBe(true);
    }
    const initial = (await getSnapshot(page)).projects;
    for (const workspace of initial) {
      for (const tab of ['First', 'Second']) {
        expect((await send(page, {
          type: 'addFavoriteLink',
          projectId: workspace.id,
          link: { url: `https://example.com/${workspace.name}/${tab}`, title: `${workspace.name} ${tab}` },
        })).ok).toBe(true);
      }
    }

    const panel = page.getByRole('region', { name: 'Workspaces', exact: true });
    const cards = panel.locator('.workspace-card');
    const names = cards.locator('.workspace-name');
    const colorsByName = () => names.evaluateAll((labels) => Object.fromEntries(labels.map(
      (label) => [label.textContent!, getComputedStyle(label).backgroundColor],
    )));
    const originalOrder = initial.map((item) => item.name);
    await expect(page.getByRole('heading', { name: 'Read Later', exact: true })).toHaveCount(0);
    await expect(names).toHaveText(originalOrder);
    const originalColors = await colorsByName();
    expect(new Set(Object.values(originalColors)).size).toBe(originalOrder.length);
    for (let index = 0; index < originalOrder.length; index++) {
      await expect(cards.nth(index).locator('.favorite-row:visible')).toHaveCount(index < 3 ? 2 : 0);
    }

    const collapsed = cards.nth(3);
    const nextTop = (await cards.nth(4).boundingBox())!.y;
    const disclosure = collapsed.getByRole('button', { name: originalOrder[3], exact: true });
    await disclosure.hover();
    const preview = collapsed.locator('[data-workspace-preview]');
    await expect(preview.getByRole('button', { name: `${originalOrder[3]} First`, exact: true })).toBeVisible();
    const previewWidth = (await preview.boundingBox())!.width;
    expect(previewWidth).toBeLessThan((await collapsed.boundingBox())!.width * 0.8);
    await expect(disclosure).not.toHaveAttribute('data-expanded');
    await preview.getByRole('button', { name: `${originalOrder[3]} Second`, exact: true }).hover();
    await expect(preview).toBeVisible();
    expect((await cards.nth(4).boundingBox())!.y).toBe(nextTop);
    await panel.getByRole('heading', { name: 'Workspaces', exact: true }).hover();
    await expect(collapsed.locator('.favorite-row:visible')).toHaveCount(0);
    await disclosure.click();
    await expect(disclosure).toHaveAttribute('data-expanded', 'true');
    await expect(preview).toHaveCount(0);
    expect((await collapsed.locator('.favorite-row').first().boundingBox())!.width).toBeGreaterThan(previewWidth);
    await disclosure.click();

    await cards.nth(4).locator('.workspace-grip').dragTo(cards.first(), { targetPosition: { x: 16, y: 6 } });
    const reordered = [originalOrder[4], ...originalOrder.slice(0, 4)];
    await expect(names).toHaveText(reordered);
    await page.reload();
    await expect(names).toHaveText(reordered);
    expect(await colorsByName()).toEqual(originalColors);
    for (let index = 0; index < reordered.length; index++) {
      await expect(cards.nth(index).locator('.favorite-row:visible')).toHaveCount(index < 3 ? 2 : 0);
    }
  } finally {
    await ext.context.close();
  }
});

test('Workspace 单条打开、折叠、当前窗口恢复、移动到新窗口及关闭范围', async () => {
  const ext = await launchWithExtension();
  const servers = await startTestServers();
  try {
    const page = await openNewtab(ext.context, ext.extId);
    const windowId = await page.evaluate(async () => (await chrome.windows.getCurrent()).id!);
    await page.getByRole('button', { name: '+ New workspace', exact: true }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('Research');
    await page.getByRole('button', { name: 'Create', exact: true }).click();
    const workspace = page.getByRole('region', { name: 'Research', exact: true });
    await expect(workspace).toBeVisible();

    const projectId = (await getSnapshot(page)).projects[0].id;
    const first = { url: servers.url('/research-first?title=Repository', 3000), title: 'Repository' };
    const second = { url: servers.url('/research-second?title=Reading', 5173), title: 'Reading' };
    for (const link of [first, second]) {
      expect((await send(page, { type: 'addFavoriteLink', projectId, link })).ok).toBe(true);
    }

    const title = workspace.getByRole('button', { name: 'Research', exact: true });
    const rows = workspace.locator('.favorite-row');
    await expect(rows).toHaveCount(2);
    await title.click();
    await expect(rows.first()).toBeHidden();
    await expect(workspace.getByRole('button', { name: 'Open workspace' })).toBeVisible();
    await title.click();
    await expect(rows.first()).toBeVisible();

    await workspace.getByRole('button', { name: 'Reading', exact: true }).click();
    await expect(rows.nth(1)).toHaveAttribute('data-open', 'true');
    await expect(rows.first()).not.toHaveAttribute('data-open', 'true');
    const view = async () => (await getSnapshot(page)).projects.find((item) => item.id === projectId)!;
    const [reading] = Object.values((await view()).activeTabs);
    expect(reading.windowId).toBe(windowId);

    const open = workspace.getByRole('button', { name: 'Open workspace', exact: true });
    await open.click();
    await expect(workspace.locator('[data-open]')).toHaveCount(2);
    const activeTabs = Object.values((await view()).activeTabs);
    const initialIds = activeTabs.map((tab) => tab.id).sort();
    expect(activeTabs.sort((a, b) => a.index - b.index).map((tab) => tab.url)).toEqual([first.url, second.url]);
    expect(activeTabs.every((tab) => tab.windowId === windowId && tab.groupId === -1)).toBe(true);
    await open.click();
    expect(Object.values((await view()).activeTabs).map((tab) => tab.id).sort()).toEqual(initialIds);

    const menu = workspace.getByRole('button', { name: 'Actions for Research' });
    const inNewWindow = workspace.getByRole('button', { name: 'Open in new window', exact: true });
    await menu.click();
    await inNewWindow.click();
    await expect.poll(async () => Object.values((await view()).activeTabs)
      .every((tab) => tab.windowId !== windowId)).toBe(true);
    const moved = Object.values((await view()).activeTabs);
    const destination = moved[0].windowId;
    expect(moved.map((tab) => tab.id).sort()).toEqual(initialIds);
    expect(moved.every((tab) => tab.windowId === destination && tab.groupId === -1)).toBe(true);
    const windowCount = (await getSnapshot(page)).windows.length;
    await menu.click();
    await inNewWindow.click();
    expect((await getSnapshot(page)).windows).toHaveLength(windowCount);

    const temporaryId = await page.evaluate(async ({ destination, url }) =>
      (await chrome.tabs.create({ windowId: destination, url, active: false })).id!, { destination, url: first.url });
    const commands = await page.evaluate(() => chrome.commands.getAll());
    expect(commands.map((command) => command.name)).toContain('back-to-tab-manager');
    expect(await page.evaluate(() => chrome.runtime.getManifest().action?.default_title)).toBe('Back to Tab Manager');

    await menu.click();
    await workspace.getByRole('button', { name: 'Close workspace', exact: true }).click();
    await expect(workspace.locator('[data-open]')).toHaveCount(0);
    const snapshot = await getSnapshot(page);
    expect(snapshot.tabs.find((tab) => tab.id === temporaryId)?.windowId).toBe(destination);
    expect(snapshot.tabs.some((tab) => initialIds.includes(tab.id))).toBe(false);
    expect((await view()).favorites.map((link) => link.url)).toEqual([first.url, second.url]);

    await open.click();
    await expect(workspace.locator('[data-open]')).toHaveCount(2);
    const repository = (await view()).favorites.find((link) => link.url === first.url)!;
    await expect.poll(async () => (await view()).activeTabs[repository.id]?.url).toBe(first.url);
    const loaded = (await view()).activeTabs[repository.id];
    const close = workspace.getByRole('button', { name: 'Close Repository', exact: true });
    await close.click();
    await expect(close).toBeDisabled();
    await expect(rows).toHaveCount(2);
    await expect(workspace.locator('[data-open]')).toHaveCount(1);
    const afterClose = await getSnapshot(page);
    expect(afterClose.tabs.some((tab) => tab.id === loaded.id)).toBe(false);
    expect(afterClose.tabs.some((tab) => tab.id === temporaryId)).toBe(true);
    expect((await view()).favorites.map((link) => link.url)).toEqual([first.url, second.url]);

    await workspace.getByRole('button', { name: 'Repository', exact: true }).click();
    await expect(close).toBeEnabled();
    const reopenedId = (await view()).activeTabs[repository.id].id;
    expect(reopenedId).not.toBe(loaded.id);
    const remove = workspace.getByRole('button', { name: 'Remove Repository', exact: true });
    await expect(remove).toHaveText('Remove');
    await remove.click();
    await expect(rows).toHaveCount(1);
    await menu.click();
    await workspace.getByRole('button', { name: 'Close workspace', exact: true }).click();
    await expect(workspace.locator('[data-open]')).toHaveCount(0);
    expect((await getSnapshot(page)).tabs.some((tab) => tab.id === reopenedId)).toBe(true);
  } finally {
    await ext.context.close();
    await servers.close();
  }
});

test('Chrome 原生组仍是普通浏览器数据，创建、改名和解组不会同步写入 Workspace', async () => {
  const ext = await launchWithExtension();
  const servers = await startTestServers();
  try {
    const page = await openNewtab(ext.context, ext.extId);
    const groupId = await page.evaluate(async (url) => {
      const tab = await chrome.tabs.create({ url, active: false });
      const groupId = await chrome.tabs.group({ tabIds: [tab.id!] });
      await chrome.tabGroups.update(groupId, { title: 'Native' });
      return groupId;
    }, servers.urlA);
    const initial = await getSnapshot(page);
    expect(initial.projects).toEqual([]);
    expect(initial.groups.find((group) => group.id === groupId)?.title).toBe('Native');

    await send(page, { type: 'createProject', name: 'Native' });
    const projectId = (await getSnapshot(page)).projects[0].id;
    await send(page, { type: 'renameProject', projectId, name: 'Local workspace' });
    expect((await getSnapshot(page)).groups.find((group) => group.id === groupId)?.title).toBe('Native');
    expect((await getSnapshot(page)).projects[0].favorites).toEqual([]);
    await page.evaluate(async (id) => {
      const tabs = await chrome.tabs.query({ groupId: id });
      await chrome.tabs.ungroup(tabs.map((tab) => tab.id!));
    }, groupId);
    expect((await getSnapshot(page)).projects.map((workspace) => workspace.name)).toEqual(['Local workspace']);
  } finally {
    await ext.context.close();
    await servers.close();
  }
});
