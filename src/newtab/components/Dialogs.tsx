import { useId, useState } from 'react';

export function Modal(props: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  const titleId = useId();
  return (
    <div className="overlay" onClick={props.onClose}>
      <div className="dialog" role="dialog" aria-labelledby={titleId} onClick={(e) => e.stopPropagation()}>
        <h3 id={titleId}>{props.title}</h3>
        {props.children}
        {props.footer && <div className="actions">{props.footer}</div>}
      </div>
    </div>
  );
}

export interface ConfirmSpec {
  title: string;
  message: string;
  danger?: boolean;
  confirmLabel: string;
  onConfirm: () => void;
}

export function ConfirmDialog({ spec, onClose }: { spec: ConfirmSpec; onClose: () => void }) {
  return (
    <Modal
      title={spec.title}
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className={spec.danger ? 'danger' : 'primary'} onClick={() => { spec.onConfirm(); onClose(); }}>
            {spec.confirmLabel}
          </button>
        </>
      }
    >
      <div className="row">{spec.message}</div>
    </Modal>
  );
}

export function TextInputDialog(props: {
  title: string;
  fields: { key: string; label: string; initial?: string; placeholder?: string }[];
  confirmLabel: string;
  onConfirm: (values: Record<string, string>) => void;
  onClose: () => void;
}) {
  const fieldId = useId();
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(props.fields.map((f) => [f.key, f.initial ?? ''])),
  );
  return (
    <Modal title={props.title} onClose={props.onClose}>
      <form onSubmit={(event) => {
        event.preventDefault();
        props.onConfirm(values);
        props.onClose();
      }}>
        {props.fields.map((f) => (
          <div className="field" key={f.key}>
            <label htmlFor={`${fieldId}-${f.key}`}>{f.label}</label>
            <input
              id={`${fieldId}-${f.key}`}
              type="text"
              value={values[f.key] ?? ''}
              placeholder={f.placeholder}
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
            />
          </div>
        ))}
        <div className="actions">
          <button type="button" onClick={props.onClose}>Cancel</button>
          <button type="submit" className="primary">{props.confirmLabel}</button>
        </div>
      </form>
    </Modal>
  );
}
