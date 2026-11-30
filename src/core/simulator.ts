// 内存版 Chrome:实现 ChromeAdapter,供单元测试驱动业务规则并注入故障。

import type {
  GroupInfo,
  TabInfo,
  WindowInfo,
} from '../shared/types';
import type {
  ChromeAdapter,
  CreateTabProps,
  FailureHook,
  GroupEventDetail,
  MoveInfo,
  TabEventDetail,
  UpdateTabProps,
} from './adapter';

interface SimTab extends TabInfo {
  incognito: boolean;
}

interface SimWindow extends WindowInfo {
  incognito: boolean;
}

type Listener<T> = (detail: T) => void;

export class SimChrome implements ChromeAdapter {
  private nextTabId = 1;
  private nextGroupId = 1000;
  windows = new Map<number, SimWindow>();
  tabs = new Map<number, SimTab>();
  groups = new Map<number, GroupInfo>();
  localStore = new Map<string, unknown>();
  sessionStore = new Map<string, unknown>();
  private failureHook: FailureHook | null = null;
  private idCounter = 0;

  private listeners = {
    onTabCreated: new Set<Listener<TabEventDetail>>(),
    onTabUpdated: new Set<Listener<TabEventDetail>>(),
    onTabRemoved: new Set<Listener<TabEventDetail>>(),
    onTabMoved: new Set<Listener<TabEventDetail & { moveInfo: MoveInfo }>>(),
    onTabAttached: new Set<Listener<TabEventDetail>>(),
    onTabDetached: new Set<Listener<TabEventDetail>>(),
    onTabActivated: new Set<Listener<{ tabId: number; windowId: number }>>(),
    onGroupCreated: new Set<Listener<GroupEventDetail>>(),
    onGroupRemoved: new Set<Listener<GroupEventDetail>>(),
    onGroupMoved: new Set<Listener<GroupEventDetail>>(),
    onGroupUpdated: new Set<Listener<GroupEventDetail>>(),
  };

  setFailureHook(hook: FailureHook | null): void {
    this.failureHook = hook;
  }

  private checkFailure(op: string, args?: unknown): void {
    const err = this.failureHook?.(op, args);
    if (err) throw new Error(err);
  }

  // ---------------- 测试辅助 ----------------

  addWindow(type: 'normal' | 'incognito' = 'normal', focused = false): number {
    const id = this.windows.size + 1;
    this.windows.set(id, { id, type, focused, incognito: type === 'incognito' });
    return id;
  }

  addTab(windowId: number, url: string, opts: Partial<Pick<SimTab, 'title' | 'pinned' | 'audible' | 'active' | 'status' | 'groupId' | 'pendingUrl'>> = {}): SimTab {
    const windowTabs = [...this.tabs.values()].filter((t) => t.windowId === windowId);
    const tab: SimTab = {
      id: this.nextTabId++,
      windowId,
      groupId: opts.groupId ?? -1,
      url,
      pendingUrl: opts.pendingUrl,
      title: opts.title ?? url,
      active: opts.active ?? windowTabs.every((t) => !t.active),
      pinned: opts.pinned ?? false,
      audible: opts.audible ?? false,
      status: opts.status ?? 'complete',
      index: windowTabs.length,
      incognito: this.windows.get(windowId)?.type === 'incognito',
      lastAccessed: Date.now(),
    };
    if (tab.active) {
      for (const t of windowTabs) t.active = false;
    }
    this.tabs.set(tab.id, tab);
    return tab;
  }

  /** 模拟用户在 Chrome 中手动新建标签(触发事件)。 */
  userCreateTab(windowId: number, url: string, groupId?: number, title?: string): SimTab {
    const tab = this.addTab(windowId, url, { groupId, title, status: groupId ? 'complete' : 'complete' });
    this.emit('onTabCreated', { tabId: tab.id });
    if (tab.active) this.emit('onTabActivated', { tabId: tab.id, windowId });
    return tab;
  }

  /** 模拟用户导航到新地址(触发 onUpdated)。 */
  userNavigate(tabId: number, url: string, title?: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab gone');
    tab.url = url;
    delete tab.pendingUrl;
    if (title !== undefined) tab.title = title;
    this.emit('onTabUpdated', { tabId, changeInfo: { url, status: 'complete' } });
    this.emit('onTabUpdated', { tabId, changeInfo: { title: tab.title } });
  }

