import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { LinkRef, Snapshot } from '../../shared/types';
import { addressBadge } from '../../core/urlUtils';
import { PageIcon } from './PageIcon';

type SearchTarget = { tabId: number } | LinkRef;

interface SearchResult {
  id: string;
  title: string;
  url: string;
  iconUrl: string;
  iconVersion?: number;
  source: string;
  target: SearchTarget;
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
  onOpen: (target: SearchTarget) => Promise<boolean>;
}) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const composing = useRef(false);
  const opening = useRef(false);
  const queryRevision = useRef(0);
  const keyword = query.trim().toLowerCase();
  const showResults = expanded && !!keyword;
  const groups = useMemo(
    () => keyword ? findResults(snapshot, windowLabels, faviconVersions, keyword) : [],
    [snapshot, windowLabels, faviconVersions, keyword],
  );
  const results = groups.flatMap((group) => group.results);
  const activeIndex = selection === 'first' ? (results.length ? 0 : -1) : results.findIndex((result) => result.id === selection);
  const active = results[activeIndex];
  const activeId = active?.id;
  // Resolve a new query to a stable ID and clear it if that result disappears.
  if (selection !== (activeId ?? null)) setSelection(activeId ?? null);

  useEffect(() => {
    if (showResults && activeId) document.getElementById(`${listId}-${activeId}`)?.scrollIntoView({ block: 'nearest' });
  }, [showResults, listId, activeId]);

  async function activate(target: SearchTarget) {
    if (opening.current) return;
    opening.current = true;
    const revision = queryRevision.current;
    try {
      if (await onOpen(target) && queryRevision.current === revision) {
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
    } else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && keyword && results.length) {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const next = activeIndex < 0
        ? (step === 1 ? 0 : results.length - 1)
        : showResults ? Math.max(0, Math.min(results.length - 1, activeIndex + step)) : activeIndex;
      setSelection(results[next].id);
      setExpanded(true);
    }
  }

  return (
    <div className="search-wrap">
      <input
        data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.input' : undefined}
        type="text"
        role="combobox"
        aria-label="Search tabs and saved links"
        aria-autocomplete="list"
        aria-expanded={showResults}
        aria-controls={showResults ? listId : undefined}
        aria-activedescendant={showResults && activeId ? `${listId}-${activeId}` : undefined}
        placeholder="Search open tabs and workspaces…"
        value={query}
        onChange={(event) => {
          const value = event.target.value;
          queryRevision.current++;
          if (value.trim().toLowerCase() !== keyword) setSelection('first');
          setQuery(value);
          setExpanded(true);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setExpanded(false)}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={() => { composing.current = false; }}
      />
      {showResults && (
        <div className="search-results">
          <div id={listId} role="listbox" aria-label="Matching tabs and saved links" data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.results' : undefined}>
            {groups.map(({ label, results: matches }) => (
              <div key={label} role="group" aria-label={label}>
                <div className="search-section" aria-hidden="true">{label}</div>
                {matches.map((result) => (
                  <div
                    key={result.id}
                    id={`${listId}-${result.id}`}
                    role="option"
                    data-review-anchor={__REVIEW_BUILD_ID__ ? 'search.result' : undefined}
                    aria-selected={result.id === activeId}
                    className="search-hit"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => void activate(result.target)}
                  >
                    <PageIcon url={result.iconUrl} version={result.iconVersion} />
                    <span className="title">{result.title}</span>
                    <span className="addr">{addressBadge(result.url)}</span>
                    <span className="where">{result.source}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {results.length === 0 && <div className="search-empty" role="status">No results for “{query}”.</div>}
        </div>
      )}
    </div>
  );
}
