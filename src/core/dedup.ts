// 重复页规则:按完整已提交 URL 聚合,受保护副本共存,预览给出保留与待关闭项。

import type { DedupPreview, DedupPreviewGroup, TabInfo } from '../shared/types';
import { isHttpUrl } from './urlUtils';

export function isDedupPageUrl(url: string): boolean {
  return isHttpUrl(url) || url.startsWith('file://');
}

export interface DedupContext {
  /** Workspace 本次打开的标签。 */
  workspaceTabIds: ReadonlySet<number>;
  /** 清理新标签页时，保留发起操作的标签。 */
  keepTabId?: number;
}

export function isProtectedTab(tab: TabInfo, ctx: DedupContext): boolean {
  if (tab.id === ctx.keepTabId || tab.pinned) return true;
  if (tab.audible) return true;
  if (tab.groupId >= 0 || ctx.workspaceTabIds.has(tab.id)) return true;
  return false;
}

/** 标签正在导航:pendingUrl 与已提交地址不一致,地址尚不稳定,保存/关闭/去重都应跳过。 */
export function isTabNavigating(tab: Pick<TabInfo, 'url' | 'pendingUrl'>): boolean {
  return !!tab.pendingUrl && tab.pendingUrl !== tab.url;
}

/** 保留顺序:活动 > 最近访问 > 稳定 tabId。 */
export function keepRank(a: TabInfo, b: TabInfo): number {
  if (a.active !== b.active) return a.active ? -1 : 1;
  if (a.lastAccessed !== b.lastAccessed) return b.lastAccessed - a.lastAccessed;
  return a.id - b.id;
}

export function findDuplicateGroups(tabs: TabInfo[], ctx: DedupContext): DedupPreviewGroup[] {
  const byUrl = new Map<string, TabInfo[]>();
  for (const tab of tabs) {
    if (!isDedupPageUrl(tab.url) || isTabNavigating(tab)) continue;
    const list = byUrl.get(tab.url) ?? [];
    list.push(tab);
    byUrl.set(tab.url, list);
  }

  const groups: DedupPreviewGroup[] = [];
  for (const [url, copies] of byUrl) {
    if (copies.length < 2) continue;
    const protectedCopies = copies.filter((t) => isProtectedTab(t, ctx));
    if (protectedCopies.length > 0) {
      const protectedIds = new Set(protectedCopies.map((t) => t.id));
      groups.push({ url, keep: protectedCopies, closeCandidates: copies.filter((t) => !protectedIds.has(t.id)) });
    } else {
      const [keeper, ...closeCandidates] = copies.sort(keepRank);
      groups.push({ url, keep: [keeper], closeCandidates });
    }
  }
  return groups;
}

export function buildDedupPreview(tabs: TabInfo[], ctx: DedupContext): DedupPreview {
  const groups = findDuplicateGroups(tabs, ctx).filter((group) => group.closeCandidates.length > 0);
  return {
    groups,
    totalClosable: groups.reduce((n, g) => n + g.closeCandidates.length, 0),
  };
}

/**
 * 执行前重新核对每个候选:仍存在、仍处于预览时的地址、仍非受保护、非导航中才允许关闭;
 * 关闭后同一地址必须至少留下一份可保留副本。
 */
export function reverifyDedupTargets(
  targets: { tabId: number; url: string }[],
  liveTabs: TabInfo[],
  ctx: DedupContext,
  pageKey: (tab: TabInfo) => string = (tab) => tab.url,
): { closable: TabInfo[]; skipped: { tabId: number; reason: string }[] } {
  const byId = new Map(liveTabs.map((t) => [t.id, t]));
  const closable: TabInfo[] = [];
  const skipped: { tabId: number; reason: string }[] = [];

  for (const target of targets) {
    const live = byId.get(target.tabId);
    if (!live) {
      skipped.push({ tabId: target.tabId, reason: 'The tab is no longer available for cleanup.' });
      continue;
    }
    if (isTabNavigating(live)) {
      skipped.push({ tabId: target.tabId, reason: 'The tab is navigating.' });
      continue;
    }
    if (!live.url || live.url !== target.url) {
      skipped.push({ tabId: target.tabId, reason: 'The tab address changed.' });
      continue;
    }
    if (isProtectedTab(live, ctx)) {
      skipped.push({ tabId: target.tabId, reason: 'The tab is now protected.' });
      continue;
    }
    closable.push(live);
  }

  // 预览后保留副本可能被手动关闭:不能把某个地址的最后一份页面关掉。
  const closableIds = new Set(closable.map((t) => t.id));
  const remainingUrls = new Set(
    liveTabs.filter((t) => !closableIds.has(t.id) && !isTabNavigating(t)).map(pageKey),
  );
  const finalClosable: TabInfo[] = [];
  for (const t of closable) {
    if (remainingUrls.has(pageKey(t))) {
      finalClosable.push(t);
    } else {
      skipped.push({ tabId: t.id, reason: 'No stable copy would remain open.' });
    }
  }

  return { closable: finalClosable, skipped };
}
