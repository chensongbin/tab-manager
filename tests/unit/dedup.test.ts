// T05/T27:重复页规则与执行前核对。

import { describe, expect, it } from 'vitest';
import { makeEnv, urls } from './helpers';

describe('重复页规则', () => {
  it('相同 URL 才聚合;查询、片段、端口不同视为不同页(T05)', async () => {
    const env = makeEnv();
    const a1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 1', active: false });
    const a2 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 2' });
    const q = env.sim.addTab(env.windowId, urls.withQuery, { title: '带参数' });
    const f = env.sim.addTab(env.windowId, urls.withFragment, { title: '带片段' });
    const l1 = env.sim.addTab(env.windowId, urls.localA, { title: '3000' });
    const l2 = env.sim.addTab(env.windowId, urls.localB, { title: '5173' });

    const preview = await env.core.dedupPreview();
    expect(preview.groups).toHaveLength(1);
    expect(preview.groups[0].url).toBe(urls.repo);
    // a2 是活动页 → 保留 a2 关闭 a1
    expect(preview.groups[0].keep.map((t) => t.id)).toEqual([a2.id]);
    expect(preview.groups[0].closeCandidates.map((t) => t.id)).toEqual([a1.id]);
    expect(preview.totalClosable).toBe(1);
    expect([q.id, f.id, l1.id, l2.id].every((id) => env.sim.tabs.has(id))).toBe(true);
  });

  it('保留顺序:活动 > 最近访问 > 稳定 tabId(T05)', async () => {
    const env = makeEnv();
    const first = env.sim.addTab(env.windowId, urls.repo, { title: '首个(默认活动)', active: false });
    const old2 = env.sim.addTab(env.windowId, urls.repo, { title: '旧 2', active: false });
    const old3 = env.sim.addTab(env.windowId, urls.repo, { title: '旧 3' });
    env.sim.userActivateTab(first.id); // 活动页不是最新创建的

    const preview = await env.core.dedupPreview();
    expect(preview.groups[0].keep.map((t) => t.id)).toEqual([first.id]);
    expect(preview.groups[0].closeCandidates.map((t) => t.id).sort()).toEqual([old2.id, old3.id].sort());
  });

  it('固定页与播放页受保护,可共存(T05)', async () => {
    const env = makeEnv();
    const pinned = env.sim.addTab(env.windowId, urls.repo, { title: '固定页', pinned: true });
    const audible = env.sim.addTab(env.windowId, urls.repo, { title: '播放页', audible: true });
    const normal = env.sim.addTab(env.windowId, urls.repo, { title: '普通', active: false });
    const active = env.sim.addTab(env.windowId, urls.repo, { title: '活动' });

    const preview = await env.core.dedupPreview();
    const keep = preview.groups[0].keep.map((t) => t.id);
    expect(keep).toContain(pinned.id);
    expect(keep).toContain(audible.id);
    expect(preview.groups[0].closeCandidates.map((t) => t.id).sort()).toEqual([normal.id, active.id].sort());
  });

  it('本地文件可按完整地址清理重复副本', async () => {
    const { sim, core, windowId } = makeEnv();
    const url = 'file:///fixtures/brief.pdf';
    const extra = sim.addTab(windowId, url, { active: false });
    const keeper = sim.addTab(windowId, url, { active: true });
    const other = sim.addTab(windowId, 'file:///fixtures/other.pdf');
    const { duplicates } = await core.getSnapshot();
    expect(duplicates.closeTargets).toEqual([{ tabId: extra.id, url }]);
    expect((await core.dedupExecute(duplicates.closeTargets)).results[0].outcome).toBe('closed');
    expect(sim.tabs.has(keeper.id)).toBe(true);
    expect(sim.tabs.has(other.id)).toBe(true);
  });

  it('Workspace 标签和 Chrome 原生组标签都受去重保护', async () => {
    const env = makeEnv();
    const workspace = await env.core.createProject('Research');
    const link = await env.core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    await env.core.openWorkspace(workspace.id, env.windowId, false);
    const opened = (await env.core.getSnapshot()).projects[0].activeTabs[link.id];
    const native = env.sim.userCreateTab(env.windowId, urls.repo);
    env.sim.groupTabsSilently([native.id]);
    const plain = env.sim.userCreateTab(env.windowId, urls.repo);

    const [group] = (await env.core.dedupPreview()).groups;
    expect(group.keep.map((tab) => tab.id)).toEqual([opened.id, native.id]);
    expect(group.closeCandidates.map((tab) => tab.id)).toEqual([plain.id]);
  });

  it('快照更新跨窗重复份数和候选，受保护的重复项仍然可见', async () => {
    const env = makeEnv();
    const otherWindow = env.sim.addWindow('normal');
    const pinned = env.sim.addTab(env.windowId, urls.repo, { pinned: true });
    const audible = env.sim.addTab(otherWindow, urls.repo, { audible: true });
    const plain = env.sim.addTab(otherWindow, urls.repo);
    const navigating = env.sim.addTab(otherWindow, urls.repo, { pendingUrl: urls.docs });
    const incognito = env.sim.addWindow('incognito');
    env.sim.addTab(incognito, urls.repo);
    const snapshot = await env.core.getSnapshot();
    expect(snapshot.duplicates).toEqual({
      copyCountByTabId: { [pinned.id]: 3, [audible.id]: 3, [plain.id]: 3 },
      closeTargets: [{ tabId: plain.id, url: urls.repo }],
    });

    const targets = snapshot.duplicates.closeTargets;
    const results = await Promise.all([env.core.dedupExecute(targets), env.core.dedupExecute(targets)]);
    expect(results.map((result) => result.results[0].outcome)).toEqual(['closed', 'skipped']);
    expect((await env.core.getSnapshot()).duplicates).toEqual({
      copyCountByTabId: { [pinned.id]: 2, [audible.id]: 2 },
      closeTargets: [],
    });
    expect(env.sim.tabs.has(navigating.id)).toBe(true);
  });

  it('执行前核对:新开同 URL 保留,换址候选跳过(T27)', async () => {
    const env = makeEnv();
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 1', active: false });
    const t2 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 2' });
    const preview = await env.core.dedupPreview();
    const candidates = preview.groups[0].closeCandidates;
    expect(candidates).toHaveLength(1);
    expect(candidates[0].id).toBe(t1.id);

    // 预览后:新开第三个同 URL 页;并把候选导航到其他地址。
    const fresh = env.sim.userCreateTab(env.windowId, urls.repo, undefined, '新开的');
    env.sim.userNavigate(t1.id, 'https://example.com/moved', '换地址');

    const targets = candidates.map((t) => ({ tabId: t.id, url: t.url }));
    const result = await env.core.dedupExecute(targets);
    expect(result.results).toHaveLength(1);
    expect(result.results[0].outcome).toBe('skipped');
    expect(result.results[0].reason).toContain('address changed');
    expect(env.sim.tabs.has(fresh.id)).toBe(true);
    expect(env.sim.tabs.has(t1.id)).toBe(true);
    expect(env.sim.tabs.has(t2.id)).toBe(true);
  });

  it('合计 Chrome 新标签页和扩展首页，保留发起页、固定页和无痕页', async () => {
    const env = makeEnv();
    const home = env.sim.selfOriginPrefix() + 'newtab.html';
    const keeper = env.sim.addTab(env.windowId, home);
    const otherWindow = env.sim.addWindow();
    const extra = env.sim.addTab(otherWindow, 'chrome://newtab/');
    const pinned = env.sim.addTab(otherWindow, home, { pinned: true });
    const navigating = env.sim.addTab(otherWindow, home, { pendingUrl: urls.docs });
    const opening = env.sim.addTab(otherWindow, env.sim.selfOriginPrefix() + 'opening.html#fixture');
    const incognito = env.sim.addTab(env.sim.addWindow('incognito'), home);

    const snapshot = await env.core.getSnapshot(keeper.id);
    expect(snapshot.newTabDuplicates).toEqual({
      totalOpen: 3,
      closeTargets: [{ tabId: extra.id, url: extra.url }],
    });
    expect(snapshot.tabs).toHaveLength(0);
    expect((await env.core.dedupExecute(snapshot.newTabDuplicates.closeTargets)).results[0].outcome).toBe('skipped');

    const targets = [...snapshot.newTabDuplicates.closeTargets, { tabId: keeper.id, url: home }];
    const result = await env.core.dedupExecute(targets, keeper.id);
    expect(result.results.find((entry) => entry.tabId === keeper.id)?.outcome).toBe('skipped');
    expect(result.results.find((entry) => entry.tabId === extra.id)?.outcome).toBe('closed');
    expect((await env.core.getSnapshot(keeper.id)).newTabDuplicates).toEqual({ totalOpen: 2, closeTargets: [] });
    for (const tab of [keeper, pinned, navigating, opening, incognito]) expect(env.sim.tabs.has(tab.id)).toBe(true);
  });

  it('只清理点击时的额外新标签页，发起页离开后拒绝执行', async () => {
    const env = makeEnv();
    const home = env.sim.selfOriginPrefix() + 'newtab.html';
    const keeper = env.sim.addTab(env.windowId, home);
    const old = env.sim.addTab(env.windowId, home);
    const moving = env.sim.addTab(env.windowId, home);
    const { closeTargets } = (await env.core.getSnapshot(keeper.id)).newTabDuplicates;
    const fresh = env.sim.userCreateTab(env.windowId, home);
    env.sim.userNavigate(moving.id, urls.docs, 'Other page');
    const result = await env.core.dedupExecute(closeTargets, keeper.id);
    expect(result.results.find((entry) => entry.tabId === old.id)?.outcome).toBe('closed');
    expect(result.results.find((entry) => entry.tabId === moving.id)?.outcome).toBe('skipped');
    expect(env.sim.tabs.has(fresh.id)).toBe(true);

    const newTargets = (await env.core.getSnapshot(keeper.id)).newTabDuplicates.closeTargets;
    env.sim.userNavigate(keeper.id, urls.repo, 'Repository');
    await expect(env.core.dedupExecute(newTargets, keeper.id)).rejects.toThrow('Open Tab Manager in a new tab');
    expect(env.sim.tabs.has(fresh.id)).toBe(true);
  });

  it('保留副本被手动关闭后,原待关闭目标跳过,不关掉最后一份(R02)', async () => {
    const env = makeEnv();
    const keep = env.sim.addTab(env.windowId, urls.repo, { title: '保留页', active: false });
    const close = env.sim.addTab(env.windowId, urls.repo, { title: '待关闭页', active: false });
    const preview = await env.core.dedupPreview();
    expect(preview.groups[0].keep.map((t) => t.id)).toEqual([keep.id]);
    const targets = preview.groups[0].closeCandidates.map((t) => ({ tabId: t.id, url: t.url }));
    expect(targets).toHaveLength(1);

    env.sim.userCloseTab(keep.id); // 保留页被用户手动关闭

    const result = await env.core.dedupExecute(targets);
    expect(result.results[0].outcome).toBe('skipped');
    expect(result.results[0].reason).toContain('No stable copy');
    expect(env.sim.tabs.has(close.id)).toBe(true);
  });

  it('导航未提交的标签不进入预览,显式提交也在执行时跳过(R01)', async () => {
    const env = makeEnv();
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 1', active: false });
    const t2 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 2' });
    env.sim.tabs.get(t1.id)!.pendingUrl = 'https://slow.example.com/next';

    const preview = await env.core.dedupPreview();
    expect(preview.groups).toHaveLength(0); // t1 即将离开该地址,只剩一份

    const result = await env.core.dedupExecute([{ tabId: t1.id, url: urls.repo }]);
    expect(result.results[0].outcome).toBe('skipped');
    expect(env.sim.tabs.has(t1.id)).toBe(true);
    expect(env.sim.tabs.has(t2.id)).toBe(true);
  });
});