  /** 模拟用户直接关闭标签(触发 onRemoved;组内最后一个标签移除后组消失)。 */
  userCloseTab(tabId: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    this.tabs.delete(tabId);
    this.normalizeIndexes(tab.windowId);
    if (tab.groupId >= 0 && ![...this.tabs.values()].some((t) => t.groupId === tab.groupId)) {
      this.groups.delete(tab.groupId);
      this.emit('onGroupRemoved', { groupId: tab.groupId, windowId: tab.windowId });
    }
    this.emit('onTabRemoved', { tabId, windowId: tab.windowId, groupId: tab.groupId });
  }

  /** 模拟用户把标签移入组(触发分组移动)。 */
  userMoveIntoGroup(tabId: number, groupId: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab gone');
    tab.groupId = groupId;
    this.normalizeIndexes(tab.windowId);
    this.emit('onTabUpdated', { tabId, changeInfo: {} });
  }

  /** 模拟用户把标签移出组。 */
  userMoveOutOfGroup(tabId: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab gone');
    tab.groupId = -1;
    this.normalizeIndexes(tab.windowId);
    this.emit('onTabUpdated', { tabId, changeInfo: {} });
  }

  /** 模拟用户拖动调整窗口内标签顺序(触发 onMoved)。 */
  userMoveTab(tabId: number, toIndex: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab gone');
    const windowTabs = [...this.tabs.values()].filter((t) => t.windowId === tab.windowId).sort((a, b) => a.index - b.index);
    windowTabs.splice(windowTabs.findIndex((t) => t.id === tabId), 1);
    windowTabs.splice(toIndex, 0, tab);
    windowTabs.forEach((t, i) => (t.index = i));
    this.emit('onTabMoved', { tabId, moveInfo: { windowId: tab.windowId, fromIndex: 0, toIndex, groupId: tab.groupId } });
  }

  /** 模拟用户把整组拖到另一位置(组内相对顺序不变)。 */
  userMoveGroup(groupId: number, toIndex: number): void {
    const group = this.groups.get(groupId);
    if (!group) throw new Error('group gone');
    const members = [...this.tabs.values()].filter((t) => t.groupId === groupId).sort((a, b) => a.index - b.index);
    const others = [...this.tabs.values()].filter((t) => t.windowId === group.windowId && t.groupId !== groupId).sort((a, b) => a.index - b.index);
    const ordered = [...others.slice(0, toIndex), ...members, ...others.slice(toIndex)];
    ordered.forEach((t, i) => (t.index = i));
    this.emit('onGroupMoved', { groupId, windowId: group.windowId });
  }

  userActivateTab(tabId: number): void {
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('tab gone');
    for (const t of this.tabs.values()) {
      if (t.windowId === tab.windowId) t.active = t.id === tabId;
    }
    tab.lastAccessed = Date.now();
    this.emit('onTabActivated', { tabId, windowId: tab.windowId });
  }

  /** 模拟 Chrome 恢复原生组:以同名组重建标签。 */
  restoreNativeGroup(windowId: number, title: string, urls: { url: string; title: string }[]): number {
    const ids = urls.map((u) => this.addTab(windowId, u.url, { title: u.title }).id);
    const groupId = this.groupTabsSilently(ids);
    this.groups.get(groupId)!.title = title;
    return groupId;
  }

  /** 模拟浏览器重启:清空 session(标签与组按测试需要保留),持久数据保留。 */
  restartBrowser(keepTabs = true): void {
    this.sessionStore.clear();
    if (!keepTabs) {
      this.tabs.clear();
      this.groups.clear();
    }
  }

  snapshotGroupUrls(groupId: number): string[] {
    return [...this.tabs.values()]
      .filter((t) => t.groupId === groupId)
      .sort((a, b) => a.index - b.index)
      .map((t) => t.url);
  }

  // ---------------- ChromeAdapter 实现 ----------------

  async getWindows(): Promise<WindowInfo[]> {
    return [...this.windows.values()].map(({ id, type, focused, incognito }) => ({ id, type, focused, incognito }));
  }

  async getTabs(): Promise<TabInfo[]> {
    return [...this.tabs.values()]
      .sort((a, b) => a.windowId - b.windowId || a.index - b.index)
      .map((t) => ({ ...t }));
  }

  async getGroups(): Promise<GroupInfo[]> {
    return [...this.groups.values()].map((g) => ({ ...g }));
  }

  async getCurrentWindowId(): Promise<number> {
    const focused = [...this.windows.values()].find((w) => w.focused);
    return focused?.id ?? [...this.windows.keys()][0] ?? -1;
  }

  async createWindow(url: string): Promise<number> {
    this.checkFailure('createWindow', url);
    const id = this.addWindow();
    this.userCreateTab(id, url);
    return id;
  }

