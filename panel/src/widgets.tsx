import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { zoneCity, zoneId } from './settings';
import type { MediaAction, PowerAction, Shortcut, State } from './api';
import { noContainers, shortStatus } from './containers';
import { HoldButton } from './HoldButton';
import { AnalogClock, MessagesTile, NoticeChips, PhoneBatteryTile, ProgressTile, TrendsTile, wordTime } from './extras';
import { Flap, level, Meter, Tile, TileTitle, type Level } from './tiles';
import {
  IconArrowDown, IconArrowUp, IconBolt, IconClose, IconLock, IconMoon, IconMute, IconPlayPause, IconPower, IconReset, IconSkipBack, IconSkipNext, IconVolDown, IconVolUp,
  IconClock, IconDrop, IconThermo, IconWarning, IconWind, WeatherIcon,
} from './icons';

// ------------------------------------------------------------------------------------------- formatting
/** Network speed in bits per second, the unit download apps (Steam, browsers' speed tests) and internet plans use. Takes bytes per second. */
export function formatRate(bytesPerSec: number): string {
  const bits = bytesPerSec * 8;
  if (bits < 1e3) return `${Math.round(bits)} bps`;
  if (bits < 1e6) return `${(bits / 1e3).toFixed(0)} Kbps`;
  if (bits < 1e9) return `${(bits / 1e6).toFixed(bits < 1e7 ? 1 : 0)} Mbps`;
  return `${(bits / 1e9).toFixed(2)} Gbps`;
}

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export const formatMem = (mb: number) => (mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`);
export const money = (n: number) => (n >= 100 ? n.toLocaleString(undefined, { maximumFractionDigits: 0 }) : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
const hm = (t: string, clock24: boolean) => {
  if (clock24) return t;
  const h = Number(t.slice(0, 2));
  return `${((h + 11) % 12) + 1}:${t.slice(3, 5)} ${h >= 12 ? 'PM' : 'AM'}`;
};

function useEvery(ms: number) {
  const [, force] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => force((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

/** Today's date and minutes-since-midnight in an IANA zone. */
function zoneNow(tz: string): { date: string; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const g = (t: string) => parts.find((p) => p.type === t)!.value;
  return { date: `${g('year')}-${g('month')}-${g('day')}`, minutes: Number(g('hour')) * 60 + Number(g('minute')) };
}

// ------------------------------------------------------------------------------------------- building blocks (tiles.tsx)

/**
 * Bento packing without holes. A cell is one column wide (`1`) or two (`2`). Lone one-column cells are
 * widened in pairs, and when the two-column cells do not fill whole 4-column rows the last one stretches
 * across, so neither the 2-column portrait grid nor the 4-column landscape grid is left with an empty cell.
 */
interface Cell { key: string; units: 1 | 2; render: (cls: string) => ReactNode }
function pack(cells: Cell[]): ReactNode[] {
  const list = cells.map((c) => ({ ...c, cls: c.units === 2 ? 'full' : '' }));
  const ones = list.filter((c) => c.units === 1);
  if (ones.length % 2 === 1) { const last = ones[ones.length - 1]!; last.units = 2; last.cls = 'full'; }
  const total = list.reduce((n, c) => n + c.units, 0);
  if (total % 4 === 2) {
    for (let i = list.length - 1; i >= 0; i--) if (list[i]!.units === 2) { list[i]!.cls = 'full hero'; break; }
  }
  return list.map((c) => <Fragment key={c.key}>{c.render(c.cls)}</Fragment>);
}

/** Says how old the PC's numbers are, so a quiet panel is never mistaken for a live one. */
function Freshness({ age }: { age: number }) {
  const text = age < 8 ? 'PC data live' : age < 60 ? `PC data ${age}s old` : `PC data ${Math.round(age / 60)} min old`;
  return <div className={`fresh${age >= 8 ? ' old' : ''}`} role="status">{text}</div>;
}

/**
 * The Day Dial: the whole day as one scale. Prayer times are tall ticks, calendar events are dots, and the pointer is now.
 * It answers "what is next today" without reading a list.
 */
function DayDial({ now, prayer, events, clock24, compact = false }: { now: Date; prayer?: State['prayer']; events?: State['calendar']; clock24: boolean; compact?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(300);
  // draw at the real width, so circles stay round and text is never stretched
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      setW(Math.max(100, Math.round(el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const usable = prayer && prayerShows(prayer);
  const ticks = usable ? PRAYERS.filter(([k]) => k !== 'sunrise').map(([k, name]) => ({ k, name, m: mins(prayer!.times[k]), t: prayer!.times[k] })) : [];
  const todayKey = now.toDateString();
  const evs = (events?.events ?? []).filter((e) => !e.allDay && new Date(e.start).toDateString() === todayKey).map((e) => ({ title: e.title, m: new Date(e.start).getHours() * 60 + new Date(e.start).getMinutes() }));
  if (!ticks.length && !evs.length) return null;
  const next = ticks.find((t) => t.m > nowMin);
  const nextEv = evs.find((e) => e.m > nowMin);
  const pad = 8;
  const x = (m: number) => pad + (m / 1440) * (W - pad * 2);
  const label = next ? `Next: ${next.name} in ${Math.floor((next.m - nowMin) / 60)}h ${String((next.m - nowMin) % 60).padStart(2, '0')}m` : nextEv ? `Next: ${nextEv.title}` : 'Nothing more today';
  const TRACK = compact ? 34 : 40;
  const H = compact ? 56 : 70;
  const big = compact ? 12 : 16;
  const small = compact ? 8 : 10;
  const tag = next ? `${next.name} ${hm(next.t, clock24)}` : '';
  const tagX = next ? x(next.m) : 0;
  const anchor = tagX > W - 80 ? 'end' : tagX < 60 ? 'start' : 'middle';
  return (
    <div className="dial" ref={box} role="img" aria-label={`Day dial. ${label}`}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <line className="d-track" x1={x(0)} x2={x(1440)} y1={TRACK} y2={TRACK} />
        <line className="d-past" x1={x(0)} x2={x(nowMin)} y1={TRACK} y2={TRACK} />
        {ticks.map((t) => <line key={t.k} className={`d-tick${next && next.k === t.k ? ' next' : ''}`} x1={x(t.m)} x2={x(t.m)} y1={next && next.k === t.k ? TRACK - big : TRACK - small} y2={next && next.k === t.k ? TRACK + big : TRACK + small} />)}
        {evs.map((e, i) => <circle key={i} className="d-ev" cx={x(e.m)} cy={TRACK} r="5" />)}
        {next && <text className="d-tag" x={tagX} y={compact ? 11 : 12} textAnchor={anchor}>{tag}</text>}
        <line className="d-now" x1={x(nowMin)} x2={x(nowMin)} y1={compact ? 18 : 22} y2={TRACK + (compact ? 10 : 14)} />
        <circle className="d-nowdot" cx={x(nowMin)} cy={compact ? 18 : 22} r={compact ? 5 : 6} />
        {[0, 6, 12, 18, 24].map((h) => <text key={h} className="d-hour" x={x(h * 60)} y={H - 2} textAnchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}>{h === 24 ? '24' : String(h).padStart(2, '0')}</text>)}
      </svg>
      <div className="dial-cap">{label}</div>
    </div>
  );
}

/** Runs on the phone itself; needs no data from the PC, so it never goes stale. */
export function Clock({ clock24, updatedAt, prayer, calendar, compact = false, face = 'digital', cls = 'full tall' }: { cls?: string; clock24: boolean; updatedAt?: number | null; prayer?: State['prayer']; calendar?: State['calendar']; compact?: boolean; face?: 'digital' | 'analog' | 'words' }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const date = <div className="date">{now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</div>;
  const fresh = updatedAt != null && <Freshness age={Math.max(0, Math.round((now.getTime() - updatedAt) / 1000))} />;
  const dial = <DayDial now={now} prayer={prayer} events={calendar} clock24={clock24} compact={compact} />;
  return (
    <section className={`tile clock ${cls} face-${face}${compact ? ' compact' : ''}`} data-tone="clock">
      <div className="amb amb-sweep" aria-hidden="true" />
      {face === 'analog' ? (
        <div className="analog-row">
          <AnalogClock now={now} />
          <div>{date}{fresh}</div>
        </div>
      ) : face === 'words' ? (
        <>
          <div className="words" aria-label={wordTime(now)}>{wordTime(now)}</div>
          {date}
          {fresh}
        </>
      ) : (
        <>
          <div className="time">
            <Flap text={now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !clock24 })} turn />
            <span className="secs">{String(now.getSeconds()).padStart(2, '0')}</span>
          </div>
          {date}
          {fresh}
        </>
      )}
      {dial}
    </section>
  );
}

// ------------------------------------------------------------------------------------------- what needs attention
export interface Alert { level: 'warn' | 'crit'; text: string }

/** The few things worth interrupting a glance for. Each has a plain name, never just a colour. */
export function alertsFor(s: State | null): Alert[] {
  if (!s) return [];
  const out: Alert[] = [];
  for (const d of s.disks ?? []) {
    if (d.usedPercent >= 90) out.push({ level: 'crit', text: `Drive ${d.name} is ${d.usedPercent}% full` });
    else if (d.usedPercent >= 80) out.push({ level: 'warn', text: `Drive ${d.name} is ${d.usedPercent}% full` });
  }
  if (s.battery && !s.battery.charging) {
    if (s.battery.percent <= 15) out.push({ level: 'crit', text: `Battery ${s.battery.percent}%` });
    else if (s.battery.percent <= 30) out.push({ level: 'warn', text: `Battery ${s.battery.percent}%` });
  }
  if (s.metrics.memUsedPercent >= 92) out.push({ level: 'crit', text: `Memory ${s.metrics.memUsedPercent}% used` });
  else if (s.metrics.memUsedPercent >= 85) out.push({ level: 'warn', text: `Memory ${s.metrics.memUsedPercent}% used` });
  for (const p of s.ping ?? []) if (p.ms === null) out.push({ level: 'crit', text: `${p.name}: no reply` });
  for (const g of s.gpu ?? []) if (g.tempC !== null && g.tempC >= 85) out.push({ level: 'crit', text: `GPU ${g.tempC}°C` });
  if (s.wifi && s.wifi.percent < 30) out.push({ level: 'warn', text: `Wi-Fi signal ${s.wifi.percent}%` });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'crit' ? -1 : 1));
}

export function Alerts({ state, onDismissNotice }: { state: State | null; onDismissNotice?: (id: string) => void }) {
  const list = alertsFor(state);
  const notices = state?.notifications ?? [];
  if (!list.length && !notices.length) return null;
  return (
    <div className="alerts live" role="group" aria-label="Needs attention">
      {list.map((a, i) => (
        <span key={i} className={`chip ${a.level}`}><IconWarning />{a.text}</span>
      ))}
      {onDismissNotice && <NoticeChips notices={notices} onDismiss={onDismissNotice} />}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- Home tiles
/** One number with a meter: a single bento cell. */
export function Stat({ label, value, sub, pct, lvl, meterLabel, className = '' }: { label: string; value: ReactNode; sub?: string; pct?: number; lvl?: Level; meterLabel?: string; className?: string }) {
  return (
    <Tile label={label} className={`stat ${className}`} lamp={lvl === 'warn' || lvl === 'crit' ? lvl : ''} lv={pct !== undefined ? pct / 100 : undefined}>
      {pct !== undefined && <div className="liquid" aria-hidden="true" style={{ ['--p' as string]: Math.max(0, Math.min(100, pct)) }} />}
      <div className="big">{typeof value === 'string' ? <Flap text={value} /> : value}</div>
      {sub && <div className="dim sub">{sub}</div>}
      {pct !== undefined && <Meter value={pct} level={lvl ?? ''} label={meterLabel ?? label} />}
    </Tile>
  );
}

interface StatSpec { key: string; label: string; value: ReactNode; sub?: string; pct?: number; lvl?: Level; meterLabel?: string; className?: string }
/** CPU, memory, battery, fullest drive and uptime: what the PC is doing, as many as exist (at most four). */
export function vitalSpecs(state: State | null): StatSpec[] {
  const m = state?.metrics;
  const b = state?.battery;
  const disk = state?.disks?.length ? [...state.disks].sort((x, y) => y.usedPercent - x.usedPercent)[0] : undefined;
  const specs: StatSpec[] = [
    { key: 'cpu', label: 'CPU', value: m ? `${m.cpuPercent}%` : '–', pct: m?.cpuPercent, lvl: m ? level(m.cpuPercent, 70, 90) : '', meterLabel: 'CPU load' },
    { key: 'mem', label: 'Memory', value: m ? `${m.memUsedPercent}%` : '–', pct: m?.memUsedPercent, lvl: m ? level(m.memUsedPercent, 80, 92) : '', meterLabel: 'Memory used' },
  ];
  if (b) specs.push({ key: 'bat', label: 'Battery', value: <>{b.percent}%{b.charging && <IconBolt size={20} label="charging" />}</>, pct: b.percent, lvl: b.charging ? '' : b.percent <= 15 ? 'crit' : b.percent <= 30 ? 'warn' : '', meterLabel: 'Battery charge' });
  if (disk) specs.push({ key: 'disk', label: `Drive ${disk.name}`, value: `${disk.usedPercent}%`, sub: `${disk.freeGB} GB free`, pct: disk.usedPercent, lvl: level(disk.usedPercent, 80, 90), meterLabel: `Drive ${disk.name} used` });
  if (m && specs.length === 2) specs.push({ key: 'up', label: 'Uptime', value: formatUptime(m.uptimeSec), className: 'plain' });
  return specs;
}

/** In the scrolling layout the stats sit in the 2x2 block beside the clock, so the count is kept at 2 or 4. */
function VitalCells({ state }: { state: State | null }) {
  const specs = vitalSpecs(state);
  const cells: ReactNode[] = specs.map(({ key, ...sp }) => <Stat key={key} {...sp} />);
  // an odd count would leave a hole; stretch the last cell instead
  if (cells.length === 3) cells[2] = <div key="last" className="stretch">{cells[2]}</div>;
  return <>{cells}</>;
}

/** Which little scene suits the weather the agent reported. */
function wxScene(text: string): string {
  const k = text.toLowerCase();
  if (k.includes('thunder')) return 'wx-storm';
  if (k.includes('snow')) return 'wx-snow';
  if (k.includes('shower') || k.includes('rain') || k.includes('drizzle')) return 'wx-rain';
  if (k.includes('fog')) return 'wx-fog';
  if (k.includes('clear')) return 'wx-sun';
  return 'wx-cloud';
}

export function WeatherTile({ state, compact, className = '' }: { state: State; compact?: boolean; className?: string }) {
  const w = state.weather;
  if (!w) return null;
  const deg = w.units === 'imperial' ? '°F' : '°C';
  const spd = w.units === 'imperial' ? 'mph' : 'km/h';
  return (
    <Tile label={`Weather${w.name ? ' · ' + w.name : ''}`} className={className} amb={wxScene(w.text)} lv={w.wind / 50}>
      <div className={compact ? 'wx stack' : 'wx'}>
        <WeatherIcon kind={w.text} size={compact ? 36 : 44} />
        <div>
          <div className="big">{w.temp}{deg}</div>
          <div className="dim">{w.text}{w.high !== null && w.low !== null ? ` · ${w.low}\u2060–\u2060${w.high}${deg}` : ''}</div>
        </div>
      </div>
      {!compact && (
        <div style={{ marginTop: 8 }}>
          <div className="row"><span><IconThermo size={16} /> Feels like</span><span className="dim">{w.feels}{deg}</span></div>
          <div className="row"><span><IconDrop size={16} /> Humidity</span><span className="dim">{w.humidity}%</span></div>
          <div className="row"><span><IconWind size={16} /> Wind</span><span className="dim">{w.wind} {spd}</span></div>
        </div>
      )}
    </Tile>
  );
}

const PRAYERS = [['fajr', 'Fajr'], ['sunrise', 'Sunrise'], ['dhuhr', 'Dhuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']] as const;

export function PrayerTile({ prayer, clock24, compact, className = '' }: { prayer: NonNullable<State['prayer']>; clock24: boolean; compact?: boolean; className?: string }) {
  useEvery(20_000);
  const now = zoneNow(prayer.tz);
  if (now.date !== prayer.date) return null; // yesterday's times: hidden until the agent refreshes them
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const upcoming = PRAYERS.filter(([k]) => k !== 'sunrise').find(([k]) => mins(prayer.times[k]) > now.minutes);
  const next = upcoming ?? PRAYERS[0]; // after Isha: tomorrow's Fajr (within a minute or two of today's)
  const diff = upcoming ? mins(prayer.times[next[0]]) - now.minutes : 24 * 60 - now.minutes + mins(prayer.times.fajr);
  const inText = `${Math.floor(diff / 60)}h ${String(diff % 60).padStart(2, '0')}m`;
  return (
    <Tile label={`Prayer times${prayer.name ? ' · ' + prayer.name : ''}`} className={className} amb="stars">
      {compact ? (
        <>
          <div className="pc">
            <span className="next">Next: {next[1]}{upcoming ? '' : <span className="nx-day"> (tomorrow)</span>}</span>
            <span className="big"><Flap text={hm(prayer.times[next[0]], clock24)} turn /></span>
          </div>
          <div className="dim" style={{ fontSize: 14 }}>in {inText}</div>
          <div className="plist pl-c">
            {PRAYERS.map(([k, label]) => (
              <div className="row" key={k}>
                <span className={upcoming && upcoming[0] === k ? 'next' : ''}>{label}</span>
                <span className="dim">{hm(prayer.times[k], clock24)}</span>
              </div>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="row" style={{ alignItems: 'baseline' }}>
            <span className="next">Next: {next[1]}{upcoming ? '' : <span className="nx-day"> (tomorrow)</span>}</span>
            <span className="small">{hm(prayer.times[next[0]], clock24)}</span>
          </div>
          <div className="dim" style={{ fontSize: 14, marginBottom: 6 }}>in {inText}</div>
        </>
      )}
      {!compact && (
        <div className="plist">
          {PRAYERS.map(([k, label]) => (
            <div className="row" key={k}>
              <span className={upcoming && upcoming[0] === k ? 'next' : ''}>{label}</span>
              <span className="dim">{hm(prayer.times[k], clock24)}</span>
            </div>
          ))}
        </div>
      )}
      {!compact && prayer.method && <div className="row"><span className="dim">{prayer.method}</span></div>}
    </Tile>
  );
}

export function WorldClocks({ zones, clock24, className = '', limit, cols = false }: { zones: string[]; clock24: boolean; className?: string; limit?: number; cols?: boolean }) {
  useEvery(20_000);
  if (!zones.length) return null;
  const here = zoneNow(Intl.DateTimeFormat().resolvedOptions().timeZone).date;
  return (
    <Tile label="World clock" live={false} className={className} amb="globe">
      <div className={cols ? 'zones' : undefined} style={cols ? undefined : { display: 'contents' }}>
      {zones.slice(0, limit ?? zones.length).map((z) => {
        const t = new Date();
        const there = zoneNow(zoneId(z)).date;
        const label = zoneCity(z);
        const time = t.toLocaleTimeString([], { timeZone: zoneId(z), hour: '2-digit', minute: '2-digit', hour12: !clock24 });
        const day = there !== here ? t.toLocaleDateString([], { timeZone: zoneId(z), weekday: 'short' }) : '';
        if (cols) return <div className="zone" key={z}><small>{label}{day && ` · ${day}`}</small><span className="t">{time}</span></div>;
        return (
          <div className="row" key={z}>
            <span className="name">{label}</span>
            <span>
              {time}
              {day && <span className="dim"> · {day}</span>}
            </span>
          </div>
        );
      })}
      </div>
    </Tile>
  );
}

function eventTime(e: { start: string; end: string | null; allDay: boolean }): string {
  const s = new Date(e.start);
  const day = s.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  if (e.allDay) return `${day} · all day`;
  const t = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${t(s)}${e.end ? `–${t(new Date(e.end))}` : ''}`;
}

