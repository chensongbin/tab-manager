// 业务规则核心:保存与关闭、去重、Workspace 及标签归属。
// 只依赖 ChromeAdapter;service worker 与单元测试分别提供真实/模拟适配层。

import type {
  CloseItemResult,
  DedupPreview,
  LinkRef,
  OpenSavedLinkResult,
  PendingOp,
  PendingOpTarget,
  Project,
  ProjectView,
  SavedLink,
  SaveTarget,
  SaveTabsResult,
  SessionData,
  SkipItem,
  Snapshot,
  StoreData,
  TabInfo,
  WorkspaceRun,
} from '../shared/types';
import {
  assignWorkspaceColors,
  loadSession,
  loadStore,
  removePendingOpAndIntent,
  saveSession,
  saveStore,
} from './store';
import type { ChromeAdapter } from './adapter';
import { buildDedupPreview, findDuplicateGroups, isDedupPageUrl, isProtectedTab, isTabNavigating, reverifyDedupTargets } from './dedup';
import { normalizeHttpUrl } from './urlUtils';

const CHROME_NEW_TAB_URL = 'chrome://newtab/';
const WORKSPACE_PLACEHOLDER = 'about:blank#tab-manager-workspace-';

export interface CoreOptions {
  /** 数据变化后通知界面刷新。 */
  broadcast?: () => void;
  now?: () => number;
}

export class TabManagerCore {
  private adapter: ChromeAdapter;
  private opts: Required<Pick<CoreOptions, 'now'>> & CoreOptions;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(adapter: ChromeAdapter, opts: CoreOptions = {}) {
    this.adapter = adapter;
    this.opts = { now: () => Date.now(), ...opts };
  }

  /** 串行执行所有读写操作,防止并发新标签页互相覆盖。 */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private now(): number {
    return this.opts.now();
  }

  private isNewTabPage(url: string): boolean {
    return url === CHROME_NEW_TAB_URL || url === this.adapter.selfOriginPrefix() + 'newtab.html';
  }

  private selfPage(url: string): boolean {
    return url === CHROME_NEW_TAB_URL || url.startsWith(this.adapter.selfOriginPrefix()) || url.startsWith(WORKSPACE_PLACEHOLDER);
  }

  /** 标签是否指向目标地址:已提交地址或本次打开命令的待导航地址(尚未加载完成)。 */
  private tabTargetsUrl(tab: TabInfo, url: string): boolean {
    return (tab.pendingUrl || tab.url) === url;
  }

  private async listNormalTabs(): Promise<TabInfo[]> {
    const [windows, tabs] = await Promise.all([this.adapter.getWindows(), this.adapter.getTabs()]);
    const okWindows = new Set(windows.filter((w) => w.type === 'normal' && !w.incognito).map((w) => w.id));
    return tabs.filter((t) => okWindows.has(t.windowId) && !t.incognito);
  }

  /** 可操作的数据入口范围:普通非无痕窗口中的非无痕标签,排除扩展自身页面。 */
  private async listWorkspaceTabs(): Promise<TabInfo[]> {
    return (await this.listNormalTabs()).filter((tab) => !this.selfPage(tab.url));
  }

  // =====================================================================
  // 快照
  // =====================================================================

  getSnapshot(pageTabId?: number): Promise<Snapshot> {
    return this.exclusive(async () => this.buildSnapshot(pageTabId));
  }

