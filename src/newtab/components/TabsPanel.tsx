// Open tabs card design and icons adapted from Tab Out by Zara Zhang (MIT).
import { useMemo, useState, type MouseEvent } from 'react';
import type { Snapshot, TabInfo } from '../../shared/types';
import { groupOpenTabs, type OpenTabPage } from '../openTabs';
import { playCloseFeedback } from '../closeFeedback';
import { countLabel } from '../text';
import { PageIcon } from './PageIcon';
import './openTabs.css';

type DedupTargets = Snapshot['duplicates']['closeTargets'];

interface Props {
  snapshot: Snapshot;
  windowLabels: Map<number, string>;
  pageWindowId: number;
  selection: Set<number>;
  onToggleSelect: (tabId: number) => void;
  onClearSelection: () => void;
  onFocusTab: (tabId: number) => void;
  onCloseTabs: (tabs: TabInfo[]) => Promise<boolean>;
  onBatchClose: (tabs: TabInfo[]) => void;
  onDedup: (targets: DedupTargets) => Promise<boolean>;
  dedupDisabled: boolean;
  targetMenu: null | 'save' | 'saveClose';
  onTargetMenuChange: (m: null | 'save' | 'saveClose') => void;
  saveTargets: { id: string; label: string; run: () => void }[];
}

function CloseIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M6 18 18 6M6 6l12 12" strokeLinecap="round" />
    </svg>
  );
}

async function finishClosing(action: Promise<boolean>, bounds: DOMRect[] = []) {
  if (await action) playCloseFeedback(bounds);
}

