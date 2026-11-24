import type { CSSProperties, ReactNode } from 'react';
import {
  IconCheck, IconPlus, IconSun, IconBattery, IconBell, IconBluetooth, IconBolt, IconBox, IconBreath, IconCalendar, IconCamera, IconCloud, IconCoins, IconCores, IconCpu, IconDrive, IconGlobe,
  IconGpu, IconHistory, IconHourglass, IconList, IconMemory, IconMic, IconMute, IconMoon, IconNetwork, IconNews, IconNote, IconPhone, IconPlayPause, IconPulse, IconStopwatch,
  IconTimer, IconTrends, IconTrendUp, IconUpload, IconVolUp, IconWifi, IconWind,
} from './icons';

// ------------------------------------------------------------------------------------------- building blocks
/** What a tile is for. Styles that colour tiles by job (Glazed Tile, Playful) read this; the others ignore it. */
export function toneFor(label?: string): string {
  const l = label ?? '';
  if (/^(CPU|Memory|Drive|GPU|Device batteries)/.test(l)) return 'system';
  if (/^(Weather|Air quality|Wi-Fi|Network)/.test(l)) return 'sky';
  if (/^(Prayer|Latency)/.test(l)) return 'prayer';
  if (/^(Shortcuts|Media|Disks|Sound|Camera access)/.test(l)) return 'actions';
  if (/^(Next up|World clock|Uptime)/.test(l)) return 'time';
  return 'info';
}

/** A symbol for a tile, chosen from its name, so a tile is recognised at a glance and in a tiny cell the symbol can stand in for the name. */
export function iconFor(label?: string): ReactNode {
  const l = label ?? '';
  const rules: [RegExp, ReactNode][] = [
    [/^CPU cores/, <IconCores />], [/^CPU/, <IconCpu />], [/^Memory|^Top by memory/, <IconMemory />], [/^Drive|^Disks/, <IconDrive />], [/^Battery/, <IconBattery />],
    [/^Wi-Fi/, <IconWifi />], [/^Uptime/, <IconHistory />], [/^Network/, <IconNetwork />], [/^GPU/, <IconGpu />], [/^Top by CPU/, <IconList />], [/^Latency/, <IconPulse />],
    [/^Containers/, <IconBox />], [/^Trends/, <IconTrends />], [/^Weather/, <IconCloud />], [/^Prayer/, <IconMoon />], [/^Next up/, <IconCalendar />], [/^World clock/, <IconGlobe />],
    [/^Pushed/, <IconUpload />], [/^Messages/, <IconBell />], [/^Air quality/, <IconWind />], [/^Currency/, <IconCoins />], [/^Crypto/, <IconTrendUp />], [/^Hacker News/, <IconNews />],
    [/^Time progress/, <IconHourglass />], [/^Pomodoro|^Timer/, <IconTimer />], [/^Stopwatch/, <IconStopwatch />], [/^Breathing/, <IconBreath />], [/^Notes/, <IconNote />],
    [/^Forecast/, <IconCloud />], [/^Sun/, <IconSun />], [/^Moon/, <IconMoon />], [/^Month/, <IconCalendar />], [/^Countdown/, <IconHourglass />], [/^Checklist/, <IconCheck />], [/^Counter/, <IconPlus />], [/^Download/, <IconNetwork />], [/^Upload/, <IconUpload />],
    [/^Now playing/, <IconPlayPause />], [/^Audio devices/, <IconVolUp />], [/^Panic/, <IconMute />], [/^Push to talk/, <IconMic />], [/^Sound/, <IconVolUp />], [/^Camera access/, <IconCamera />], [/^Device batteries/, <IconBluetooth />], [/^Shortcuts/, <IconBolt />], [/^Media/, <IconPlayPause />], [/^This phone/, <IconPhone />],
  ];
  return rules.find(([re]) => re.test(l))?.[1] ?? null;
}

/** The heading of a tile: symbol, then name. In a one-cell tile the name is hidden and the symbol stays. */
export function TileTitle({ label, icon }: { label: string; icon?: ReactNode }) {
  const sym = icon === undefined ? iconFor(label) : icon;
  return <h3 title={label} data-long={label.length > 9 ? '' : undefined}>{sym && <span className="ti" aria-hidden="true">{sym}</span>}<span className="tl">{label}</span></h3>;
}

/** `amb` names the ambient motion that belongs to this widget (it is only drawn when the tile has empty space). */
export function Tile({ label, icon, amb, lv, children, full, live = true, className = '', lamp = '' }: { label?: string; icon?: ReactNode; amb?: string; lv?: number; children: ReactNode; full?: boolean; live?: boolean; className?: string; lamp?: '' | 'warn' | 'crit' }) {
  return (
    <section className={`tile ${full ? 'full' : ''} ${live ? 'live' : ''} ${className}`} data-tone={toneFor(label)} style={lv === undefined ? undefined : ({ '--lv': Math.max(0, Math.min(1, lv)).toFixed(2) } as CSSProperties)}>
      {amb && <div className={`amb amb-${amb}`} aria-hidden="true" />}
      {lamp && <i className={`lamp ${lamp}`} aria-hidden="true" />}
      {label && <TileTitle label={label} icon={icon} />}
      {children}
    </section>
  );
}

/** Splits a short value into per-character cells. Plain text in most styles; Concourse draws each as a flap. `turn` flips a changed character in. */
export function Flap({ text, turn = false }: { text: string; turn?: boolean }) {
  return (
    <>
      {[...text].map((ch, i) => {
        const sep = !/[0-9A-Za-z]/.test(ch);
        return <span key={`${i}${turn ? ch : ''}`} className={`flap${sep ? ' sep' : ''}${turn && !sep ? ' turn' : ''}`}>{ch}</span>;
      })}
    </>
  );
}

export type Level = '' | 'warn' | 'crit';
export const level = (v: number, warn: number, crit: number): Level => (v >= crit ? 'crit' : v >= warn ? 'warn' : '');

export function Meter({ value, level: l, label }: { value: number; level: Level; label: string }) {
  return (
    <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
      <span className={l} style={{ '--v': (Math.max(2, Math.min(100, value)) / 100).toFixed(3) } as CSSProperties} />
    </div>
  );
}


