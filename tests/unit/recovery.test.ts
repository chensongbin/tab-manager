import { describe, expect, it } from 'vitest';
import { TabManagerCore } from '../../src/core/core';
import { expectThrows, makeEnv, sessionOf, storeOf, urls } from './helpers';

async function setupProjectWithFavorites() {
  const env = makeEnv();
  const project = await env.core.createProject('Research');
  await env.core.addFavoriteLink(project.id, { url: urls.repo, title: 'Repository' });
  await env.core.addFavoriteLink(project.id, { url: urls.docs, title: 'Docs' });
  return { env, project };
}

describe('工作区和待办恢复', () => {
  it('部分打开后重试只补开缺失条目，沿用原窗口和标签 ID', async () => {
    const { core, sim, windowId } = makeEnv();
    const workspace = await core.createProject('Research');
    const first = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    await core.addFavoriteLink(workspace.id, { url: urls.docs, title: 'Docs' });
    let calls = 0;
    sim.setFailureHook((op) => op === 'createTab' && ++calls === 2 ? 'Injected create error' : null);
    await expect(core.openWorkspace(workspace.id, windowId, true)).rejects.toThrow('Injected create error');
    sim.setFailureHook(null);
    const view = (await core.getSnapshot()).projects[0];
    const original = view.activeTabs[first.id];
    expect(view.opening).toBe(true);

    const restarted = new TabManagerCore(sim);
    await Promise.all([restarted.openWorkspace(workspace.id, windowId, false), restarted.openWorkspace(workspace.id, windowId, false)]);
    const recovered = (await restarted.getSnapshot()).projects[0];
    expect(recovered.opening).toBe(false);
    expect(recovered.activeTabs[first.id].id).toBe(original.id);
    expect((await sim.getTabs()).filter((tab) => tab.windowId === original.windowId).map((tab) => tab.url))
      .toEqual([urls.repo, urls.docs]);
    expect(sim.windows.size).toBe(2);
  });

  it('标签创建后登记前中断，恢复会接回已创建的占位页', async () => {
    const { core, sim, windowId } = makeEnv();
    const workspace = await core.createProject('Research');
    const link = await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    let interrupted = false;
    sim.setFailureHook((op) => {
      const marker = [...sim.tabs.values()].find((tab) => tab.url.startsWith('about:blank#tab-manager-workspace-'));
      if (op !== 'sessionSet' || !marker || interrupted) return null;
      interrupted = true;
      return 'Injected persistence error';
    });
    await expect(core.openWorkspace(workspace.id, windowId, false)).rejects.toThrow('Injected persistence error');
    const [placeholder] = await sim.getTabs();
    sim.setFailureHook(null);
    await core.openWorkspace(workspace.id, windowId, false);
    expect((await core.getSnapshot()).projects[0].activeTabs[link.id].id).toBe(placeholder.id);
    expect(sim.tabs.size).toBe(1);
  });

  it('跨浏览器会话清除窗口和标签绑定，保存列表仍可打开', async () => {
    const { core, sim, windowId } = makeEnv();
    const workspace = await core.createProject('Research');
    await core.addFavoriteLink(workspace.id, { url: urls.repo, title: 'Repository' });
    await core.openWorkspace(workspace.id, windowId, false);
    await sim.sessionRemove('session');
    const restarted = new TabManagerCore(sim);
    expect((await restarted.getSnapshot()).projects[0].activeTabs).toEqual({});
    expect((await storeOf(sim)).favorites[workspace.id].map((link) => link.url)).toEqual([urls.repo]);
  });

  it('待办重试时原目标正在导航则终结为跳过(R01)', async () => {
    const { env, project } = await setupProjectWithFavorites();
    const t1 = env.sim.addTab(env.windowId, urls.pr, { title: '新 PR' });

    env.sim.setFailureHook((op) => (op === 'removeTabs' ? '注入:关闭失败' : null));
    await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id], true);
    env.sim.setFailureHook(null);
    const [op] = (await sessionOf(env.sim)).pendingOps;

    // 重试前用户再次发起导航(未提交)
    env.sim.tabs.get(t1.id)!.pendingUrl = 'https://slow.example.com/x';
    const { result } = await env.core.retryPending(op.id);
    const results = result as { tabId: number; outcome: string; reason?: string }[];
    expect(results[0].outcome).toBe('skipped');
    expect(results[0].reason).toContain('navigating');
    expect(env.sim.tabs.has(t1.id)).toBe(true);
    // 跳过的目标终结,待办清空
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);
  });

  it('保存完成、关闭未完成时 worker 中断:唤醒核对;跨会话不补做关闭(T26)', async () => {
    const { env, project } = await setupProjectWithFavorites();
    const t1 = env.sim.addTab(env.windowId, urls.pr, { title: '新 PR' });

    // 注入 removeTabs 失败 → closeVerified 登记 pending 后关闭失败
    env.sim.setFailureHook((op) => (op === 'removeTabs' ? '注入:关闭失败' : null));
    await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id], true);
    env.sim.setFailureHook(null);
    // 收藏已写入
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(3);
    // 标签还在,pending 存在
    expect(env.sim.tabs.has(t1.id)).toBe(true);
    expect((await sessionOf(env.sim)).pendingOps.map((p) => p.kind)).toEqual(['saveAndClose']);

    // 同一会话唤醒:核对实际状态,未结束的关闭交由用户决定
    await env.core.recoverPending();
    const pending = (await sessionOf(env.sim)).pendingOps[0];
    expect(pending.targets.map((t) => t.tabId)).toEqual([t1.id]);

    // 用户重试:只关闭原目标
    await env.core.retryPending(pending.id);
    expect(env.sim.tabs.has(t1.id)).toBe(false);
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);

    // 跨浏览器会话:session 清空,扩展不补做上一会话的关闭
    const t2 = env.sim.addTab(env.windowId, urls.withQuery, { title: '另一个页面' });
    env.sim.setFailureHook((op) => (op === 'removeTabs' ? '注入:关闭失败' : null));
    await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t2.id], true);
    env.sim.setFailureHook(null);
    env.sim.restartBrowser(true);
    await env.core.recoverPending();
    expect(env.sim.tabs.has(t2.id)).toBe(true); // 不跨会话补关
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);
  });
});