export function TabsPanel(props: Props) {
  const { snapshot, selection } = props;
  const [expandedSites, setExpandedSites] = useState(new Set<string>());
  const groups = useMemo(() => groupOpenTabs(snapshot.tabs), [snapshot.tabs]);
  const allTabs = groups.flatMap((group) => group.tabs);
  const selectedTabs = allTabs.filter((tab) => selection.has(tab.id));
  const allDuplicateTargets = snapshot.duplicates.closeTargets;
  const groupTitles = useMemo(() => new Map(snapshot.groups.map((g) => [g.id, g.title])), [snapshot.groups]);
  const duplicateTargets = useMemo(
    () => new Map(allDuplicateTargets.map((target) => [target.tabId, target])),
    [allDuplicateTargets],
  );

  function closeVisibleTabs(event: MouseEvent<HTMLButtonElement>) {
    const cards = event.currentTarget.closest('.open-tabs')?.querySelectorAll('.site-group') ?? [];
    const bounds = Array.from(cards, (card) => card.getBoundingClientRect());
    void finishClosing(props.onCloseTabs(allTabs), bounds);
  }

  function renderPage({ title, copies }: OpenTabPage) {
    const tab = copies.find((item) => selection.has(item.id)) ??
      copies.find((item) => item.windowId !== props.pageWindowId) ?? copies[0];
    const selected = selection.has(tab.id);
    const where = props.windowLabels.get(tab.windowId) ?? 'Window ' + tab.windowId;
    const details = [title, tab.url, [where, groupTitles.get(tab.groupId), tab.pinned && 'Pinned'].filter(Boolean).join(' · ')].join('\n');
    const duplicate = copies.length > 1;

    return (
      <div
        key={tab.url}
        className={'tab-row' + (duplicate ? ' tab-row-duplicate' : '') + (selected ? ' tab-row-selected' : '')}
        title={details}
        draggable
        onDragStart={(event) => {
          const dragged = selected ? selectedTabs : [tab];
          event.dataTransfer.setData(
            'application/x-tab-ids', JSON.stringify(dragged.map((item) => ({ tabId: item.id, url: item.url }))),
          );
          event.dataTransfer.effectAllowed = 'copy';
        }}
      >
        <button
          className="tab-open"
          type="button"
          aria-keyshortcuts="Control+Enter Meta+Enter Shift+Space"
          onClick={(event) => {
            if (event.ctrlKey || event.metaKey) props.onToggleSelect(tab.id);
            else props.onFocusTab(tab.id);
          }}
          onKeyDown={(event) => {
            if (event.shiftKey && event.code === 'Space') {
              event.preventDefault();
              if (!event.repeat) props.onToggleSelect(tab.id);
            }
          }}
        >
          <PageIcon url={tab.url} version={tab.faviconVersion} />
          <span className="tab-title">{title}</span>
          {duplicate && <span className="tab-duplicate">({copies.length}x)</span>}
          {selected && <span className="tab-selected-mark" aria-label="Selected">✓</span>}
        </button>
        <div className="tab-actions">
          <button
            className="icon-button tab-action tab-close"
            type="button"
            title="Close this tab"
            aria-label={'Close ' + title}
            onClick={(event) => {
              const bounds = event.currentTarget.closest('.tab-row')!.getBoundingClientRect();
              void finishClosing(props.onCloseTabs([tab]), [bounds]);
            }}
          >
            <CloseIcon />
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="open-tabs panel-left" aria-labelledby="open-tabs-heading" data-review-anchor={__REVIEW_BUILD_ID__ ? 'open-tabs.panel' : undefined}>
      <div className="panel-head open-tabs-header">
        <h2 id="open-tabs-heading">Open tabs</h2>
        <div className="open-tabs-line" />
        {groups.length > 0 && (
          <div className="open-tabs-count">
            <span>{countLabel(groups.length, 'domain')}</span>
            <span aria-hidden="true">·</span>
            {allDuplicateTargets.length > 0 && (
              <button
                className="small dedup-button"
                type="button"
                disabled={props.dedupDisabled}
                onClick={() => void finishClosing(props.onDedup(allDuplicateTargets))}
              >
                Close all duplicates ({allDuplicateTargets.length})
              </button>
            )}
            <button className="open-close-all small" type="button" onClick={closeVisibleTabs} data-review-anchor={__REVIEW_BUILD_ID__ ? 'open-tabs.close-all' : undefined}>
              <CloseIcon /> Close all {countLabel(allTabs.length, 'tab')}
            </button>
          </div>
        )}
      </div>

      {selectedTabs.length > 0 && (
        <div className="batch-bar">
          <span className="count">{selectedTabs.length} selected</span>
          <button className="primary" disabled={!props.saveTargets.length} onClick={() => props.onTargetMenuChange('save')}>Save…</button>
          <button disabled={!props.saveTargets.length} onClick={() => props.onTargetMenuChange('saveClose')}>Save and close…</button>
          <button className="danger" onClick={() => props.onBatchClose(selectedTabs)}>Close selected</button>
          <button className="ghost" onClick={props.onClearSelection}>Clear selection</button>
          {props.targetMenu && props.saveTargets.length > 0 && (
            <div className="menu-pop">
              <div className="search-section">{props.targetMenu === 'save' ? 'Add to workspace' : 'Save to workspace and close'}</div>
              {props.saveTargets.map((target) => (
                <button key={target.id} onClick={() => { props.onTargetMenuChange(null); target.run(); }}>{target.label}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {groups.length === 0 && <div className="empty">Open a page to see it here.</div>}

      <div className="site-grid">
        {groups.map((group) => {
          const targets = group.tabs.flatMap((tab) => {
            const target = duplicateTargets.get(tab.id);
            return target ? [target] : [];
          });
          const expanded = expandedSites.has(group.key);
          const shown = expanded ? group.pages : group.pages.slice(0, 8);
          const closeLabel = 'Close all ' + countLabel(group.tabs.length, 'tab');
          const dedupLabel = 'Close ' + countLabel(targets.length, 'duplicate');
          return (
            <section key={group.key} className="card site-group" aria-label={group.label}>
              <div className="site-head">
                <h3 title={group.key === '__landing-pages__' ? group.label : group.key}>{group.label}</h3>
                <span className="card-count">{countLabel(group.tabs.length, 'tab')}</span>
                <div className="site-actions">
                  {targets.length > 0 && (
                    <button
                      className="small dedup-button site-dedup"
                      type="button"
                      title={dedupLabel}
                      disabled={props.dedupDisabled}
                      onClick={() => void finishClosing(props.onDedup(targets))}
                    >
                      {dedupLabel}
                    </button>
                  )}
                  <button
                    className="icon-button site-close"
                    type="button"
                    title={closeLabel}
                    aria-label={closeLabel}
                    onClick={(event) => {
                      const bounds = event.currentTarget.closest('.site-group')!.getBoundingClientRect();
                      void finishClosing(props.onCloseTabs(group.tabs), [bounds]);
                    }}
                  >
                    <CloseIcon />
                  </button>
                </div>
              </div>
              <div className="site-pages">
                {shown.map(renderPage)}
                {!expanded && group.pages.length > 8 && (
                  <button
                    className="tab-more"
                    type="button"
                    onClick={() => setExpandedSites((current) => new Set([...current, group.key]))}
                  >
                    +{group.pages.length - 8} more
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </section>
  );
}
