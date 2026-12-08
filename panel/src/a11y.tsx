import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { fadeOutCopy } from './motion';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * An accessible modal dialog: role and labelling, focus moves in, Tab stays inside, Escape closes,
 * and focus returns to whatever opened it. The caller supplies the visible title.
 * `dismissOnBackdrop` is off for dialogs that hold choices the person would lose by a stray click.
 */
export function Dialog({
  title, onClose, children, className = '', dismissOnBackdrop = true, labelClass = '',
}: {
  title: string; onClose: () => void; children: ReactNode; className?: string; dismissOnBackdrop?: boolean; labelClass?: string;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  // the cleanup of a layout effect runs while the dialog is still on the page
  useLayoutEffect(() => {
    const overlay = box.current?.parentElement;
    return () => { if (overlay?.isConnected) fadeOutCopy(overlay); };
  }, []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = box.current!;
    // focus the dialog itself first (so a screen reader reads its title), not an arbitrary control
    el.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); close.current(); return; }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.offsetParent !== null);
      if (!items.length) { e.preventDefault(); return; }
      const first = items[0]!, last = items[items.length - 1]!;
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === el)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
      else if (!el.contains(active)) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      previous?.focus?.();
    };
  }, []);

  // drawn on the page itself, never inside the tile that opened it (a tile clips and traps what it holds)
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (dismissOnBackdrop && e.target === e.currentTarget) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} className={className}>
        <h2 id={id} className={labelClass}>{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}
