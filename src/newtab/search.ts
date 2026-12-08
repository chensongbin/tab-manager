import { useEffect, useRef, useState } from 'react';
import { normalizeHttpUrl } from '../core/urlUtils';

const historyPermission = { permissions: ['history'] };
const googleSearchPage = 'https://www.google.com/search';
const emptyHistory: VisitedPage[] = [];
const historyCandidateLimit = 100;
export const historyMatchLimit = 12;

interface VisitedPage {
  url: string;
  title: string;
}

export function googleSearchUrl(term: string): string {
  const url = new URL(googleSearchPage);
  url.searchParams.set('q', term);
  return url.href;
}

export function typedWebUrl(text: string): string | undefined {
  if (/^https?:\/\//i.test(text)) return normalizeHttpUrl(text);

  const authority = text.split(/[/?#]/, 1)[0];
  const looksLikeAddress = /^(?:localhost|[^:]+\.[^:]+|\[[\da-f:]+\])(?::\d+)?$/i.test(authority);
  if (!looksLikeAddress || /[\s\\]/.test(text)) return;

  try {
    const url = new URL(`https://${text}`);
    if (url.username || url.password) return;
    if (url.hostname === 'localhost' || url.hostname.startsWith('[') || /^(?:\d+\.){3}\d+$/.test(url.hostname)) {
      url.protocol = 'http:';
    }
    return url.href;
  } catch {
    return;
  }
}

function collectVisitedPages(items: chrome.history.HistoryItem[], shortKeyword: string): VisitedPage[] {
  const domainMatches = new Map<string, VisitedPage>();
  const pages = new Map<string, VisitedPage>();
  for (const item of items) {
    if (!item.url) continue;
    const title = item.title || item.url;
    if (shortKeyword && !item.url.toLowerCase().includes(shortKeyword) && !title.toLowerCase().includes(shortKeyword)) continue;

    const url = normalizeHttpUrl(item.url);
    if (!url) continue;
    const domainMatch = shortKeyword && new URL(url).hostname.split('.').some((label) => label.startsWith(shortKeyword));
    const matches = domainMatch ? domainMatches : pages;
    if (matches.size < historyCandidateLimit && !matches.has(url)) matches.set(url, { url, title });
  }
  return [...domainMatches.values(), ...pages.values()].slice(0, historyCandidateLimit);
}

export function requestHistoryPermission(): Promise<boolean> {
  return chrome.permissions.request(historyPermission);
}

export function useSearchHistory(expanded: boolean, keyword: string) {
  const [enabled, setEnabled] = useState<boolean>();
  const [lookup, setLookup] = useState<{ keyword: string; pages: VisitedPage[] }>();
  const shortQueryHistory = useRef<Promise<chrome.history.HistoryItem[]>>();

  useEffect(() => {
    let current = true;
    let permissionChanged = false;
    const added = ({ permissions }: chrome.permissions.Permissions) => {
      if (permissions?.includes('history')) {
        permissionChanged = true;
        setEnabled(true);
      }
    };
    const removed = ({ permissions }: chrome.permissions.Permissions) => {
      if (permissions?.includes('history')) {
        permissionChanged = true;
        setEnabled(false);
        setLookup(undefined);
      }
    };
    // Older Chrome typings omit removeListener on these two events.
    const onAdded = chrome.permissions.onAdded as chrome.events.Event<typeof added>;
    const onRemoved = chrome.permissions.onRemoved as chrome.events.Event<typeof removed>;
    onAdded.addListener(added);
    onRemoved.addListener(removed);
    void chrome.permissions.contains(historyPermission).then((granted) => {
      if (current && !permissionChanged) setEnabled(granted);
    }).catch(() => undefined);
    return () => {
      current = false;
      onAdded.removeListener(added);
      onRemoved.removeListener(removed);
    };
  }, []);

  useEffect(() => {
    if (!expanded || !enabled || !keyword) {
      shortQueryHistory.current = undefined;
      setLookup(undefined);
      return;
    }
    const history = chrome.history;
    // Chrome's history query matches short words exactly, so filter those locally.
    const shortKeyword = /^[\p{L}\p{N}]{1,2}$/u.test(keyword) ? keyword : '';
    let timer: number;
    let revision = 0;
    const update = () => {
      const request = ++revision;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const results = shortKeyword
          ? shortQueryHistory.current ??= history.search({ text: '', startTime: 0, maxResults: 0 })
          : history.search({ text: keyword, startTime: 0, maxResults: historyCandidateLimit });
        void results.then((items) => {
          if (request === revision) setLookup({ keyword, pages: collectVisitedPages(items, shortKeyword) });
        }).catch(() => {
          if (shortQueryHistory.current === results) shortQueryHistory.current = undefined;
          if (request === revision) setLookup(undefined);
        });
      }, 150);
    };
    const visited = () => {
      shortQueryHistory.current = undefined;
      update();
    };
    const removed = () => {
      shortQueryHistory.current = undefined;
      setLookup(undefined);
      update();
    };
    update();
    history.onVisited.addListener(visited);
    history.onVisitRemoved.addListener(removed);
    return () => {
      revision++;
      window.clearTimeout(timer);
      history.onVisited.removeListener(visited);
      history.onVisitRemoved.removeListener(removed);
    };
  }, [enabled, expanded, keyword]);

  return {
    enabled,
    pages: expanded && enabled && lookup?.keyword === keyword ? lookup.pages : emptyHistory,
  };
}