export function Events({ state, limit, className = '' }: { state: State; limit?: number; className?: string }) {
  const ev = state.calendar?.events;
  if (!ev) return null;
  return (
    <Tile label="Next up" className={className}>
      {ev.length === 0 && <div className="dim">Nothing coming up</div>}
      {ev.slice(0, limit ?? ev.length).map((e, i) => (
        <div className="ev" key={i}>
          <div>{e.title}</div>
          <div className="t"><IconClock size={14} /> {eventTime(e)}</div>
        </div>
      ))}
    </Tile>
  );
}

export function Pushed({ state, className = '', limit }: { state: State; className?: string; limit?: number }) {
  const values = Object.entries(state.values ?? {}).slice(0, limit ?? 99);
  if (!values.length) return null;
  return (
    <Tile label="Pushed values" className={className}>
      {values.map(([k, v]) => (
        <div className="row" key={k}><span className="name">{k}</span><span className="dim">{v}</span></div>
      ))}
    </Tile>
  );
}

const MEDIA_BUTTONS: [MediaAction, ReactNode, string, string][] = [
  ['prev', <IconSkipBack key="p" />, 'Previous track', 'Prev'],
  ['playpause', <IconPlayPause key="pp" />, 'Play or pause', 'Play'],
  ['next', <IconSkipNext key="n" />, 'Next track', 'Next'],
  ['voldown', <IconVolDown key="vd" />, 'Volume down', 'Quieter'],
  ['volup', <IconVolUp key="vu" />, 'Volume up', 'Louder'],
  ['mute', <IconMute key="m" />, 'Mute', 'Mute'],
];

