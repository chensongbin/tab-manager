// 共享类型:Chrome 状态视图、本地存储模型与消息载荷。

export type WindowType = 'normal' | 'incognito' | 'popup' | 'devtools' | 'other';

export interface WindowInfo {
  id: number;
  type: WindowType;
  focused: boolean;
  incognito: boolean;
}

export type TabStatus = 'loading' | 'complete' | 'unloaded';

export interface TabInfo {
  id: number;
  windowId: number;
  groupId: number; // -1 表示不在任何组
  url: string; // 已提交地址,可为空串(尚未提交导航)
  pendingUrl?: string;
  title: string;
  faviconVersion?: number;
  active: boolean;
  pinned: boolean;
  audible: boolean;
  status: TabStatus;
  index: number;
  incognito: boolean;
  lastAccessed: number;
}

export interface GroupInfo {
  id: number;
  windowId: number;
  title: string;
}

// ---------- chrome.storage.local 持久模型 ----------

export const WORKSPACE_COLORS = ['grey', 'blue', 'red', 'yellow', 'green', 'pink', 'purple', 'cyan', 'orange'] as const;
export type WorkspaceColor = typeof WORKSPACE_COLORS[number];

export interface Project {
  id: string;
  name: string;
  color?: WorkspaceColor;
  pinned: boolean;
  createdAt: number;
  lastUsedAt: number;
  chromeGroupId?: number;
  chromeGroupUrls?: string[];
}

export interface SavedLink {
  id: string;
  url: string;
  title: string;
  savedAt: number;
}

export interface BrowseEntry {
  url: string;
  title: string;
}

export interface BrowseRecord {
  entries: BrowseEntry[];
  capturedAt: number;
  pauseOpId?: string;
}

export interface StoreData {
  schemaVersion: 1;
  projects: Project[];
  workspaceOrder?: string[];
  favorites: Record<string, SavedLink[]>;
  /** Legacy local records kept for a future release. */
  readLater?: SavedLink[];
  browse: Record<string, BrowseRecord>;
}

// ---------- chrome.storage.session 运行态 ----------

export interface WorkspaceRun {
  id: string;
  windowId: number;
  dedicated: boolean;
  openedAll: boolean;
  tabIds: Record<string, number>;
  remaining?: string[];
}

export interface PendingOpTarget {
  tabId: number;
  url: string;
}

export interface PendingOp {
  id: string;
  kind: 'saveAndClose';
  projectId: string;
  targets: PendingOpTarget[];
  closedTabIds?: number[];
  label: string;
  createdAt: number;
}

export interface SessionData {
  workspaceRuns: Record<string, WorkspaceRun>;
  homeTabs: Record<number, number>;
  pendingOps: PendingOp[];
  /** 操作意图日志:写盘前登记,中断后唤醒晋升为待办,供用户决定是否重试。 */
  intents: PendingOp[];
}

// ---------- 快照(发往新标签页) ----------

export type SaveTarget = { kind: 'project'; projectId: string };

export type LinkRef = SaveTarget & { linkId: string };

export interface ProjectView extends Project {
  favorites: SavedLink[];
  activeTabs: Record<string, TabInfo>;
  opening: boolean;
}

export interface Snapshot {
  windows: WindowInfo[]; // 仅普通窗口
  tabs: TabInfo[]; // 普通窗口、排除扩展自身页面、排除无痕
  duplicates: {
    copyCountByTabId: Record<number, number>;
    closeTargets: { tabId: number; url: string }[];
  };
  newTabDuplicates: {
    totalOpen: number;
    closeTargets: { tabId: number; url: string }[];
  };
  groups: GroupInfo[];
  projects: ProjectView[];
  pendingOps: PendingOp[];
  currentWindowId: number;
}

// ---------- 操作结果 ----------

export type SkipReason = 'notSaveable' | 'alreadySaved' | 'unstableUrl' | 'changedUrl' | 'incognito' | 'selfPage';

export interface SkipItem {
  tabId: number;
  title: string;
  url: string;
  reason: SkipReason;
}

export interface CloseItemResult {
  tabId: number;
  url: string;
  outcome: 'closed' | 'skipped' | 'failed';
  reason?: string;
}

export interface SaveTabsResult {
  saved: number;
  skip: SkipItem[];
  closeResults?: CloseItemResult[];
  targetLabel: string;
}

export interface DedupPreviewGroup {
  url: string;
  keep: TabInfo[];
  closeCandidates: TabInfo[];
}

export interface DedupPreview {
  groups: DedupPreviewGroup[];
  totalClosable: number;
}

export interface DedupExecuteResult {
  results: CloseItemResult[];
}

export interface OpenSavedLinkResult {
  outcome: 'focused' | 'created';
  tabId: number;
}

export interface PendingOpView {
  op: PendingOp;
  doneCount: number;
  remainingCount: number;
  remainingTargets: PendingOpTarget[];
}
