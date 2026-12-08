/*
 * The few movements that CSS alone can't do: things that leave. Everything else is a transition in the stylesheets.
 * With reduced motion on, things still fade, but nothing moves or changes size.
 */
export const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A dialog that has just been closed: a lifeless copy fades away, so the real one can go at once and nothing waits for it. */
export function fadeOutCopy(overlay: HTMLElement) {
  if (document.hidden || overlay.querySelector('.camsheet, iframe, video, canvas')) return; // a live picture can't be copied
  const copy = overlay.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  copy.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  copy.classList.add('leaving');
  // a copy forgets how far it was scrolled and what was typed
  const from = overlay.querySelectorAll<HTMLElement>('*');
  document.body.append(copy);
  copy.querySelectorAll<HTMLElement>('*').forEach((e, i) => {
    const o = from[i];
    if (!o) return;
    if (o.scrollTop) e.scrollTop = o.scrollTop;
    if (o instanceof HTMLInputElement || o instanceof HTMLTextAreaElement || o instanceof HTMLSelectElement) (e as HTMLInputElement).value = o.type === 'password' ? '' : o.value;
  });
  const timing = { duration: 150, easing: EASE_OUT, fill: 'forwards' as const };
  if (!reduced()) copy.firstElementChild?.animate([{ transform: 'none' }, { transform: 'scale(0.98)' }], timing);
  const a = copy.animate([{ opacity: 1 }, { opacity: 0 }], timing);
  a.onfinish = a.oncancel = () => copy.remove();
  window.setTimeout(() => copy.remove(), 400); // if nothing is being drawn, the animation never ends
}

/** Rows of a list fade and close up before `done` takes them out of it. A second tap while one is leaving does nothing. */
export function leave(rows: (HTMLElement | null | undefined)[], done: () => void, close = true) {
  const live = rows.filter((r): r is HTMLElement => !!r);
  if (live.some((r) => r.dataset.leaving !== undefined)) return;
  if (!live.length || document.hidden) return done();
  let waiting = live.length, over = false;
  const end = () => { if (!over) { over = true; done(); } };
  window.setTimeout(end, 500); // if nothing is being drawn, the animation never ends
  for (const row of live) {
    row.dataset.leaving = '';
    const shut = close && !reduced();
    const s = getComputedStyle(row);
    if (shut) { row.style.overflow = 'hidden'; row.style.minHeight = '0'; }
    const a = row.animate(
      shut ? [{ height: `${row.offsetHeight}px`, paddingTop: s.paddingTop, paddingBottom: s.paddingBottom, opacity: 1 }, { height: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: 0 }]
        : [{ opacity: 1 }, { opacity: 0 }],
      { duration: shut ? 180 : 150, easing: EASE_OUT, fill: 'forwards' },
    );
    a.onfinish = a.oncancel = () => { if (--waiting === 0) end(); };
  }
}

let rest = 0;

/** A still copy of the page being left, taken before the change, to stay on screen while the next one slides over it. */
export function stillOf(page: HTMLElement | null): { copy: HTMLElement; r: DOMRect } | null {
  if (!page || document.hidden || reduced()) return null;
  const r = page.getBoundingClientRect();
  const copy = page.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('.pg[data-off], .still, .amb, .liquid').forEach((e) => e.remove()); // only what is worth drawing twice
  copy.querySelectorAll('[id]').forEach((e) => e.removeAttribute('id'));
  copy.classList.add('still');
  copy.setAttribute('aria-hidden', 'true');
  copy.inert = true;
  Object.assign(copy.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, margin: '0', transform: 'none' });
  return { copy, r };
}

/**
 * A page change: the page you were on stays where it is, and the new page's widgets slide in over it one by one,
 * from the right when moving forward and from the left when moving back.
 */
export function slideIn(page: HTMLElement | null, from: ReturnType<typeof stillOf>, dir: 1 | -1) {
  document.querySelectorAll('.page > .still').forEach((e) => e.remove());
  if (!page) return;
  page.getAnimations({ subtree: true }).forEach((a) => { if (a.id === 'turn') a.cancel(); });
  const boxes = [...page.querySelectorAll<HTMLElement>('.tile')]
    .filter((b) => !b.closest('.pg[data-off]') && !b.parentElement?.closest('.tile') && b.offsetWidth > 0)
    .map((b) => ({ b, r: b.getBoundingClientRect() }))
    // the ones nearest the side they come from last, so none passes over another that has already landed
    .sort((x, y) => dir * (x.r.left - y.r.left) || x.r.top - y.r.top);
  if (reduced() || !boxes.length || document.hidden) {
    page.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: EASE_OUT, id: 'turn' });
    return;
  }
  const step = Math.min(75, 420 / boxes.length);
  const duration = 480;
  const lead = 50; // lets the new page's first, costly frame happen before anything moves
  const total = lead + duration + step * (boxes.length - 1);
  // the widgets' own little animations rest while the page turns
  const root = document.documentElement;
  root.dataset.turning = '';
  window.clearTimeout(rest);
  rest = window.setTimeout(() => { delete root.dataset.turning; }, total + 80);
  if (from) {
    page.before(from.copy);
    // it stays put and clears out quickly, so the arriving widgets read over it
    const fade = 300;
    from.copy.animate([{ opacity: 1 }, { opacity: 0.25, offset: 0.45 }, { opacity: 0 }], { duration: fade, fill: 'forwards', id: 'turn' });
    window.setTimeout(() => from.copy.remove(), fade + 60);
  }
  boxes.forEach(({ b, r }, i) => {
    const off = dir > 0 ? window.innerWidth - r.left : -(r.right);
    b.animate([{ transform: `translate3d(${off}px, 0, 0)` }, { transform: 'translate3d(0, 0, 0)' }], { duration, delay: lead + i * step, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards', id: 'turn' });
  });
}
