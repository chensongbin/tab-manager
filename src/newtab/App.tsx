import { useEffect, useMemo, useRef, useState } from 'react';
import { request, useSnapshot } from './state';
import { TabsPanel } from './components/TabsPanel';
import { TabSearch } from './components/TabSearch';
import { WorkspacesPanel } from './components/WorkspacesPanel';
import { ConfirmDialog, TextInputDialog, type ConfirmSpec } from './components/Dialogs';
import { makeToast, Toasts, type ToastItem } from './components/Toasts';
import type { CloseItemResult, LinkRef, ProjectView, SaveTarget, Snapshot } from '../shared/types';
import type { ResponsePayload } from '../shared/messages';
import { countLabel } from './text';

export function App() {
  const { snapshot: snapshotRaw, refresh, pageWindowId } = useSnapshot();
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const selectedUrls = useRef<Record<number, string>>({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmSpec, setConfirmSpec] = useState<ConfirmSpec | null>(null);
  const [dedupBusy, setDedupBusy] = useState<'web' | 'newTab' | null>(null);
  const dedupInFlight = useRef(false);
  const [renameTarget, setRenameTarget] = useState<ProjectView | null>(null);
  const [newWorkspaceOpen, setNewWorkspaceOpen] = useState(false);
  const [targetMenu, setTargetMenu] = useState<null | 'save' | 'saveClose'>(null);

  const windowLabels = useMemo(() => {
    const m = new Map<number, string>();
    for (const [i, w] of [...(snapshotRaw?.windows ?? [])].sort((a, b) => a.id - b.id).entries()) m.set(w.id, `Window ${i + 1}`);
    return m;
  }, [snapshotRaw?.windows]);

  const liveTabs = snapshotRaw?.tabs;
  const faviconVersions = useMemo(() => {
    const versions = new Map<string, number>();
    for (const tab of liveTabs ?? []) {
      if (tab.url && tab.faviconVersion !== undefined) versions.set(tab.url, tab.faviconVersion);
    }
    return versions;
  }, [liveTabs]);
  useEffect(() => {
    if (!liveTabs) return;
    const liveIds = new Set(liveTabs.map((tab) => tab.id));
    for (const id of Object.keys(selectedUrls.current).map(Number)) {
      if (!liveIds.has(id)) delete selectedUrls.current[id];
    }
    setSelection((selected) => {
      const remaining = [...selected].filter((id) => liveIds.has(id));
      return remaining.length === selected.size ? selected : new Set(remaining);
    });
  }, [liveTabs]);

  function toast(t: Omit<ToastItem, 'id'>) {
    const item = makeToast(t);
    setToasts((list) => [...list, item]);
    if (!t.sticky && t.kind !== 'error') {
      window.setTimeout(() => setToasts((list) => list.filter((x) => x.id !== item.id)), 7000);
    }
  }
  const dismissToast = (id: number) => setToasts((list) => list.filter((x) => x.id !== id));

  async function run(req: Parameters<typeof request>[0]): Promise<ResponsePayload | null> {
    const resp = await request(req);
    await refresh();
    if ('error' in resp) {
      toast({ kind: 'error', msg: resp.error, sticky: true });
      return null;
    }
    return resp;
  }

  if (!snapshotRaw) {
    return <div className="app"><div className="empty">Loading…</div></div>;
  }
  const snapshot: Snapshot = snapshotRaw;

  // ---------- 当前标签 ----------
  function clearSelection() {
    setSelection(new Set());
    selectedUrls.current = {};
    setTargetMenu(null);
  }

  const toggleSelect = (tabId: number) => {
    const tab = snapshot.tabs.find((t) => t.id === tabId);
    if (tab) selectedUrls.current[tabId] = tab.url;
    setSelection((s) => {
      const next = new Set(s);
      if (next.has(tabId)) next.delete(tabId);
      else next.add(tabId);
      return next;
    });
  };

  async function saveTabsTo(
    target: SaveTarget, tabIds: number[], close: boolean, expectedUrls: Record<number, string>,
  ) {
    const resp = await run({ type: 'saveTabs', target, tabIds, close, expectedUrls });
    if (!resp || resp.kind !== 'saveTabs') return;
    const r = resp.result;
    const parts = r.saved > 0 || r.skip.length === 0 ? [`Saved ${countLabel(r.saved, 'link')} to “${r.targetLabel}”`] : [];
    const alreadySaved = r.skip.filter((item) => item.reason === 'alreadySaved').length;
    if (alreadySaved > 0) parts.push(`${countLabel(alreadySaved, 'link')} already in “${r.targetLabel}”`);
    const skipped = r.skip.filter((item) => item.reason !== 'alreadySaved');
    if (skipped.length > 0) {
      const byReason = new Map<string, number>();
      for (const s of skipped) {
        const label = skipLabel(s.reason);
        byReason.set(label, (byReason.get(label) ?? 0) + 1);
      }
      parts.push(`Skipped ${countLabel(skipped.length, 'link')} (${[...byReason].map(([label, count]) => `${count} ${label}`).join(', ')})`);
    }
    let detail = '';
    if (r.closeResults) {
      const closed = r.closeResults.filter((c) => c.outcome === 'closed').length;
      const problems = r.closeResults.filter((c) => c.outcome !== 'closed');
      parts.push(`Closed ${countLabel(closed, 'tab')}`);
      if (problems.length > 0) {
        detail = problems.map((c) => `${c.url || `Tab ${c.tabId}`} · ${c.reason ?? 'Could not close the tab.'}`).join('\n');
      }
    }
    toast({
      kind: detail || skipped.length ? 'warn' : 'ok',
      msg: parts.join(', '),
      detail: detail || undefined,
    });
    clearSelection();
  }

  function saveTargets(): { id: string; label: string; run: () => void }[] {
    const ids = [...selection];
    const expectedUrls = Object.fromEntries(ids.map((id) => [id, selectedUrls.current[id]]));
    const closeNow = targetMenu === 'saveClose';
    return snapshot.projects.map((project) => ({
      id: project.id,
      label: project.name,
      run: () => void saveTabsTo({ kind: 'project', projectId: project.id }, ids, closeNow, expectedUrls),
    }));
  }

  async function batchClose(tabs: Snapshot['tabs']) {
    setConfirmSpec({
      title: 'Close selected tabs',
      message: `Close ${countLabel(tabs.length, 'tab')}? ${tabs.map((t) => t.title || t.url).slice(0, 8).join(', ')}${tabs.length > 8 ? ', …' : ''}`,
      danger: true,
      confirmLabel: 'Close',
      onConfirm: async () => {
        const resp = await run({ type: 'closeTabs', targets: tabs.map((t) => ({ tabId: t.id, url: t.url })) });
        if (resp?.kind === 'closeTabs') showCloseResults(resp.results);
        clearSelection();
      },
    });
  }

  async function executeDedup(scope: 'web' | 'newTab', targets: Snapshot['duplicates']['closeTargets']) {
    if (dedupInFlight.current || targets.length === 0) return false;
    dedupInFlight.current = true;
    setDedupBusy(scope);
    try {
      const resp = await run({ type: 'dedupExecute', targets, scope: scope === 'newTab' ? scope : undefined });
      if (resp?.kind !== 'dedupExecute') return false;
      showCloseResults(resp.result.results);
      return resp.result.results.some((item) => item.outcome === 'closed');
    } finally {
      dedupInFlight.current = false;
      setDedupBusy(null);
    }
  }

  async function closeOpenTabs(tabs: Snapshot['tabs']) {
    const targets = tabs.map((tab) => ({ tabId: tab.id, url: tab.url }));
    const resp = await run({ type: 'closeTabs', targets });
    if (resp?.kind !== 'closeTabs') return false;
    if (resp.results.length === 1 && resp.results[0].outcome === 'closed') toast({ kind: 'ok', msg: 'Tab closed' });
    else showCloseResults(resp.results);
    return resp.results.some((item) => item.outcome === 'closed');
  }

  function showCloseResults(results: CloseItemResult[]) {
    const closed = results.filter((r) => r.outcome === 'closed').length;
    const skipped = results.filter((r) => r.outcome === 'skipped').length;
    const failed = results.filter((r) => r.outcome === 'failed').length;
    toast({
      kind: skipped || failed ? 'warn' : 'ok',
      msg: [`Closed ${countLabel(closed, 'tab')}`, skipped && `skipped ${skipped}`, failed && `failed to close ${failed}`].filter(Boolean).join(', '),
      detail: results.filter((r) => r.outcome !== 'closed').map((r) => `${r.url || `Tab ${r.tabId}`} · ${r.reason ?? 'Could not close the tab.'}`).join('\n') || undefined,
    });
  }

  async function focusTab(tabId: number) {
    return (await run({ type: 'focusTab', tabId }))?.kind === 'focused';
  }

  // ---------- 项目 ----------
  function deleteWorkspace(p: ProjectView) {
    setConfirmSpec({
      title: `Delete “${p.name}”`,
      message: `Delete this workspace and its ${countLabel(p.favorites.length, 'saved tab')}? Open tabs will stay open.`,
      danger: true,
      confirmLabel: 'Delete',
      onConfirm: () => void run({ type: 'deleteProject', projectId: p.id }),
    });
  }

  async function openSaved(ref: LinkRef) {
    const resp = await run({ type: 'openSavedLink', ref, windowId: pageWindowId ?? snapshot.currentWindowId });
    return resp?.kind === 'openSavedLink';
  }

  async function removeLink(ref: LinkRef) {
    await run({ type: 'removeFavoriteLink', projectId: ref.projectId, linkId: ref.linkId });
  }

  async function openWorkspace(projectId: string, inNewWindow: boolean) {
    await run({ type: 'openWorkspace', projectId, windowId: pageWindowId ?? snapshot.currentWindowId, inNewWindow });
  }

  async function closeWorkspace(projectId: string) {
    const resp = await run({ type: 'closeWorkspace', projectId });
    if (resp?.kind === 'closeTabs') showCloseResults(resp.results);
  }

  async function retryPending(opId: string) {
    const resp = await run({ type: 'retryPending', opId });
    if (resp?.kind === 'closeTabs') showCloseResults(resp.results);
  }

  const { totalOpen: newTabCount, closeTargets: extraNewTabs } = snapshot.newTabDuplicates;
  return (
    <div className="app">
      <div className="topbar">
        <h1>Tab Manager</h1>
        <TabSearch
          snapshot={snapshot}
          windowLabels={windowLabels}
          faviconVersions={faviconVersions}
          onOpen={(target) => 'tabId' in target ? focusTab(target.tabId) : openSaved(target)}
        />
      </div>

      {newTabCount > 1 && (
        <section className="new-tab-duplicates" aria-label="Duplicate New Tab pages">
          <span>{countLabel(newTabCount, 'New Tab page')} open</span>
          {(extraNewTabs.length > 0 || dedupBusy === 'newTab') && (
            <button
              className="small dedup-button"
              disabled={dedupBusy !== null}
              onClick={() => void executeDedup('newTab', extraNewTabs)}
            >
              {dedupBusy === 'newTab'
                ? 'Closing extra New Tab pages…'
                : 'Close ' + countLabel(extraNewTabs.length, 'extra New Tab page')}
            </button>
          )}
        </section>
      )}

      {snapshot.pendingOps.length > 0 && (
        <div className="pending-banner">
          {snapshot.pendingOps.map((op) => {
            const project = snapshot.projects.find((p) => p.id === op.projectId);
            const label = project ? 'Save and close · ' + project.name : 'Save and close';
            return (
              <div key={op.id} className="row">
                <span>{label} · {countLabel(op.targets.length, 'item')} remaining</span>
                <button className="small" onClick={() => void retryPending(op.id)}>Retry</button>
                <button className="small" onClick={() => void run({ type: 'discardPending', opId: op.id })}>Discard</button>
              </div>
            );
          })}
        </div>
      )}

      <div className="layout">
        <TabsPanel
          snapshot={snapshot}
          windowLabels={windowLabels}
          pageWindowId={pageWindowId ?? snapshot.currentWindowId}
          selection={selection}
          onToggleSelect={toggleSelect}
          onClearSelection={clearSelection}
          onFocusTab={(id) => void focusTab(id)}
          onCloseTabs={closeOpenTabs}
          onBatchClose={(tabs) => void batchClose(tabs)}
          onDedup={(targets) => executeDedup('web', targets)}
          dedupDisabled={dedupBusy !== null}
          targetMenu={targetMenu}
          onTargetMenuChange={setTargetMenu}
          saveTargets={saveTargets()}
        />
        <WorkspacesPanel
          snapshot={snapshot}
          faviconVersions={faviconVersions}
          handlers={{
            onOpen: (ref) => void openSaved(ref),
            onRemoveLink: (ref) => void removeLink(ref),
            onCloseTab: (tab) => void closeOpenTabs([tab]),
            onReorderFavorites: (projectId, linkIds) => void run({ type: 'reorderFavoriteLinks', projectId, linkIds }),
            onMoveWorkspace: (projectId, targetId, side) => void run({ type: 'moveWorkspace', projectId, targetId, side }),
            onDropTabs: (target, tabs) => void saveTabsTo(
              target, tabs.map((t) => t.tabId), false, Object.fromEntries(tabs.map((t) => [t.tabId, t.url])),
            ),
            onCreate: () => setNewWorkspaceOpen(true),
            onRename: setRenameTarget,
            onDelete: deleteWorkspace,
            onOpenWorkspace: openWorkspace,
            onCloseWorkspace: closeWorkspace,
          }}
        />
      </div>

      {confirmSpec && <ConfirmDialog spec={confirmSpec} onClose={() => setConfirmSpec(null)} />}
      {newWorkspaceOpen && (
        <TextInputDialog
          title="New workspace"
          fields={[{ key: 'name', label: 'Name', placeholder: 'e.g. Research' }]}
          confirmLabel="Create"
          onConfirm={(v) => void run({ type: 'createProject', name: v.name ?? '' })}
          onClose={() => setNewWorkspaceOpen(false)}
        />
      )}
      {renameTarget && (
        <TextInputDialog
          title="Rename workspace"
          fields={[{ key: 'name', label: 'Name', initial: renameTarget.name }]}
          confirmLabel="Save"
          onConfirm={(v) => void run({ type: 'renameProject', projectId: renameTarget.id, name: v.name ?? '' })}
          onClose={() => setRenameTarget(null)}
        />
      )}
      <Toasts toasts={toasts} dismiss={dismissToast} />
    </div>
  );
}

function skipLabel(reason: string): string {
  switch (reason) {
    case 'notSaveable': return 'unavailable';
    case 'alreadySaved': return 'already saved';
    case 'unstableUrl': return 'still loading';
    case 'changedUrl': return 'address changed';
    case 'incognito': return 'in incognito';
    case 'selfPage': return 'extension pages';
    default: return reason;
  }
}
