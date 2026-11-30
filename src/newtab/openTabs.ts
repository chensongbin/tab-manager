// Adapted from Tab Out by Zara Zhang (MIT). See public/licenses/tab-out-MIT.txt.
import type { TabInfo } from '../shared/types';

// Map of known hostnames → friendly display names.
const FRIENDLY_DOMAINS: Record<string, string> = {
  'github.com':           'GitHub',
  'www.github.com':       'GitHub',
  'gist.github.com':      'GitHub Gist',
  'youtube.com':          'YouTube',
  'www.youtube.com':      'YouTube',
  'music.youtube.com':    'YouTube Music',
  'x.com':                'X',
  'www.x.com':            'X',
  'twitter.com':          'X',
  'www.twitter.com':      'X',
  'reddit.com':           'Reddit',
  'www.reddit.com':       'Reddit',
  'old.reddit.com':       'Reddit',
  'substack.com':         'Substack',
  'www.substack.com':     'Substack',
  'medium.com':           'Medium',
  'www.medium.com':       'Medium',
  'linkedin.com':         'LinkedIn',
  'www.linkedin.com':     'LinkedIn',
  'stackoverflow.com':    'Stack Overflow',
  'www.stackoverflow.com':'Stack Overflow',
  'news.ycombinator.com': 'Hacker News',
  'google.com':           'Google',
  'www.google.com':       'Google',
  'mail.google.com':      'Gmail',
  'docs.google.com':      'Google Docs',
  'drive.google.com':     'Google Drive',
  'calendar.google.com':  'Google Calendar',
  'meet.google.com':      'Google Meet',
  'gemini.google.com':    'Gemini',
  'chatgpt.com':          'ChatGPT',
  'www.chatgpt.com':      'ChatGPT',
  'chat.openai.com':      'ChatGPT',
  'claude.ai':            'Claude',
  'www.claude.ai':        'Claude',
  'code.claude.com':      'Claude Code',
  'notion.so':            'Notion',
  'www.notion.so':        'Notion',
  'figma.com':            'Figma',
  'www.figma.com':        'Figma',
  'slack.com':            'Slack',
  'app.slack.com':        'Slack',
  'discord.com':          'Discord',
  'www.discord.com':      'Discord',
  'wikipedia.org':        'Wikipedia',
  'en.wikipedia.org':     'Wikipedia',
  'amazon.com':           'Amazon',
  'www.amazon.com':       'Amazon',
  'netflix.com':          'Netflix',
  'www.netflix.com':      'Netflix',
  'spotify.com':          'Spotify',
  'open.spotify.com':     'Spotify',
  'vercel.com':           'Vercel',
  'www.vercel.com':       'Vercel',
  'npmjs.com':            'npm',
  'www.npmjs.com':        'npm',
  'developer.mozilla.org':'MDN',
  'arxiv.org':            'arXiv',
  'www.arxiv.org':        'arXiv',
  'huggingface.co':       'Hugging Face',
  'www.huggingface.co':   'Hugging Face',
  'producthunt.com':      'Product Hunt',
  'www.producthunt.com':  'Product Hunt',
  'xiaohongshu.com':      'RedNote',
  'www.xiaohongshu.com':  'RedNote',
  'local-files':          'Local Files',
};

function friendlyDomain(hostname: string) {
  if (!hostname) return '';
  if (Object.hasOwn(FRIENDLY_DOMAINS, hostname)) return FRIENDLY_DOMAINS[hostname];

  if (hostname.endsWith('.substack.com') && hostname !== 'substack.com') {
    return capitalize(hostname.replace('.substack.com', '')) + "'s Substack";
  }
  if (hostname.endsWith('.github.io')) {
    return capitalize(hostname.replace('.github.io', '')) + ' (GitHub Pages)';
  }

  let clean = hostname
    .replace(/^www\./, '')
    .replace(/\.(com|org|net|io|co|ai|dev|app|so|me|xyz|info|us|uk|co\.uk|co\.jp)$/, '');

  return clean.split('.').map(part => capitalize(part)).join(' ');
}

