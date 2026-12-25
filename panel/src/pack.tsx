import { useContext, useEffect, useState, type ReactNode } from 'react';
import { PageActive } from './active';
import { Dialog } from './a11y';
import { leave } from './motion';
import type { State } from './api';
import { metaFor, place, spanOf, type Item, type PageId } from './catalog';
import { Spark } from './extras';
import { IconCheck, IconClose, IconMinus, IconMoon, IconPlus, IconSun, WeatherIcon } from './icons';
import { level, Tile, type Level } from './tiles';
import { formatRate } from './widgets';

/** The current time, refreshed while this page is on screen. Nothing here needs to be finer than half a minute. */
function useNow(ms = 30_000): Date {
  const on = useContext(PageActive);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!on) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(id);
  }, [ms, on]);
  return now;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clock = (hhmm: string, h24: boolean) => {
  if (h24) return hhmm;
  const h = Number(hhmm.slice(0, 2));
  return `${h % 12 || 12}:${hhmm.slice(3, 5)} ${h < 12 ? 'AM' : 'PM'}`;
};
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const clean = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

function loadJson<T>(key: string, fallback: T): T {
  try { const v = JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; return v ?? fallback; } catch { return fallback; }
}

// ------------------------------------------------------------------------------------------- one metric
interface Metric { label: string; text: string; pct: number; lvl: Level; tint: string; series?: number[]; max?: number }

function metricOf(s: State, key: string): Metric | null {
  const m = s.metrics, g = s.gpu?.[0], h = s.history;
  switch (key) {
    case 'memory': return { label: 'Memory', text: `${m.memUsedPercent}%`, pct: m.memUsedPercent, lvl: level(m.memUsedPercent, 80, 92), tint: 'm-mem', series: h?.mem, max: 100 };
    case 'gpu': return g ? { label: 'GPU', text: `${g.loadPercent}%`, pct: g.loadPercent, lvl: level(g.loadPercent, 80, 95), tint: 'm-gpu' } : null;
    case 'gpuTemp': return g && g.tempC !== null ? { label: 'GPU temp', text: `${g.tempC}°`, pct: g.tempC, lvl: level(g.tempC, 80, 90), tint: 'm-gpu' } : null;
    case 'disk': {
      const d = s.disks?.length ? [...s.disks].sort((a, b) => b.usedPercent - a.usedPercent)[0]! : null;
      return d ? { label: `Drive ${d.name}`, text: `${d.usedPercent}%`, pct: d.usedPercent, lvl: level(d.usedPercent, 80, 90), tint: 'm-disk' } : null;
    }
    case 'battery': return s.battery ? { label: 'Battery', text: `${s.battery.percent}%`, pct: s.battery.percent, lvl: s.battery.charging ? '' : s.battery.percent <= 15 ? 'crit' : s.battery.percent <= 30 ? 'warn' : '', tint: 'm-disk' } : null;
    case 'down': return s.net ? { label: 'Download', text: formatRate(s.net.rxBps), pct: 0, lvl: '', tint: 'm-net', series: h?.rx } : null;
    case 'up': return s.net ? { label: 'Upload', text: formatRate(s.net.txBps), pct: 0, lvl: '', tint: 'm-net', series: h?.tx } : null;
    default: return { label: 'CPU', text: `${m.cpuPercent}%`, pct: m.cpuPercent, lvl: level(m.cpuPercent, 70, 90), tint: 'm-cpu', series: h?.cpu, max: 100 };
  }
}

const noData = (label: string, className: string) => <Tile label={label} className={className}><div className="dim empty-note">No data from this PC.</div></Tile>;

export function GaugeTile({ state, metric, className = '' }: { state: State; metric: string; className?: string }) {
  const x = metricOf(state, metric);
  if (!x) return noData('Big gauge', className);
  const pct = Math.max(0, Math.min(100, x.pct));
  return (
    <Tile label={x.label} className={`gauge-tile ${x.tint} ${className}`} lamp={x.lvl}>
      <svg className={`gauge ${x.lvl}`} viewBox="0 0 100 80" role="img" aria-label={`${x.label} ${x.text}`}>
        <path className="g-track" pathLength={100} d="M14 72A42 42 0 1 1 86 72" />
        {pct > 0 && <path className="g-fill" pathLength={100} strokeDasharray={`${pct} 100`} d="M14 72A42 42 0 1 1 86 72" />}
        <text x="50" y="58" textAnchor="middle">{x.text}</text>
      </svg>
    </Tile>
  );
}

