import { useRef, useState, type ReactNode } from 'react';
import { GRID_COLS, MAX_COLS, MAX_PAGES, MAX_ROWS, metaFor, newPageId, pageTitle, resolveFull, spanLabel, spanOf, WIDGETS, withSpan, type Cfg, type Item, type OptionValue, type PageId, type Span, type WidgetMeta } from '../catalog';

type Pages = Record<PageId, Item[]>;

/**
 * Arrange the phone like a homescreen: pick a page, drag the tiles into order, pick a size, hide what you do not
 * want, and open a tile to change its own options. The preview is a schematic of the grid, not a copy of the data.
 */
export function LayoutEditor({ d, set, jump, shortcutsEditor }: { d: Cfg; set: (path: string, value: unknown) => void; jump: (tab: string) => void; shortcutsEditor: ReactNode }) {
  const cameras: { id: string; name: string }[] = (d.cameras?.items ?? []).filter((c: { id?: string }) => c.id).map((c: { id: string; name?: string }) => ({ id: c.id, name: c.name ?? c.id }));
  const res = resolveFull(d.layout, cameras);
  const pages: Pages = res.pages;
  const order = res.order;
  const [pageNow, setPage] = useState<PageId>(order[0]!);
  const page: PageId = order.includes(pageNow) ? pageNow : order[0]!;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const title = (p: PageId) => pageTitle(res, p);
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // the preview shows a landscape screen (8 x 4 cells) or a phone held upright (4 wide); the choice is remembered
  const [wide, setWideNow] = useState(() => localStorage.getItem('phonebox.layoutPreview') !== 'upright');
  const setWide = (v: boolean) => { setWideNow(v); try { localStorage.setItem('phonebox.layoutPreview', v ? 'landscape' : 'upright'); } catch { /* private mode */ } };
  const [q, setQ] = useState('');
  // a tile being sized by its corner: shown at once, saved when the pointer is released
  const [ghost, setGhost] = useState<{ id: string; cols: number; rows: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const previewCols = wide ? GRID_COLS : GRID_COLS / 2;

  const commit = (next: Pages, o: { order?: PageId[]; names?: Record<PageId, string> } = {}) => {
    const nm = o.names ?? res.names;
    set('layout', { v: 2, pages: next, order: o.order ?? order, ...(Object.keys(nm).length ? { names: nm } : {}) });
  };
  const find = (id: string): { page: PageId; i: number } | null => {
    for (const p of order) { const i = (pages[p] ?? []).findIndex((x) => x.w === id); if (i >= 0) return { page: p, i }; }
    return null;
  };
  const clone = (): Pages => Object.fromEntries(order.map((p) => [p, (pages[p] ?? []).map((x) => ({ ...x, opts: x.opts ? { ...x.opts } : undefined }))])) as Pages;
  const patch = (id: string, fn: (it: Item) => Item) => {
    const at = find(id); if (!at) return;
    const next = clone();
    next[at.page][at.i] = clean(fn(next[at.page][at.i]!));
    commit(next);
  };
  /** Moves a widget to a page, before another widget (or at the end), and makes sure it is shown unless told otherwise. */
  const move = (id: string, to: PageId, before?: string | null, show = true) => {
    const at = find(id); if (!at || id === before) return;
    const next = clone();
    const [it] = next[at.page].splice(at.i, 1);
    if (!it) return;
    if (show) delete it.hidden;
    const j = before ? next[to].findIndex((x) => x.w === before) : -1;
    if (j >= 0) next[to].splice(j, 0, it); else next[to].push(it);
    commit(next);
  };
  const nudge = (id: string, dir: -1 | 1) => {
    const at = find(id); if (!at) return;
    const vis = (pages[at.page] ?? []).filter((x) => !x.hidden);
    const k = vis.findIndex((x) => x.w === id) + dir;
    if (k < 0 || k >= vis.length) return;
    if (dir < 0) move(id, at.page, vis[k]!.w); else { const after = vis[k + 1]; move(id, at.page, after ? after.w : null); }
  };

  // ---- pages: add, rename, reorder, delete
  const addPage = () => {
    if (order.length >= MAX_PAGES) return;
    const id = newPageId(order);
    commit({ ...clone(), [id]: [] }, { order: [...order, id] });
    setPage(id); setSel(null);
  };
  const renamePage = (v: string) => {
    const names = { ...res.names };
    if (v.trim()) names[page] = v.slice(0, 20); else delete names[page];
    commit(clone(), { names });
  };
  const shiftPage = (dir: -1 | 1) => {
    const i = order.indexOf(page), j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order]; [next[i], next[j]] = [next[j]!, next[i]!];
    commit(clone(), { order: next });
  };
  /** Deleting a page keeps its widgets (hidden, on the first remaining page) so none is lost and each can be put back. */
  const deletePage = () => {
    if (order.length <= 1) return;
    const rest = order.filter((k) => k !== page);
    const next = clone();
    const moved = (next[page] ?? []).map((it) => ({ ...it, hidden: true }));
    delete next[page];
    next[rest[0]!] = [...(next[rest[0]!] ?? []), ...moved];
    const names = { ...res.names }; delete names[page];
    commit(next, { order: rest, names });
    setPage(rest[0]!); setSel(null); setConfirmDelete(false);
  };

  const visible = (pages[page] ?? []).filter((x) => !x.hidden);
  const hidden = (pages[page] ?? []).filter((x) => x.hidden);
  const selMeta = sel ? metaFor(sel, cameras) : undefined;
  const selAt = sel ? find(sel) : null;
  const selItem = selAt ? (pages[selAt.page] ?? [])[selAt.i]! : null;

  const needsSetup = (m: WidgetMeta) => !!m.needs && !m.needs.test(d);
  const library = WIDGETS.concat(cameras.map((c) => metaFor(`cam-${c.id}`, cameras)!)).filter((m) => {
    const at = find(m.id);
    const here = at?.page === page && !(pages[page] ?? [])[at.i]?.hidden;
    return !here && (!q || (m.title + ' ' + m.blurb).toLowerCase().includes(q.toLowerCase()));
  });

  const setSpan = (id: string, m: WidgetMeta, sp: Span) => patch(id, (it) => withSpan(it, m, sp));

  /** Drag the corner: the tile snaps to whole grid cells under the pointer. */
  const startResize = (e: React.PointerEvent, it: Item, m: WidgetMeta) => {
    e.preventDefault();
    e.stopPropagation();
    const grid = gridRef.current;
    const box = (e.currentTarget as HTMLElement).closest('.lt') as HTMLElement | null;
    if (!grid || !box) return;
    const g = grid.getBoundingClientRect();
    const t = box.getBoundingClientRect();
    const gap = 8;
    const cw = (g.width - gap * (previewCols - 1)) / previewCols;
    const rh = parseFloat(getComputedStyle(grid).gridAutoRows) || 70;
    const start = spanOf(it, m);
    setSel(it.w);
    const compute = (ev: PointerEvent): Span => {
      let cols = Math.min(MAX_COLS, Math.max(1, Math.round((ev.clientX - t.left + gap) / (cw + gap))));
      const rows = Math.min(MAX_ROWS, Math.max(1, Math.round((ev.clientY - t.top + gap) / (rh + gap))));
      // the upright preview has half as many columns: each of its cells is two landscape cells, and an odd width set in the landscape preview is kept unless the tile is resized
      if (previewCols < GRID_COLS) cols = Math.ceil(start.cols / 2) === cols ? start.cols : Math.min(MAX_COLS, cols * 2);
      return { cols, rows };
    };
    setGhost({ id: it.w, ...start });
    const move = (ev: PointerEvent) => { const sp = compute(ev); setGhost((cur) => (cur && cur.cols === sp.cols && cur.rows === sp.rows ? cur : { id: it.w, ...sp })); };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      const sp = compute(ev);
      setGhost(null);
      if (sp.cols !== start.cols || sp.rows !== start.rows) setSpan(it.w, m, sp);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const tile = (it: Item, dim = false) => {
    const m = metaFor(it.w, cameras); if (!m) return null;
    const live = ghost && ghost.id === it.w ? { cols: ghost.cols, rows: ghost.rows } : spanOf(it, m);
    const label = spanLabel(live);
    return (
      <button
        key={it.w} type="button" draggable={!ghost} data-sel={sel === it.w} data-over={over === it.w} data-dim={dim || needsSetup(m)} data-sizing={ghost?.id === it.w} data-few={live.cols * live.rows <= 3}
        className="lt" aria-pressed={sel === it.w}
        style={dim ? undefined : { gridColumn: `span ${wide ? live.cols : Math.ceil(live.cols / 2)}`, gridRow: `span ${live.rows}` }}
        aria-label={`${m.title}, ${label}${it.hidden ? ', hidden' : ''}${needsSetup(m) ? ', not set up yet' : ''}. Drag to move, arrow keys to reorder, shift and arrow keys to resize.`}
        onClick={() => setSel(it.w)}
        onDragStart={(e) => { setDrag(it.w); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.w); }}
        onDragEnd={() => { setDrag(null); setOver(null); }}
        onDragOver={(e) => { if (drag && drag !== it.w) { e.preventDefault(); setOver(it.w); } }}
        onDragLeave={() => setOver((o) => (o === it.w ? null : o))}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) move(drag, page, it.w); setDrag(null); setOver(null); }}
        onKeyDown={(e) => {
          const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
          if (!arrows.includes(e.key)) return;
          e.preventDefault();
          if (e.shiftKey) {
            const cur = spanOf(it, m);
            const d = e.key === 'ArrowRight' ? { cols: 1, rows: 0 } : e.key === 'ArrowLeft' ? { cols: -1, rows: 0 } : e.key === 'ArrowDown' ? { cols: 0, rows: 1 } : { cols: 0, rows: -1 };
            setSpan(it.w, m, { cols: Math.min(MAX_COLS, Math.max(1, cur.cols + d.cols)), rows: Math.min(MAX_ROWS, Math.max(1, cur.rows + d.rows)) });
          } else nudge(it.w, e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
        }}
      >
        <b>{m.title}</b>
        <small>{needsSetup(m) ? 'Not set up' : ghost?.id === it.w ? label : m.blurb}</small>
        {!dim && <span className="lt-grip" role="presentation" title="Drag to resize" onPointerDown={(e) => startResize(e, it, m)} onMouseDown={(e) => e.stopPropagation()} />}
      </button>
    );
  };

  return (
    <>
      <section className="card wide layed" data-card="Phone layout" tabIndex={-1}>
        <div className="lay-head">
          <div>
            <h2>Phone layout</h2>
            <p className="help">Drag tiles to reorder them, open one to resize or change it. Changes appear on the phone as soon as you save, no restart needed.</p>
          </div>
          <div className="lay-tools">
            <div className="seg" role="radiogroup" aria-label="Preview">
              <button role="radio" aria-checked={wide} onClick={() => setWide(true)}>Landscape</button>
              <button role="radio" aria-checked={!wide} onClick={() => setWide(false)}>Upright</button>
            </div>
            <button className="btn quiet" disabled={!d.layout} onClick={() => { set('layout', undefined); setSel(null); }}>Reset to default</button>
          </div>
        </div>
        <div className="lay-pages" role="tablist" aria-label="Phone pages">
          {order.map((p) => (
            <button
              key={p} role="tab" aria-selected={page === p} className="lp" data-drop={drag !== null}
              onClick={() => { setPage(p); setConfirmDelete(false); }}
              onDragOver={(e) => { if (drag) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag) { move(drag, p); setPage(p); } setDrag(null); }}
            >{title(p)}<small>{(pages[p] ?? []).filter((x) => !x.hidden).length}</small></button>
          ))}
          {order.length < MAX_PAGES && <button className="lp add" onClick={addPage} aria-label="Add a page">+ Add page</button>}
        </div>
        <div className="lay-pagebar">
          <label className="lay-rename"><span>Page name</span><input type="text" maxLength={20} value={res.names[page] ?? ''} placeholder={title(page)} onChange={(e) => renamePage(e.target.value)} /></label>
          <button className="btn quiet" disabled={order.indexOf(page) === 0} onClick={() => shiftPage(-1)}>Move page earlier</button>
          <button className="btn quiet" disabled={order.indexOf(page) === order.length - 1} onClick={() => shiftPage(1)}>Move page later</button>
          <button className="btn quiet" disabled={order.length <= 1} onClick={() => (confirmDelete ? deletePage() : (setConfirmDelete(true), window.setTimeout(() => setConfirmDelete(false), 4000)))}>{confirmDelete ? 'Really delete? Widgets are kept, hidden' : 'Delete page'}</button>
        </div>
        <div className="lay-body">
          <div className="lay-phone" data-wide={wide}>
            <div
              ref={gridRef} className="lay-grid" data-wide={wide} aria-label={`${title(page)}`}
              onDragOver={(e) => { if (drag) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag) move(drag, page, null); setDrag(null); setOver(null); }}
            >
              {visible.map((it) => tile(it))}
              {!visible.length && <div className="lay-empty">Nothing on this page. Drag a widget here, or add one from the list.</div>}
            </div>
          </div>
          <div className="lay-side">
            {selMeta && selItem ? (
              <div className="lay-panel">
                <div className="top"><h3>{selMeta.title}</h3><button className="btn quiet" onClick={() => setSel(null)}>Done</button></div>
                <p className="help">{selMeta.blurb}</p>
                {needsSetup(selMeta) && (
                  <div className="warnline">
                    This widget has nothing to show yet and stays off the phone. {selMeta.needs!.text}.{' '}
                    <button className="btn" onClick={() => jump(selMeta.needs!.tab)}>Set it up</button>
                  </div>
                )}
                <div className="f"><span className="lab">Size · {spanLabel(spanOf(selItem, selMeta))}</span>
                  <span className="hint">Drag the corner of the tile in the preview. From the keyboard, select the tile and hold Shift with the arrow keys.</span>
                </div>
                <label className="check"><input type="checkbox" checked={!selItem.hidden} onChange={(e) => patch(selMeta.id, (it) => ({ ...it, hidden: e.target.checked ? undefined : true }))} /><span><b>Show on the phone</b></span></label>
                <div className="f"><span className="lab">Page</span>
                  <select value={selAt!.page} aria-label="Page" onChange={(e) => { const to = e.target.value as PageId; move(selMeta.id, to, null, false); setPage(to); }}>
                    {order.map((p) => <option key={p} value={p}>{title(p)}</option>)}
                  </select>
                </div>
                <div className="lay-move">
                  <button className="btn" onClick={() => nudge(selMeta.id, -1)}>Move earlier</button>
                  <button className="btn" onClick={() => nudge(selMeta.id, 1)}>Move later</button>
                </div>
                {(selMeta.options ?? []).map((o) => {
                  const cur = selItem.opts?.[o.key];
                  const setOpt = (v: OptionValue | undefined) => patch(selMeta.id, (it) => { const opts = { ...(it.opts ?? {}) }; if (v === undefined || v === '') delete opts[o.key]; else opts[o.key] = v; return { ...it, opts: Object.keys(opts).length ? opts : undefined }; });
                  return (
                    <label className="f" key={o.key}><span className="lab">{o.label}</span>
                      {o.kind === 'choice'
                        ? <select value={String(cur ?? '')} onChange={(e) => setOpt(e.target.value)}>{(o.choices ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                        : o.kind === 'text' || o.kind === 'date'
                        ? <input type={o.kind} maxLength={o.kind === 'text' ? (o.max ?? 40) : undefined} value={typeof cur === 'string' ? cur : ''} onChange={(e) => setOpt(e.target.value)} />
                        : <input type="number" min={o.min} max={o.max} value={typeof cur === 'number' ? cur : ''} onChange={(e) => setOpt(e.target.value === '' ? undefined : Math.min(o.max ?? 99, Math.max(o.min ?? 1, Number(e.target.value))))} />}
                      {o.help && <span className="hint">{o.help}</span>}
                    </label>
                  );
                })}
                {selMeta.id === 'shortcuts' && <div className="lay-embed">{shortcutsEditor}</div>}
                {!needsSetup(selMeta) && selMeta.needs && <div className="lay-more"><button className="btn quiet" onClick={() => jump(selMeta.needs!.tab)}>Open this widget’s settings</button></div>}
              </div>
            ) : (
              <div className="lay-panel idle">
                <h3>Widgets</h3>
                <p className="help">Pick a tile to customize it, or add one from the list.</p>
                <input type="search" placeholder="Find a widget" aria-label="Find a widget" value={q} onChange={(e) => setQ(e.target.value)} />
                <ul className="lay-lib">
                  {library.map((m) => {
                    const at = find(m.id);
                    return (
                      <li key={m.id}>
                        <span><b>{m.title}</b><small>{at && at.page !== page ? `On ${title(at.page)}` : at?.page === page ? 'Hidden' : ''}{needsSetup(m) ? ' · not set up' : ''}</small></span>
                        <button className="btn" onClick={() => { move(m.id, page); setSel(m.id); }}>Add</button>
                      </li>
                    );
                  })}
                  {!library.length && <li className="none">Everything is already on this page.</li>}
                </ul>
              </div>
            )}
          </div>
        </div>
        {hidden.length > 0 && (
          <div className="lay-hidden"
            onDragOver={(e) => { if (drag) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (drag) patch(drag, (it) => ({ ...it, hidden: true })); setDrag(null); }}>
            <span className="lab">Hidden on this page</span>
            <div>{hidden.map((it) => tile(it, true))}</div>
          </div>
        )}
        {drag && <div className="lay-trash" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); patch(drag, (it) => ({ ...it, hidden: true })); setDrag(null); }}>Drop here to hide</div>}
      </section>
    </>
  );
}

function clean(it: Item): Item {
  const o: Item = { w: it.w };
  if (it.size) o.size = it.size;
  if (it.cols) o.cols = it.cols;
  if (it.rows) o.rows = it.rows;
  if (it.hidden) o.hidden = true;
  if (it.opts && Object.keys(it.opts).length) o.opts = it.opts;
  return o;
}