export function MediaTile({ onAction, className = '' }: { onAction: (a: MediaAction) => Promise<string>; className?: string }) {
  return (
    <Tile label="Media & volume" live={false} className={className}>
      <div className="media">
        {MEDIA_BUTTONS.map(([a, icon, label, short]) => (
          <button key={a} aria-label={label} title={label} onClick={() => void onAction(a)}>{icon}<span aria-hidden="true">{short}</span></button>
        ))}
      </div>
    </Tile>
  );
}

/** What the power buttons look like and are called. Shut down, restart and sleep are held; lock is one tap. */
const POWER_BUTTONS: Record<string, [ReactNode, string]> = {
  shutdown: [<IconPower size={20} key="p" />, 'Shut down'],
  restart: [<IconReset size={20} key="r" />, 'Restart'],
  sleep: [<IconMoon size={20} key="s" />, 'Sleep'],
  lock: [<IconLock size={20} key="l" />, 'Lock'],
};

/** Turn the PC off, restart, sleep or lock it. A shutdown or restart counts down first, with a Cancel button, so a slip is not final. */
export function PowerTile({ actions, onAction, pending, className = '' }: { actions: string[]; onAction: (a: PowerAction, hold: () => Promise<boolean>) => Promise<void>; pending: { what: string; until: number } | null; className?: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!pending) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [pending]);
  const left = pending ? Math.max(0, Math.ceil((pending.until - now) / 1000)) : 0;
  return (
    <Tile label="Power" live={false} className={`pwr ${className}`}>
      <div className="power">
        {actions.filter((a) => POWER_BUTTONS[a]).map((a) => (
          <HoldButton key={a} s={{ id: a, label: POWER_BUTTONS[a]![1], danger: a === 'lock' ? 'safe' : 'confirm' }} icon={POWER_BUTTONS[a]![0]} onRun={(_s, hold) => onAction(a as PowerAction, hold)} />
        ))}
      </div>
      {pending && left > 0 && (
        <div className="power-pending" role="status" aria-live="polite">
          <span>{pending.what} in {left} s</span>
          <button className="btn" onClick={() => void onAction('cancel', async () => true)}>Cancel</button>
        </div>
      )}
    </Tile>
  );
}