  async focusWindow(windowId: number): Promise<void> {
    this.checkFailure('focusWindow', windowId);
    for (const w of this.windows.values()) w.focused = w.id === windowId;
  }

  async focusTab(tabId: number): Promise<void> {
    this.checkFailure('focusTab', tabId);
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error('聚焦失败:标签不存在');
    for (const t of this.tabs.values()) {
      if (t.windowId === tab.windowId) t.active = t.id === tabId;
    }
    tab.lastAccessed = Date.now();
    for (const w of this.windows.values()) w.focused = w.id === tab.windowId;
    this.emit('onTabActivated', { tabId, windowId: tab.windowId });
  }

  async createTab(props: CreateTabProps): Promise<{ tabId: number; groupId: number }> {
    this.checkFailure('createTab', props);
    const windowId = props.windowId ?? [...this.windows.values()].find((w) => w.type === 'normal')!.id;
    const tab = this.addTab(windowId, props.url, { active: props.active ?? true });
    if (props.index !== undefined) {
      const index = Math.min(props.index, tab.index);
      for (const other of this.tabs.values()) {
        if (other.id !== tab.id && other.windowId === windowId && other.index >= index) other.index++;
      }
      tab.index = index;
    }
    this.normalizeIndexes(windowId);
    this.emit('onTabCreated', { tabId: tab.id });
    return { tabId: tab.id, groupId: tab.groupId };
  }

  async removeTabs(tabIds: number[]): Promise<void> {
    // 整批失败(如扩展中止)会抛出;单标签失败通过 'removeTab' 钩子模拟跳过。
    this.checkFailure('removeTabs', tabIds);
    for (const id of tabIds) {
      const perTabError = this.failureHook?.('removeTab', id);
      if (perTabError) continue;
      const tab = this.tabs.get(id);
      if (!tab) continue;
      this.tabs.delete(id);
      this.emit('onTabRemoved', { tabId: id, windowId: tab.windowId, groupId: tab.groupId });
    }
    for (const w of this.windows.keys()) this.normalizeIndexes(w);
    // 清理空组
    for (const g of [...this.groups.keys()]) {
      if (![...this.tabs.values()].some((t) => t.groupId === g)) {
        this.groups.delete(g);
        this.emit('onGroupRemoved', { groupId: g, windowId: -1 });
      }
    }
  }

  async updateTab(tabId: number, props: UpdateTabProps): Promise<TabInfo | null> {
    this.checkFailure('updateTab', { tabId, props });
    const tab = this.tabs.get(tabId);
    if (!tab) return null;
    if (props.url !== undefined) {
      tab.url = props.url;
      tab.status = 'complete';
    }
    if (props.pinned !== undefined) tab.pinned = props.pinned;
    this.emit('onTabUpdated', { tabId, changeInfo: { url: props.url, pinned: props.pinned } });
    return { ...tab };
  }

  async moveTabs(tabIds: number[], props: { windowId?: number; index: number }): Promise<void> {
    this.checkFailure('moveTabs', { tabIds, props });
    for (const id of tabIds) {
      const tab = this.tabs.get(id);
      if (!tab) continue;
      const previousWindow = tab.windowId;
      if (props.windowId !== undefined && props.windowId !== previousWindow) {
        // 跨窗口移动:detach/attach
        tab.windowId = props.windowId;
        this.emit('onTabDetached', { tabId: id });
        this.emit('onTabAttached', { tabId: id, windowId: props.windowId });
        this.normalizeIndexes(previousWindow);
      }
      const ordered = [...this.tabs.values()]
        .filter((t) => t.windowId === tab.windowId && t.id !== id)
        .sort((a, b) => a.index - b.index);
      ordered.splice(props.index < 0 ? ordered.length : props.index, 0, tab);
      ordered.forEach((t, index) => (t.index = index));
      this.emit('onTabMoved', { tabId: id, moveInfo: { windowId: tab.windowId, fromIndex: 0, toIndex: props.index, groupId: tab.groupId } });
    }
  }