function capitalize(str: string) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function stripTitleNoise(title: string) {
  if (!title) return '';
  // Strip leading notification count: "(2) Title"
  title = title.replace(/^\(\d+\+?\)\s*/, '');
  // Strip inline counts like "Inbox (16,359)"
  title = title.replace(/\s*\([\d,]+\+?\)\s*/g, ' ');
  // Strip email addresses (privacy + cleaner display)
  title = title.replace(/\s*[\-\u2010-\u2015]\s*[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  title = title.replace(/[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g, '');
  // Clean X/Twitter format
  title = title.replace(/\s+on X:\s*/, ': ');
  title = title.replace(/\s*\/\s*X\s*$/, '');
  return title.trim();
}

function cleanTitle(title: string, hostname: string) {
  if (!title || !hostname) return title || '';

  const friendly = friendlyDomain(hostname);
  const domain   = hostname.replace(/^www\./, '');
  const seps     = [' - ', ' | ', ' — ', ' · ', ' – '];

  for (const sep of seps) {
    const idx = title.lastIndexOf(sep);
    if (idx === -1) continue;
    const suffix     = title.slice(idx + sep.length).trim();
    const suffixLow  = suffix.toLowerCase();
    if (
      suffixLow === domain.toLowerCase() ||
      suffixLow === friendly.toLowerCase() ||
      suffixLow === domain.replace(/\.\w+$/, '').toLowerCase() ||
      domain.toLowerCase().includes(suffixLow) ||
      friendly.toLowerCase().includes(suffixLow)
    ) {
      const cleaned = title.slice(0, idx).trim();
      if (cleaned.length >= 5) return cleaned;
    }
  }
  return title;
}

function smartTitle(title: string, url: string) {
  if (!url) return title || '';
  let address: URL;
  try { address = new URL(url); }
  catch { return title || ''; }

  const { hostname, pathname } = address;
  const titleIsUrl = !title || title === url || /^[a-z][\w+.-]*:\/\//i.test(title) ||
    title === address.host + pathname + address.search + address.hash;

  if ((hostname === 'x.com' || hostname === 'twitter.com' || hostname === 'www.x.com') && pathname.includes('/status/')) {
    const username = pathname.split('/')[1];
    if (username) return titleIsUrl ? `Post by @${username}` : title;
  }

  if (hostname === 'github.com' || hostname === 'www.github.com') {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const [owner, repo, ...rest] = parts;
      if (rest[0] === 'issues' && rest[1]) return `${owner}/${repo} Issue #${rest[1]}`;
      if (rest[0] === 'pull'   && rest[1]) return `${owner}/${repo} PR #${rest[1]}`;
      if (rest[0] === 'blob' || rest[0] === 'tree') return `${owner}/${repo} — ${rest.slice(2).join('/')}`;
      if (titleIsUrl) return `${owner}/${repo}`;
    }
  }

  if ((hostname === 'www.youtube.com' || hostname === 'youtube.com') && pathname === '/watch') {
    if (titleIsUrl) return 'YouTube Video';
  }

  if ((hostname === 'www.reddit.com' || hostname === 'reddit.com' || hostname === 'old.reddit.com') && pathname.includes('/comments/')) {
    const parts  = pathname.split('/').filter(Boolean);
    const subIdx = parts.indexOf('r');
    if (subIdx !== -1 && parts[subIdx + 1]) {
      if (titleIsUrl) return `r/${parts[subIdx + 1]} post`;
    }
  }

  return titleIsUrl ? pathname.split('/').filter(Boolean).at(-1) || friendlyDomain(hostname) || 'Untitled page' : title;
}

const landingPages = new Map<string, (url: URL) => boolean>([
  ['mail.google.com', (url) => !['#inbox/', '#sent/', '#search/'].some((prefix) => url.hash.startsWith(prefix))],
  ['x.com', (url) => url.pathname === '/home'],
  ['www.linkedin.com', (url) => url.pathname === '/'],
  ['github.com', (url) => url.pathname === '/'],
  ['www.youtube.com', (url) => url.pathname === '/'],
]);
const browserProtocols = new Set(['about:', 'brave:', 'chrome:', 'chrome-extension:', 'edge:']);
const landingKey = '__landing-pages__';
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

function groupLabel(key: string): string {
  if (key === landingKey) return 'Homepages';
  if (key === 'local-files') return 'Local files';
  if (key.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(key)) return key;
  return friendlyDomain(key).toLowerCase();
}

export interface OpenTabPage {
  title: string;
  copies: TabInfo[];
}

export interface OpenTabGroup {
  key: string;
  label: string;
  tabs: TabInfo[];
  pages: OpenTabPage[];
}

export function groupOpenTabs(tabs: TabInfo[]): OpenTabGroup[] {
  const groups = new Map<string, OpenTabGroup & { byUrl: Map<string, OpenTabPage> }>();
  for (const tab of tabs) {
    let address: URL;
    try {
      address = new URL(tab.url);
    } catch {
      continue;
    }
    const { hostname, port, protocol } = address;
    const key = landingPages.get(hostname)?.(address) ? landingKey : protocol === 'file:' ? 'local-files' : hostname;
    if (!key || browserProtocols.has(protocol)) continue;

    let group = groups.get(key);
    if (!group) {
      group = { key, label: groupLabel(key), tabs: [], pages: [], byUrl: new Map() };
      groups.set(key, group);
    }
    group.tabs.push(tab);

    const page = group.byUrl.get(tab.url);
    if (page) {
      page.copies.push(tab);
    } else {
      const label = cleanTitle(smartTitle(stripTitleNoise(tab.title), tab.url), hostname);
      const title = port && loopback.has(hostname) ? port + ' ' + label : label;
      const entry = { title, copies: [tab] };
      group.byUrl.set(tab.url, entry);
      group.pages.push(entry);
    }
  }

  const priority = (key: string) => key === landingKey ? 0 : landingPages.has(key) ? 1 : 2;
  return [...groups.values()]
    .sort((a, b) => priority(a.key) - priority(b.key) || b.tabs.length - a.tabs.length)
    .map(({ byUrl, ...group }) => group);
}