export function ProcRow({ name, value, onEnd }: { name: string; value: string; onEnd?: (name: string) => void }) {
  return (
    <div className="row">
      <span className="name">{name}</span>
      <span className="dim">
        {value}
        {onEnd && <button className="endbtn" aria-label={`End ${name}`} onClick={() => onEnd(name)}><IconClose /></button>}
      </span>
    </div>
  );
}


/** The visible height, so a list shows only the rows that fit its tile. */
export function useViewportHeight(): number {
  const [h, setH] = useState(() => window.innerHeight);
  useEffect(() => {
    const on = () => setH(window.innerHeight);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return h;
}
/** How many rows of a list fit in a tile when `rows` rows of tiles share the screen. */
function listCap(rows: number, h: number, rowH: number): number {
  const tileH = (h - 32 - 10 * (rows - 1)) / rows;
  return Math.max(1, Math.floor((tileH - 38) / rowH));
}
const fitRowCount = (n: number) => Math.min(3, Math.max(1, Math.ceil(n / 4)));
/** Spreads tiles over `rows` flex rows as evenly as possible, so the screen is always filled with no empty cell. */
export function evenRows(tiles: ReactNode[], rows: number): ReactNode[][] {
  const out: ReactNode[][] = [];
  let i = 0;
  for (let r = 0; r < rows; r++) {
    const n = Math.ceil((tiles.length - i) / (rows - r));
    out.push(tiles.slice(i, i + n));
    i += n;
  }
  return out;
}
/** A page that fits the screen in one view: rows of tiles that share the height and width equally. */
export function FitRows({ layout, weights }: { layout: ReactNode[][]; weights?: number[] }) {
  return (
    <div className="fit-rows">
      {layout.map((row, i) => <div className="fit-row" key={i} style={weights?.[i] ? { flexGrow: weights[i] } : undefined}>{row}</div>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------- pages
/** "Asr 15:12", the next prayer, for the pill row. */
export function nextPrayer(p: NonNullable<State['prayer']>, clock24: boolean): string {
  const now = zoneNow(p.tz);
  const next = PRAYERS.filter(([k]) => k !== 'sunrise').find(([k]) => Number(p.times[k].slice(0, 2)) * 60 + Number(p.times[k].slice(3, 5)) > now.minutes) ?? PRAYERS[0];
  return `${next[1]} ${hm(p.times[next[0]], clock24)}`;
}
export const prayerShows = (p: NonNullable<State['prayer']>) => zoneNow(p.tz).date === p.date;

const FIT_QUERY = '(orientation: landscape) and (max-height: 600px)';
/** A phone lying on its side has no room to scroll on a desk panel: Home then fits the screen in one view. */
export function useFit(): boolean {
  const [fit, setFit] = useState(() => window.matchMedia(FIT_QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(FIT_QUERY);
    const on = () => setFit(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return fit;
}

type HomeProps = {
  state: State | null; updatedAt: number | null; clock24: boolean; clocks: string[]; shortcuts: Shortcut[]; face?: 'digital' | 'analog' | 'words'; onDismissNotice?: (id: string) => void;
  onRun: (s: Shortcut, hold: () => Promise<boolean>) => Promise<void>; onMedia: (a: MediaAction) => Promise<string>;
};

/**
 * Landscape Home: everything you glance at or press, on one screen with no scrolling.
 * Top band: clock with the Day Dial, the vitals in a 2x2 block, weather over prayer times.
 * Bottom band: shortcuts and media keys. Events, world clocks and pushed values live on Info.
 */
function HomeFit({ state, clock24, shortcuts, onRun, onMedia, updatedAt, face, onDismissNotice }: HomeProps) {
  const specs = vitalSpecs(state);
  const hasWeather = !!state?.weather;
  const hasPrayer = !!(state?.prayer && prayerShows(state.prayer));
  return (
    <div className="home-fit">
      <Alerts state={state} onDismissNotice={onDismissNotice} />
      <div className="fit-top">
        <Clock clock24={clock24} updatedAt={state ? updatedAt : null} prayer={state?.prayer} calendar={state?.calendar} compact face={face} />
        <div className="fit-stats">
          {specs.map(({ key, ...sp }, i) => <Stat key={key} {...sp} className={`${sp.className ?? ''}${specs.length % 2 === 1 && i === specs.length - 1 ? ' wide' : ''}`} />)}
        </div>
        {(hasWeather || hasPrayer) && (
          <div className="fit-side">
            {hasWeather && <WeatherTile state={state!} compact />}
            {hasPrayer && <PrayerTile prayer={state!.prayer!} clock24={clock24} compact />}
          </div>
        )}
      </div>
      <div className="fit-bottom">
        {shortcuts.length > 0 ? (
          <section className="tile fit-shortcuts" data-tone="actions">
            <TileTitle label="Shortcuts" />
            <div className="shortcuts">{shortcuts.map((s) => <HoldButton key={s.id} s={s} onRun={onRun} />)}</div>
          </section>
        ) : state ? (
          <Tile label="Shortcuts" className="fit-shortcuts"><div className="dim">None yet. Add some in Phone Deck Settings on your PC.</div></Tile>
        ) : null}
        {state?.controls?.media && <MediaTile onAction={onMedia} className="fit-media" />}
      </div>
    </div>
  );
}

export function HomePage(props: HomeProps) {
  const fit = useFit();
  if (fit) return <HomeFit {...props} />;
  const { state, clock24, clocks, shortcuts, onRun, onMedia, updatedAt, face, onDismissNotice } = props;
  const cells: Cell[] = [];
  // what you reach for first sits right under the clock and vitals
  if (shortcuts.length > 0) {
    cells.push({ key: 'shortcuts', units: 2, render: (cls) => (
      <section className={`tile ${cls}`} data-tone="actions">
        <TileTitle label="Shortcuts" />
        <div className="shortcuts">{shortcuts.map((s) => <HoldButton key={s.id} s={s} onRun={onRun} />)}</div>
      </section>
    ) });
  } else if (state) {
    cells.push({ key: 'shortcuts', units: 2, render: (cls) => <Tile label="Shortcuts" className={cls}><div className="dim">None yet. Add some in Phone Deck Settings on your PC.</div></Tile> });
  }
  if (state?.controls?.media) cells.push({ key: 'media', units: 2, render: (cls) => <MediaTile onAction={onMedia} className={cls} /> });
  if (state?.weather) cells.push({ key: 'weather', units: 1, render: (cls) => <WeatherTile state={state} compact className={cls} /> });
  if (state?.prayer && prayerShows(state.prayer)) cells.push({ key: 'prayer', units: 1, render: (cls) => <PrayerTile prayer={state.prayer!} clock24={clock24} compact className={cls} /> });
  if (state?.calendar?.events) cells.push({ key: 'events', units: 2, render: (cls) => <Events state={state} limit={3} className={cls} /> });
  if (clocks.length) cells.push({ key: 'world', units: 2, render: (cls) => <WorldClocks zones={clocks} clock24={clock24} className={cls} /> });
  if (state && Object.keys(state.values ?? {}).length) cells.push({ key: 'pushed', units: 2, render: (cls) => <Pushed state={state} className={cls} /> });
  return (
    <div className="bento">
      <Alerts state={state} onDismissNotice={onDismissNotice} />
      <Clock clock24={clock24} updatedAt={state ? updatedAt : null} prayer={state?.prayer} calendar={state?.calendar} face={face} />
      <VitalCells state={state} />
      {pack(cells)}
    </div>
  );
}

/** The busiest core and the average say more than 32 hair-thin bars. Bars are grouped so they stay readable. */
export function CoresTile({ cores, className = '' }: { cores: number[]; className?: string }) {
  const avg = Math.round(cores.reduce((a, b) => a + b, 0) / cores.length);
  const busiest = Math.max(...cores);
  const groups = Math.min(cores.length, 16);
  const per = Math.ceil(cores.length / groups);
  const bars = Array.from({ length: Math.ceil(cores.length / per) }, (_, i) => Math.max(...cores.slice(i * per, (i + 1) * per)));
  return (
    <Tile label={`CPU cores (${cores.length})`} className={className}>
      <div className="row"><span>Average</span><span className="dim">{avg}%</span></div>
      <div className="row"><span>Busiest core</span><span className="dim">{busiest}%</span></div>
      <div className="cores" aria-hidden="true">{bars.map((c, i) => <span key={i} style={{ height: `${Math.max(6, c)}%`, '--c': (Math.max(6, c) / 100).toFixed(3) } as CSSProperties} />)}</div>
    </Tile>
  );
}

export function SystemPage({ state, onEnd, onContainer }: { state: State | null; onEnd: (name: string) => void; onContainer?: (name: string) => void }) {
  const fit = useFit();
  const vh = useViewportHeight();
  if (!state) return <div className="empty"><h2>Waiting for the PC…</h2>The numbers appear as soon as the agent answers.</div>;
  const m = state.metrics;
  const kill = state.controls?.kill ? onEnd : undefined;
  // a first pass counts the tiles, so the lists know how many rows each may show
  const hasTrends = !!state.history && state.history.cpu.length >= 2;
  const hasPhoneBattery = typeof navigator !== 'undefined' && 'getBattery' in navigator;
  const tileCount = [m.cores?.length, hasTrends, ...(state.gpu ?? []), state.wifi, true, state.net, hasPhoneBattery, state.disks?.length, state.topCpu?.length, state.top?.length, state.ping?.length, state.containers].filter(Boolean).length;
  const rows = fit ? fitRowCount(tileCount) : 1;
  const lim = fit ? listCap(rows, vh, kill || state.controls?.docker ? 44 : 24) : 99;
  const cells: Cell[] = [];
  if (m.cores?.length) cells.push({ key: 'cores', units: 2, render: (cls) => <CoresTile cores={m.cores!} className={cls} /> });
  if (hasTrends) cells.push({ key: 'trends', units: 2, render: (cls) => <TrendsTile state={state} className={`${cls} ${fit ? 'grow2' : ''}`} /> });
  state.gpu?.forEach((g, i) => cells.push({ key: `gpu${i}`, units: 2, render: (cls) => (
    <Tile label={`GPU · ${g.name}`} className={cls}>
      <div className="row wrapit"><span className="big">{g.loadPercent}%</span><span className="dim">{g.tempC !== null ? `${g.tempC}°C · ` : ''}{formatMem(g.memUsedMB)} / {formatMem(g.memTotalMB)}</span></div>
      <Meter value={g.loadPercent} level={level(g.loadPercent, 80, 95)} label="GPU load" />
    </Tile>
  ) }));
  if (state.wifi) cells.push({ key: 'wifi', units: 1, render: (cls) => (
    <Tile label={`Wi-Fi${state.wifi!.ssid ? ' · ' + state.wifi!.ssid : ''}`} className={cls}>
      <div className="small">{state.wifi!.percent}%</div>
      <Meter value={state.wifi!.percent} level={state.wifi!.percent < 30 ? 'crit' : state.wifi!.percent < 55 ? 'warn' : ''} label="Wi-Fi signal" />
    </Tile>
  ) });
  cells.push({ key: 'uptime', units: 1, render: (cls) => <Tile label="Uptime" className={cls}><div className="small">{formatUptime(m.uptimeSec)}</div></Tile> });
  if (state.net) cells.push({ key: 'net', units: 1, render: (cls) => (
    <Tile label="Network" className={cls}>
      <div className="small row" style={{ justifyContent: 'flex-start', gap: 8 }}><IconArrowDown size={18} label="download" />{formatRate(state.net!.rxBps)}</div>
      <div className="small row" style={{ justifyContent: 'flex-start', gap: 8 }}><IconArrowUp size={18} label="upload" />{formatRate(state.net!.txBps)}</div>
    </Tile>
  ) });
  if (hasPhoneBattery) cells.push({ key: 'phone', units: 1, render: (cls) => <PhoneBatteryTile className={cls} /> });
  if (state.disks?.length) cells.push({ key: 'disks', units: 2, render: (cls) => (
    <Tile label="Disks" className={cls}>
      {state.disks!.slice(0, fit ? Math.max(1, Math.floor(lim * 0.7)) : 99).map((d) => (
        <div key={d.name}>
          <div className="row"><span className="name">{d.name}</span><span className="dim">{d.usedPercent}% used · {d.freeGB} GB free</span></div>
          <Meter value={d.usedPercent} level={level(d.usedPercent, 80, 90)} label={`Drive ${d.name} used`} />
        </div>
      ))}
    </Tile>
  ) });
  if (state.topCpu?.length) cells.push({ key: 'topcpu', units: 2, render: (cls) => (
    <Tile label="Top by CPU" className={cls}>{state.topCpu!.slice(0, lim).map((p) => <ProcRow key={p.name} name={p.name} value={`${p.cpuPercent}%`} onEnd={kill} />)}</Tile>
  ) });
  if (state.top?.length) cells.push({ key: 'top', units: 2, render: (cls) => (
    <Tile label="Top by memory" className={cls}>{state.top!.slice(0, lim).map((p) => <ProcRow key={p.name} name={p.name} value={formatMem(p.memMB)} onEnd={kill} />)}</Tile>
  ) });
  if (state.ping?.length) cells.push({ key: 'ping', units: 2, render: (cls) => (
    <Tile label="Latency" className={cls}>
      {state.ping!.slice(0, lim).map((p) => (
        <div className="row" key={p.name}>
          <span className="name">{p.name}</span>
          <span className={p.ms === null ? 'pill bad' : 'pill good'}>{p.ms === null ? 'no reply' : `${p.ms} ms`}</span>
        </div>
      ))}
    </Tile>
  ) });
  if (state.containers) cells.push({ key: 'containers', units: 2, render: (cls) => (
    <Tile label="Containers" className={cls}>
      {state.containers!.length === 0 && <span className="dim">{noContainers(state)}</span>}
      {state.containers!.slice(0, lim).map((c) => (
        <div className="row" key={c.name}>
          <span className="name">{c.name}</span>
          <span className="dim">
            <span className={c.running ? 'pill good' : 'pill'}><span title={c.status}>{shortStatus(c)}</span></span>
            {state.controls?.docker && onContainer && <button className="endbtn ctl" aria-label={`Start, stop or restart ${c.name}`} onClick={() => onContainer(c.name)}><IconPower /></button>}
          </span>
        </div>
      ))}
    </Tile>
  ) });
  if (fit) {
    const tiles = cells.map((c) => <Fragment key={c.key}>{c.render('')}</Fragment>);
    return <FitRows layout={evenRows(tiles, fitRowCount(tiles.length))} />;
  }
  return <div className="bento">{pack(cells)}</div>;
}

export const hasInfo = (s: State | null) => !!s && !!(s.weather || s.air || s.prayer || s.currency || s.crypto || s.news || s.calendar);

/**
 * Landscape Info on one screen: a hero band (weather, air quality, prayer times) over a compact band
 * (next events, world clocks, markets, headlines, pushed values), so nothing is a one-line stub.
 */
function InfoFit({ s, clock24, clocks, vh, onDismissNotice, onClearNotices }: { s: State; clock24: boolean; clocks: string[]; vh: number; onDismissNotice?: (id: string) => void; onClearNotices?: () => void }) {
  const top: ReactNode[] = [];
  if (s.weather) top.push(<WeatherTile key="weather" state={s} className="grow11" />);
  if (s.air) top.push(
    <Tile key="air" label="Air quality" className="grow08">
      <div className="big">{s.air.aqi}</div>
      <div className="dim">{s.air.level}</div>{s.air.pm25 !== null && <div className="dim">PM2.5 {s.air.pm25}</div>}
    </Tile>,
  );
  if (s.prayer && prayerShows(s.prayer)) top.push(<PrayerTile key="prayer" prayer={s.prayer} clock24={clock24} className="grow2" />);

  const bottomH = (vh - 32 - (top.length ? 10 : 0)) / (top.length ? 2.25 : 1);
  const lines = Math.max(1, Math.floor((bottomH - 38) / 24));
  // in order of how much a glance needs them; at most four tiles share the compact band so none is squeezed
  const candidates: ReactNode[] = [];
  if (s.notifications?.length && onDismissNotice) candidates.push(<MessagesTile key="messages" notices={s.notifications} onDismiss={onDismissNotice} onClear={onClearNotices ?? (() => {})} limit={Math.max(1, Math.floor((bottomH - 38) / 40))} className="grow15" />);
  if (s.calendar?.events) candidates.push(<Events key="events" state={s} limit={Math.max(1, Math.floor((bottomH - 38) / 40))} className="grow12" />);
  if (clocks.length) candidates.push(<WorldClocks key="world" zones={clocks} clock24={clock24} cols limit={4} className="grow15" />);
  const cur = s.currency?.rates ?? [];
  const cry = s.crypto?.coins ?? [];
  const nCry = cur.length && cry.length ? Math.floor(lines / 2) : lines; // a mix of both when there is both
  const nCur = cry.length ? lines - nCry : lines;
  const market: { k: string; v: ReactNode }[] = [
    ...cur.slice(0, nCur).map((r) => ({ k: r.symbol, v: <>{money(r.rate)}</> })),
    ...cry.slice(0, nCry).map((c) => ({
      k: c.id,
      v: <>{money(c.price)}{c.change24h !== null && <span className={c.change24h >= 0 ? 'up' : 'down'} style={{ marginLeft: 6 }}>{c.change24h >= 0 ? <IconArrowUp size={14} label="Up" /> : <IconArrowDown size={14} label="Down" />}{Math.abs(c.change24h)}%</span>}</>,
    })),
  ];
  if (market.length) {
    candidates.push(
      <Tile key="market" label={s.currency ? `Markets · 1 ${s.currency.base}` : `Crypto · ${s.crypto!.vs.toUpperCase()}`} className="grow15">
        <div className="mk" style={{ ['--lines' as string]: lines }}>{market.map((m) => <div className="row" key={m.k}><span className="name">{m.k}</span><span>{m.v}</span></div>)}</div>
      </Tile>,
    );
  }
  candidates.push(<ProgressTile key="progress" rows={Math.min(4, lines)} className="grow12" />);
  if (Object.keys(s.values ?? {}).length) candidates.push(<Pushed key="pushed" state={s} limit={lines} />);
  if (s.news) candidates.push(
    <Tile key="news" label="Hacker News" className="grow2">
      {s.news.items.slice(0, lines).map((n, i) => <div className="row" key={i}><span className="name">{n.title}</span><span className="dim">{n.points}</span></div>)}
    </Tile>,
  );
  const bottom = candidates.slice(0, 4);

  const layout = [top, bottom].filter((r) => r.length);
  return <FitRows layout={layout} weights={top.length && bottom.length ? [1.25, 1] : undefined} />;
}

export function InfoPage({ state, clock24, clocks, onDismissNotice, onClearNotices }: { state: State | null; clock24: boolean; clocks: string[]; onDismissNotice?: (id: string) => void; onClearNotices?: () => void }) {
  const fit = useFit();
  const vh = useViewportHeight();
  if (false) {
    return (
      <div className="empty">
        <h2>No online widgets yet</h2>
        <p>Weather, prayer times, currency, crypto, headlines and your calendar can appear here.</p>
        <p>Set them up in <b>Phone Deck Settings</b> on your PC, under <b>Widgets</b>.</p>
      </div>
    );
  }
  const s = state ?? ({ metrics: { cpuPercent: 0, memUsedPercent: 0, uptimeSec: 0 }, values: {} } as State);
  const count = [s.notifications?.length, true, s.weather, s.air, s.prayer && prayerShows(s.prayer), s.calendar?.events, clocks.length, Object.keys(s.values ?? {}).length, s.currency, s.crypto, s.news].filter(Boolean).length;
  const rows = fit ? fitRowCount(count) : 1;
  const lim = fit ? listCap(rows, vh, 24) : 99;
  if (fit) return <InfoFit s={s} clock24={clock24} clocks={clocks} vh={vh} onDismissNotice={onDismissNotice} onClearNotices={onClearNotices} />;
  const evLim = fit ? Math.max(1, Math.floor(lim / 2)) : undefined; // an event takes two lines
  const cells: Cell[] = [];
  if (s.notifications?.length && onDismissNotice) cells.push({ key: 'messages', units: 2, render: (cls) => <MessagesTile notices={s.notifications!} onDismiss={onDismissNotice} onClear={onClearNotices ?? (() => {})} className={cls} /> });
  if (s.weather) cells.push({ key: 'weather', units: 2, render: (cls) => <WeatherTile state={s} compact={fit} className={cls} /> });
  if (s.air) cells.push({ key: 'air', units: 2, render: (cls) => (
    <Tile label="Air quality" className={cls}>
      <div className="big">{s.air!.aqi}</div>
      <div className="dim">{s.air!.level}</div>{s.air!.pm25 !== null && <div className="dim">PM2.5 {s.air!.pm25}</div>}
    </Tile>
  ) });
  if (s.prayer && prayerShows(s.prayer)) cells.push({ key: 'prayer', units: 2, render: (cls) => <PrayerTile prayer={s.prayer!} clock24={clock24} className={`${cls} ${fit ? 'grow2' : ''}`} /> });
  if (s.calendar?.events) cells.push({ key: 'events', units: 2, render: (cls) => <Events state={s} limit={evLim} className={cls} /> });
  cells.push({ key: 'progress', units: 2, render: (cls) => <ProgressTile className={cls} /> });
  if (clocks.length) cells.push({ key: 'world', units: 2, render: (cls) => <WorldClocks zones={clocks} clock24={clock24} limit={fit ? lim : undefined} className={cls} /> });
  if (Object.keys(s.values ?? {}).length) cells.push({ key: 'pushed', units: 2, render: (cls) => <Pushed state={s} limit={fit ? lim : undefined} className={cls} /> });
  if (s.currency) cells.push({ key: 'currency', units: 2, render: (cls) => (
    <Tile label={`Currency · 1 ${s.currency!.base}`} className={cls}>
      {s.currency!.rates.slice(0, lim).map((r) => <div className="row" key={r.symbol}><span>{r.symbol}</span><span className="dim">{money(r.rate)}</span></div>)}
      {!fit && <div className="dim" style={{ fontSize: 13, marginTop: 4 }}>European Central Bank, {s.currency!.date}</div>}
    </Tile>
  ) });
  if (s.crypto) cells.push({ key: 'crypto', units: 2, render: (cls) => (
    <Tile label={`Crypto · ${s.crypto!.vs.toUpperCase()}`} className={cls}>
      {s.crypto!.coins.slice(0, lim).map((c) => (
        <div className="row" key={c.id}>
          <span className="name">{c.id}</span>
          <span>
            {money(c.price)}{' '}
            {c.change24h !== null && (
              <span className={c.change24h >= 0 ? 'up' : 'down'} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                {c.change24h >= 0 ? <IconArrowUp size={14} label="up" /> : <IconArrowDown size={14} label="down" />}{Math.abs(c.change24h)}%
              </span>
            )}
          </span>
        </div>
      ))}
    </Tile>
  ) });
  if (s.news) cells.push({ key: 'news', units: 2, render: (cls) => (
    <Tile label="Hacker News" className={cls}>
      {s.news!.items.slice(0, lim).map((n, i) => <div className="row" key={i}><span className="name" style={{ whiteSpace: fit ? 'nowrap' : 'normal' }}>{n.title}</span><span className="dim">{n.points}</span></div>)}
    </Tile>
  ) });
  if (fit) {
    const tiles = cells.map((c) => <Fragment key={c.key}>{c.render('')}</Fragment>);
    return <FitRows layout={evenRows(tiles, fitRowCount(tiles.length))} />;
  }
  return <div className="bento">{pack(cells)}</div>;
}
