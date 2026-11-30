import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { ReviewOverlay } from './overlay';
import css from './review.css?inline';

export async function mountReview(build: string) {
  const call = window.tabManagerReview;
  if (!call) return;
  const state = await call('load');
  const host = document.createElement('div');
  host.id = 'tab-manager-review';
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = css;
  const container = document.createElement('div');
  shadow.append(style, container);
  document.body.append(host);
  createRoot(container).render(createElement(ReviewOverlay, { build, state, call, host }));
}
