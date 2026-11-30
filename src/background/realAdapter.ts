// 真实 Chrome 适配层:包装 chrome.* API。

import type { CreateTabProps, GroupEventDetail, MoveInfo, TabEventDetail, UpdateTabProps } from '../core/adapter';
import type { GroupInfo, TabInfo, WindowInfo } from '../shared/types';

function faviconVersion(url: string | undefined): number | undefined {
  if (!url) return;
  let version = 0;
  for (let i = 0; i < url.length; i++) version = Math.imul(version, 31) + url.charCodeAt(i);
  return version >>> 0;
}

function toTabInfo(t: chrome.tabs.Tab): TabInfo {
  return {
    id: t.id ?? -1,
    windowId: t.windowId,
    groupId: t.groupId ?? -1,
    url: t.url ?? '',
    pendingUrl: t.pendingUrl,
    title: t.title ?? '',
    faviconVersion: faviconVersion(t.favIconUrl),
    active: t.active,
    pinned: t.pinned,
    audible: t.audible ?? false,
    status: (t.status as TabInfo['status']) ?? 'complete',
    index: t.index,
    incognito: t.incognito,
    lastAccessed: t.lastAccessed ?? 0,
  };
}

export class RealChromeAdapter {
  async getWindows(): Promise<WindowInfo[]> {
    const wins = await chrome.windows.getAll();
    return wins.map((w) => ({
      id: w.id!,
      type: (w.type as WindowInfo['type']) ?? 'normal',
      focused: !!w.focused,
      incognito: !!w.incognito,
    }));
  }

  async getTabs(): Promise<TabInfo[]> {
    const tabs = await chrome.tabs.query({});
    return tabs.map(toTabInfo).sort((a, b) => a.windowId - b.windowId || a.index - b.index);
  }

  async getGroups(): Promise<GroupInfo[]> {
    const groups = await chrome.tabGroups.query({});
    return groups.map((g) => ({ id: g.id, windowId: g.windowId, title: g.title ?? '' }));
  }

  async getCurrentWindowId(): Promise<number> {
    // service worker 没有"当前窗口",取最近聚焦的普通窗口。
    const w = await chrome.windows.getLastFocused();
    return w.id ?? -1;
  }

  async createWindow(url: string): Promise<number> {
    const created = await chrome.windows.create({ url, type: 'normal', focused: false });
    if (created?.id === undefined) throw new Error('Could not open a new Chrome window.');
    return created.id;
  }

  async focusWindow(windowId: number): Promise<void> {
    await chrome.windows.update(windowId, { focused: true });
  }

