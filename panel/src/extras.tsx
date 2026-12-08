import { useEffect, useState } from 'react';
import type { Notice, State } from './api';
import { leave } from './motion';
import { IconBolt, IconClose } from './icons';
import { level, Meter, Tile } from './tiles';
import { formatRate } from './widgets';

/** Ticks the component every `ms`, so clocks and progress bars move without a data refresh. */
function useTick(ms: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}

// ------------------------------------------------------------------------------------------- trend charts
const rate = (bytesPerSec: number) => formatRate(bytesPerSec); // (called later: extras and widgets import each other) —  the same unit as the Network widget (bits per second, as download apps show it)

/** A small area chart. The line keeps one thickness however wide the tile is. */
export function Spark({ values, max, label }: { values: number[]; max?: number; label: string }) {
  const top = Math.max(max ?? 0, ...values, 1);
  const pts = values.length > 1 ? values : [0, ...values, 0];
  const x = (i: number) => (i / (pts.length - 1)) * 100;
  const y = (v: number) => 22 - (Math.min(v, top) / top) * 20;
  const line = pts.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  return (
    <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label={label}>
      <polygon className="s-area" points={`0,24 ${line} 100,24`} />
      <polyline className="s-line" points={line} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** CPU, memory and network over the last few minutes: three rows, each a chart and today's number. */
export function TrendsTile({ state, className = '' }: { state: State; className?: string }) {
  const h = state.history;
  if (!h || h.cpu.length < 2) return null;
  const rx = h.rx;
  const rows: { name: string; tint: string; values: number[]; max?: number; now: string; label: string }[] = [
    { name: 'CPU', tint: 'm-cpu', values: h.cpu, max: 100, now: `${state.metrics.cpuPercent}%`, label: 'CPU over the last minutes' },
    { name: 'Memory', tint: 'm-mem', values: h.mem, max: 100, now: `${state.metrics.memUsedPercent}%`, label: 'Memory over the last minutes' },
    ...(state.net ? [{ name: 'Down', tint: 'm-net', values: rx, now: rate(state.net.rxBps), label: 'Download speed over the last minutes' }] : []),
  ];
  const mins = Math.max(1, Math.round((h.cpu.length * h.stepSec) / 60));
  return (
    <Tile label={`Trends · last ${mins} min`} className={`trends ${className}`} amb="scan" lv={state.metrics.cpuPercent / 100}>
      {rows.map((r) => (
        <div className={`trend ${r.tint}`} key={r.name}>
          <span className="name">{r.name}</span>
          <Spark values={r.values} max={r.max} label={r.label} />
          <span className="now">{r.now}</span>
        </div>
      ))}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- time progress
const startOf = (d: Date, unit: 'day' | 'week' | 'month' | 'year'): [Date, Date] => {
  const a = new Date(d);
  const b = new Date(d);
  if (unit === 'day') { a.setHours(0, 0, 0, 0); b.setTime(a.getTime()); b.setDate(b.getDate() + 1); }
  else if (unit === 'week') { a.setHours(0, 0, 0, 0); a.setDate(a.getDate() - ((a.getDay() + 6) % 7)); b.setTime(a.getTime()); b.setDate(b.getDate() + 7); } // weeks start on Monday
  else if (unit === 'month') { a.setDate(1); a.setHours(0, 0, 0, 0); b.setTime(a.getTime()); b.setMonth(b.getMonth() + 1); }
  else { a.setMonth(0, 1); a.setHours(0, 0, 0, 0); b.setTime(a.getTime()); b.setFullYear(b.getFullYear() + 1); }
  return [a, b];
};
export const progressOf = (now: Date, unit: 'day' | 'week' | 'month' | 'year'): number => {
  const [a, b] = startOf(now, unit);
  return Math.min(100, Math.max(0, ((now.getTime() - a.getTime()) / (b.getTime() - a.getTime())) * 100));
};

/** How far through the day, week, month and year we are. Runs on the phone; needs nothing from the PC. */
export function ProgressTile({ rows = 4, className = '' }: { rows?: number; className?: string }) {
  const now = useTick(30_000);
  const all = [['Day', 'day'], ['Week', 'week'], ['Month', 'month'], ['Year', 'year']] as const;
  return (
    <Tile label="Time progress" live={false} className={`progress ${className}`}>
      {all.slice(0, rows).map(([name, unit]) => {
        const v = progressOf(now, unit);
        return (
          <div className="prog" key={unit}>
            <span className="name">{name}</span>
            <Meter value={v} level="" label={`${name} progress`} />
            <span className="now">{Math.floor(v)}%</span>
          </div>
        );
      })}
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- clock faces
const HOURS = ['twelve', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
const MINUTES: Record<number, string> = { 5: 'five past', 10: 'ten past', 15: 'quarter past', 20: 'twenty past', 25: 'twenty-five past', 30: 'half past', 35: 'twenty-five to', 40: 'twenty to', 45: 'quarter to', 50: 'ten to', 55: 'five to' };

/** The time as a person would say it, to the nearest five minutes: "ten past seven". */
export function wordTime(d: Date): string {
  let h = d.getHours() % 12;
  let m = Math.round(d.getMinutes() / 5) * 5;
  if (m === 60) { m = 0; h = (h + 1) % 12; }
  if (m > 30) h = (h + 1) % 12; // "to" the next hour
  const text = m === 0 ? `${HOURS[h]} o'clock` : `${MINUTES[m]} ${HOURS[h]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A round dial with hour and minute hands and a seconds hand. */
export function AnalogClock({ now, className = '' }: { now: Date; className?: string }) {
  const s = now.getSeconds();
  const m = now.getMinutes() + s / 60;
  const h = (now.getHours() % 12) + m / 60;
  const hand = (deg: number, len: number, cls: string) => <line className={cls} x1="50" y1="50" x2={50 + len * Math.sin((deg * Math.PI) / 180)} y2={50 - len * Math.cos((deg * Math.PI) / 180)} />;
  return (
    <svg className={`analog ${className}`} viewBox="0 0 100 100" role="img" aria-label={`Clock: ${wordTime(now)}`}>
      <circle className="a-ring" cx="50" cy="50" r="47" />
      {/* shapes only some styles draw (art-clock.css); every other style leaves them hidden */}
      <rect className="a-sq" x="5" y="5" width="90" height="90" />
      <rect className="a-sq2" x="9" y="9" width="82" height="82" />
      <path className="a-enso" d="M 50 5 A 45 45 0 1 1 20 16" />
      <g className="a-num"><text x="50" y="25">12</text><text x="82" y="54">3</text><text x="50" y="86">6</text><text x="18" y="54">9</text></g>
      {Array.from({ length: 12 }, (_, i) => {
        const a = (i * 30 * Math.PI) / 180;
        const r1 = i % 3 === 0 ? 38 : 41;
        return <line key={i} className={i % 3 === 0 ? 'a-tick major' : 'a-tick'} x1={50 + r1 * Math.sin(a)} y1={50 - r1 * Math.cos(a)} x2={50 + 45 * Math.sin(a)} y2={50 - 45 * Math.cos(a)} />;
      })}
      {hand(h * 30, 25, 'a-hand h')}
      {hand(m * 6, 37, 'a-hand m')}
      {hand(s * 6, 40, 'a-hand s')}
      <circle className="a-pin" cx="50" cy="50" r="2.6" />
    </svg>
  );
}

// ------------------------------------------------------------------------------------------- this phone
interface BatteryManager extends EventTarget { level: number; charging: boolean }
/** The phone's own battery, when the browser lets a page read it. null when it cannot. */
export function usePhoneBattery(): { percent: number; charging: boolean } | null {
  const [b, setB] = useState<{ percent: number; charging: boolean } | null>(null);
  useEffect(() => {
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
    if (!nav.getBattery) return;
    let dead = false;
    let mgr: BatteryManager | undefined;
    const read = () => { if (mgr && !dead) setB({ percent: Math.round(mgr.level * 100), charging: mgr.charging }); };
    void nav.getBattery().then((m) => {
      mgr = m;
      read();
      m.addEventListener('levelchange', read);
      m.addEventListener('chargingchange', read);
    }).catch(() => {});
    return () => {
      dead = true;
      mgr?.removeEventListener('levelchange', read);
      mgr?.removeEventListener('chargingchange', read);
    };
  }, []);
  return b;
}

export function PhoneBatteryTile({ className = '' }: { className?: string }) {
  const b = usePhoneBattery();
  // the tile is there from the first frame (with a dash) so the dashboard can measure it; the reading arrives a moment later
  if (!b) return <Tile label="This phone" className={`stat ${className}`}><div className="big">—</div></Tile>;
  const lvl = b.charging ? '' : b.percent <= 15 ? 'crit' : b.percent <= 30 ? 'warn' : '';
  return (
    <Tile label="This phone" className={`stat ${className}`} lamp={lvl === 'warn' || lvl === 'crit' ? lvl : ''} lv={b.percent / 100}>
      <div className="liquid" aria-hidden="true" style={{ ['--p' as string]: b.percent }} />
      <div className="big">{b.percent}%{b.charging && <IconBolt size={20} label="charging" />}</div>
      <Meter value={b.percent} level={lvl || level(0, 1, 2)} label="Phone battery" />
    </Tile>
  );
}

// ------------------------------------------------------------------------------------------- messages from outside (webhooks)
const ago = (t: number, now = Date.now()) => {
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};

/** Tappable chips for the newest messages; tapping one dismisses it. */
export function NoticeChips({ notices, onDismiss }: { notices: Notice[]; onDismiss: (id: string) => void }) {
  if (!notices.length) return null;
  return (
    <>
      {notices.slice(0, 2).map((n) => (
        <button key={n.id} className={`chip notice ${n.level === 'crit' ? 'crit' : n.level === 'warn' ? 'warn' : 'info'}`} onClick={(e) => leave([e.currentTarget], () => onDismiss(n.id), false)} aria-label={`${n.title}. Tap to dismiss.`}>
          <span className="t">{n.title}</span>
          <IconClose size={16} />
        </button>
      ))}
    </>
  );
}

/** The full list, with a body line and a way to dismiss each. */
export function MessagesTile({ notices, onDismiss, onClear, limit, className = '' }: { notices: Notice[]; onDismiss: (id: string) => void; onClear: () => void; limit?: number; className?: string }) {
  if (!notices.length) return null;
  return (
    <Tile label={`Messages · ${notices.length}`} live={false} className={`messages ${className}`}>
      {notices.slice(0, limit ?? notices.length).map((n) => (
        <div className="msg" key={n.id}>
          <i className={`dot ${n.level}`} aria-hidden="true" />
          <div className="mt"><b>{n.title}</b>{n.body && <span className="dim">{n.body}</span>}<small>{ago(n.at)}</small></div>
          <button className="endbtn" aria-label={`Dismiss ${n.title}`} onClick={(e) => leave([e.currentTarget.closest<HTMLElement>('.msg')], () => onDismiss(n.id))}><IconClose /></button>
        </div>
      ))}
      {notices.length > 1 && !limit && <button className="btn quiet" onClick={(e) => leave([...e.currentTarget.parentElement!.querySelectorAll<HTMLElement>('.msg')], onClear, false)}>Clear all</button>}
    </Tile>
  );
}
