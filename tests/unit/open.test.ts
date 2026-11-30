import { describe, expect, it } from 'vitest';
import { makeEnv, urls } from './helpers';

describe('打开工作区', () => {
  it('单条只打开对应页面，再打开整组按保存顺序补齐并复用实例', async () => {
    const { core, sim, windowId } = makeEnv();
    const home = sim.addTab(windowId, sim.selfOriginPrefix() + 'newtab.html');
    const unrelated = sim.addTab(windowId, urls.docs);
    const workspace = await core.createProject('Research');
    const first = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    const second = await core.addFavoriteLink(workspace.id, { url: urls.docs, title: 'Docs' });
    const ref = { kind: 'project', projectId: workspace.id, linkId: second.id } as const;
    const { tabId } = await core.openSavedLink(ref, windowId, home.id);
    expect(tabId).not.toBe(unrelated.id);
    expect((await core.getSnapshot()).projects[0].activeTabs[second.id].id).toBe(tabId);
    expect((await core.openSavedLink(ref, windowId, home.id)).tabId).toBe(tabId);

    await core.openWorkspace(workspace.id, windowId, false, home.id);
    const active = (await core.getSnapshot()).projects[0].activeTabs;
    expect(active[second.id].id).toBe(tabId);
    expect(active[first.id].index).toBe(home.index + 1);
    expect(active[second.id].index).toBe(home.index + 2);
    expect(active[first.id].active).toBe(true);
    expect((await sim.getGroups())).toEqual([]);

    sim.userCloseTab(tabId);
    await core.openWorkspace(workspace.id, windowId, false, home.id);
    expect(Object.keys((await core.getSnapshot()).projects[0].activeTabs)).toEqual([first.id]);
    expect((await core.getSnapshot()).projects[0].favorites.map((link) => link.id)).toEqual([first.id, second.id]);
  });

  it('同一个菜单项把已开工作区移动到新窗，之后聚焦该窗', async () => {
    const { core, sim, windowId } = makeEnv();
    const home = sim.addTab(windowId, sim.selfOriginPrefix() + 'newtab.html');
    const workspace = await core.createProject('Research');
    const link = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repo' });
    await core.openWorkspace(workspace.id, windowId, false, home.id);
    const before = (await core.getSnapshot()).projects[0].activeTabs[link.id];
    await core.openWorkspace(workspace.id, windowId, true, home.id);
    const moved = (await core.getSnapshot()).projects[0].activeTabs[link.id];
    expect(moved.id).toBe(before.id);
    expect(moved.windowId).not.toBe(windowId);
    expect(sim.tabs.get(home.id)?.windowId).toBe(windowId);
    await core.openWorkspace(workspace.id, windowId, true, home.id);
    expect(sim.windows.size).toBe(2);
    expect(await sim.getCurrentWindowId()).toBe(moved.windowId);
    await core.focusHome(moved.windowId);
    expect(await sim.getCurrentWindowId()).toBe(windowId);
    expect(sim.tabs.get(home.id)?.active).toBe(true);
  });

  it('原首页已关闭时复用其他首页，全部关闭后只建立一份', async () => {
    const { core, sim, windowId } = makeEnv();
    const address = sim.selfOriginPrefix() + 'newtab.html';
    const origin = sim.addTab(windowId, address);
    const workspace = await core.createProject('Research');
    await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    await core.openWorkspace(workspace.id, windowId, true, origin.id);
    const destination = await sim.getCurrentWindowId();
    const other = sim.addTab(sim.addWindow(), address);
    sim.userCloseTab(origin.id);

    await core.focusHome(destination);
    expect(sim.tabs.get(other.id)?.active).toBe(true);
    expect(await sim.getCurrentWindowId()).toBe(other.windowId);
    sim.userCloseTab(other.id);
    await Promise.all([core.focusHome(destination), core.focusHome(destination)]);
    expect((await sim.getTabs()).filter((tab) => tab.url === address)).toHaveLength(1);
    expect(await sim.getCurrentWindowId()).not.toBe(destination);
  });
});
