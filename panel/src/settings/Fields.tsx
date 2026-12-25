import type { SectionProps } from './settingsModel';
import { createContext, type ReactNode, useContext, useEffect, useId, useState } from 'react';

export const ErrCtx = createContext<Record<string, string[]>>({});
export const hasErrUnder = (errs: Record<string, string[]>, prefix: string) => Object.keys(errs).some((k) => k === prefix || k.startsWith(`${prefix}.`) || k.startsWith(`${prefix}[`));

// ----------------------------------------------------------------------------------------------- field building blocks
const FieldCtx = createContext<{ path?: string; invalid: boolean; describedBy?: string }>({ invalid: false });

export function Field({ label, help, path, children }: { label: string; help?: string; path?: string; children: ReactNode }) {
  const errs = useContext(ErrCtx);
  const uid = useId();
  const mine = path ? errs[path] ?? [] : [];
  const ids = [help ? `${uid}h` : '', mine.length ? `${uid}e` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <label className="f">
      <span className="lab">{label}</span>
      <FieldCtx.Provider value={{ path, invalid: mine.length > 0, describedBy: ids }}>{children}</FieldCtx.Provider>
      {help && <span className="hint" id={`${uid}h`}>{help}</span>}
      {mine.map((m, i) => <span className="ferr" id={i === 0 ? `${uid}e` : undefined} key={i}>{m}</span>)}
    </label>
  );
}
const fieldProps = (c: { path?: string; invalid: boolean; describedBy?: string }) => ({ 'data-path': c.path, 'aria-invalid': c.invalid || undefined, 'aria-describedby': c.describedBy });

/** A setting that is on or off: a switch with its name and, under it, what it does. */
export function Toggle({ label, help, value, onChange }: { label: string; help?: ReactNode; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <span className="txt"><b>{label}</b>{help && <small>{help}</small>}</span>
      <input type="checkbox" role="switch" className="sw" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
export function Text({ value, onChange, placeholder, type = 'text', autoFocus }: { value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string; type?: string; autoFocus?: boolean }) {
  const c = useContext(FieldCtx);
  return <input type={type} value={value ?? ''} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus} {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
}
export function Num({ value, onChange, min, max, step }: { value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number }) {
  const c = useContext(FieldCtx);
  return <input type="number" value={value ?? ''} min={min} max={max} step={step} {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
}
export function Select({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  const c = useContext(FieldCtx);
  return <select value={value} {...fieldProps(c)} onChange={(e) => onChange(e.target.value)}>{children}</select>;
}
/** One value per line <-> a list. */
export function Lines({ value, onChange, placeholder }: { value: string[] | undefined; onChange: (v: string[] | undefined) => void; placeholder?: string }) {
  const c = useContext(FieldCtx);
  const [text, setText] = useState((value ?? []).join('\n'));
  useEffect(() => { if ((value ?? []).join('\n') !== text.split('\n').map((l) => l.trim()).filter(Boolean).join('\n')) setText((value ?? []).join('\n')); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <textarea
      value={text}
      placeholder={placeholder}
      {...fieldProps(c)}
      onChange={(e) => {
        setText(e.target.value);
        const list = e.target.value.split('\n').map((l) => l.trim()).filter(Boolean);
        onChange(list.length ? list : undefined);
      }}
    />
  );
}
/** Problems that belong to a whole card or item rather than one field. */
export function Here({ path }: { path: string }) {
  const errs = useContext(ErrCtx)[path] ?? [];
  return <>{errs.map((m, i) => <div className="ferr block" key={i} data-path={i === 0 ? path : undefined} tabIndex={-1}>{m}</div>)}</>;
}
export function Card({ title, help, path, wide, children, id }: { title: string; help?: ReactNode; path?: string; wide?: boolean; children: ReactNode; id?: string }) {
  return <section className={`card${wide ? ' wide' : ''}`} data-card={id ?? title} tabIndex={-1}><h2>{title}</h2>{help && <p className="help">{help}</p>}{path && <Here path={path} />}{children}</section>;
}
export function Item({ title, path, onRemove, children }: { title: string; path: string; onRemove: () => void; children: ReactNode }) {
  return (
    <div className="item" data-item={path}>
      <div className="top"><h3>{title}</h3><button className="btn quiet" onClick={onRemove}>Remove</button></div>
      <Here path={path} />
      {children}
    </div>
  );
}
/** Settings most people never need, folded away; opened by itself when one of them has a problem. */
export function More({ label = 'More options', open, children }: { label?: string; open?: boolean; children: ReactNode }) {
  return <details className="more" open={open || undefined}><summary>{label}</summary><div className="more-body">{children}</div></details>;
}
export function Group({ title, children }: { title: string; children: ReactNode }) {
  return <div className="group-block"><h3 className="gh">{title}</h3>{children}</div>;
}
export function Copyable({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* it stays on screen to select by hand */ }
  };
  return (
    <div className="addr">
      {label && <span className="addr-label">{label}</span>}
      <span className="mono addr-url">{text}</span>
      <button className="btn" onClick={() => void copy()} aria-label={`Copy ${text}`}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}
export function Dot({ tone }: { tone: 'good' | 'warn' | 'off' }) {
  return <i className={`dot ${tone}`} aria-hidden="true" />;
}

/** An on/off setting by its path. `def` is what an absent value means (the PC's own data is on unless turned off). */
export function Sw({ d, set, path, label, help, def = false }: SectionProps & { path: string; label: string; help?: string; def?: boolean }) {
  const v = path.split('.').reduce((o: any, k) => o?.[k], d);
  return <Toggle label={label} help={help} value={v === undefined ? def : !!v} onChange={(x) => set(path, x === def ? undefined : x)} />;
}
