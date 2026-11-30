// Chrome API 适配层接口。业务规则只依赖本接口;真实实现包装 chrome.*,
// 测试实现(模拟器)提供可注入失败的内存浏览器。

import type { GroupInfo, TabInfo, WindowInfo } from '../shared/types';

export interface CreateTabProps {
  windowId?: number;
  url: string;
  /** 插入位置(窗口内 index)。 */
  index?: number;
  active?: boolean;
}

export interface UpdateTabProps {
  url?: string;
  active?: boolean;
  pinned?: boolean;
}

export interface TabEventDetail {
  tabId: number;
  windowId?: number;
  groupId?: number;
  changeInfo?: { url?: string; title?: string; status?: string; pinned?: boolean; audible?: boolean };
}

export interface GroupEventDetail {
  groupId: number;
  windowId: number;
}

export interface MoveInfo {
  windowId: number;
  fromIndex: number;
  toIndex: number;
  groupId: number;
}

export interface ChromeAdapter {
  // ---- 查询 ----
  getWindows(): Promise<WindowInfo[]>;
  getTabs(): Promise<TabInfo[]>;
  getGroups(): Promise<GroupInfo[]>;

  // ---- 窗口 / 标签操作 ----
  getCurrentWindowId(): Promise<number>;
  createWindow(url: string): Promise<number>;
  focusWindow(windowId: number): Promise<void>;
  focusTab(tabId: number): Promise<void>;
  createTab(props: CreateTabProps): Promise<{ tabId: number; groupId: number }>;
  removeTabs(tabIds: number[]): Promise<void>;
  updateTab(tabId: number, props: UpdateTabProps, afterUrl?: string): Promise<TabInfo | null>;
  moveTabs(tabIds: number[], props: { windowId?: number; index: number }): Promise<void>;

  // ---- 存储 ----
  localGet<T>(key: string): Promise<T | undefined>;
  localSet(key: string, value: unknown): Promise<void>;
  sessionGet<T>(key: string): Promise<T | undefined>;
  sessionSet(key: string, value: unknown): Promise<void>;
  sessionRemove(key: string): Promise<void>;

  // ---- 事件注册(worker 顶层注册;唤醒后仍然有效) ----
  onTabCreated(cb: (detail: TabEventDetail) => void): void;
  onTabUpdated(cb: (detail: TabEventDetail) => void): void;
  onTabRemoved(cb: (detail: TabEventDetail) => void): void;
  onTabMoved(cb: (detail: TabEventDetail & { moveInfo: MoveInfo }) => void): void;
  onTabAttached(cb: (detail: TabEventDetail) => void): void;
  onTabDetached(cb: (detail: TabEventDetail) => void): void;
  onTabActivated(cb: (detail: { tabId: number; windowId: number }) => void): void;
  onGroupCreated(cb: (detail: GroupEventDetail) => void): void;
  onGroupRemoved(cb: (detail: GroupEventDetail) => void): void;
  onGroupMoved(cb: (detail: GroupEventDetail) => void): void;
  onGroupUpdated(cb: (detail: GroupEventDetail) => void): void;

  // ---- 辅助 ----
  /** 扩展自身页面 origin 前缀,用于排除首页等内部页面。 */
  selfOriginPrefix(): string;
  /** 生成稳定随机 ID。 */
  newId(): string;
}

/** 故障注入钩子:返回字符串表示「本次调用抛出该错误」。测试适配层使用。 */
export type FailureHook = (op: string, args?: unknown) => string | null;
