import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LinkRef, Snapshot } from '../../shared/types';
import { addressBadge, normalizeHttpUrl } from '../../core/urlUtils';
import { googleSearchUrl, historyMatchLimit, requestHistoryPermission, typedWebUrl, useSearchHistory } from '../search';
import { useSearchFocus } from '../state';
import { PageIcon } from './PageIcon';

type TabTarget = { tabId: number } | LinkRef;
type SearchTarget = TabTarget | { kind: 'navigate'; url: string } | { kind: 'enableHistory' };

interface SearchResult {
  id: string;
  title: string;
  url?: string;
  iconUrl?: string;
  iconVersion?: number;
  source?: string;
  target: SearchTarget;
}

interface SearchGroup {
  label: string;
  results: SearchResult[];
}

function findResults(snapshot: Snapshot, windowLabels: Map<number, string>, faviconVersions: Map<string, number>, query: string) {
  const match = (title: string, url: string) => title.toLowerCase().includes(query) || url.toLowerCase().includes(query);
  const openTabs = snapshot.tabs.filter((tab) => match(tab.title, tab.url || tab.pendingUrl || ''));
  const workspaceNames = new Map(snapshot.projects.flatMap((workspace) =>
    Object.values(workspace.activeTabs).map((tab) => [tab.id, workspace.name] as const),
  ));
  const nativeNames = new Map(snapshot.groups.map((group) => [group.id, group.title]));
  const tabs = openTabs.map((tab): SearchResult => ({
    id: `tab-${tab.id}`,
    title: tab.title || tab.url || tab.pendingUrl || 'Loading title…',
    url: tab.url || tab.pendingUrl || '',
    iconUrl: tab.url,
    iconVersion: tab.faviconVersion,
    source: workspaceNames.get(tab.id) || nativeNames.get(tab.groupId) || windowLabels.get(tab.windowId) || `Window ${tab.windowId}`,
    target: { tabId: tab.id },
  }));
  const favorites = snapshot.projects.flatMap((project) => project.favorites
    .filter((link) => !project.activeTabs[link.id] && match(link.title, link.url))
    .map((link): SearchResult => ({
      id: `favorite-${project.id}-${link.id}`,
      title: link.title || link.url,
      url: link.url,
      iconUrl: link.url,
      iconVersion: faviconVersions.get(link.url),
      source: project.name,
      target: { kind: 'project', projectId: project.id, linkId: link.id },
    })));
  return [
    { label: 'Open Tabs', results: tabs },
    { label: 'Workspaces', results: favorites },
  ].filter((group) => group.results.length > 0);
}

