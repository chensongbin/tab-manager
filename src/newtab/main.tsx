import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if (__REVIEW_BUILD_ID__) {
  void import('../review/mount').then(({ mountReview }) => mountReview(__REVIEW_BUILD_ID__));
}
