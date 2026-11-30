import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { captureTarget, locateTarget, pickTarget } from './target';
import type { ReviewDraft, ReviewNote, ReviewState, ReviewStatus } from './types';

interface Props {
  build: string;
  state: ReviewState;
  call: NonNullable<Window['tabManagerReview']>;
  host: HTMLElement;
}

const statusLabel: Record<ReviewStatus['phase'], string> = {
  ready: '已同步',
  building: '正在构建',
  updating: '新版待应用',
  failed: '构建或加载失败',
};

function errorText(error: unknown) {
  return error instanceof Error ? error.message.replace(/^page\.exposeBinding: /, '') : String(error);
}

export function ReviewOverlay({ build, state, call, host }: Props) {
  const [status, setStatus] = useState(state.status);
  const [draft, setDraft] = useState(state.draft);
  const [annotating, setAnnotating] = useState(false);
  const [panelOpen, setPanelOpen] = useState(Boolean(state.draft.pending || state.draft.notes.length));
  const [lastExport, setLastExport] = useState(state.lastExport);
  const [hover, setHover] = useState<DOMRect>();
  const [markers, setMarkers] = useState<{ id: string; x: number; y: number }[]>([]);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [saveFailed, setSaveFailed] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const currentDraft = useRef(draft);
  const queued = useRef<Promise<void>>(Promise.resolve());
  const pending = draft.pending;
  const ready = status.phase === 'ready';

  useLayoutEffect(() => {
    const change = (event: Event) => {
      setStatus((event as CustomEvent<ReviewStatus>).detail);
      setHover(undefined);
    };
    window.addEventListener('tab-manager-review-status', change);
    return () => window.removeEventListener('tab-manager-review-status', change);
  }, []);

  useLayoutEffect(() => {
    document.documentElement.dataset.reviewBusy = String(Boolean(pending || saving || exporting || saveFailed));
    document.documentElement.dataset.reviewBuild = build;
  }, [build, pending, saving, exporting, saveFailed]);

  function persist(next: ReviewDraft) {
    currentDraft.current = next;
    setDraft(next);
    setSaving(true);
    setError('');
    setSaveFailed(false);
    document.documentElement.dataset.reviewBusy = 'true';
    const write = queued.current.catch(() => undefined).then(() => call('save', next));
    queued.current = write;
    void write.then(() => {
      if (queued.current === write) setSaving(false);
    }, (failure) => {
      if (queued.current !== write) return;
      setError(errorText(failure));
      setSaveFailed(true);
      setSaving(false);
    });
  }

  useEffect(() => {
    if (pending?.id) editor.current?.focus();
  }, [pending?.id]);

  useEffect(() => {
    let request = 0;
    const place = () => {
      if (request) cancelAnimationFrame(request);
      request = requestAnimationFrame(() => {
        setMarkers(draft.notes.flatMap((note) => {
          const bounds = locateTarget(note.target)?.getBoundingClientRect();
          return bounds && bounds.bottom > 0 && bounds.top < window.innerHeight
            ? [{ id: note.id, x: Math.max(0, bounds.right - 10), y: Math.max(0, bounds.top - 7) }]
            : [];
        }));
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    const observer = new MutationObserver(place);
    const app = document.getElementById('root');
    if (app) observer.observe(app, { childList: true, subtree: true, attributes: true });
    return () => {
      cancelAnimationFrame(request);
      observer.disconnect();
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [draft.notes]);

  useEffect(() => {
    if (!annotating) return;
    const inToolbar = (event: Event) => event.composedPath().includes(host);
    const targetOf = (event: Event) => event.target instanceof Element ? pickTarget(event.target) : undefined;
    const select = (element: Element) => {
      if (!ready || exporting || currentDraft.current.pending) return;
      setHover(undefined);
      setPanelOpen(true);
      persist({
        ...currentDraft.current,
        pending: { id: crypto.randomUUID(), build, scenario: state.scenario, target: captureTarget(element), text: '' },
      });
    };
    const inspect = (event: PointerEvent) => {
      setHover(!ready || inToolbar(event) || currentDraft.current.pending
        ? undefined : targetOf(event)?.getBoundingClientRect());
    };
    const intercept = (event: Event) => {
      if (inToolbar(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type !== 'click') return;
      const target = targetOf(event);
      if (target) select(target);
    };
    const keyboard = (event: KeyboardEvent) => {
      if (inToolbar(event) || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        setAnnotating(false);
        setHover(undefined);
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const target = targetOf(event);
        if (target) select(target);
      }
    };
    // Suppress the app's activation before the native click, drag or focus change.
    const intercepted = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'dragstart', 'contextmenu'];
    for (const event of intercepted) window.addEventListener(event, intercept, true);
    window.addEventListener('pointermove', inspect, true);
    window.addEventListener('keydown', keyboard, true);
    return () => {
      for (const event of intercepted) window.removeEventListener(event, intercept, true);
      window.removeEventListener('pointermove', inspect, true);
      window.removeEventListener('keydown', keyboard, true);
    };
  }, [annotating, ready, exporting, host, build, state.scenario]);

  function finishNote() {
    if (!pending?.text.trim()) return;
    const saved = { ...pending, text: pending.text.trim() };
    const exists = draft.notes.some(({ id }) => id === saved.id);
    persist({
      ...draft,
      notes: exists ? draft.notes.map((note) => note.id === saved.id ? saved : note) : [...draft.notes, saved],
      pending: null,
    });
  }

  function openNote(note: ReviewNote) {
    if (pending || !ready || exporting) return;
    locateTarget(note.target)?.scrollIntoView({ block: 'nearest' });
    setPanelOpen(true);
    persist({ ...draft, pending: note });
  }

  async function exportNotes() {
    if (!ready || pending || !draft.notes.length || saving || exporting || saveFailed) return;
    document.documentElement.dataset.reviewBusy = 'true';
    setExporting(true);
    setError('');
    try {
      const result = await call('export');
      currentDraft.current = result.draft;
      setDraft(result.draft);
      setLastExport(result.path);
      setAnnotating(false);
      setHover(undefined);
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setExporting(false);
    }
  }

  const preserveFocus = (event: React.PointerEvent) => event.preventDefault();
  const isEditing = Boolean(pending && draft.notes.some(({ id }) => id === pending.id));

  return (
    <>
      {hover && annotating && ready && !pending && (
        <div className="outline" style={{ top: hover.y, left: hover.x, width: hover.width, height: hover.height }} />
      )}
      {(annotating || panelOpen) && markers.map((marker) => (
        <button className="marker" key={marker.id} style={{ top: marker.y, left: marker.x }}
          onPointerDown={preserveFocus} onClick={() => {
            const note = draft.notes.find(({ id }) => id === marker.id);
            if (note) openNote(note);
          }} aria-label={'打开批注 ' + (draft.notes.findIndex(({ id }) => id === marker.id) + 1)}>
          {draft.notes.findIndex(({ id }) => id === marker.id) + 1}
        </button>
      ))}
      <aside className="review" aria-label="交互评审">
        <div className="toolbar">
          <span className={'status ' + status.phase} role="status" title={status.detail ?? build}>
            {statusLabel[status.phase]}{ready && <small>{build.slice(0, 8)}</small>}
          </span>
          <button className={annotating ? 'primary' : ''} type="button" onPointerDown={preserveFocus}
            disabled={Boolean(pending) || exporting || (!ready && !annotating)} aria-pressed={annotating}
            onClick={() => { setAnnotating(!annotating); setHover(undefined); }}>
            {annotating ? '退出批注' : '批注模式'}
          </button>
          <button type="button" aria-expanded={panelOpen} onPointerDown={preserveFocus} disabled={Boolean(pending)}
            onClick={() => setPanelOpen(!panelOpen)}>批注{draft.notes.length ? ' ' + draft.notes.length : ''}</button>
        </div>
        {status.detail && status.phase === 'failed' && <div className="notice" role="alert">{status.detail}</div>}
        {status.phase === 'updating' && pending && <div className="notice">完成或取消当前留言后会自动切换。</div>}
        {annotating && ready && !pending && <div className="notice">点选页面上的元素，Esc 退出。</div>}
        {panelOpen && (
          <div className="panel">
            {pending ? (
              <form onSubmit={(event) => { event.preventDefault(); finishNote(); }}>
                <label htmlFor="review-comment">{pending.target.label}</label>
                <textarea id="review-comment" ref={editor} rows={4} aria-label="批注内容" maxLength={4000}
                  placeholder="你希望这里怎么改？" value={pending.text}
                  onChange={(event) => persist({ ...draft, pending: { ...pending, text: event.target.value } })} />
                <div className="actions">
                  <button type="button" onClick={() => persist({ ...draft, pending: null })}>取消</button>
                  <button className="primary" type="submit" disabled={!pending.text.trim()}>{isEditing ? '保存修改' : '添加批注'}</button>
                </div>
              </form>
            ) : (
              <>
                {draft.notes.length ? (
                  <ol>
                    {draft.notes.map((note) => (
                      <li key={note.id}>
                        <button className="note" type="button" disabled={!ready || exporting} onClick={() => openNote(note)}>
                          <strong>{note.target.label}</strong><span>{note.text}</span>
                        </button>
                        <button type="button" disabled={exporting} aria-label={'删除批注 ' + (draft.notes.indexOf(note) + 1)}
                          onClick={() => persist({ ...draft, notes: draft.notes.filter(({ id }) => id !== note.id) })}>删除</button>
                      </li>
                    ))}
                  </ol>
                ) : !lastExport && <p>在页面点选一个元素开始批注。</p>}
                <div className="actions">
                  {draft.notes.length > 0 && (
                    <button className="primary" type="button" onClick={() => void exportNotes()}
                      disabled={!ready || saving || exporting || saveFailed}>
                      {exporting ? '正在生成…' : '生成交接单'}
                    </button>
                  )}
                </div>
              </>
            )}
            {lastExport && <p className="export-path"><span>已生成交接单</span><code>{lastExport}</code></p>}
          </div>
        )}
        {error && (
          <div className="notice" role="alert">
            {error}{saveFailed && <button type="button" onClick={() => persist(currentDraft.current)}>重试保存</button>}
          </div>
        )}
      </aside>
    </>
  );
}
