export interface ToastAction {
  label: string;
  run: () => void;
}

export interface ToastItem {
  id: number;
  kind: 'ok' | 'error' | 'warn';
  msg: string;
  detail?: string;
  sticky?: boolean;
  actions?: ToastAction[];
}

let nextToastId = 1;

export function makeToast(partial: Omit<ToastItem, 'id'>): ToastItem {
  return { id: nextToastId++, ...partial };
}

export function Toasts({ toasts, dismiss }: { toasts: ToastItem[]; dismiss: (id: number) => void }) {
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind === 'ok' ? '' : t.kind}`}>
          <div className="head">
            <div className="msg" role={t.kind === 'error' ? 'alert' : 'status'}>{t.msg}</div>
            <button className="ghost small" aria-label="Dismiss notification" onClick={() => dismiss(t.id)}>✕</button>
          </div>
          {t.detail && <div className="detail">{t.detail}</div>}
          {t.actions && t.actions.length > 0 && (
            <div className="actions">
              {t.actions.map((a) => (
                <button
                  key={a.label}
                  className="small"
                  onClick={() => {
                    a.run();
                    dismiss(t.id);
                  }}
                >
                  {a.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
