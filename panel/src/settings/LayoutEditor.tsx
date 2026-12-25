import { IconChevronLeft, IconChevronRight } from '../icons';
import { GameParts, GameSettings } from './GameSettings';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { byCell, moveTo, place, stepTo, unpin, GRID_COLS, MAX_COLS, MAX_PAGES, MAX_ROWS, metaFor, newPageId, pageTitle, resolveFull, spanLabel, spanOf, WIDGETS, withSpan, type Cfg, type Item, type OptionValue, type PageId, type Span, type WidgetMeta } from '../catalog';

type Pages = Record<PageId, Item[]>;

/** Where a long name may break in a one-cell tile (a soft hyphen: it shows only when the word does break there). */
const soft = (t: string) => t.replace(/(micro|contain|count|stop|check|head|short|breath|pomo|cur|note|play)(?=phone|ers|down|watch|list|lines|cuts|ing|doro|rency|pad|er\b)/gi, '$1\u00AD');

/**
 * Arrange the phone like a homescreen: pick a page, drag each tile to the cell you want it in, pick a size, hide what
 * you do not want, and open a tile to change its own options. The preview is a schematic of the grid, not a copy of the data.
 */
export function LayoutEditor({ d, set, onSettings, onView, select, preview }: { d: Cfg; set: (path: string, value: unknown) => void; jump?: (tab: string) => void; shortcutsEditor?: ReactNode; onSettings: (id: string) => void; onView?: (page: PageId, wide: boolean) => void; select?: string | null; preview?: ReactNode }) {
  const cameras: { id: string; name: string }[] = (d.cameras?.items ?? []).filter((c: { id?: string }) => c.id).map((c: { id: string; name?: string }) => ({ id: c.id, name: c.name ?? c.id }));
  const res = resolveFull(d.layout, cameras);
  const pages: Pages = res.pages;
  const order = res.order;
  const [pageNow, setPage] = useState<PageId>(order[0]!);
  const page: PageId = order.includes(pageNow) ? pageNow : order[0]!;
  const [confirmDelete, setConfirmDelete] = useState(false);
  // the built-in game page: its own tab, with a live preview and what it shows (only while Steam games are on)
  const gameOn = !!d.controls?.steam;
  const [gameTab, setGameTab] = useState(false);
  const [gameIdle, setGameIdle] = useState(false);
  const onGame = gameOn && gameTab;
  const title = (p: PageId) => pageTitle(res, p);
  const [sel, setSel] = useState<string | null>(null);
  const [drag, setDrag] = useState<string | null>(null);
  // where in the dragged tile it was picked up (in cells), and the cell it would land in now
  const grab = useRef({ x: 0, y: 0 });
  const [dropAt, setDropAt] = useState<{ x: number; y: number } | null>(null);
  // the preview shows a landscape screen (8 x 4 cells) or a phone held upright (4 wide); the choice is remembered
  const [wide, setWideNow] = useState(() => localStorage.getItem('phonebox.layoutPreview') !== 'upright');
  // the arranging grid and the live picture take the same place, so the page is never shown twice
  const [looking, setLooking] = useState(false);
  const setWide = (v: boolean) => { setWideNow(v); try { localStorage.setItem('phonebox.layoutPreview', v ? 'landscape' : 'upright'); } catch { /* private mode */ } };
  const q: string = '';
  const [pick, setPick] = useState('');
  // a tile being sized by its corner: shown at once, saved when the pointer is released
  const [ghost, setGhost] = useState<{ id: string; cols: number; rows: number } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const previewCols = wide ? GRID_COLS : GRID_COLS / 2;
  // the live preview above follows the page and orientation shown here
  useEffect(() => { onView?.(onGame ? (gameIdle ? 'game:idle' : 'game') : page, wide); }, [page, wide, onGame, gameIdle]); // eslint-disable-line react-hooks/exhaustive-deps
  // arriving from the Widgets page with a widget to show: open its page and select it
  useEffect(() => {
    if (!select) return;
    for (const p of order) if ((pages[p] ?? []).some((x) => x.w === select)) { setPage(p); setSel(select); break; }
  }, [select]); // eslint-disable-line react-hooks/exhaustive-deps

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
  /** Moves a widget to a page, where it takes the first free space, and makes sure it is shown. */
  const move = (id: string, to: PageId) => {
    const at = find(id); if (!at) return;
    const next = clone();
    const [it] = next[at.page].splice(at.i, 1);
    if (!it) return;
    delete it.hidden;
    next[to].push(at.page === to && !(pages[at.page] ?? [])[at.i]?.hidden ? it : unpin(it));
    commit(next);
  };
  /** Puts a widget of this page in a cell; the others stay where they are. */
  /** Saves a new arrangement of this page; a refused move comes back as the same list and saves nothing. */
  const arranged = (was: Item[], now: Item[]) => { if (now !== was) commit({ ...clone(), [page]: now.map(clean) }); };
  const putAt = (id: string, x: number, y: number) => { const was = pages[page] ?? []; arranged(was, moveTo(was, id, x, y, cameras)); };
  const step = (id: string, dx: number, dy: number) => { const was = pages[page] ?? []; arranged(was, stepTo(was, id, dx, dy, cameras)); };
  const pinned = (pages[page] ?? []).some((x) => x.x !== undefined);
  const fits = (id: string, x: number, y: number, sp?: Span) => { const was = pages[page] ?? []; return moveTo(was, id, x, y, cameras, sp) !== was; };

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
    const moved = (next[page] ?? []).map((it) => ({ ...unpin(it), hidden: true }));
    delete next[page];
    next[rest[0]!] = [...(next[rest[0]!] ?? []), ...moved];
    const names = { ...res.names }; delete names[page];
    commit(next, { order: rest, names });
    setPage(rest[0]!); setSel(null); setConfirmDelete(false);
  };

  const spots = place(pages[page] ?? [], cameras);
  const visible = byCell((pages[page] ?? []).filter((x) => !x.hidden), cameras);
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

  const setSpan = (id: string, m: WidgetMeta, sp: Span) => {
    // on a page with chosen cells the resized widget keeps its own, and what it grows over moves out of the way
    const at = spots.get(id);
    if (!at || !pinned) return patch(id, (it) => withSpan(it, m, sp));
    const was = pages[page] ?? [];
    arranged(was, moveTo(was, id, at.x, at.y, cameras, sp));
  };

  /** The cell under the pointer, allowing for where the tile was picked up. */
  const cellAt = (e: React.DragEvent, id: string) => {
    const grid = gridRef.current, sp = spots.get(id);
    if (!grid || !sp) return null;
    const g = grid.getBoundingClientRect(), gap = 8;
    const cw = (g.width - gap * (GRID_COLS - 1)) / GRID_COLS, rh = parseFloat(getComputedStyle(grid).gridAutoRows) || 70;
    const x = Math.floor((e.clientX - g.left) / (cw + gap)) - grab.current.x, y = Math.floor((e.clientY - g.top) / (rh + gap)) - grab.current.y;
    return { x: Math.min(GRID_COLS - sp.cols, Math.max(0, x)), y: Math.max(0, y) };
  };
  const endDrag = () => { setDrag(null); setDropAt(null); };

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
    let last: Span = start;
    const compute = (ev: PointerEvent): Span => {
      let cols = Math.min(MAX_COLS, Math.max(1, Math.round((ev.clientX - t.left + gap) / (cw + gap))));
      const rows = Math.min(MAX_ROWS, Math.max(1, Math.round((ev.clientY - t.top + gap) / (rh + gap))));
      // the upright preview has half as many columns: each of its cells is two landscape cells, and an odd width set in the landscape preview is kept unless the tile is resized
      if (previewCols < GRID_COLS) cols = Math.ceil(start.cols / 2) === cols ? start.cols : Math.min(MAX_COLS, cols * 2);
      // on a page with chosen cells the corner stops where it would overlap a neighbour
      const at = spots.get(it.w);
      if (pinned && at && !fits(it.w, at.x, at.y, { cols, rows })) return last;
      return (last = { cols, rows });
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
    const at = spots.get(it.w);
    // landscape is the phone's own grid, so each tile sits in its cell; upright flows them in the same order
    const cell = dim ? undefined : wide && at ? { gridColumn: `${at.x + 1} / span ${live.cols}`, gridRow: `${at.y + 1} / span ${live.rows}` } : { gridColumn: `span ${Math.ceil(live.cols / 2)}`, gridRow: `span ${live.rows}` };
    return (
      <div className="lt-cell" key={it.w} style={cell} data-dim={dim || undefined}>
      <button
        type="button" draggable={!ghost} data-sel={sel === it.w} data-dim={dim || needsSetup(m)} data-sizing={ghost?.id === it.w} data-few={live.cols * live.rows <= 3}
        className="lt" aria-pressed={sel === it.w}
        aria-label={`${m.title}, ${label}${it.hidden ? ', hidden' : ''}${needsSetup(m) ? ', not set up yet' : ''}. Drag to any cell, arrow keys to move, shift and arrow keys to resize.`}
        onClick={() => setSel(it.w)}
        onDragStart={(e) => {
          const t = e.currentTarget.getBoundingClientRect();
          grab.current = { x: Math.floor((e.clientX - t.left) / (t.width / live.cols)), y: Math.floor((e.clientY - t.top) / (t.height / live.rows)) };
          setDrag(it.w); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', it.w);
        }}
        onDragEnd={endDrag}
        onDragOver={(e) => { if (!wide && drag && drag !== it.w) e.preventDefault(); }}
        onDrop={(e) => { if (wide) return; e.preventDefault(); e.stopPropagation(); if (drag && at) putAt(drag, at.x, at.y); endDrag(); }}
        onKeyDown={(e) => {
          const arrows = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
          if (!arrows.includes(e.key)) return;
          e.preventDefault();
          if (e.shiftKey) {
            const cur = spanOf(it, m);
            const d = e.key === 'ArrowRight' ? { cols: 1, rows: 0 } : e.key === 'ArrowLeft' ? { cols: -1, rows: 0 } : e.key === 'ArrowDown' ? { cols: 0, rows: 1 } : { cols: 0, rows: -1 };
            setSpan(it.w, m, { cols: Math.min(MAX_COLS, Math.max(1, cur.cols + d.cols)), rows: Math.min(MAX_ROWS, Math.max(1, cur.rows + d.rows)) });
          } else step(it.w, e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0);
        }}
      >
        <b>{soft(m.title)}</b>
        <small>{needsSetup(m) ? 'Not set up' : ghost?.id === it.w ? label : m.blurb}</small>
        {!dim && <span className="lt-grip" role="presentation" title="Drag to resize" onPointerDown={(e) => startResize(e, it, m)} onMouseDown={(e) => e.stopPropagation()} />}
      </button>
      {!dim && (
        <span className="lt-acts">
          <button type="button" className="lt-act" aria-label={`${m.title} settings`} title="Widget settings" onClick={() => onSettings(it.w)}>
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" strokeWidth="2" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
          <button type="button" className="lt-act" aria-label={`Remove ${m.title} from this page`} title="Remove from this page" onClick={() => removeTile(it.w)}>
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>
          </button>
        </span>
      )}
      </div>
    );
  };

  const removeTile = (id: string) => { patch(id, (x) => ({ ...x, hidden: true })); if (sel === id) setSel(null); };
  return (
    <section className="card wide layed" data-card="Phone layout" tabIndex={-1}>
      <div className="lay-bar">
        <div className="lay-pages" role="tablist" aria-label="Phone pages">
          {order.map((p) => (
            <button
              key={p} role="tab" aria-selected={!onGame && page === p} className="lp" data-drop={drag !== null}
              onClick={() => { setPage(p); setGameTab(false); setConfirmDelete(false); setSel(null); }}
              onDragOver={(e) => { if (drag) e.preventDefault(); }}
              onDrop={(e) => { e.preventDefault(); if (drag && p !== page) { move(drag, p); setPage(p); } endDrag(); }}
            >{title(p)}<small>{(pages[p] ?? []).filter((x) => !x.hidden).length}</small></button>
          ))}
          {order.length < MAX_PAGES && <button className="lp add" onClick={addPage} aria-label="Add a page">+ Page</button>}
          {gameOn && <button role="tab" aria-selected={onGame} className="lp game" onClick={() => { setGameTab(true); setSel(null); }}>Game page</button>}
        </div>
        <div className="lay-views">
        {!onGame && preview && (
          <div className="seg" role="radiogroup" aria-label="View">
            <button role="radio" aria-checked={!looking} onClick={() => setLooking(false)}>Arrange</button>
            <button role="radio" aria-checked={looking} onClick={() => setLooking(true)}>Preview</button>
          </div>
        )}
        <div className="seg" role="radiogroup" aria-label="Phone held">
          <button role="radio" aria-checked={wide} onClick={() => setWide(true)}>Landscape</button>
          <button role="radio" aria-checked={!wide} onClick={() => setWide(false)}>Upright</button>
        </div>
        </div>
      </div>
      {onGame ? <GameLayout d={d} set={set} preview={preview} idle={gameIdle} setIdle={setGameIdle} /> : (<>
      <div className="lay-pagebar">
        <input className="lay-name" type="text" maxLength={20} aria-label="Page name" value={res.names[page] ?? ''} placeholder={`Name this page (${title(page)})`} onChange={(e) => renamePage(e.target.value)} />
        <button className="btn quiet" disabled={order.indexOf(page) === 0} onClick={() => shiftPage(-1)} aria-label="Move this page earlier"><IconChevronLeft size={16} />Earlier</button>
        <button className="btn quiet" disabled={order.indexOf(page) === order.length - 1} onClick={() => shiftPage(1)} aria-label="Move this page later">Later<IconChevronRight size={16} /></button>
        <button className="btn quiet" disabled={order.length <= 1} onClick={() => (confirmDelete ? deletePage() : (setConfirmDelete(true), window.setTimeout(() => setConfirmDelete(false), 4000)))}>{confirmDelete ? 'Click again to delete' : 'Delete page'}</button>
        <span className="lay-spacer" />
        <div className="lay-add">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Add a widget to this page">
            <option value="">Add a widget…</option>
            {library.slice().sort((a, b) => a.title.localeCompare(b.title)).map((m) => {
              const at = find(m.id);
              const elsewhere = at && at.page !== page && !(pages[at.page] ?? [])[at.i]?.hidden;
              return <option key={m.id} value={m.id}>{m.title}{elsewhere ? ` (moves from ${title(at!.page)})` : ''}{needsSetup(m) ? ' · needs setting up' : ''}</option>;
            })}
          </select>
          <button className="btn primary" disabled={!pick} onClick={() => { move(pick, page); setSel(pick); setPick(''); }}>Add</button>
        </div>
      </div>
      {looking && preview}
      <div hidden={looking} className="lay-body" data-side={!!(selMeta && selItem) || undefined}>
        <div className="lay-phone" data-wide={wide}>
          <div
            ref={gridRef} className="lay-grid" data-wide={wide} aria-label={`${title(page)}`}
            onDragOver={(e) => {
              if (!drag || !wide) return;
              e.preventDefault();
              const c = cellAt(e, drag);
              setDropAt((cur) => (cur && c && cur.x === c.x && cur.y === c.y ? cur : c));
            }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropAt(null); }}
            onDrop={(e) => { e.preventDefault(); if (drag && wide) { const c = cellAt(e, drag); if (c) putAt(drag, c.x, c.y); } endDrag(); }}
          >
            {visible.map((it) => tile(it))}
            {wide && drag && dropAt && spots.get(drag) && <span className="lt-drop" aria-hidden="true" data-no={!fits(drag, dropAt.x, dropAt.y) || undefined} style={{ gridColumn: `${dropAt.x + 1} / span ${spots.get(drag)!.cols}`, gridRow: `${dropAt.y + 1} / span ${spots.get(drag)!.rows}` }} />}
            {!visible.length && <div className="lay-empty">Nothing on this page yet. Pick a widget from “Add a widget”.</div>}
          </div>
        </div>
        <div className="lay-side">
          {selMeta && selItem ? (
            <div className="lay-panel">
              <div className="top"><h3>{selMeta.title}</h3><button className="btn quiet" onClick={() => setSel(null)}>Done</button></div>
              {needsSetup(selMeta) && <div className="warnline">Not set up yet, so the phone leaves it out. The preview shows sample data.</div>}
              <button className="btn primary" onClick={() => onSettings(selMeta.id)}>{needsSetup(selMeta) ? 'Set it up' : 'Widget settings'}</button>
              <p className="help">Size {spanLabel(spanOf(selItem, selMeta))}. Drag the tile’s corner, or hold Shift with the arrow keys.</p>
              <label className="f"><span className="lab">Page</span>
                <select value={selAt!.page} onChange={(e) => { const to = e.target.value as PageId; move(selMeta.id, to); setPage(to); }}>
                  {order.map((p) => <option key={p} value={p}>{title(p)}</option>)}
                </select>
              </label>
              <div className="lay-move">
                <button className="btn" onClick={() => step(selMeta.id, -1, 0)}>Left</button>
                <button className="btn" onClick={() => step(selMeta.id, 1, 0)}>Right</button>
                <button className="btn" onClick={() => step(selMeta.id, 0, -1)}>Up</button>
                <button className="btn" onClick={() => step(selMeta.id, 0, 1)}>Down</button>
              </div>
              <button className="btn danger" onClick={() => removeTile(selMeta.id)}>Remove from this page</button>
            </div>
          ) : (
            <div className="lay-panel idle"><p className="help">Drag a tile to an empty cell, or onto one its size to swap them. Select one to open its settings, move it to another page or remove it.</p></div>
          )}
        </div>
      </div>
      {drag && <div className="lay-trash" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); removeTile(drag); endDrag(); }}>Drop here to remove it from the page</div>}
      <div className="row-btns end"><button className="btn quiet" disabled={!d.layout} onClick={() => { set('layout', undefined); setSel(null); }}>Reset to the original layout</button></div>
      </>)}
    </section>
  );
}

function clean(it: Item): Item {
  const o: Item = { w: it.w };
  if (it.size) o.size = it.size;
  if (it.cols) o.cols = it.cols;
  if (it.rows) o.rows = it.rows;
  if (it.hidden) o.hidden = true;
  else if (it.x !== undefined && it.y !== undefined) { o.x = it.x; o.y = it.y; }
  if (it.opts && Object.keys(it.opts).length) o.opts = it.opts;
  return o;
}

/** The game page in Settings: the preview first, what it shows under it, and the rest folded away. */
function GameLayout({ d, set, preview, idle, setIdle }: { d: Cfg; set: (path: string, value: unknown) => void; preview?: ReactNode; idle: boolean; setIdle: (v: boolean) => void }) {
  return (
    <>
      <div className="seg game-view" role="radiogroup" aria-label="Show the game page">
        <button role="radio" aria-checked={!idle} onClick={() => setIdle(false)}>While playing</button>
        <button role="radio" aria-checked={idle} onClick={() => setIdle(true)}>When nothing is playing</button>
      </div>
      {preview}
      <GameParts d={d} set={set} idle={idle} />
      <GameSettings d={d} set={set} />
    </>
  );
}
