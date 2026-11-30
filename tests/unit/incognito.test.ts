// R03/T07:开启无痕权限后,所有数据入口与批量操作排除无痕窗口及其标签。

import { describe, expect, it } from 'vitest';
import { makeEnv, expectThrows, storeOf, urls } from './helpers';

describe('无痕隔离', () => {
  it('无痕窗口与标签不进入快照,也不参与去重(R03)', async () => {
    const env = makeEnv();
    const incog = env.sim.addWindow('incognito');
    const a = env.sim.addTab(env.windowId, urls.repo, { title: '普通 1', active: false });
    const b = env.sim.addTab(env.windowId, urls.repo, { title: '普通 2' });
    const privateA = env.sim.addTab(incog, urls.repo, { title: '无痕 1', active: false });
    const privateB = env.sim.addTab(incog, urls.repo, { title: '无痕 2' });
    const privateGroup = env.sim.groupTabsSilently([privateA.id, privateB.id]);
    await env.sim.focusWindow(incog);

    const snap = await env.core.getSnapshot();
    expect(snap.windows.some((w) => w.id === incog)).toBe(false);
    expect(snap.tabs.some((t) => t.incognito)).toBe(false);
    expect(snap.tabs.every((t) => t.windowId !== incog)).toBe(true);
    expect(snap.groups.some((g) => g.id === privateGroup)).toBe(false);
    expect(snap.currentWindowId).toBe(env.windowId);

    const preview = await env.core.dedupPreview();
    const group = preview.groups.find((g) => g.url === urls.repo);
    expect(group).toBeTruthy();
    expect(group!.keep.map((t) => t.id)).toEqual([b.id]);
    expect(group!.closeCandidates.map((t) => t.id)).toEqual([a.id]);

    const exec = await env.core.dedupExecute([{ tabId: a.id, url: urls.repo }]);
    expect(exec.results[0].outcome).toBe('closed');
    // 无痕副本不受影响
    expect([...env.sim.tabs.values()].filter((t) => t.windowId === incog)).toHaveLength(2);
  });

  it('无痕标签保存被跳过;无痕窗口不能作为发起窗口(R03)', async () => {
    const env = makeEnv();
    const incog = env.sim.addWindow('incognito');
    const project = await env.core.createProject('浏览器插件');
    await env.core.addFavoriteLink(project.id, { url: urls.repo, title: '仓库首页' });
    const incogTab = env.sim.addTab(incog, urls.repo, { title: '无痕页' });

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [incogTab.id], true);
    expect(r.saved).toBe(0);
    expect(r.skip[0].reason).toBe('incognito');
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(1);
    expect(env.sim.tabs.has(incogTab.id)).toBe(true);

    const msg = await expectThrows(env.core.openWorkspace(project.id, incog, false));
    expect(msg).toContain('regular Chrome window');
    // 组未创建,无痕窗口中没有新标签
    expect([...env.sim.tabs.values()].filter((t) => t.windowId === incog)).toHaveLength(1);
  });

  it('单条打开不匹配无痕标签,普通窗口校验生效(R03)', async () => {
    const env = makeEnv();
    const incog = env.sim.addWindow('incognito');
    const project = await env.core.createProject('浏览器插件');
    const link = await env.core.addFavoriteLink(project.id, { url: urls.repo, title: '仓库首页' });
    env.sim.addTab(incog, urls.repo, { title: '无痕副本' });

    // 普通窗口没有任何副本:不会聚焦无痕页,而是新建普通标签
    const r = await env.core.openSavedLink({ kind: 'project', projectId: project.id, linkId: link.id }, env.windowId);
    expect(r.outcome).toBe('created');
    const created = env.sim.tabs.get(r.tabId)!;
    expect(created.incognito).toBe(false);
    expect(created.windowId).toBe(env.windowId);
  });
});