export function StatChartTile({ state, metric, className = '' }: { state: State; metric: string; className?: string }) {
  const x = metricOf(state, metric);
  if (!x) return noData('Stat with chart', className);
  return (
    <Tile label={x.label} className={`statf ${x.tint} ${className}`} lamp={x.lvl}>
      <div className="big">{x.text}</div>
      {x.series && x.series.length >= 2 && <Spark values={x.series} max={x.max} label={`${x.label} over the last minutes`} />}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- sky
export function ForecastTile({ state, width, className = '' }: { state: State; width?: number; className?: string }) {
  const days = state.weather?.days;
  if (!days?.length) return null;
  const count = Math.max(1, Math.min(days.length, width ? Math.floor((width - 16) / 58) : 5));
  const today = dayKey(new Date());
  return (
    <Tile label="Forecast" className={className}>
      <div className="fc">
        {days.slice(0, count).map((d) => (
          <div className="fc-day" key={d.date} aria-label={`${d.date}: ${d.text}, high ${d.high}, low ${d.low}`}>
            <span className="fc-n">{d.date === today ? 'Today' : new Date(`${d.date}T12:00`).toLocaleDateString([], { weekday: 'short' })}</span>
            <WeatherIcon kind={d.text} size={26} />
            <span className="fc-h">{d.high}°</span>
            <span className="fc-l">{d.low}°</span>
          </div>
        ))}
      </div>
    </Tile>
  );
}

export function SunTile({ state, clock24, className = '' }: { state: State; clock24: boolean; className?: string }) {
  const now = useNow();
  const today = dayKey(now);
  const d = state.weather?.days?.find((x) => x.date === today);
  const rise = d?.sunrise ?? (state.prayer?.date === today ? state.prayer.times.sunrise : null);
  const set = d?.sunset ?? (state.prayer?.date === today ? state.prayer.times.maghrib : null);
  if (!rise || !set) return null;
  const a = minutes(rise), b = minutes(set), cur = now.getHours() * 60 + now.getMinutes();
  const up = cur >= a && cur < b;
  const t = Math.max(0, Math.min(1, (cur - a) / Math.max(1, b - a)));
  const px = 50 - 42 * Math.cos(Math.PI * t), py = 48 - 42 * Math.sin(Math.PI * t);
  const len = b - a;
  return (
    <Tile label="Sun" className={`sun-tile ${className}`}>
      <svg className="sun-arc" viewBox="0 0 100 54" aria-hidden="true">
        <path className="g-track" d="M8 48A42 42 0 0 1 92 48" />
        {up && <path className="g-fill" d="M8 48A42 42 0 0 1 92 48" pathLength={100} strokeDasharray={`${t * 100} 100`} />}
        {up && <circle className="sun-dot" cx={px} cy={py} r="5" />}
      </svg>
      <div className="sun-row"><span><IconSun size={15} /> {clock(rise, clock24)}</span><span><IconMoon size={15} /> {clock(set, clock24)}</span></div>
      <div className="dim sun-sub">{Math.floor(len / 60)}h {String(len % 60).padStart(2, '0')}m of daylight{d?.uv !== null && d?.uv !== undefined ? ` · UV ${d.uv}` : ''}</div>
    </Tile>
  );
}

const SYNODIC = 29.530588853;
const NEW_MOON_MS = Date.UTC(2000, 0, 6, 18, 14);
const PHASES = ['New moon', 'Waxing crescent', 'First quarter', 'Waxing gibbous', 'Full moon', 'Waning gibbous', 'Last quarter', 'Waning crescent'];

/** Where the moon is in its cycle, 0 (new) to 1. Accurate to within a few hours, which is enough to name the phase. */
export function moonPhase(at: Date): number {
  const days = (at.getTime() - NEW_MOON_MS) / 86_400_000;
  return ((days % SYNODIC) + SYNODIC) % SYNODIC / SYNODIC;
}

/** Just past full, the last full moon says more than the next one, four weeks off. */
function fullMoon(p: number, toFull: number): string {
  const ago = Math.round((p - 0.5) * SYNODIC), days = (k: number) => `${k} day${k === 1 ? '' : 's'}`;
  return toFull === 0 || ago === 0 ? 'Full tonight' : ago > 0 && ago <= 3 ? `Full ${days(ago)} ago` : `Full in ${days(toFull)}`;
}

export function MoonTile({ className = '' }: { className?: string }) {
  const now = useNow(600_000);
  const p = moonPhase(now);
  const lit = Math.round(((1 - Math.cos(2 * Math.PI * p)) / 2) * 100);
  const name = PHASES[Math.floor(p * 8 + 0.5) % 8]!;
  const toFull = Math.round(((1.5 - p) % 1) * SYNODIC);
  const r = 40, rx = Math.abs(Math.cos(2 * Math.PI * p)) * r;
  const waxing = p < 0.5;
  const crescent = p < 0.25 || p > 0.75;
  const edge = waxing ? (crescent ? 0 : 1) : (crescent ? 1 : 0);
  return (
    <Tile label="Moon" className={`moon-tile ${className}`}>
      <div className="moon-body">
        <svg viewBox="-44 -44 88 88" role="img" aria-label={`${name}, ${lit}% lit`}>
          <circle className="moon-dark" r={r} />
          <path className="moon-lit" d={`M0 ${-r}A${r} ${r} 0 0 ${waxing ? 1 : 0} 0 ${r}A${rx.toFixed(2)} ${r} 0 0 ${edge} 0 ${-r}Z`} />
        </svg>
        <div className="moon-text"><b>{name}</b><span className="dim">{lit}% lit</span><span className="dim extra">{fullMoon(p, toFull)}</span></div>
      </div>
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- dates
export function MonthTile({ state, start, width, height, className = '' }: { state: State | null; start: unknown; width?: number; height?: number; className?: string }) {
  const now = useNow(60_000);
  const offset = start === 'sun' ? 0 : start === 'sat' ? 6 : 1;
  const today = dayKey(now);
  const marked = new Set((state?.calendar?.events ?? []).map((e) => (e.allDay ? e.start.slice(0, 10) : dayKey(new Date(e.start)))));
  const heads = Array.from({ length: 7 }, (_, i) => new Date(2023, 0, 1 + ((i + offset) % 7)).toLocaleDateString([], { weekday: 'narrow' }));
  const cell = (d: Date, dim = false) => {
    const k = dayKey(d);
    return <span key={k} className="mc" data-today={k === today ? '' : undefined} data-out={dim ? '' : undefined} data-event={marked.has(k) ? '' : undefined}>{d.getDate()}</span>;
  };
  const mode = width && height ? (height >= 230 && width >= 190 ? 'full' : width >= 230 && height >= 110 ? 'week' : 'day') : 'full';
  if (mode === 'day') {
    return <Tile label={now.toLocaleDateString([], { month: 'long' })} icon={null} className={`month-tile ${className}`}><div className="big">{now.getDate()}</div><div className="dim">{now.toLocaleDateString([], { weekday: 'long' })}</div></Tile>;
  }
  const y = now.getFullYear(), m = now.getMonth();
  if (mode === 'week') {
    const back = (now.getDay() - offset + 7) % 7;
    return (
      <Tile label={now.toLocaleDateString([], { month: 'long', year: 'numeric' })} icon={null} className={`month-tile ${className}`}>
        <div className="mgrid">{heads.map((h, i) => <span className="mh" key={i}>{h}</span>)}{Array.from({ length: 7 }, (_, i) => cell(new Date(y, m, now.getDate() - back + i)))}</div>
      </Tile>
    );
  }
  const lead = (new Date(y, m, 1).getDay() - offset + 7) % 7;
  const total = new Date(y, m + 1, 0).getDate();
  const rows = Math.ceil((lead + total) / 7);
  return (
    <Tile label={now.toLocaleDateString([], { month: 'long', year: 'numeric' })} icon={null} className={`month-tile ${className}`}>
      <div className="mgrid" style={{ gridTemplateRows: `auto repeat(${rows}, 1fr)` }}>
        {heads.map((h, i) => <span className="mh" key={i}>{h}</span>)}
        {Array.from({ length: rows * 7 }, (_, i) => { const d = new Date(y, m, 1 - lead + i); return cell(d, d.getMonth() !== m); })}
      </div>
    </Tile>
  );
}

export function CountdownTile({ date, name, className = '' }: { date: unknown; name: unknown; className?: string }) {
  const now = useNow(60_000);
  const text = clean(date), title = clean(name) || 'Countdown';
  const target = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00`) : null;
  if (!target || Number.isNaN(target.getTime())) return <Tile label={title} className={className}><div className="dim empty-note">Choose a date in Settings, Layout.</div></Tile>;
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const n = Math.round((target.getTime() - a.getTime()) / 86_400_000);
  const when = target.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <Tile label={title} className={`cd-tile ${className}`}>
      <div className="big">{n === 0 ? 'Today' : Math.abs(n)}</div>
      <div className="dim">{n === 0 ? when : `${Math.abs(n) === 1 ? 'day' : 'days'} ${n > 0 ? 'to go' : 'ago'}`}</div>
      {n !== 0 && <div className="dim extra">{when}</div>}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- kept on the phone
interface Todo { id: number; text: string; done: boolean }
const LIST_KEY = 'phonebox.checklist';
const COUNT_KEY = 'phonebox.counter';

/** the app writes these too when it draws the tile itself */
function useStored(key: string, read: () => void) {
  useEffect(() => {
    const on = (e: StorageEvent) => { if (e.key === key) read(); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  });
}

export function ChecklistTile({ className = '' }: { className?: string }) {
  const stored = () => {
    const raw = loadJson<unknown>(LIST_KEY, []);
    return Array.isArray(raw) ? (raw as Todo[]).filter((x) => x && typeof x.text === 'string').slice(0, 40) : [];
  };
  const [items, setItems] = useState<Todo[]>(stored);
  useStored(LIST_KEY, () => setItems(stored()));
  const [draft, setDraft] = useState('');
  useEffect(() => { localStorage.setItem(LIST_KEY, JSON.stringify(items)); }, [items]);
  const add = () => {
    const text = draft.trim();
    if (!text || items.length >= 40) return;
    setItems([...items, { id: Date.now(), text, done: false }]);
    setDraft('');
  };
  const doneCount = items.filter((x) => x.done).length;
  return (
    <Tile label={items.length ? `Checklist · ${doneCount}/${items.length}` : 'Checklist'} live={false} className={`check-tile ${className}`}>
      <ul className="todo">
        {items.map((x) => (
          <li key={x.id} data-done={x.done ? '' : undefined}>
            <button className="todo-t" aria-pressed={x.done} onClick={() => setItems(items.map((y) => (y.id === x.id ? { ...y, done: !y.done } : y)))}><i aria-hidden="true">{x.done && <IconCheck size={14} />}</i><span>{x.text}</span></button>
            {x.done && <button className="todo-x" aria-label={`Remove ${x.text}`} onClick={(e) => leave([e.currentTarget.closest('li')], () => setItems((l) => l.filter((y) => y.id !== x.id)))}><IconClose size={15} /></button>}
          </li>
        ))}
      </ul>
      <form className="todo-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input aria-label="New item" value={draft} maxLength={60} placeholder="New item" onChange={(e) => setDraft(e.target.value)} />
        <button aria-label="Add item" disabled={!draft.trim()}><IconPlus size={18} /></button>
      </form>
    </Tile>
  );
}

export function CounterTile({ name, step, className = '' }: { name: unknown; step: unknown; className?: string }) {
  const stored = () => { const v = loadJson<unknown>(COUNT_KEY, 0); return typeof v === 'number' && Number.isFinite(v) ? v : 0; };
  const [n, setN] = useState(stored);
  useStored(COUNT_KEY, () => setN(stored()));
  const [sure, setSure] = useState(false);
  const by = typeof step === 'number' && step > 0 ? step : 1;
  useEffect(() => { localStorage.setItem(COUNT_KEY, JSON.stringify(n)); }, [n]);
  useEffect(() => {
    if (!sure) return;
    const id = window.setTimeout(() => setSure(false), 3000);
    return () => window.clearTimeout(id);
  }, [sure]);
  return (
    <Tile label={clean(name) || 'Counter'} live={false} className={`count-tile ${className}`}>
      <button className="count-n big" aria-label={sure ? `Tap again to reset ${n}` : `Count ${n}. Tap to reset.`} onClick={() => { if (sure) { setN(0); setSure(false); } else if (n !== 0) setSure(true); }}>{sure ? 'Reset?' : n.toLocaleString()}</button>
      <div className="count-keys">
        <button aria-label={`Subtract ${by}`} onClick={() => setN(n - by)}><IconMinus size={20} /></button>
        <button aria-label={`Add ${by}`} onClick={() => setN(n + by)}><IconPlus size={20} /></button>
      </div>
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- page overview
/** Every page as a small map of its tiles. Tap one to go there. */
export function PageOverview({ order, title, items, cameras, page, onPick, onClose }: { order: PageId[]; title: (p: PageId) => string; items: (p: PageId) => Item[]; cameras: { id: string; name: string }[]; page: PageId; onPick: (p: PageId) => void; onClose: () => void }) {
  return (
    <Dialog title="Pages" onClose={onClose} className="sheet overview">
      <div className="ov-grid">
        {order.map((p) => {
          const spots = place(items(p), cameras);
          const tiles: ReactNode[] = items(p).filter((x) => !x.hidden).flatMap((x) => {
            const m = metaFor(x.w, cameras);
            if (!m) return [];
            const s = spanOf(x, m);
            const at = x.x === undefined ? undefined : spots.get(x.w);
            return [<i key={x.w} style={{ gridColumn: `${at ? `${at.x + 1} / ` : ''}span ${s.cols}`, gridRow: `${at ? `${at.y + 1} / ` : ''}span ${s.rows}` }} />];
          });
          return (
            <button key={p} className="ov-page" aria-current={p === page ? 'page' : undefined} onClick={() => onPick(p)}>
              <span className="ov-map" aria-hidden="true">{tiles}</span>
              <span className="ov-name">{title(p)}</span>
            </button>
          );
        })}
      </div>
    </Dialog>
  );
}
