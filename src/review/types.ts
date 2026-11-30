export interface ReviewTarget {
  selector: string;
  label: string;
  index: number;
  rect: { x: number; y: number; width: number; height: number };
  viewport: string;
  search: string;
  searchExpanded: boolean;
  overlays: string;
}

export interface ReviewNote {
  id: string;
  build: string;
  scenario: 'sample' | 'empty';
  target: ReviewTarget;
  text: string;
}

export interface ReviewDraft {
  id: string;
  notes: ReviewNote[];
  pending: ReviewNote | null;
}

export interface ReviewStatus {
  phase: 'building' | 'ready' | 'updating' | 'failed';
  detail?: string;
}

export interface ReviewState {
  draft: ReviewDraft;
  status: ReviewStatus;
  scenario: ReviewNote['scenario'];
  lastExport?: string;
}

type ReviewCall =
  & ((action: 'load') => Promise<ReviewState>)
  & ((action: 'save', draft: ReviewDraft) => Promise<void>)
  & ((action: 'export') => Promise<{ draft: ReviewDraft; path: string }>);

declare global {
  interface Window {
    tabManagerReview?: ReviewCall;
  }
}