  async focusTab(tabId: number): Promise<void> {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.active) await chrome.tabs.update(tabId, { active: true });
    const window = await chrome.windows.get(tab.windowId);
    if (!window.focused) await this.focusWindow(tab.windowId);
  }

  async createTab(props: CreateTabProps): Promise<{ tabId: number; groupId: number }> {
    const tab = await chrome.tabs.create({
      windowId: props.windowId,
      url: props.url,
      index: props.index,
      active: props.active ?? false,
    });
    return { tabId: tab.id!, groupId: tab.groupId ?? -1 };
  }

  private waitForTabUrl(tabId: number, url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(updated);
        chrome.tabs.onRemoved.removeListener(removed);
        if (error) reject(error);
        else resolve();
      };
      const updated = (id: number, _: chrome.tabs.TabChangeInfo, tab: chrome.tabs.Tab) => {
        if (id === tabId && tab.url === url) finish();
      };
      const removed = (id: number) => {
        if (id === tabId) finish(new Error('The opening tab was closed.'));
      };
      const timer = setTimeout(() => finish(new Error('Could not prepare the opening tab. Try again.')), 3000);
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.onRemoved.addListener(removed);
      void chrome.tabs.get(tabId).then((tab) => {
        if (tab.url === url) finish();
      }, (error: Error) => finish(error));
    });
  }

  async removeTabs(tabIds: number[]): Promise<void> {
    await chrome.tabs.remove(tabIds);
  }

  async updateTab(tabId: number, props: UpdateTabProps, afterUrl?: string): Promise<TabInfo | null> {
    try {
      // Wait for the placeholder's initial navigation before replacing its URL.
      if (afterUrl) await this.waitForTabUrl(tabId, afterUrl);
      const tab = await chrome.tabs.update(tabId, props);
      return tab ? toTabInfo(tab) : null;
    } catch {
      return null;
    }
  }

  async moveTabs(tabIds: number[], props: { windowId?: number; index: number }): Promise<void> {
    await chrome.tabs.move(tabIds, { windowId: props.windowId, index: props.index });
  }

  async localGet<T>(key: string): Promise<T | undefined> {
    const result = await chrome.storage.local.get(key);
    return result[key] as T | undefined;
  }

  async localSet(key: string, value: unknown): Promise<void> {
    await chrome.storage.local.set({ [key]: value });
  }

  async sessionGet<T>(key: string): Promise<T | undefined> {
    const result = await chrome.storage.session.get(key);
    return result[key] as T | undefined;
  }

  async sessionSet(key: string, value: unknown): Promise<void> {
    await chrome.storage.session.set({ [key]: value });
  }

  async sessionRemove(key: string): Promise<void> {
    await chrome.storage.session.remove(key);
  }

  onTabCreated(cb: (detail: TabEventDetail) => void): void {
    chrome.tabs.onCreated.addListener((tab) => cb({ tabId: tab.id!, windowId: tab.windowId, groupId: tab.groupId ?? -1 }));
  }
  onTabUpdated(cb: (detail: TabEventDetail) => void): void {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) =>
      cb({ tabId, windowId: tab.windowId, groupId: tab.groupId ?? -1, changeInfo: { url: changeInfo.url, title: changeInfo.title, status: changeInfo.status, pinned: changeInfo.pinned, audible: changeInfo.audible } }),
    );
  }
  onTabRemoved(cb: (detail: TabEventDetail) => void): void {
    chrome.tabs.onRemoved.addListener((tabId, info) => cb({ tabId, windowId: info.windowId }));
  }
  onTabMoved(cb: (detail: TabEventDetail & { moveInfo: MoveInfo }) => void): void {
    chrome.tabs.onMoved.addListener((tabId, info) =>
      cb({ tabId, moveInfo: { windowId: info.windowId, fromIndex: info.fromIndex, toIndex: info.toIndex, groupId: -1 } }),
    );
  }
  onTabAttached(cb: (detail: TabEventDetail) => void): void {
    chrome.tabs.onAttached.addListener((tabId, info) => cb({ tabId, windowId: info.newWindowId }));
  }
  onTabDetached(cb: (detail: TabEventDetail) => void): void {
    chrome.tabs.onDetached.addListener((tabId, info) => cb({ tabId, windowId: info.oldWindowId }));
  }
  onTabActivated(cb: (detail: { tabId: number; windowId: number }) => void): void {
    chrome.tabs.onActivated.addListener((info) => cb({ tabId: info.tabId, windowId: info.windowId }));
  }
  onGroupCreated(cb: (detail: GroupEventDetail) => void): void {
    chrome.tabGroups.onCreated.addListener((group) => cb({ groupId: group.id, windowId: group.windowId }));
  }
  onGroupRemoved(cb: (detail: GroupEventDetail) => void): void {
    chrome.tabGroups.onRemoved.addListener((group) => cb({ groupId: group.id, windowId: group.windowId }));
  }
  onGroupMoved(cb: (detail: GroupEventDetail) => void): void {
    chrome.tabGroups.onMoved.addListener((group) => cb({ groupId: group.id, windowId: group.windowId }));
  }
  onGroupUpdated(cb: (detail: GroupEventDetail) => void): void {
    chrome.tabGroups.onUpdated.addListener((group) => cb({ groupId: group.id, windowId: group.windowId }));
  }

  selfOriginPrefix(): string {
    return `chrome-extension://${chrome.runtime.id}/`;
  }

  newId(): string {
    return crypto.randomUUID();
  }
}