  private async buildSnapshot(pageTabId?: number): Promise<Snapshot> {
    let session = await loadSession(this.adapter);
    if (session.intents.length > 0) {
      await this.recoverPendingInner();
      session = await loadSession(this.adapter);
    }
    const store = await loadStore(this.adapter);
    const [windows, allTabs, groups] = await Promise.all([
      this.adapter.getWindows(),
      this.adapter.getTabs(),
      this.adapter.getGroups(),
    ]);
    const normalWindows = windows.filter((w) => w.type === 'normal' && !w.incognito);
    const normalWindowIds = new Set(normalWindows.map((w) => w.id));

    const normalGroups = groups.filter((g) => normalWindowIds.has(g.windowId));
    const normalTabs = allTabs.filter((t) => normalWindowIds.has(t.windowId) && !t.incognito);
    const tabs = normalTabs.filter((tab) => !this.selfPage(tab.url));
    if (this.pruneWorkspaceRuns(session, store, normalTabs)) await saveSession(this.adapter, session);
    const newTabs = normalTabs.filter((tab) => this.isNewTabPage(tab.url) && !isTabNavigating(tab));
    const newTabContext = { workspaceTabIds: workspaceTabIds(session), keepTabId: pageTabId };
    const extraNewTabs = newTabs.some((tab) => tab.id === pageTabId)
      ? newTabs.filter((tab) => !isProtectedTab(tab, newTabContext))
      : [];

    const byId = new Map(normalTabs.filter((tab) => !this.selfPage(tab.pendingUrl || tab.url)).map((tab) => [tab.id, tab]));
    const projects: ProjectView[] = orderedWorkspaces(store).map((project) => {
      const run = session.workspaceRuns[project.id];
      return {
        ...project,
        favorites: store.favorites[project.id] ?? [],
        activeTabs: Object.fromEntries(Object.entries(run?.tabIds ?? {}).flatMap(([id, tabId]) => {
          const tab = byId.get(tabId);
          return tab ? [[id, tab]] : [];
        })),
        opening: !!run?.remaining,
      };
    });

    const currentWindowId = await this.adapter.getCurrentWindowId();
    const duplicateGroups = findDuplicateGroups(tabs, { workspaceTabIds: workspaceTabIds(session) });

    return {
      windows: normalWindows,
      tabs,
      duplicates: {
        copyCountByTabId: Object.fromEntries(duplicateGroups.flatMap(({ keep, closeCandidates }) => {
          const copies = [...keep, ...closeCandidates];
          return copies.map((tab) => [tab.id, copies.length]);
        })),
        closeTargets: duplicateGroups.flatMap(({ closeCandidates }) => closeCandidates.map((t) => ({ tabId: t.id, url: t.url }))),
      },
      newTabDuplicates: {
        totalOpen: newTabs.length,
        closeTargets: extraNewTabs.map((tab) => ({ tabId: tab.id, url: tab.url })),
      },
      groups: normalGroups,
      projects,
      pendingOps: session.pendingOps,
      currentWindowId: normalWindowIds.has(currentWindowId) ? currentWindowId : (normalWindows[0]?.id ?? -1),
    };
  }

  // =====================================================================
  // 保存与关闭
  // =====================================================================

  saveTabs(target: SaveTarget, tabIds: number[], close: boolean, expectedUrls?: Record<number, string>): Promise<SaveTabsResult> {
    return this.exclusive(() => this.saveTabsInner(target, tabIds, close, expectedUrls));
  }

  private async saveTabsInner(target: SaveTarget, tabIds: number[], close: boolean, expectedUrls?: Record<number, string>): Promise<SaveTabsResult> {
    const store = await loadStore(this.adapter);
    const [liveTabs, windows] = await Promise.all([this.adapter.getTabs(), this.adapter.getWindows()]);
    const normalWindowIds = new Set(windows.filter((w) => w.type === 'normal' && !w.incognito).map((w) => w.id));
    const byId = new Map(liveTabs.map((t) => [t.id, t]));

    const project = this.assertProject(store, target.projectId);
    const existingList = store.favorites[project.id] ?? [];
    const savedUrls = new Set(existingList.map((link) => normalizeHttpUrl(link.url)));

    const skip: SkipItem[] = [];
    const toSave: SavedLink[] = [];
    const closeList: { tabId: number; url: string }[] = [];

    for (const tabId of new Set(tabIds)) {
      const tab = byId.get(tabId);
      if (!tab) {
        skip.push({ tabId, title: '(Tab not found)', url: '', reason: 'unstableUrl' });
        continue;
      }
      if (tab.incognito) {
        skip.push({ tabId, title: '', url: '', reason: 'incognito' });
        continue;
      }
      if (!normalWindowIds.has(tab.windowId)) {
        skip.push({ tabId, title: '', url: '', reason: 'notSaveable' });
        continue;
      }
      if (this.selfPage(tab.url)) {
        skip.push({ tabId, title: tab.title, url: tab.url, reason: 'selfPage' });
        continue;
      }
      if (isTabNavigating(tab)) {
        // 已提交地址还是旧页、待导航地址已变化:地址未就绪,保存与关闭都跳过。
        skip.push({ tabId, title: tab.title, url: tab.pendingUrl || tab.url, reason: 'unstableUrl' });
        continue;
      }
      if (expectedUrls && expectedUrls[tabId] !== tab.url) {
        skip.push({ tabId, title: tab.title, url: tab.url, reason: 'changedUrl' });
        continue;
      }
      const url = normalizeHttpUrl(tab.url);
      if (!url) {
        skip.push({
          tabId,
          title: tab.title,
          url: tab.url || tab.pendingUrl || '',
          reason: tab.url ? 'notSaveable' : 'unstableUrl',
        });
        continue;
      }
      if (savedUrls.has(url)) {
        // 已在目标列表视为已保存:不再新增条目,但允许随「保存并关闭」归档。
        skip.push({ tabId, title: tab.title, url: tab.url, reason: 'alreadySaved' });
        if (close) closeList.push({ tabId, url: tab.url });
        continue;
      }
      savedUrls.add(url);
      toSave.push({ id: this.adapter.newId(), url, title: tab.title, savedAt: this.now() });
      closeList.push({ tabId, url: tab.url });
    }

    let intent: PendingOp | undefined;
    const session = close && closeList.length > 0 ? await loadSession(this.adapter) : undefined;
    if (session) {
      // 关闭前先登记操作意图:落盘与会话登记之间中断时,唤醒可定位未完成操作。
      intent = {
        id: this.adapter.newId(),
        kind: 'saveAndClose',
        projectId: project.id,
        targets: closeList.map((c) => ({ tabId: c.tabId, url: c.url })),
        closedTabIds: [],
        label: 'Save and close',
        createdAt: this.now(),
      };
      session.intents.push(intent);
      await saveSession(this.adapter, session);
    }

    if (toSave.length > 0) {
      store.favorites[project.id] = [...existingList, ...toSave];
      try {
        await saveStore(this.adapter, store);
      } catch (err) {
        // 落盘失败:本次不关闭任何页面,撤销未生效的操作意图。
        if (session && intent) {
          removePendingOpAndIntent(session, intent.id);
          await saveSession(this.adapter, session).catch(() => undefined);
        }
        throw err;
      }
    }

    let closeResults: CloseItemResult[] | undefined;
    if (session && intent) {
      await this.confirmCloseIntent(session, intent);
      closeResults = await this.executePendingClose(session, intent, store);
    } else if (toSave.length > 0) {
      this.broadcast();
    }

    return {
      saved: toSave.length,
      skip,
      closeResults,
      targetLabel: project.name,
    };
  }

