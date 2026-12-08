// 新标签页 <-> service worker 消息协议。

import type {
  CloseItemResult,
  DedupExecuteResult,
  DedupPreview,
  LinkRef,
  OpenSavedLinkResult,
  SaveTabsResult,
  SaveTarget,
  Snapshot,
} from './types';

export type { SaveTarget };

export interface SavedLinkInput {
  url: string;
  title: string;
}

export type Request =
  | { type: 'getSnapshot' }
  | { type: 'saveTabs'; target: SaveTarget; tabIds: number[]; close: boolean; expectedUrls?: Record<number, string> }
  | { type: 'closeTabs'; targets: { tabId: number; url: string }[] }
  | { type: 'focusTab'; tabId: number }
  | { type: 'dedupPreview' }
  | { type: 'dedupExecute'; targets: { tabId: number; url: string }[]; scope?: 'newTab' }
  | { type: 'createProject'; name: string }
  | { type: 'renameProject'; projectId: string; name: string }
  | { type: 'deleteProject'; projectId: string }
  | { type: 'addFavoriteLink'; projectId: string; link: SavedLinkInput }
  | { type: 'removeFavoriteLink'; projectId: string; linkId: string }
  | { type: 'reorderFavoriteLinks'; projectId: string; linkIds: string[] }
  | { type: 'moveWorkspace'; projectId: string; targetId: string; side: 'before' | 'after' }
  | { type: 'openWorkspace'; projectId: string; windowId: number; inNewWindow: boolean }
  | { type: 'closeWorkspace'; projectId: string }
  | { type: 'openSavedLink'; ref: LinkRef; windowId: number }
  | { type: 'retryPending'; opId: string }
  | { type: 'discardPending'; opId: string };

export type ResponsePayload =
  | { kind: 'snapshot'; snapshot: Snapshot }
  | { kind: 'saveTabs'; result: SaveTabsResult }
  | { kind: 'closeTabs'; results: CloseItemResult[] }
  | { kind: 'focused' }
  | { kind: 'dedupPreview'; preview: DedupPreview }
  | { kind: 'dedupExecute'; result: DedupExecuteResult }
  | { kind: 'projectMutated' }
  | { kind: 'openSavedLink'; result: OpenSavedLinkResult }
  | { kind: 'pendingResolved' }
  | { kind: 'empty' };

export type Response =
  | { ok: true; data: ResponsePayload }
  | { ok: false; error: string; data?: ResponsePayload };

export function sendRequest(req: Request): Promise<Response> {
  return chrome.runtime.sendMessage(req) as Promise<Response>;
}

export function searchFocusKey(tabId: number): string {
  return `searchFocus:${tabId}`;
}
