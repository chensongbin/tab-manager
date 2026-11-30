import { describe, expect, it } from 'vitest';
import { makeEnv, storeOf, urls } from './helpers';

describe('工作区保存列表', () => {
  it('浏览、关闭和手动新开标签只改变运行态，保存列表以用户编辑为准', async () => {
    const { core, sim, windowId } = makeEnv();
    const workspace = await core.createProject('Research');
    const link = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: urls.xssTitle });
    await core.openWorkspace(workspace.id, windowId, false);
    const opened = (await core.getSnapshot()).projects[0].activeTabs[link.id];
    sim.userNavigate(opened.id, urls.docs);
    const temporary = sim.userCreateTab(windowId, urls.pr);
    sim.userMoveTab(opened.id, temporary.index);
    sim.userCloseTab(opened.id);
    const view = (await core.getSnapshot()).projects[0];
    expect(view.activeTabs).toEqual({});
    expect(view.favorites).toEqual([link]);
    expect((await storeOf(sim)).favorites[workspace.id][0].title).toBe(urls.xssTitle);
  });

  it('保留旧项目的名称和收藏顺序，原生组成员保持独立', async () => {
    const { core, sim, windowId } = makeEnv();
    const project = { id: 'legacy', name: 'Original', pinned: true, createdAt: 1, lastUsedAt: 2, chromeGroupId: 1000 };
    const native = sim.addTab(windowId, urls.repo);
    const groupId = sim.groupTabsSilently([native.id]);
    await sim.setGroupTitle(groupId, 'Original');
    await sim.localSet('store', {
      schemaVersion: 1,
      projects: [project],
      favorites: {},
      browse: { legacy: { capturedAt: 3, entries: [{ url: urls.docs, title: 'Docs' }, { url: urls.repo, title: 'Repo' }] } },
    });

    const migrated = (await core.getSnapshot()).projects[0];
    expect(migrated.name).toBe('Original');
    expect(migrated.favorites.map((item) => item.url)).toEqual([urls.docs, urls.repo]);
    await core.renameProject(migrated.id, 'Independent');
    expect((await sim.getGroups())[0].title).toBe('Original');
    expect(sim.tabs.get(native.id)?.groupId).toBe(groupId);
    expect((await core.getSnapshot()).projects).toHaveLength(1);
  });
});