  private async confirmCloseIntent(session: SessionData, op: PendingOp): Promise<void> {
    session.intents = session.intents.filter((intent) => intent.id !== op.id);
    session.pendingOps.push(op);
    try {
      await saveSession(this.adapter, session);
    } catch (err) {
      await this.recoverPendingInner().catch(() => undefined);
      throw err;
    }
  }

  /** 批量/单个关闭:以预览时的已提交地址核对,换址、导航中或已关闭的跳过。 */
  closeTabs(targets: { tabId: number; url: string }[]): Promise<CloseItemResult[]> {
    return this.exclusive(async () => {
      const live = await this.listWorkspaceTabs();
      const byId = new Map(live.map((t) => [t.id, t]));
      const closable: { tabId: number; url: string }[] = [];
      const skipped: CloseItemResult[] = [];
      for (const t of targets) {
        const cur = byId.get(t.tabId);
        if (cur?.url && cur.url === t.url && !isTabNavigating(cur)) closable.push(t);
        else skipped.push({
          ...t,
          outcome: 'skipped',
          reason: cur && isTabNavigating(cur) ? 'The tab is navigating.' : 'The tab address changed or the tab closed.',
        });
      }
      return [...skipped, ...(await this.closeAndCheck(closable))];
    });
  }

  private async closeAndCheck(targets: { tabId: number; url: string }[]): Promise<CloseItemResult[]> {
    if (targets.length === 0) return [];
    let error: string | undefined;
    try {
      await this.adapter.removeTabs([...new Set(targets.map((t) => t.tabId))]);
    } catch (err) {
      error = describeError(err);
    }
    const openIds = new Set((await this.adapter.getTabs()).map((t) => t.id));
    return targets.map((t) => openIds.has(t.tabId)
      ? { ...t, outcome: 'failed', reason: error ?? 'Could not close the tab.' }
      : { ...t, outcome: 'closed' });
  }

  async focusTab(tabId: number): Promise<void> {
    const tabs = await this.listWorkspaceTabs();
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error('The tab is no longer open.');
    await this.adapter.focusTab(tabId);
  }

  // =====================================================================
  // 去重
  // =====================================================================

  dedupPreview(): Promise<DedupPreview> {
    return this.exclusive(async () => {
      const [session, tabs] = await Promise.all([loadSession(this.adapter), this.listWorkspaceTabs()]);
      return buildDedupPreview(tabs, { workspaceTabIds: workspaceTabIds(session) });
    });
  }

