import type { ReviewTarget } from './types';

const selectable = 'button, input, textarea, select, a, [role="option"]';

function labelFor(element: Element) {
  return (element.getAttribute('aria-label') || element.getAttribute('title') ||
    (element instanceof HTMLElement ? element.innerText : element.textContent) ||
    element.getAttribute('placeholder') || element.localName).trim().replace(/\s+/g, ' ').slice(0, 180);
}

export function pickTarget(element: Element) {
  return element.closest(selectable) ?? element;
}

function selectorFor(element: Element): string {
  const anchor = element.getAttribute('data-review-anchor');
  if (anchor) return '[data-review-anchor=' + JSON.stringify(anchor) + ']';
  if (element === document.body) return 'body';
  const firstClass = element.classList.item(0);
  if (firstClass) return element.localName + '.' + CSS.escape(firstClass);
  const id = element.id;
  if (id) return '#' + CSS.escape(id);
  const parent = element.parentElement;
  return parent ? selectorFor(parent) + ' > ' + CSS.escape(element.localName) : CSS.escape(element.localName);
}

export function captureTarget(element: Element): ReviewTarget {
  const selector = selectorFor(element);
  const peers = [...document.querySelectorAll(selector)];
  const rect = element.getBoundingClientRect();
  const search = document.querySelector<HTMLInputElement>('[data-review-anchor="search.input"]');
  return {
    selector,
    label: labelFor(element),
    index: Math.max(0, peers.indexOf(element)),
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    viewport: window.innerWidth + ' × ' + window.innerHeight,
    search: search?.value ?? '',
    searchExpanded: search?.getAttribute('aria-expanded') === 'true',
    overlays: [...document.querySelectorAll('[role="dialog"], [role="menu"], .menu-pop')].map(labelFor).join(' / '),
  };
}

export function locateTarget(target: ReviewTarget) {
  const matches = [...document.querySelectorAll(target.selector)];
  const indexed = matches[target.index];
  const element = indexed && labelFor(indexed) === target.label ? indexed
    : matches.find((candidate) => labelFor(candidate) === target.label);
  return element && element.getClientRects().length ? element : undefined;
}
