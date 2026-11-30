// T09/T10/T12/T23/T27:保存、保存并关闭、并发一致性、写入失败、关闭前核对。

import { describe, expect, it } from 'vitest';
import { TabManagerCore } from '../../src/core/core';
import { makeEnv, expectThrows, storeOf, sessionOf, urls } from './helpers';

describe('保存与关闭', () => {
  it('保存前中断且无法撤销意图时，唤醒不会登记未保存页面的关闭待办', async () => {
    const env = makeEnv();
    const tab = env.sim.addTab(env.windowId, urls.repo);
    const workspace = await env.core.createProject('Research');
    let localFailed = false;
    env.sim.setFailureHook((op) => {
      if (op === 'localSet') {
        localFailed = true;
        return '收藏写入失败';
      }
      return op === 'sessionSet' && localFailed ? 'worker 中断' : null;
    });
    await expect(env.core.saveTabs({ kind: 'project', projectId: workspace.id }, [tab.id], true)).rejects.toThrow('收藏写入失败');
    env.sim.setFailureHook(null);
    expect((await sessionOf(env.sim)).intents).toHaveLength(1);
    await new TabManagerCore(env.sim).recoverPending();
    expect((await sessionOf(env.sim)).pendingOps).toEqual([]);
    expect((await storeOf(env.sim)).favorites[workspace.id]).toEqual([]);
    expect(env.sim.tabs.has(tab.id)).toBe(true);
  });

  it('重试前撤掉收藏或在菜单提交前换址，都保留实际标签', async () => {
    const env = makeEnv();
    const tab = env.sim.addTab(env.windowId, urls.repo);
    const workspace = await env.core.createProject('Research');
    const target = { kind: 'project', projectId: workspace.id } as const;
    env.sim.setFailureHook((op) => op === 'removeTabs' ? '关闭失败' : null);
    await env.core.saveTabs(target, [tab.id], true);
    env.sim.setFailureHook(null);
    const [op] = (await sessionOf(env.sim)).pendingOps;
    await env.core.removeFavoriteLink(workspace.id, (await storeOf(env.sim)).favorites[workspace.id][0].id);
    expect(await env.core.retryPending(op.id)).toMatchObject({ result: [{ outcome: 'skipped' }] });
    env.sim.userNavigate(tab.id, urls.pr);
    const saved = await env.core.saveTabs(target, [tab.id], true, { [tab.id]: urls.repo });
    expect(saved.skip[0].reason).toBe('changedUrl');
    expect((await storeOf(env.sim)).favorites[workspace.id]).toEqual([]);
    expect(env.sim.tabs.get(tab.id)?.url).toBe(urls.pr);
  });
  it('保存 http(s) 标签到项目,跳过不可保存页', async () => {
    const env = makeEnv();
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    const t2 = env.sim.addTab(env.windowId, urls.chromePage, { title: '设置' });
    const t3 = env.sim.addTab(env.windowId, '', { title: '导航中', pendingUrl: 'https://example.com/loading' });
    const project = await env.core.createProject('浏览器插件');

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id, t2.id, t3.id], false);
    expect(r.saved).toBe(1);
    expect(r.skip.map((s) => s.reason).sort()).toEqual(['notSaveable', 'unstableUrl']);
    const store = await storeOf(env.sim);
    expect(store.favorites[project.id].map((l) => l.url)).toEqual([urls.repo]);
    // close=false:标签保持打开
    expect(env.sim.tabs.has(t1.id)).toBe(true);
  });

  it('同一列表按 URL 去重,不同列表允许同一 URL(T09)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });

    await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t.id], false);
    const again = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t.id], false);
    expect(again.saved).toBe(0);
    expect(again.skip[0].reason).toBe('alreadySaved');

    const other = await env.core.createProject('Research');
    await env.core.saveTabs({ kind: 'project', projectId: other.id }, [t.id], false);
    const store = await storeOf(env.sim);
    expect(store.favorites[project.id]).toHaveLength(1);
    expect(store.favorites[other.id].map((link) => link.url)).toEqual([urls.repo]);
  });

  it('同批规范化后相同的 URL 只保存一条，保留不同查询或片段', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const candidates = ['https://GITHUB.com:443/example/repo', urls.repo, urls.repo + '?q=1', urls.repo + '#readme'];
    const tabIds = candidates.map((url) => env.sim.addTab(env.windowId, url).id);
    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, tabIds, false);
    expect(r.saved).toBe(3);
    expect(r.skip).toMatchObject([{ tabId: tabIds[1], reason: 'alreadySaved' }]);
    expect((await storeOf(env.sim)).favorites[project.id].map((link) => link.url)).toEqual(candidates.slice(1));
  });

  it('保存并关闭:先写入后关闭,逐项核对(T10)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    const t2 = env.sim.addTab(env.windowId, urls.docs, { title: '接口文档' });
    const t3 = env.sim.addTab(env.windowId, urls.chromePage, { title: '设置' });

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id, t2.id, t3.id], true);
    expect(r.saved).toBe(2);
    expect(r.closeResults).toHaveLength(2);
    expect(r.closeResults!.every((c) => c.outcome === 'closed')).toBe(true);
    expect(env.sim.tabs.has(t1.id)).toBe(false);
    expect(env.sim.tabs.has(t2.id)).toBe(false);
    expect(env.sim.tabs.has(t3.id)).toBe(true); // 不可保存项保持打开
    const store = await storeOf(env.sim);
    expect(store.favorites[project.id]).toHaveLength(2);
  });

  it('关闭前换址的标签被跳过(T27)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    // 预览后用户把标签导航到别处;closeVerified 以最新 live 状态核对。
    const targets = [{ tabId: t.id, url: urls.repo }];
    env.sim.userNavigate(t.id, 'https://example.com/other', '别的地方');

    const resp = await env.core.closeTabs(targets);
    expect(resp).toHaveLength(1);
    expect(resp[0].outcome).toBe('skipped');
    expect(env.sim.tabs.has(t.id)).toBe(true);
  });

  it('写入失败时中止保存并关闭,不关闭任何标签(T23)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    const t2 = env.sim.addTab(env.windowId, urls.docs, { title: '接口文档' });

    env.sim.setFailureHook((op) => (op === 'localSet' ? '注入:写入失败' : null));
    await expectThrows(env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id, t2.id], true));
    expect(env.sim.tabs.has(t1.id)).toBe(true);
    expect(env.sim.tabs.has(t2.id)).toBe(true);
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(0);
    // 落盘失败时不留操作意图:唤醒后不得提示关闭从未保存的标签
    expect((await sessionOf(env.sim)).intents).toHaveLength(0);
    await env.core.recoverPending();
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);

    // 恢复写入后重试:只处理仍有效的目标。
    env.sim.setFailureHook(null);
    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id, t2.id], true);
    expect(r.saved).toBe(2);
    expect(r.closeResults!.every((c) => c.outcome === 'closed')).toBe(true);
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(2);
  });

  it('两个首页并发保存同一链接只增加一条(T12)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    const t2 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页 副本' });

    await Promise.all([
      env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id], false),
      env.core.saveTabs({ kind: 'project', projectId: project.id }, [t2.id], false),
    ]);
    const store = await storeOf(env.sim);
    expect(store.favorites[project.id]).toHaveLength(1);
  });

  it('扩展自身页面从保存与关闭中排除(T07)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const selfTab = env.sim.addTab(env.windowId, `${env.sim.selfOriginPrefix()}newtab.html`, { title: '新标签页' });
    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [selfTab.id], true);
    expect(r.skip[0].reason).toBe('selfPage');
    expect(env.sim.tabs.has(selfTab.id)).toBe(true);
  });

  it('导航未提交(pendingUrl 已变化)的标签:保存与关闭都跳过(R01)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });
    // 用户发起了新导航但尚未提交:已提交地址仍是旧页
    env.sim.tabs.get(t.id)!.pendingUrl = 'https://slow.example.com/next';

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t.id], true);
    expect(r.saved).toBe(0);
    expect(r.skip[0].reason).toBe('unstableUrl');
    expect(r.closeResults).toBeUndefined();
    expect(env.sim.tabs.has(t.id)).toBe(true);
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(0);

    const c = await env.core.closeTabs([{ tabId: t.id, url: urls.repo }]);
    expect(c[0].outcome).toBe('skipped');
    expect(env.sim.tabs.has(t.id)).toBe(true);
  });

  it('已收藏的标签可随「保存并关闭」归档:不新增条目,核对后关闭(R05)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t = env.sim.addTab(env.windowId, 'https://GITHUB.com:443/example/repo', { title: '仓库首页' });
    await env.core.addFavoriteLink(project.id, { url: urls.repo, title: '仓库收藏' });
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(1);

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t.id], true);
    expect(r.saved).toBe(0);
    expect(r.skip[0].reason).toBe('alreadySaved');
    expect(r.closeResults).toHaveLength(1);
    expect(r.closeResults![0].outcome).toBe('closed');
    expect(env.sim.tabs.has(t.id)).toBe(false);
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(1);
  });

  it('同批多个同 URL 标签「保存并关闭」:只存一条,标签都关闭(R05)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t1 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 1', active: false });
    const t2 = env.sim.addTab(env.windowId, urls.repo, { title: '仓库 2' });

    const r = await env.core.saveTabs({ kind: 'project', projectId: project.id }, [t1.id, t2.id], true);
    expect(r.saved).toBe(1);
    expect(r.closeResults).toHaveLength(2);
    expect(r.closeResults!.every((c) => c.outcome === 'closed')).toBe(true);
    expect(env.sim.tabs.has(t1.id)).toBe(false);
    expect(env.sim.tabs.has(t2.id)).toBe(false);
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(1);
  });

  it('落盘后登记待办前中断:唤醒晋升待办,可重试关闭(R10)', async () => {
    const env = makeEnv();
    const project = await env.core.createProject('浏览器插件');
    const t = env.sim.addTab(env.windowId, urls.repo, { title: '仓库首页' });

    // 注入:本地落盘成功后的第一次会话写入失败(关闭待办登记处)
    let localDone = false;
    env.sim.setFailureHook((op) => {
      if (op === 'localSet') {
        localDone = true;
        return null;
      }
      if (op === 'sessionSet' && localDone) return '注入:会话写入失败';
      return null;
    });
    const err = await expectThrows(env.core.saveTabs({ kind: 'project', projectId: project.id }, [t.id], true));
    expect(err).toContain('注入');
    env.sim.setFailureHook(null);

    // 收藏已写入、标签仍打开、正式待办为 0(操作意图遗留)
    expect((await storeOf(env.sim)).favorites[project.id]).toHaveLength(1);
    expect(env.sim.tabs.has(t.id)).toBe(true);
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);
    expect((await sessionOf(env.sim)).intents).toHaveLength(1);

    // 同会话唤醒:意图晋升为待办,用户可重试
    await env.core.recoverPending();
    const pending = (await sessionOf(env.sim)).pendingOps;
    expect(pending.map((p) => p.kind)).toEqual(['saveAndClose']);
    expect((await sessionOf(env.sim)).intents).toHaveLength(0);

    await env.core.retryPending(pending[0].id);
    expect(env.sim.tabs.has(t.id)).toBe(false);
    expect((await sessionOf(env.sim)).pendingOps).toHaveLength(0);
  });
});