  dedupExecute(targets: { tabId: number; url: string }[], newTabKeeperId?: number) {
    return this.exclusive(async () => {
      const closingNewTabs = newTabKeeperId !== undefined;
      const [tabs, session] = await Promise.all([this.listNormalTabs(), loadSession(this.adapter)]);
      const candidates = closingNewTabs
        ? tabs.filter((tab) => this.isNewTabPage(tab.url))
        : tabs.filter((tab) => isDedupPageUrl(tab.url));
      if (closingNewTabs && !candidates.some((tab) => tab.id === newTabKeeperId && !isTabNavigating(tab))) {
        throw new Error('Open Tab Manager in a new tab to close extra New Tab pages.');
      }
      const { closable, skipped } = reverifyDedupTargets(
        targets, candidates, { workspaceTabIds: workspaceTabIds(session), keepTabId: newTabKeeperId },
        closingNewTabs ? () => CHROME_NEW_TAB_URL : undefined,
      );
      const targetUrls = new Map(targets.map((target) => [target.tabId, target.url]));

      const results: CloseItemResult[] = [];
      for (const s of skipped) {
        results.push({ tabId: s.tabId, url: targetUrls.get(s.tabId) ?? '', outcome: 'skipped', reason: s.reason });
      }
      results.push(...await this.closeAndCheck(closable.map((t) => ({ tabId: t.id, url: t.url }))));
      return { results };
    });
  }

  // =====================================================================
  // 项目与收藏
  // =====================================================================

