import { describe, expect, it } from 'vitest';
import { makeEnv, storeOf, urls } from './helpers';

describe('关闭工作区', () => {
  it('只关闭这次打开的标签，保留临时标签、同网址副本和已移除条目', async () => {
    const { core, sim, windowId } = makeEnv();
    const workspace = await core.createProject('Research');
    const first = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    const second = await core.addFavoriteLink(workspace.id, { url: urls.docs, title: 'Docs' });
    await core.openWorkspace(workspace.id, windowId, true);
    const tabs = (await core.getSnapshot()).projects[0].activeTabs;
    const temporary = sim.userCreateTab(tabs[first.id].windowId, urls.repo);
    await core.removeFavoriteLink(workspace.id, second.id);

    expect(await core.closeWorkspace(workspace.id)).toMatchObject([{ tabId: tabs[first.id].id, outcome: 'closed' }]);
    expect(sim.tabs.has(temporary.id)).toBe(true);
    expect(sim.tabs.has(tabs[second.id].id)).toBe(true);
    expect((await storeOf(sim)).favorites[workspace.id]).toEqual([first]);
    expect((await core.getSnapshot()).projects[0].activeTabs).toEqual({});
  });

  it('部分关闭失败可以再次关闭，其他工作区不受影响', async () => {
    const { core, sim, windowId } = makeEnv();
    const a = await core.createProject('A');
    const b = await core.createProject('B');
    await core.addFavoriteLink(a.id, { url: urls.repo, title: 'Repository' });
    await core.addFavoriteLink(b.id, { url: urls.docs, title: 'Docs' });
    await core.openWorkspace(a.id, windowId, false);
    await core.openWorkspace(b.id, windowId, false);
    sim.setFailureHook((op) => op === 'removeTabs' ? 'Injected error' : null);
    expect(await core.closeWorkspace(a.id)).toMatchObject([{ outcome: 'failed' }]);
    sim.setFailureHook(null);
    expect(await core.closeWorkspace(a.id)).toMatchObject([{ outcome: 'closed' }]);
    expect(sim.tabs.size).toBe(1);
    expect([...sim.tabs.values()][0].url).toBe(urls.docs);
  });
});