  async groupTabs(tabIds: number[], props?: { groupId?: number; windowId?: number }): Promise<number> {
    this.checkFailure('groupTabs', { tabIds, props });
    const tabs = tabIds.map((id) => this.tabs.get(id)).filter((t): t is SimTab => !!t);
    if (tabs.length === 0) throw new Error('分组失败:标签不存在');
    const windowIds = new Set(tabs.map((t) => t.windowId));
    if (windowIds.size > 1) throw new Error('分组失败:标签必须属于同一窗口');
    if (props?.groupId !== undefined) {
      const group = this.groups.get(props.groupId);
      if (!group) throw new Error('分组失败:组不存在');
      for (const t of tabs) t.groupId = props.groupId;
      this.normalizeIndexes(group.windowId);
      return props.groupId;
    }
    const groupId = this.groupTabsSilently(tabIds);
    this.emit('onGroupCreated', { groupId, windowId: tabs[0].windowId });
    return groupId;
  }

  groupTabsSilently(tabIds: number[]): number {
    const tabs = tabIds.map((id) => this.tabs.get(id)).filter((t): t is SimTab => !!t);
    const windowId = tabs[0].windowId;
    const groupId = this.nextGroupId++;
    this.groups.set(groupId, { id: groupId, windowId, title: '' });
    for (const t of tabs) t.groupId = groupId;
    this.normalizeIndexes(windowId);
    return groupId;
  }

  async ungroupTabs(tabIds: number[]): Promise<void> {
    this.checkFailure('ungroupTabs', tabIds);
    for (const id of tabIds) {
      const tab = this.tabs.get(id);
      if (tab) tab.groupId = -1;
    }
    for (const w of [...this.windows.keys()]) this.normalizeIndexes(w);
    for (const g of [...this.groups.keys()]) {
      if (![...this.tabs.values()].some((t) => t.groupId === g)) {
        this.groups.delete(g);
      }
    }
  }

  async setGroupTitle(groupId: number, title: string): Promise<void> {
    this.checkFailure('setGroupTitle', { groupId, title });
    const g = this.groups.get(groupId);
    if (!g) throw new Error('设置组名失败:组不存在');
    g.title = title;
    this.emit('onGroupUpdated', { groupId, windowId: g.windowId });
  }

  async localGet<T>(key: string): Promise<T | undefined> {
    const v = this.localStore.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async localSet(key: string, value: unknown): Promise<void> {
    this.checkFailure('localSet', key);
    this.localStore.set(key, structuredClone(value));
  }

  async sessionGet<T>(key: string): Promise<T | undefined> {
    const v = this.sessionStore.get(key);
    return v === undefined ? undefined : (structuredClone(v) as T);
  }

  async sessionSet(key: string, value: unknown): Promise<void> {
    this.checkFailure('sessionSet', key);
    this.sessionStore.set(key, structuredClone(value));
  }

  async sessionRemove(key: string): Promise<void> {
    this.sessionStore.delete(key);
  }

  onTabCreated(cb: Listener<TabEventDetail>) { this.listeners.onTabCreated.add(cb); }
  onTabUpdated(cb: Listener<TabEventDetail>) { this.listeners.onTabUpdated.add(cb); }
  onTabRemoved(cb: Listener<TabEventDetail>) { this.listeners.onTabRemoved.add(cb); }
  onTabMoved(cb: Listener<TabEventDetail & { moveInfo: MoveInfo }>) { this.listeners.onTabMoved.add(cb); }
  onTabAttached(cb: Listener<TabEventDetail>) { this.listeners.onTabAttached.add(cb); }
  onTabDetached(cb: Listener<TabEventDetail>) { this.listeners.onTabDetached.add(cb); }
  onTabActivated(cb: Listener<{ tabId: number; windowId: number }>) { this.listeners.onTabActivated.add(cb); }
  onGroupCreated(cb: Listener<GroupEventDetail>) { this.listeners.onGroupCreated.add(cb); }
  onGroupRemoved(cb: Listener<GroupEventDetail>) { this.listeners.onGroupRemoved.add(cb); }
  onGroupMoved(cb: Listener<GroupEventDetail>) { this.listeners.onGroupMoved.add(cb); }
  onGroupUpdated(cb: Listener<GroupEventDetail>) { this.listeners.onGroupUpdated.add(cb); }

  selfOriginPrefix(): string {
    return 'chrome-extension://tab-manager-test/';
  }

  newId(): string {
    this.idCounter += 1;
    return `id-${this.idCounter}-${Math.random().toString(36).slice(2, 8)}`;
  }

  private emit<K extends keyof typeof this.listeners>(event: K, detail: unknown): void {
    for (const cb of this.listeners[event]) cb(detail as never);
  }

  private normalizeIndexes(windowId: number): void {
    const windowTabs = [...this.tabs.values()].filter((t) => t.windowId === windowId).sort((a, b) => a.index - b.index);
    windowTabs.forEach((t, i) => (t.index = i));
  }
}
