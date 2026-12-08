import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { Shortcut } from './api';
import { IconBolt, IconHold } from './icons';
import { confirmed } from './haptics';

export const HOLD_MS = 1500;

/**
 * One-tap for safe shortcuts. For ones that need confirming, a 1.5 s hold: by touch/mouse, or by holding
 * Space or Enter. The hold is measured from the press itself (not from when the server's challenge
 * arrives), so letting go early always cancels, even mid-request.
 */
export function HoldButton({ s, onRun, icon }: { s: Shortcut; onRun: (s: Shortcut, hold: () => Promise<boolean>) => void | Promise<void>; icon?: ReactNode }) {
  const sym = icon ?? (s.icon ? <img className="sc-icon" src={s.icon} alt="" draggable={false} /> : s.danger === 'confirm' ? <IconHold size={18} /> : <IconBolt size={18} />);
  const app = !icon && !!s.icon;
  const own = icon ? '' : ' own'; // a shortcut of the owner's, which the icons-only / names-only choice applies to
  const [pct, setPct] = useState(0);
  const timer = useRef<number | undefined>(undefined);
  const held = useRef(false);
  const pressId = useRef(0);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const release = () => {
    held.current = false;
    window.clearTimeout(timer.current);
    setPct(0);
  };

  const press = () => {
    if (held.current) return; // one press at a time
    held.current = true;
    const id = ++pressId.current;
    const t0 = performance.now();
    // The fill itself is drawn by CSS (clip-path over HOLD_MS); here we only mark the hold and its end.
    setPct(1);
    timer.current = window.setTimeout(() => setPct(100), HOLD_MS);
    const hold = () =>
      new Promise<boolean>((resolve) => {
        const check = () => {
          if (!held.current || pressId.current !== id) resolve(false);
          else if (performance.now() - t0 >= HOLD_MS) { confirmed(); resolve(true); }
          else window.setTimeout(check, 30);
        };
        check();
      });
    void onRun(s, hold);
  };

  if (s.danger === 'safe') {
    return <button className={`${app ? 'shortcut has-app' : 'shortcut'}${own}`} onClick={() => void onRun(s, async () => true)}><span className="sc-main">{sym}<span>{s.label}</span></span></button>;
  }
  return (
    <button
      className={`${s.id === 'sleep' ? 'shortcut danger calm' : 'shortcut danger'}${app ? ' has-app' : ''}${own}`}
      data-holding={pct > 0 && pct < 100 ? '' : undefined}
      aria-label={`${s.label}. Press and hold for 1.5 seconds to confirm.`}
      onPointerDown={press}
      onPointerUp={release}
      onPointerLeave={release}
      onPointerCancel={release}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); press(); } }}
      onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') release(); }}
      onBlur={release}
    >
      <span className="fill" aria-hidden="true" />
      <span className="sc-main">{sym}<span>{s.label}</span></span>
      <small>{pct > 0 && pct < 100 ? 'Keep holding…' : 'Hold to confirm'}</small>
    </button>
  );
}