export function TabSearch({ snapshot, windowLabels, faviconVersions, onOpen }: {
  snapshot: Snapshot;
  windowLabels: Map<number, string>;
  faviconVersions: Map<string, number>;
  onOpen: (target: TabTarget) => Promise<boolean>;
}) {
  const input = useSearchFocus();
  const listId = useId();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const composing = useRef(false);
  const opening = useRef(false);
  const queryRevision = useRef(0);
  const text = query.trim();
  const keyword = text.toLowerCase();
  const tabsAndWorkspaces = useMemo(
    () => keyword ? findResults(snapshot, windowLabels, faviconVersions, keyword) : [],
    [snapshot, windowLabels, faviconVersions, keyword],
  );
  const { enabled, pages } = useSearchHistory(expanded, keyword);
  const typedUrl = text ? typedWebUrl(text) : undefined;
  const primary: SearchResult | undefined = text ? {
    id: 'submit',
    title: typedUrl ? `Open ${addressBadge(typedUrl)}` : `Search Google for “${text}”`,
    target: { kind: 'navigate', url: typedUrl ?? googleSearchUrl(text) },
  } : undefined;
  const visibleUrls = new Set(tabsAndWorkspaces.flatMap(({ results }) =>
    results.map(({ url }) => url && normalizeHttpUrl(url)),
  ));
  const historyPages = pages
    .filter(({ url }) => !visibleUrls.has(url))
    .slice(0, historyMatchLimit)
    .map(({ url, title }): SearchResult => ({ id: `history-${url}`, title, url, iconUrl: url, target: { kind: 'navigate', url } }));
  const historySetup: SearchResult[] = keyword && enabled === false ? [{
    id: 'enable-history',
    title: 'Enable browsing history',
    target: { kind: 'enableHistory' },
  }] : [];
  const groups: SearchGroup[] = [
    { label: '', results: primary ? [primary] : [] },
    ...tabsAndWorkspaces,
    { label: 'Browsing History', results: historyPages },
    { label: '', results: historySetup },
  ];
  const results = groups.flatMap((group) => group.results);
  const activeIndex = results.findIndex((result) => result.id === (selection ?? primary?.id));
  const active = results[activeIndex];
  const showResults = expanded && Boolean(keyword);

  useEffect(() => {
    if (showResults && activeIndex >= 0) document.getElementById(`${listId}-option-${activeIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [showResults, listId, activeIndex, active?.id]);

  async function activate(target: SearchTarget) {
    if (opening.current) return;
    opening.current = true;
    const revision = queryRevision.current;
    try {
      if ('kind' in target && target.kind === 'enableHistory') {
        setHistoryError(false);
        const granted = await requestHistoryPermission().catch(() => {
          setHistoryError(true);
          return false;
        });
        if (granted) setSelection(null);
        if (document.visibilityState === 'visible' && queryRevision.current === revision) {
          input.current?.focus();
          setExpanded(true);
        }
      } else if ('kind' in target && target.kind === 'navigate') {
        window.location.assign(target.url);
      } else if (await onOpen(target) && queryRevision.current === revision) {
        setQuery('');
        setExpanded(false);
        setSelection(null);
      }
    } finally {
      opening.current = false;
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;

    if (event.key === 'Escape' && showResults) {
      event.preventDefault();
      setExpanded(false);
    } else if (event.key === 'Enter' && showResults && active) {
      event.preventDefault();
      if (!event.repeat) void activate(active.target);
    } else if (keyword && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault();
      setExpanded(true);
      if (!showResults && active) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = activeIndex < 0
        ? (step === 1 ? 0 : results.length - 1)
        : Math.max(0, Math.min(results.length - 1, activeIndex + step));
      setSelection(results[next].id);
    }
  }

  function renderResult(result: SearchResult, index: number) {
    return (
      <div
        key={result.id}
        id={`${listId}-option-${index}`}
        role="option"
        data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.result' : undefined}
        aria-selected={result === active}
        className="search-hit"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => void activate(result.target)}
      >
        <PageIcon url={result.iconUrl ?? ''} version={result.iconVersion} />
        <span className="title">{result.title}</span>
        {result.url && <span className="addr">{addressBadge(result.url)}</span>}
        {result.source && <span className="where">{result.source}</span>}
      </div>
    );
  }

  return (
    <div className="search-wrap">
      <input
        ref={input}
        data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.input' : undefined}
        type="text"
        role="combobox"
        aria-label="Search tabs, history, and the web"
        aria-autocomplete="list"
        aria-expanded={showResults}
        aria-controls={showResults ? listId : undefined}
        aria-activedescendant={showResults && active ? `${listId}-option-${activeIndex}` : undefined}
        placeholder="Search tabs, history, or Google…"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          const value = event.target.value;
          queryRevision.current++;
          setSelection(null);
          setHistoryError(false);
          setQuery(value);
          setExpanded(Boolean(value.trim()));
        }}
        onClick={() => setExpanded(Boolean(keyword))}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setExpanded(false);
          setSelection(null);
        }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
      />
      {showResults && (
        <div className="search-results">
          <div id={listId} role="listbox" aria-label="Search results" data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.results' : undefined}>
            {groups.filter(({ results }) => results.length > 0).map(({ label, results: group }) => {
              const firstIndex = results.indexOf(group[0]);
              const options = group.map((result, index) => renderResult(result, firstIndex + index));
              return label ? (
                <div key={label} role="group" aria-label={label}>
                  <div className="search-section" aria-hidden="true">{label}</div>
                  {options}
                </div>
              ) : options;
            })}
          </div>
          {historyError && <div className="search-empty" role="status">Could not enable browsing history. Try again.</div>}
        </div>
      )}
    </div>
  );
}