  createProject(name: string): Promise<Project> {
    return this.exclusive(async () => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error('Enter a workspace name.');
      const store = await loadStore(this.adapter);
      const project: Project = {
        id: this.adapter.newId(),
        name: trimmed,
        pinned: false,
        createdAt: this.now(),
        lastUsedAt: this.now(),
      };
      store.projects.push(project);
      assignWorkspaceColors(store.projects);
      store.workspaceOrder?.unshift(project.id);
      store.favorites[project.id] = [];
      await saveStore(this.adapter, store);
      this.broadcast();
      return project;
    });
  }

  renameProject(projectId: string, name: string): Promise<void> {
    return this.exclusive(async () => {
      const store = await loadStore(this.adapter);
      const p = this.assertProject(store, projectId);
      const trimmed = name.trim();
      if (!trimmed) throw new Error('Enter a workspace name.');
      p.name = trimmed;
      await saveStore(this.adapter, store);
      this.broadcast();
    });
  }

  deleteProject(projectId: string): Promise<void> {
    return this.exclusive(async () => {
      const session = await loadSession(this.adapter);
      const store = await loadStore(this.adapter);
      this.assertProject(store, projectId);
      const links = store.favorites[projectId];
      store.projects = store.projects.filter((p) => p.id !== projectId);
      if (store.workspaceOrder) store.workspaceOrder = store.workspaceOrder.filter((id) => id !== projectId);
      delete store.favorites[projectId];
      delete store.browse[projectId];
      await saveStore(this.adapter, store);
      const run = session.workspaceRuns[projectId];
      delete session.workspaceRuns[projectId];
      session.pendingOps = session.pendingOps.filter((op) => op.projectId !== projectId);
      session.intents = session.intents.filter((op) => op.projectId !== projectId);
      await saveSession(this.adapter, session);
      this.broadcast();
      if (run) await this.clearWorkspacePlaceholders(run, links);
    });
  }

  addFavoriteLink(projectId: string, link: { url: string; title: string }): Promise<SavedLink> {
    return this.exclusive(async () => {
      const store = await loadStore(this.adapter);
      const project = this.assertProject(store, projectId);
      const url = normalizeHttpUrl(link.url);
      if (!url) throw new Error('Enter a valid HTTP(S) address.');
      const item: SavedLink = { id: this.adapter.newId(), url, title: link.title || url, savedAt: this.now() };
      const existing = store.favorites[projectId]?.find((entry) => normalizeHttpUrl(entry.url) === url);
      if (existing) return existing;
      store.favorites[project.id] = [...(store.favorites[project.id] ?? []), item];
      await saveStore(this.adapter, store);
      this.broadcast();
      return item;
    });
  }

  removeFavoriteLink(projectId: string, linkId: string): Promise<void> {
    return this.exclusive(async () => {
      const store = await loadStore(this.adapter);
      this.assertProject(store, projectId);
      store.favorites[projectId] = store.favorites[projectId].filter((link) => link.id !== linkId);
      await saveStore(this.adapter, store);
      const session = await loadSession(this.adapter);
      if (this.pruneWorkspaceRuns(session, store, await this.listNormalTabs())) await saveSession(this.adapter, session);
      this.broadcast();
    });
  }

  reorderFavoriteLinks(projectId: string, linkIds: string[]): Promise<void> {
    return this.exclusive(async () => {
      const store = await loadStore(this.adapter);
      this.assertProject(store, projectId);
      store.favorites[projectId] = reorderById(store.favorites[projectId], linkIds);
      await saveStore(this.adapter, store);
      this.broadcast();
    });
  }

  moveWorkspace(projectId: string, targetId: string, side: 'before' | 'after'): Promise<void> {
    return this.exclusive(async () => {
      const store = await loadStore(this.adapter);
      this.assertProject(store, projectId);
      this.assertProject(store, targetId);
      if (projectId === targetId) return;
      const order = orderedWorkspaces(store).map((item) => item.id);
      const source = order.indexOf(projectId);
      order.splice(source, 1);
      const destination = order.indexOf(targetId) + (side === 'after' ? 1 : 0);
      if (source === destination) return;
      order.splice(destination, 0, projectId);
      store.workspaceOrder = order;
      await saveStore(this.adapter, store);
      this.broadcast();
    });
  }

  // =====================================================================
  // Workspace operations
  // =====================================================================

  openWorkspace(projectId: string, windowId: number, inNewWindow: boolean, homeTabId?: number): Promise<void> {
    return this.exclusive(async () => {
      try {
        const { links, run, session } = await this.getWorkspaceRun(projectId, windowId);
        if (!links.length) return;

        if (run.openedAll && !run.remaining && !inNewWindow) {
          await this.focusWorkspace(run, session, homeTabId);
          return;
        }

        if (run.openedAll && !run.remaining) {
          const destination = await this.workspaceWindow(run, session);
          for (const link of links) {
            const tabId = run.tabIds[link.id];
            const tab = (await this.adapter.getTabs()).find((item) => item.id === tabId);
            if (tab && tab.windowId !== destination) await this.adapter.moveTabs([tab.id], { windowId: destination, index: -1 });
          }
        } else {
          // Persist the unfinished entries before opening anything. A retry can adopt an
          // opening page created immediately before the worker was interrupted.
          if (!run.remaining) {
            run.remaining = links.map((link) => link.id);
            run.windowId = windowId;
            run.dedicated = false;
          }
          this.rememberHome(session, run.windowId, homeTabId);
          await saveSession(this.adapter, session);
          if (!run.dedicated && !(await this.adapter.getWindows()).some((window) => window.id === run.windowId)) {
            run.windowId = windowId;
          }
          const destination = inNewWindow || run.dedicated
            ? await this.workspaceWindow(run, session)
            : run.windowId;
          for (const link of links.filter((item) => run.remaining?.includes(item.id))) {
            await this.openWorkspaceEntry(run, session, links, link, destination);
            run.remaining = run.remaining!.filter((id) => id !== link.id);
            await saveSession(this.adapter, session);
          }
          delete run.remaining;
          run.openedAll = true;
        }
        await this.clearWorkspacePlaceholders(run, []);
        await this.focusWorkspace(run, session, homeTabId);
      } finally {
        this.broadcast();
      }
    });
  }

  closeWorkspace(projectId: string): Promise<CloseItemResult[]> {
    return this.exclusive(async () => {
      const [session, store, tabs] = await Promise.all([
        loadSession(this.adapter), loadStore(this.adapter), this.listNormalTabs(),
      ]);
      this.assertProject(store, projectId);
      this.pruneWorkspaceRuns(session, store, tabs);
      const run = session.workspaceRuns[projectId];
      if (!run) return [];
      const owned = new Set(Object.values(run.tabIds));
      const targets = tabs.filter((tab) => owned.has(tab.id) && !this.isNewTabPage(tab.pendingUrl || tab.url));
      const results = await this.closeAndCheck(targets.map((tab) => ({ tabId: tab.id, url: tab.url })));
      await this.clearWorkspacePlaceholders(run, store.favorites[projectId]);
      const failedIds = new Set(results.filter((item) => item.outcome === 'failed').map((item) => item.tabId));
      run.tabIds = Object.fromEntries(Object.entries(run.tabIds).filter(([, id]) => failedIds.has(id)));
      delete run.remaining;
      if (!Object.keys(run.tabIds).length) delete session.workspaceRuns[projectId];
      await saveSession(this.adapter, session);
      this.broadcast();
      return results;
    });
  }

  openSavedLink(ref: LinkRef, windowId: number, homeTabId?: number): Promise<OpenSavedLinkResult> {
    return this.exclusive(async () => {
      try {
        const { links, run, session } = await this.getWorkspaceRun(ref.projectId, windowId);
        const link = links.find((item) => item.id === ref.linkId);
        if (!link) throw new Error('This saved link is no longer available.');
        const windowExists = (await this.adapter.getWindows()).some((window) => window.id === run.windowId);
        if (!windowExists) {
          run.windowId = windowId;
          run.dedicated = false;
        }
        const result = await this.openWorkspaceEntry(run, session, links, link, run.windowId, false);
        await this.focusWorkspace(run, session, homeTabId, result.tabId);
        return result;
      } finally {
        this.broadcast();
      }
    });
  }

  focusHome(fromWindowId?: number): Promise<number | undefined> {
    return this.exclusive(async () => {
      const [session, tabs, windows] = await Promise.all([
        loadSession(this.adapter), this.listNormalTabs(), this.adapter.getWindows(),
      ]);
      const homes = tabs.filter((tab) => this.isNewTabPage(tab.pendingUrl || tab.url));
      const source = fromWindowId ?? await this.adapter.getCurrentWindowId();
      const remembered = homes.find((tab) => tab.id === session.homeTabs[source]);
      const standalone = new Set(Object.values(session.workspaceRuns).filter((run) => run.dedicated).map((run) => run.windowId));
      const otherHome = homes.find((tab) => tab.windowId !== source && !standalone.has(tab.windowId));
      const home = remembered ?? otherHome ?? homes[0];
      if (home) {
        await this.adapter.focusTab(home.id);
        return home.id;
      }
      const normals = windows.filter((window) => window.type === 'normal' && !window.incognito);
      const host = normals.find((window) => window.id === source && !standalone.has(window.id)) ??
        normals.find((window) => !standalone.has(window.id)) ?? normals[0];
      const url = this.adapter.selfOriginPrefix() + 'newtab.html';
      if (host) {
        const { tabId } = await this.adapter.createTab({ windowId: host.id, url });
        await this.adapter.focusTab(tabId);
        return tabId;
      }
      const windowId = await this.adapter.createWindow(url);
      await this.adapter.focusWindow(windowId);
      return (await this.listNormalTabs()).find((tab) =>
        tab.windowId === windowId && this.isNewTabPage(tab.pendingUrl || tab.url),
      )?.id;
    });
  }

  private async assertNormalWindow(windowId: number) {
    const valid = (await this.adapter.getWindows()).some((window) =>
      window.id === windowId && window.type === 'normal' && !window.incognito);
    if (!valid) throw new Error('Open a regular Chrome window to continue.');
  }

  private async getWorkspaceRun(projectId: string, windowId: number) {
    await this.assertNormalWindow(windowId);
    const [store, session, tabs] = await Promise.all([
      loadStore(this.adapter), loadSession(this.adapter), this.listNormalTabs(),
    ]);
    this.assertProject(store, projectId);
    if (this.pruneWorkspaceRuns(session, store, tabs)) await saveSession(this.adapter, session);
    const run = session.workspaceRuns[projectId] ??= {
      id: this.adapter.newId(), windowId, dedicated: false, openedAll: false, tabIds: {},
    };
    return { links: store.favorites[projectId], session, run };
  }

  private async workspaceWindow(run: WorkspaceRun, session: SessionData): Promise<number> {
    if (run.dedicated && (await this.adapter.getWindows()).some((window) => window.id === run.windowId)) {
      return run.windowId;
    }
    const url = this.workspaceMarker(run, 'window');
    const placeholder = (await this.listNormalTabs()).find((tab) => this.tabTargetsUrl(tab, url));
    await saveSession(this.adapter, session);
    run.windowId = placeholder?.windowId ?? await this.adapter.createWindow(url);
    run.dedicated = true;
    await saveSession(this.adapter, session);
    return run.windowId;
  }

  private async openWorkspaceEntry(
    run: WorkspaceRun, session: SessionData, links: SavedLink[], link: SavedLink, windowId: number, order = true,
  ): Promise<OpenSavedLinkResult> {
    const url = normalizeHttpUrl(link.url);
    if (!url) throw new Error('This saved address is invalid.');
    const marker = this.workspaceMarker(run, 'entry-' + link.id);
    const tabs = await this.listNormalTabs();
    const known = tabs.find((tab) => tab.id === run.tabIds[link.id]) ??
      tabs.find((tab) => this.tabTargetsUrl(tab, marker));
    const windowTabs = tabs.filter((tab) => tab.windowId === windowId);
    const precedingIds = new Set(links.slice(0, links.indexOf(link)).map((item) => run.tabIds[item.id]));
    const previous = windowTabs.filter((tab) => precedingIds.has(tab.id)).at(-1);
    const home = windowTabs.find((tab) => tab.id === session.homeTabs[windowId] && this.isNewTabPage(tab.url));
    const after = previous ?? (home?.groupId !== undefined && home.groupId >= 0
      ? windowTabs.filter((tab) => tab.groupId === home.groupId).at(-1)
      : home);
    const index = order && after ? after.index + 1 : undefined;
    if (!known) await saveSession(this.adapter, session);
    const tabId = known?.id ?? (await this.adapter.createTab({ windowId, url: marker, index })).tabId;
    run.tabIds[link.id] = tabId;
    await saveSession(this.adapter, session);

    if (known && order) {
      const adjusted = index !== undefined && known.windowId === windowId && known.index < index ? index - 1 : index;
      if (known.windowId !== windowId || (adjusted !== undefined && known.index !== adjusted)) {
        await this.adapter.moveTabs([tabId], { windowId, index: adjusted ?? -1 });
      }
    }
    const placeholder = !known || this.tabTargetsUrl(known, marker) || (!known.url && !known.pendingUrl);
    if (placeholder && !await this.adapter.updateTab(tabId, { url }, marker)) {
      throw new Error(`Could not open “${link.title || link.url}”. Try opening the workspace again.`);
    }
    return { outcome: placeholder ? 'created' : 'focused', tabId };
  }

  private workspaceMarker(run: WorkspaceRun, target: string) {
    // Use blank tab placeholders to avoid loading extension documents for every
    // workspace entry while Chrome is also restoring its own browser session.
    const prefix = target === 'window' ? this.adapter.selfOriginPrefix() + 'opening.html#' : WORKSPACE_PLACEHOLDER;
    return prefix + run.id + '-' + encodeURIComponent(target);
  }

  private async clearWorkspacePlaceholders(run: WorkspaceRun, links: SavedLink[]) {
    const urls = new Set([
      this.workspaceMarker(run, 'window'),
      ...links.map((link) => this.workspaceMarker(run, 'entry-' + link.id)),
    ]);
    const placeholders = (await this.listNormalTabs()).filter((tab) => urls.has(tab.pendingUrl || tab.url));
    await this.closeAndCheck(placeholders.map((tab) => ({ tabId: tab.id, url: tab.url })));
  }

  private rememberHome(session: SessionData, windowId: number, homeTabId?: number) {
    if (homeTabId !== undefined) session.homeTabs[windowId] = homeTabId;
  }

  private async focusWorkspace(run: WorkspaceRun, session: SessionData, homeTabId?: number, preferredId?: number) {
    const owned = new Set(Object.values(run.tabIds));
    const tabs = (await this.listNormalTabs()).filter((tab) =>
      owned.has(tab.id) && !this.isNewTabPage(tab.pendingUrl || tab.url));
    const target = tabs.find((tab) => tab.id === preferredId) ?? tabs.find((tab) => tab.windowId === run.windowId) ?? tabs[0];
    if (target) {
      this.rememberHome(session, target.windowId, homeTabId);
      await saveSession(this.adapter, session);
      await this.adapter.focusTab(target.id);
    } else {
      await saveSession(this.adapter, session);
    }
  }

  private pruneWorkspaceRuns(session: SessionData, store: StoreData, tabs: TabInfo[]): boolean {
    const liveIds = new Set(tabs.map((tab) => tab.id));
    const liveWindows = new Set(tabs.map((tab) => tab.windowId));
    const openingPages = new Map(tabs.filter((tab) => (tab.pendingUrl || tab.url).startsWith(WORKSPACE_PLACEHOLDER))
      .map((tab) => [tab.pendingUrl || tab.url, tab.id]));
    let changed = false;
    for (const [id, run] of Object.entries(session.workspaceRuns)) {
      const entries = new Set(store.favorites[id]?.map((link) => link.id));
      for (const [linkId, tabId] of Object.entries(run.tabIds)) {
        if (entries.has(linkId) && liveIds.has(tabId)) continue;
        delete run.tabIds[linkId];
        changed = true;
      }
      for (const linkId of entries) {
        if (run.tabIds[linkId] !== undefined) continue;
        const marker = openingPages.get(this.workspaceMarker(run, 'entry-' + linkId));
        if (marker === undefined) continue;
        run.tabIds[linkId] = marker;
        changed = true;
      }
      if (run.remaining) {
        const remaining = run.remaining.filter((linkId) => entries.has(linkId));
        if (remaining.length !== run.remaining.length) {
          run.remaining = remaining;
          changed = true;
        }
      }
      if (!Object.keys(run.tabIds).length && !run.remaining?.length) {
        delete session.workspaceRuns[id];
        changed = true;
      }
    }
    for (const [windowId, homeId] of Object.entries(session.homeTabs)) {
      if (liveIds.has(homeId) && liveWindows.has(Number(windowId))) continue;
      delete session.homeTabs[Number(windowId)];
      changed = true;
    }
    return changed;
  }

  // =====================================================================
  // 待办恢复(worker 中断)
  // =====================================================================

  /** worker 启动/唤醒后调用:核对未完成命令的实际状态,能完成则完成。 */
  recoverPending(): Promise<void> {
    return this.exclusive(() => this.recoverPendingInner());
  }

  private async recoverPendingInner(): Promise<void> {
    const session = await loadSession(this.adapter);
    const store = await loadStore(this.adapter);
    const projectIds = new Set(store.projects.map((p) => p.id));
    const dirty = session.intents.length > 0 || session.pendingOps.length > 0;
    for (const intent of session.intents) {
      if (session.pendingOps.some((op) => op.id === intent.id)) continue;
      if (intent.kind === 'saveAndClose') {
        const saved = this.savedUrlsForClose(store, intent);
        intent.targets = intent.targets.filter((target) => saved.has(normalizeHttpUrl(target.url) ?? target.url));
        if (intent.targets.length > 0) session.pendingOps.push(intent);
      }
    }
    session.intents = [];

    const liveById = new Map((await this.listWorkspaceTabs()).map((t) => [t.id, t]));
    for (const op of [...session.pendingOps]) {
      if (!projectIds.has(op.projectId)) {
        removePendingOpAndIntent(session, op.id);
        continue;
      }
      const saved = this.savedUrlsForClose(store, op);
      op.targets = op.targets.filter((target) => {
        const tab = liveById.get(target.tabId);
        return tab?.url === target.url && !isTabNavigating(tab) && saved.has(normalizeHttpUrl(target.url) ?? target.url);
      });
      if (!op.targets.length) removePendingOpAndIntent(session, op.id);
    }
    if (dirty) {
      await saveSession(this.adapter, session);
      this.broadcast();
    }
  }

  private savedUrlsForClose(store: StoreData, op: PendingOp): Set<string> {
    const links = store.favorites[op.projectId] ?? [];
    return new Set(links.map((link) => normalizeHttpUrl(link.url) ?? link.url));
  }

  retryPending(opId: string): Promise<{ kind: 'saveAndClose'; result: CloseItemResult[] }> {
    return this.exclusive(async () => {
      const session = await loadSession(this.adapter);
      const op = session.pendingOps.find((item) => item.id === opId);
      if (!op) throw new Error('This operation is already complete or unavailable.');
      return { kind: op.kind, result: await this.executePendingClose(session, op, await loadStore(this.adapter)) };
    });
  }

  private async executePendingClose(session: SessionData, op: PendingOp, store: StoreData): Promise<CloseItemResult[]> {
    const live = await this.listWorkspaceTabs();
    const liveById = new Map(live.map((t) => [t.id, t]));
    const saved = this.savedUrlsForClose(store, op);
    const closable: PendingOpTarget[] = [];
    const results: CloseItemResult[] = [];
    for (const t of op.targets) {
      const cur = liveById.get(t.tabId);
      const reason = cur && isTabNavigating(cur)
        ? 'The tab is navigating.'
        : cur?.url !== t.url ? 'The tab address changed or the tab closed.'
        : !saved.has(normalizeHttpUrl(t.url) ?? t.url) ? 'This favorite is no longer in the destination list.' : undefined;
      if (reason) results.push({ tabId: t.tabId, url: t.url, outcome: 'skipped', reason });
      else closable.push(t);
    }
    const closed = await this.closeAndCheck(closable);
    const failedIds = new Set(closed.filter((r) => r.outcome === 'failed').map((r) => r.tabId));
    op.targets = closable.filter((t) => failedIds.has(t.tabId));
    results.push(...closed);
    if (op.targets.length === 0) removePendingOpAndIntent(session, op.id);
    await saveSession(this.adapter, session);
    this.broadcast();
    return results;
  }

  discardPending(opId: string): Promise<void> {
    return this.exclusive(async () => {
      const session = await loadSession(this.adapter);
      const op = session.pendingOps.find((p) => p.id === opId);
      if (!op) return;
      removePendingOpAndIntent(session, opId);
      await saveSession(this.adapter, session);
      this.broadcast();
    });
  }

  // =====================================================================
  // Chrome changes invalidate the view, while the saved workspace list stays user-managed.
  onChromeEvent(): Promise<void> {
    return this.exclusive(async () => this.broadcast());
  }

  private assertProject(store: StoreData, projectId: string): Project {
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) throw new Error('This workspace is no longer available.');
    return p;
  }

  private broadcast(): void {
    this.opts.broadcast?.();
  }
}

function workspaceTabIds(session: SessionData): Set<number> {
  return new Set(Object.values(session.workspaceRuns).flatMap((run) => Object.values(run.tabIds)));
}

function orderedWorkspaces(store: StoreData): Project[] {
  return reorderById([...store.projects].sort((a, b) => b.createdAt - a.createdAt), store.workspaceOrder ?? []);
}

function reorderById<T extends { id: string }>(list: T[], linkIds: string[]): T[] {
  const byId = new Map(list.map((l) => [l.id, l]));
  const out: T[] = [];
  for (const id of linkIds) {
    const item = byId.get(id);
    if (item) {
      out.push(item);
      byId.delete(id);
    }
  }
  out.push(...list.filter((l) => byId.has(l.id)));
  return out;
}

export function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
