// T08:项目与收藏管理;T28:构建产物权限检查。

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { StoreData } from '../../src/shared/types';
import { makeEnv, storeOf, sessionOf, urls } from './helpers';

describe('项目管理', () => {
  it('新建、改名、删除(T08)', async () => {
    const env = makeEnv();
    const p = await env.core.createProject('  浏览器插件  ');
    expect(p.name).toBe('浏览器插件');

    await env.core.renameProject(p.id, '资料调研');
    let store = await storeOf(env.sim);
    expect(store.projects[0].name).toBe('资料调研');

    await env.core.addFavoriteLink(p.id, { url: urls.repo, title: '仓库首页' });
    await env.core.addFavoriteLink(p.id, { url: urls.docs, title: '接口文档' });
    store = await storeOf(env.sim);
    await env.core.reorderFavoriteLinks(p.id, store.favorites[p.id].map((l) => l.id).reverse());
    store = await storeOf(env.sim);
    expect(store.favorites[p.id].map((l) => l.url)).toEqual([urls.docs, urls.repo]);

    await env.core.openWorkspace(p.id, env.windowId, false);
    const tabs = Object.values((await env.core.getSnapshot()).projects[0].activeTabs);
    expect(tabs).toHaveLength(2);
    await env.core.deleteProject(p.id);
    store = await storeOf(env.sim);
    expect(store.projects).toHaveLength(0);
    expect(store.favorites[p.id]).toBeUndefined();
    expect((await sessionOf(env.sim)).workspaceRuns).toEqual({});
    expect(tabs.every((tab) => env.sim.tabs.has(tab.id))).toBe(true);
  });

  it('旧 Read Later 记录保留，旧保存并关闭待办无法再执行', async () => {
    const { core, sim, windowId } = makeEnv();
    const items = [{ id: 'old-link', url: urls.repo, title: 'An archived tab', savedAt: 1 }];
    await sim.localSet('store', { schemaVersion: 1, readLater: items });
    const tab = sim.addTab(windowId, urls.repo);
    const pending = { id: 'old-close', kind: 'saveAndClose', targets: [{ tabId: tab.id, url: urls.repo }] };
    await sim.sessionSet('session', { pendingOps: [pending], intents: [pending] });

    await core.recoverPending();
    const snapshot = await core.getSnapshot();
    expect(snapshot).not.toHaveProperty('readLater');
    expect(snapshot.pendingOps).toEqual([]);
    await expect(core.retryPending(pending.id)).rejects.toThrow('already complete');
    await core.createProject('Research');
    expect((await storeOf(sim)).readLater).toEqual(items);
    expect(sim.tabs.has(tab.id)).toBe(true);
  });

  it('为旧 Workspace 分配颜色，改名、排序和删除保留其余 Workspace 的颜色', async () => {
    const { core, sim } = makeEnv();
    const legacy = { id: 'legacy', name: 'Legacy', pinned: false, createdAt: 1, lastUsedAt: 1 };
    const existing = { ...legacy, id: 'existing', name: 'Existing', color: 'grey' as const };
    await sim.localSet('store', { schemaVersion: 1, projects: [legacy, existing] });

    const before = (await core.getSnapshot()).projects.find((project) => project.id === legacy.id)!;
    expect(before.color).toBeDefined();
    expect(before.color).not.toBe(existing.color);
    const created = await core.createProject('New workspace');
    expect(new Set([before.color, existing.color, created.color]).size).toBe(3);
    await core.renameProject(legacy.id, 'Renamed');
    await core.moveWorkspace(legacy.id, existing.id, 'before');
    await core.deleteProject(existing.id);

    const stored = await sim.localGet<StoreData>('store');
    expect(stored?.projects.find((project) => project.id === legacy.id)).toMatchObject({
      name: 'Renamed',
      color: before.color,
    });
    expect(stored?.projects.find((project) => project.id === created.id)?.color).toBe(created.color);
  });
});

describe('构建产物(T28)', () => {
  it('manifest 只声明标签、存储和本地图标权限', () => {
    const manifest = JSON.parse(readFileSync(resolve(__dirname, '../../dist/manifest.json'), 'utf8'));
    expect(manifest.permissions.sort()).toEqual(['favicon', 'storage', 'tabGroups', 'tabs']);
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.chrome_url_overrides.newtab).toBe('newtab.html');
    expect(manifest.background.service_worker).toBe('background.js');
    // 无 host_permissions、无外部 content_scripts
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
  });

  it('构建产物中不存在外部网络请求目标', () => {
    const bg = readFileSync(resolve(__dirname, '../../dist/background.js'), 'utf8');
    expect(bg).not.toMatch(/https?:\/\/(?!developer\.chrome|github\.com\/example|example\.com|localhost)/);
    expect(bg.includes('fetch(')).toBe(false);
    expect(bg.includes('XMLHttpRequest')).toBe(false);
  });
});
