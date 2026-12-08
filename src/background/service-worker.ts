// MV3 service worker:写入入口与消息路由。
// 所有事件监听在顶层注册,worker 休眠唤醒后仍有效。

import { TabManagerCore, describeError } from '../core/core';
import { attachEvents } from '../core/events';
import { RealChromeAdapter } from './realAdapter';
import { searchFocusKey } from '../shared/messages';
import type { Request, Response, ResponsePayload } from '../shared/messages';

const adapter = new RealChromeAdapter();

function broadcast(): void {
  chrome.runtime.sendMessage({ type: 'storeChanged' }).catch(() => undefined);
}

const core = new TabManagerCore(adapter, { broadcast });

// ---------- 顶层事件监听 ----------
attachEvents(adapter, core);

chrome.action.onClicked.addListener((tab) => {
  if (tab.incognito) return;
  void core.focusHome(tab.windowId).then((tabId) => {
    if (tabId !== undefined) return chrome.storage.session.set({ [searchFocusKey(tabId)]: true });
  }).catch(console.error);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(searchFocusKey(tabId)).catch(console.error);
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'back-to-tab-manager' && !tab?.incognito) {
    void core.focusHome(tab?.windowId).catch(console.error);
  }
});

// worker 启动/唤醒:核对未完成命令的实际状态。
void core.recoverPending().catch(() => undefined);

// ---------- 消息路由 ----------
chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse: (resp: Response | string) => void) => {
  if (__REVIEW_BUILD_ID__ && (req as { type: string }).type === 'tabManagerReviewBuild') {
    sendResponse(__REVIEW_BUILD_ID__);
    return;
  }
  if (sender.tab?.incognito) {
    sendResponse({ ok: false, error: 'Open a regular Chrome window to continue.' });
    return;
  }
  handleMessage(req, sender.tab)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: describeError(err) }));
  return true; // 异步响应
});

async function handleMessage(req: Request, senderTab?: chrome.tabs.Tab): Promise<ResponsePayload> {
  const senderTabId = senderTab?.id;
  switch (req.type) {
    case 'getSnapshot':
      return { kind: 'snapshot', snapshot: await core.getSnapshot(senderTabId) };
    case 'saveTabs':
      return { kind: 'saveTabs', result: await core.saveTabs(req.target, req.tabIds, req.close, req.expectedUrls) };
    case 'closeTabs':
      return { kind: 'closeTabs', results: await core.closeTabs(req.targets) };
    case 'focusTab':
      await core.focusTab(req.tabId);
      return { kind: 'focused' };
    case 'dedupPreview':
      return { kind: 'dedupPreview', preview: await core.dedupPreview() };
    case 'dedupExecute': {
      if (req.scope === 'newTab' && senderTabId === undefined) {
        throw new Error('Open Tab Manager in a new tab to close extra New Tab pages.');
      }
      const newTabKeeperId = req.scope === 'newTab' ? senderTabId : undefined;
      return { kind: 'dedupExecute', result: await core.dedupExecute(req.targets, newTabKeeperId) };
    }
    case 'createProject':
      await core.createProject(req.name);
      return { kind: 'projectMutated' };
    case 'renameProject':
      await core.renameProject(req.projectId, req.name);
      return { kind: 'projectMutated' };
    case 'deleteProject':
      await core.deleteProject(req.projectId);
      return { kind: 'projectMutated' };
    case 'addFavoriteLink':
      await core.addFavoriteLink(req.projectId, req.link);
      return { kind: 'projectMutated' };
    case 'removeFavoriteLink':
      await core.removeFavoriteLink(req.projectId, req.linkId);
      return { kind: 'projectMutated' };
    case 'reorderFavoriteLinks':
      await core.reorderFavoriteLinks(req.projectId, req.linkIds);
      return { kind: 'projectMutated' };
    case 'moveWorkspace':
      await core.moveWorkspace(req.projectId, req.targetId, req.side);
      return { kind: 'projectMutated' };
    case 'openWorkspace':
      await core.openWorkspace(req.projectId, senderTab?.windowId ?? req.windowId, req.inNewWindow, senderTabId);
      return { kind: 'focused' };
    case 'closeWorkspace':
      return { kind: 'closeTabs', results: await core.closeWorkspace(req.projectId) };
    case 'openSavedLink':
      return { kind: 'openSavedLink', result: await core.openSavedLink(req.ref, senderTab?.windowId ?? req.windowId, senderTabId) };
    case 'retryPending': {
      const retry = await core.retryPending(req.opId);
      return { kind: 'closeTabs', results: retry.result };
    }
    case 'discardPending':
      await core.discardPending(req.opId);
      return { kind: 'pendingResolved' };
    default: {
      const never: never = req;
      throw new Error(`Unknown message type “${(never as Request).type}”.`);
    }
  }
}
