import { createContext, Fragment, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { Dialog } from '../a11y';
import { LayoutEditor } from './LayoutEditor';
import { AskReports, FeedbackPage } from './Feedback';
import { metaFor, pageTitle, resolveFull, spanLabel, spanOf, WIDGETS, withSpan, type Item, type OptionValue, type PageId, type Span, type WidgetMeta } from '../catalog';
import { StylePicker, THEMES, useTheme } from '../theme';
import '../themes.css';
import './settings.css';

// The agent validates everything again before writing, so these types are deliberately loose.
type Cfg = Record<string, any>;
interface Change { area: string; text: string; danger: boolean }
interface Meta { supervised: boolean; path: string; backups: { name: string; at: string }[]; existed: boolean }
interface Check { errors: string[]; warnings: string[]; changes: Change[]; dangerous: boolean }
interface Pending { kind: 'save' | 'restore'; name?: string; changes: Change[]; dangerous: boolean }
interface Notice { msg: string; undo?: () => void }
interface Ask { title: string; body: string; label: string; run: () => Promise<void> }

const TOKEN_KEY = 'phonebox.settingsToken';

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
  const token = sessionStorage.getItem(TOKEN_KEY);
  const res = await fetch(path, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'omit',
  });
  // A refused sign-in (the agent restarted, or the session ran out) stops the page at once: retrying would count as
  // failed attempts, and enough of those lock every client out for a minute, the phone included.
  if (res.status === 401 && token) { sessionStorage.removeItem(TOKEN_KEY); window.dispatchEvent(new Event('pb-signedout')); }
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}

/** Sets (or, for undefined / empty text, removes) one value inside a copy of the config. */
function setIn(obj: Cfg, path: string, value: unknown): Cfg {
  const next = structuredClone(obj);
  const keys = path.split('.');
  let cur: Cfg = next;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k];
  }
  const last = keys[keys.length - 1]!;
  if (value === undefined || value === '') delete cur[last];
  else cur[last] = value;
  return next;
}
const tidy = (o: Cfg): Cfg => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length)));

/** Times are stored in UTC; people read them in their own clock. */
const local = (s: unknown, seconds = false) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '') : d.toLocaleString([], { dateStyle: 'medium', timeStyle: seconds ? 'medium' : 'short' });
};
const localDay = (s: unknown) => {
  const d = new Date(String(s));
  return Number.isNaN(+d) ? String(s ?? '').slice(0, 10) : d.toLocaleDateString([], { dateStyle: 'medium' });
};
const ago = (sec: number) => (sec < 45 ? 'just now' : sec < 3600 ? `${Math.round(sec / 60)} min ago` : sec < 86400 ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 86400)} days ago`);

/** A shortcut id from a name: "Google Chrome" -> "google-chrome", kept unique. */
function makeId(name: string, taken: string[]): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'shortcut';
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base.slice(0, 28)}-${n}`;
  return id;
}

// ----------------------------------------------------------------------------------------------- the sections, and which one a setting lives in
const TABS: { id: string; label: string; group?: string }[] = [
  { id: 'home', label: 'Home' },
  { id: 'phone', label: 'Phone' },
  { id: 'layout', label: 'Layout' },
  { id: 'widgets', label: 'Widgets' },
  { id: 'look', label: 'Look' },
  { id: 'automation', label: 'Automation' },
  { id: 'system', label: 'More' },
];
/** Each section with more than one card shows one at a time; these are the choices, and which cards each shows. */
const SUBS: Record<string, { id: string; label: string; cards: string[]; split?: boolean }[]> = {
  phone: [
    { id: 'usb', label: 'USB cable', cards: ['usb'] },
    { id: 'wifi', label: 'Wi-Fi', cards: ['wifi'] },
    { id: 'phones', label: 'Your phones', cards: ['phones'] },
    { id: 'options', label: 'Connection options', cards: ['usb-adv', 'wifi-adv'] },
    { id: 'screen', label: 'Second screen', cards: ['screen'], split: true },
    { id: 'sound', label: 'Speaker', cards: ['sound'] },
    { id: 'mic', label: 'Microphone', cards: ['mic'] },
    { id: 'camera', label: 'Webcam', cards: ['phonecam', 'camera'] },
  ],
  look: [
    { id: 'style', label: 'Style', cards: ['style'] },
    { id: 'wallpaper', label: 'Wallpaper', cards: ['wallpaper'] },
    { id: 'pills', label: 'Pill row', cards: ['pills'] },
  ],
  automation: [
    { id: 'rules', label: 'Rules', cards: ['rules'] },
    { id: 'webhooks', label: 'Webhook keys', cards: ['webhooks'] },
    { id: 'cameras', label: 'Cameras', cards: ['cameras'] },
  ],
  system: [
    { id: 'activity', label: 'What happened', cards: ['activity'] },
    { id: 'backups', label: 'Earlier versions', cards: ['backups'] },
    { id: 'about', label: 'About', cards: ['about'] },
    { id: 'feedback', label: 'Feedback', cards: ['feedback'] },
  ],
};
/** Where a card lives now: its section and which choice shows it. */
const placeOf = (card: string): { tab: string; sub: string } | null => {
  for (const [tab, subs] of Object.entries(SUBS)) { const sub = subs.find((x) => x.cards.includes(card)); if (sub) return { tab, sub: sub.id }; }
  return null;
};
/** Old section names (still used by the layout editor's "set it up" links) mapped to the new ones. */
const OLD_TAB: Record<string, string> = { stats: 'widgets', feeds: 'widgets', controls: 'widgets', shortcuts: 'widgets', buttons: 'widgets', settings: 'phone', cameras: 'automation', rules: 'automation', network: 'phone', phones: 'phone', connect: 'phone', advanced: 'phone', backups: 'system', history: 'system', activity: 'system', feedback: 'system', use: 'phone' };
/** The widget whose settings hold this setting (for jumping to a problem), or '' when it is on the Settings page. */
function widgetFor(path: string): string {
  const rules: [RegExp, string][] = [
    [/^shortcuts\b/, 'shortcuts'], [/^display\b/, 'clock'], [/^feeds\.weather\b/, 'weather'], [/^feeds\.prayer\b/, 'prayer'], [/^feeds\.currency\b/, 'currency'],
    [/^feeds\.crypto\b/, 'crypto'], [/^feeds\.news\b/, 'news'], [/^feeds\.calendar\b/, 'events'], [/^stats\.ping\b/, 'ping'], [/^(stats|controls)\.docker\b/, 'containers'],
    [/^stats\.(disks|diskPaths)\b/, 'disks'], [/^(stats\.processes|controls\.kill)\b/, 'top-cpu'], [/^stats\.gpu\b/, 'gpu'], [/^stats\.battery\b/, 'battery'], [/^stats\.(wifi|wifiName)\b/, 'wifi'],
    [/^stats\.network\b/, 'network'], [/^stats\.deviceBatteries\b/, 'device-batteries'], [/^controls\.power\b/, 'power'], [/^controls\.media\b/, 'media'], [/^controls\.audio\b/, 'sound'],
    [/^controls\.nowPlaying\b/, 'now-playing'], [/^controls\.audioDevices\b/, 'audio-devices'], [/^controls\.cameraAccess\b/, 'camera-access'], [/^controls\.screen\b/, 'screen'], [/^controls\.steam\b/, 'steam'], [/^controls\.gameKeys\b/, 'steam'], [/^controls\.fps\b/, 'steam'], [/^feeds\.steam\b/, 'steam'], [/^games\b/, 'steam'],
  ];
  return rules.find(([re]) => re.test(path))?.[1] ?? '';
}
function tabFor(path: string): string {
  if (/^layout\b/.test(path)) return 'layout';
  if (/^controls\.(screen(Input|Main)?|sound|mic)$/.test(path)) return 'phone';
  if (/^display\.(wallpaper|pills)\b/.test(path)) return 'look';
  if (/^(rules|cameras)\b/.test(path)) return 'automation';
  return widgetFor(path) ? 'widgets' : 'phone';
}

// ----------------------------------------------------------------------------------------------- validation errors, shown where they happen
interface Problem { path: string; msg: string }
const parseProblems = (errors: string[]): Problem[] => errors.map((e) => {
  const i = e.indexOf(': ');
  return i > 0 ? { path: e.slice(0, i), msg: e.slice(i + 2) } : { path: '', msg: e };
});
const ErrCtx = createContext<Record<string, string[]>>({});
const hasErrUnder = (errs: Record<string, string[]>, prefix: string) => Object.keys(errs).some((k) => k === prefix || k.startsWith(`${prefix}.`) || k.startsWith(`${prefix}[`));

const FIELD_NAMES: Record<string, string> = {
  id: 'Id', label: 'Name on the phone', file: 'Program', args: 'Arguments', danger: 'Hold to run', webhookSafe: 'Webhook access', host: 'Address', name: 'Name',
  run: 'Shortcut to run', when: 'Trigger', cooldownMs: 'Wait time', port: 'Port', bind: 'Network address', diskPaths: 'Drives', allow: 'Allowed names',
  latitude: 'Latitude', longitude: 'Longitude', units: 'Units', method: 'Method', base: 'Your currency', symbols: 'Currencies to show', ids: 'Coins',
  vs: 'Price in', count: 'How many', url: 'Calendar link', days: 'Days ahead', maxEvents: 'Events', serial: 'Phone serial', browser: 'Browser', path: 'Path', items: 'Cameras',
};
/** "shortcuts[4].id" becomes "Shortcut 5 · Id", the way the page itself numbers things. */
function where(path: string): string {
  const m = /^(shortcuts|rules|stats\.ping|cameras\.items)\[(\d+)\](?:\.(\w+))?/.exec(path);
  if (m) {
    const noun = m[1] === 'shortcuts' ? 'Shortcut' : m[1] === 'rules' ? 'Rule' : m[1] === 'cameras.items' ? 'Camera' : 'Ping address';
    const parts = [`${noun} ${Number(m[2]) + 1}`];
    if (m[3]) parts.push((m[1] === 'cameras.items' && m[3] === 'url' ? 'Stream address' : FIELD_NAMES[m[3]]) ?? m[3]);
    return parts.join(' · ');
  }
  const segs = path.split('.');
  const last = segs[segs.length - 1] ?? path;
  const area = segs.length > 1 ? ({ weather: 'Weather', prayer: 'Prayer times', kill: 'Closing programs', currency: 'Currency', crypto: 'Crypto', calendar: 'Calendar', news: 'Headlines', wifi: 'Wi-Fi', adb: 'USB' } as Record<string, string>)[segs[segs.length - 2]!] ?? segs[segs.length - 2]!.replace(/^\w/, (c) => c.toUpperCase()) : '';
  return FIELD_NAMES[last] ? `${area ? `${area} · ` : ''}${FIELD_NAMES[last]}` : path || 'Settings';
}

// ----------------------------------------------------------------------------------------------- field building blocks
const FieldCtx = createContext<{ path?: string; invalid: boolean; describedBy?: string }>({ invalid: false });

function Field({ label, help, path, children }: { label: string; help?: string; path?: string; children: ReactNode }) {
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
function Toggle({ label, help, value, onChange }: { label: string; help?: ReactNode; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <span className="txt"><b>{label}</b>{help && <small>{help}</small>}</span>
      <input type="checkbox" role="switch" className="sw" checked={value} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
function Text({ value, onChange, placeholder, type = 'text', autoFocus }: { value: string | undefined; onChange: (v: string | undefined) => void; placeholder?: string; type?: string; autoFocus?: boolean }) {
  const c = useContext(FieldCtx);
  return <input type={type} value={value ?? ''} placeholder={placeholder} autoComplete="off" autoFocus={autoFocus} {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
}
function Num({ value, onChange, min, max, step }: { value: number | undefined; onChange: (v: number | undefined) => void; min?: number; max?: number; step?: number }) {
  const c = useContext(FieldCtx);
  return <input type="number" value={value ?? ''} min={min} max={max} step={step} {...fieldProps(c)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
}
function Select({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  const c = useContext(FieldCtx);
  return <select value={value} {...fieldProps(c)} onChange={(e) => onChange(e.target.value)}>{children}</select>;
}
/** One value per line <-> a list. */
function Lines({ value, onChange, placeholder }: { value: string[] | undefined; onChange: (v: string[] | undefined) => void; placeholder?: string }) {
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
function Here({ path }: { path: string }) {
  const errs = useContext(ErrCtx)[path] ?? [];
  return <>{errs.map((m, i) => <div className="ferr block" key={i} data-path={i === 0 ? path : undefined} tabIndex={-1}>{m}</div>)}</>;
}
function Card({ title, help, path, wide, children, id }: { title: string; help?: ReactNode; path?: string; wide?: boolean; children: ReactNode; id?: string }) {
  return <section className={`card${wide ? ' wide' : ''}`} data-card={id ?? title} tabIndex={-1}><h2>{title}</h2>{help && <p className="help">{help}</p>}{path && <Here path={path} />}{children}</section>;
}
function Item({ title, path, onRemove, children }: { title: string; path: string; onRemove: () => void; children: ReactNode }) {
  return (
    <div className="item" data-item={path}>
      <div className="top"><h3>{title}</h3><button className="btn quiet" onClick={onRemove}>Remove</button></div>
      <Here path={path} />
      {children}
    </div>
  );
}
/** Settings most people never need, folded away; opened by itself when one of them has a problem. */
function More({ label = 'More options', open, children }: { label?: string; open?: boolean; children: ReactNode }) {
  return <details className="more" open={open || undefined}><summary>{label}</summary><div className="more-body">{children}</div></details>;
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return <div className="group-block"><h3 className="gh">{title}</h3>{children}</div>;
}
function Copyable({ text, label }: { text: string; label?: string }) {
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
function Dot({ tone }: { tone: 'good' | 'warn' | 'off' }) {
  return <i className={`dot ${tone}`} aria-hidden="true" />;
}

type SectionProps = { d: Cfg; set: (path: string, value: unknown) => void };

// ----------------------------------------------------------------------------------------------- Home
interface Status { phone: { secondsAgo: number; via: 'usb' | 'wifi' } | null; usb: { found: boolean; phones: string[]; problem?: string; waiting?: { serial: string; state: string }[]; sight?: 'ready' | 'driver' | 'no-debugging' | 'none' | 'unknown'; app?: string } | null; wifi: { setUp: boolean; listening: boolean; enrolled: number } }

function useStatus(): Status | null {
  const [s, setS] = useState<Status | null>(null);
  useEffect(() => {
    let on = true;
    const tick = () => void api<Status>('GET', '/api/settings/status').then((r) => { if (on && r.status === 200) setS(r.data); }).catch(() => {});
    tick();
    const t = window.setInterval(tick, 5000);
    return () => { on = false; window.clearInterval(t); };
  }, []);
  return s;
}

const TIPS = [
  'Tip: Ctrl+S shows exactly what will change before it saves, and the last ten versions are kept.',
  'Tip: night dimming and keep-awake are set on each phone, under the gear.',
  'Tip: mark a risky shortcut “Hold to run”, so a stray tap cannot start it.',
  'Tip: plug in a USB cable to charge and connect at once, with nothing going over your network.',
  'Tip: drag a tile onto another page tab in Layout to move it.',
];
function Home({ d, set, theme, go, addShortcut, onSetup }: { d: Cfg; set: (path: string, value: unknown) => void; theme: string; go: (tab: string, card?: string) => void; addShortcut: () => void; onSetup: () => void }) {
  const st = useStatus();
  const [recent, setRecent] = useState<Cfg[] | null>(null);
  useEffect(() => { void api<Cfg>('GET', '/api/audit').then((r) => setRecent(r.data.entries ?? [])).catch(() => setRecent([])); }, []);
  const phoneNow = st?.phone && st.phone.secondsAgo < 30;
  const phoneLine = !st ? 'Checking…'
    : phoneNow ? `Your phone is connected ${st.phone!.via === 'usb' ? 'by USB cable' : 'over Wi-Fi'}`
    : st.phone ? `Your phone was last connected ${ago(st.phone.secondsAgo)}, ${st.phone.via === 'usb' ? 'by USB cable' : 'over Wi-Fi'}`
    : 'No phone has connected since the PC started';
  const cable = !st?.usb ? 'The USB connection is turned off (Settings, Phone connection).'
    : !st.usb.found ? 'The USB tool (adb) was not found on this PC, so the cable connection cannot work yet.'
    : st.usb.phones.length ? `${st.usb.phones.length === 1 ? 'A phone is' : `${st.usb.phones.length} phones are`} plugged in by USB.`
    : 'No phone is plugged in by USB right now.';
  const shortcuts = (d.shortcuts ?? []).length;
  const steps: { done: boolean; title: string; text: string; action: string; run: () => void }[] = [
    { done: !!st?.phone, title: 'Connect your phone', text: 'Plug it in with a USB cable, or set it up over Wi-Fi.', action: 'Show me how', run: () => go('settings', 'usb') },
    { done: !!d.feeds?.weather?.latitude, title: 'Choose your town', text: 'For the weather, sunrise and prayer times.', action: 'Choose', run: () => go('widgets', 'weather') },
    { done: shortcuts > 0, title: 'Add a button for an app', text: 'Open a program on this PC with one tap on the phone.', action: 'Add a shortcut', run: addShortcut },
    { done: !!d.layout, title: 'Arrange the phone screen', text: 'Pick which widgets show, and where.', action: 'Arrange', run: () => go('layout') },
  ];
  const left = steps.filter((s) => !s.done).length;
  const next = steps.find((s) => !s.done);
  const tip = useMemo(() => Math.floor(Math.random() * TIPS.length), []);
  const lastE = [...(recent ?? [])].reverse().find((e) => !/^(auth\.fail|settings\.(code|session)|media\.now)$/.test(e.action));
  const last = lastE ? `${(ACTION[lastE.action] ?? ((x: string) => `${lastE.action.replace(/[._]/g, ' ')}${x ? `: ${x}` : ''}`))(lastE.action === 'run' ? (((d.shortcuts ?? []) as Cfg[]).find((x) => x.id === lastE.detail)?.label ?? lastE.detail ?? '') : lastE.detail ?? '')}, ${local(lastE.ts)}` : '';
  const c: Cfg = d.controls ?? {};
  const allowed = [c.media && 'media keys', c.audio && 'volume', c.nowPlaying && 'now playing', c.audioDevices && 'sound devices', c.power?.enabled && 'power', c.cameraAccess && 'camera switch', c.kill?.enabled && 'closing programs'].filter(Boolean) as string[];
  return (
    <>
      <section className="card wide home-hero" data-card="status" tabIndex={-1}>
        <Dot tone={phoneNow ? 'good' : st?.phone ? 'warn' : 'off'} />
        <h2>{phoneLine}</h2>
        <p className="help">{cable}{st?.wifi.setUp ? ` Wi-Fi: ${st.wifi.listening ? 'on' : 'set up, not on'}, ${st.wifi.enrolled === 1 ? '1 phone' : `${st.wifi.enrolled} phones`} added.` : ''}</p>
        {last && <p className="home-last">Last thing it did: {last}</p>}
      </section>

      {next && (
        <section className="card wide home-next" data-card="next" tabIndex={-1}>
          <div><small>{left === steps.length ? 'First step' : `Next step, ${left} to go`}</small><h2>{next.title}</h2><p className="help">{next.text}</p></div>
          <button className="btn primary" onClick={next.run}>{next.action}</button>
        </section>
      )}

      <div className="home-tiles">
        <button className="home-tile" onClick={() => go('layout')}><b>Arrange the screen</b><span>Choose which widgets show, and where.</span></button>
        <button className="home-tile" onClick={addShortcut}><b>Add a shortcut</b><span>Open a program on this PC with one tap.</span></button>
        <button className="home-tile" onClick={() => go('phone', 'usb')}><b>Connect a phone</b><span>By USB cable or over Wi-Fi.</span></button>
      </div>

      <p className="home-tip" role="note">{TIPS[tip]}</p>
    </>
  );
}


const PILL_CHOICES: [string, string][] = [['weather', 'Weather'], ['prayer', 'Next prayer'], ['system', 'CPU and memory'], ['now-playing', 'Now playing'], ['sound', 'Sound'], ['shortcuts', 'Shortcuts']];
function PillPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="pill-picks">
      {PILL_CHOICES.map(([id, name]) => (
        <label key={id}><input type="checkbox" checked={value.includes(id)} onChange={(e) => onChange(PILL_CHOICES.map(([x]) => x).filter((x) => (x === id ? e.target.checked : value.includes(x))))} />{name}</label>
      ))}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- the Glass wallpaper
const WALLPAPERS: [string, string, string][] = [
  ['drift', 'Drift (moving)', 'radial-gradient(55% 80% at 20% 30%, #7060e6, transparent 70%), radial-gradient(55% 75% at 78% 72%, #2496aa, transparent 70%), radial-gradient(45% 65% at 74% 20%, #be5aa0, transparent 72%), #07080d'],
  ['dusk', 'Dusk', 'radial-gradient(60% 80% at 15% 20%, #5e348c, transparent 70%), radial-gradient(60% 80% at 90% 10%, #1c4078, transparent 70%), radial-gradient(55% 70% at 70% 100%, #aa5218, transparent 72%), #0b0b10'],
  ['ocean', 'Ocean', 'radial-gradient(60% 80% at 15% 20%, #145a96, transparent 70%), radial-gradient(60% 80% at 90% 15%, #14828c, transparent 70%), radial-gradient(60% 70% at 60% 100%, #283c8c, transparent 72%), #070b12'],
  ['ember', 'Ember', 'radial-gradient(60% 80% at 18% 25%, #aa3c14, transparent 70%), radial-gradient(60% 80% at 85% 10%, #c8781e, transparent 70%), radial-gradient(60% 70% at 60% 100%, #781e32, transparent 72%), #0f0907'],
  ['forest', 'Forest', 'radial-gradient(60% 80% at 15% 20%, #1e6e46, transparent 70%), radial-gradient(60% 80% at 88% 15%, #5a8228, transparent 70%), radial-gradient(60% 70% at 60% 100%, #14505a, transparent 72%), #070c09'],
  ['rose', 'Rose', 'radial-gradient(60% 80% at 15% 20%, #a03264, transparent 70%), radial-gradient(60% 80% at 88% 15%, #6e3ca0, transparent 70%), radial-gradient(60% 70% at 60% 100%, #be5a46, transparent 72%), #0f080c'],
  ['graphite', 'Graphite', 'radial-gradient(70% 80% at 20% 20%, #4a4a52, transparent 70%), radial-gradient(60% 70% at 85% 90%, #3a3a40, transparent 72%), #0c0c0e'],
];
/** The wallpaper behind the Frosted Glass style. Saved on the PC, so every phone shows the same one. */
function WallpaperPicker({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="wallpapers">
      <h3 className="gh">Glass wallpaper</h3>
      <p className="help">The backdrop behind the frosted tiles, when a phone uses the Glass style. Every phone shows the same one.</p>
      <div className="wp-row" role="radiogroup" aria-label="Glass wallpaper">
        {WALLPAPERS.map(([id, name, bg]) => (
          <button key={id} role="radio" aria-checked={value === id} className="wp" onClick={() => onChange(id)}>
            <span className="wp-swatch" style={{ background: bg }} aria-hidden="true" />{name}
          </button>
        ))}
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- the cable, in words
type UsbLine = { tone: 'good' | 'warn' | 'off'; text: string };
function usbLine(st: Status | null): UsbLine {
  const u = st?.usb;
  if (!u) return { tone: 'off', text: 'The USB connection is turned off. Turn it on under USB connection, further down.' };
  if (!u.found) return { tone: 'warn', text: 'One thing is missing on this PC: the USB tool (adb, part of Android platform-tools). Get it below.' };
  if (u.phones.length && u.app === 'other-signature') return { tone: 'warn', text: 'A phone is connected, but its Phone Deck app came from a different build, so this PC cannot update it. Uninstall Phone Deck on the phone once and install the APK from the same release as this PC.' };
  if (u.phones.length) return { tone: 'good', text: 'A phone is plugged in and connected.' };
  const is = (s: string) => u.waiting?.some((w) => w.state === s);
  if (is('unauthorized')) return { tone: 'warn', text: 'A phone is plugged in but has not allowed this PC yet. On the phone, tick Always allow and tap Allow. No prompt? Unplug it, turn USB debugging off and on, and plug it in again.' };
  if (is('no permissions')) return { tone: 'warn', text: 'Windows sees a phone but cannot talk to it. Install the phone maker’s USB driver (for Samsung: Samsung USB Driver for Mobile Phones), then plug it in again.' };
  if (u.waiting?.length) return { tone: 'warn', text: 'A phone is plugged in but not ready yet (offline). Unplug it and plug it in again.' };
  if (u.sight === 'no-debugging') return { tone: 'warn', text: 'A phone is plugged in, but USB debugging is off on it. Turn it on in Settings › Developer options on the phone.' };
  if (u.sight === 'driver') return { tone: 'warn', text: 'Windows sees the phone but has no working driver for it. Install the phone maker’s USB driver, then plug it in again.' };
  if (u.sight === 'ready') return { tone: 'warn', text: 'Windows sees the phone, but the USB tool does not answer. Phone Deck is starting the tool again; give it half a minute.' };
  if (u.problem) return { tone: 'warn', text: `The USB tool reported a problem: ${u.problem}` };
  if (u.sight === 'none') return { tone: 'off', text: 'No phone found on USB. Plugged in already? Try another cable (some only charge) or another USB port.' };
  return { tone: 'off', text: 'Waiting for a phone to be plugged in.' };
}
/** Google's adb, which can't be bundled: one button fetches it. */
function GetUsbTool({ why = 'Phone Deck needs Google’s free Android platform-tools to talk to the phone over the cable.' }: { why?: string }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const get = async () => {
    setBusy(true); setSaid('');
    const r = await api<Cfg>('POST', '/api/settings/usb/install', {});
    setBusy(false);
    setSaid(r.status === 200 ? 'The USB tool is ready. You can plug the phone in now.' : `Could not get the USB tool: ${r.data?.error ?? 'no answer'}.`);
  };
  return (
    <div className="getadb">
      <p className="help">{why} It is about 7 MB. Phone Deck uses winget if this PC has it, otherwise it downloads the tools from Google. By continuing you accept <a href="https://developer.android.com/studio/releases/platform-tools" target="_blank" rel="noreferrer">Google’s terms</a>.</p>
      <div className="row-btns"><button className="btn primary" disabled={busy} onClick={() => void get()}>{busy ? 'Getting the USB tool… (up to a minute)' : 'Get the USB tool'}</button></div>
      {said && <p className="help" role="status">{said}</p>}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- first-run setup
/** Four steps for a PC that has never been set up: connect the phone, choose the town, pick a style, save. */
function SetupFlow({ d, set, theme, setTheme, onSave, onDone }: SectionProps & { theme: string; setTheme: (t: string) => void; onSave: () => void; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const st = useStatus();
  const w: Cfg = d.feeds?.weather ?? {};
  const steps = ['Connect your phone', 'Your town', 'Style', 'Save'];
  const phoneOk = !!st?.phone || !!st?.usb?.phones.length;
  const usb = usbLine(st);
  return (
    <section className="card wide setup" data-card="setup" tabIndex={-1}>
      <ol className="setup-steps" aria-label="Setup steps">
        {steps.map((t, i) => <li key={t} data-on={i === step || undefined} data-done={i < step || undefined}><button className="linkish plain-link" onClick={() => setStep(i)}>{i + 1}. {t}</button></li>)}
      </ol>
      {step === 0 && (
        <div className="setup-body">
          <h2>Connect your phone</h2>
          <div className="status-line"><Dot tone={phoneOk ? 'good' : usb.tone} /><span>{phoneOk ? 'Your phone is connected. It paired itself.' : usb.text}</span></div>
          {st?.usb && !st.usb.found && <GetUsbTool />}
          <ol className="howto">
            <li>On the phone, open <b>Settings › About phone</b> and tap <b>Build number</b> seven times.</li>
            <li>In <b>Settings › Developer options</b>, turn on <b>USB debugging</b>.</li>
            <li>Plug the phone into this PC and tap <b>Allow</b>. Phone Deck opens on the phone and pairs by itself.</li>
          </ol>
          <p className="help">Rather use Wi-Fi? You can add a Wi-Fi phone later under Settings.</p>
        </div>
      )}
      {step === 1 && (
        <div className="setup-body">
          <h2>Your town</h2>
          <p className="help">For the weather, sunrise and sunset. Only the town’s position is sent to the weather service.</p>
          <PlaceSearch name={w.name} lat={w.latitude} lon={w.longitude} onPick={(pl) => set('feeds.weather', tidy({ units: 'metric', ...w, name: pl.name, latitude: pl.latitude, longitude: pl.longitude }))} />
          {d.feeds?.weather && <Toggle label="Prayer times too" help="For the same town." value={!!d.feeds?.prayer} onChange={(v) => set('feeds.prayer', v ? { method: 16 } : undefined)} />}
        </div>
      )}
      {step === 2 && (
        <div className="setup-body">
          <h2>Style</h2>
          <p className="help">How the phone and this page look on this device. You can change it any time under Settings.</p>
          <StylePicker value={theme} onChange={setTheme} />
        </div>
      )}
      {step === 3 && (
        <div className="setup-body">
          <h2>Ready</h2>
          <p className="help">Save to send this to the phone. You can add buttons for your apps and arrange the screen next.</p>
          <ul className="plain">
            <li><span>Phone</span><span className="muted">{phoneOk ? 'Connected' : 'Not connected yet'}</span></li>
            <li><span>Town</span><span className="muted">{w.name || 'Not chosen'}</span></li>
            <li><span>Style</span><span className="muted">{THEMES.find((t) => t.id === theme)?.name}</span></li>
          </ul>
        </div>
      )}
      <div className="row-btns end">
        <button className="btn quiet" onClick={onDone}>{step === 3 ? 'Finish later' : 'Skip setup'}</button>
        {step > 0 && <button className="btn" onClick={() => setStep(step - 1)}>Back</button>}
        {step < 3 ? <button className="btn primary" onClick={() => setStep(step + 1)}>Next</button> : <button className="btn primary" onClick={() => { onSave(); onDone(); }}>Save and finish</button>}
      </div>
    </section>
  );
}
// ----------------------------------------------------------------------------------------------- choosing an app for a shortcut
interface AppEntry { name: string; path: string }

function AppPicker({ onPick, onClose, many }: { onPick: (a: AppEntry) => void; onClose: () => void; /** tick several: what is already a button, and what to do with the ticks */ many?: { has: Set<string>; onDone: (add: AppEntry[], remove: Set<string>) => void } }) {
  // only what the person changed; everything else keeps the tick it came with
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const ticked = (a: AppEntry) => ticks[a.path] ?? !!many?.has.has(appKey(fromApp(a)));
  const add = (apps0: AppEntry[]) => apps0.filter((a) => ticked(a) && !many?.has.has(appKey(fromApp(a))));
  const drop = (apps0: AppEntry[]) => apps0.filter((a) => !ticked(a) && many?.has.has(appKey(fromApp(a))));
  const [apps, setApps] = useState<AppEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [manual, setManual] = useState(false);
  const [path, setPath] = useState('');
  useEffect(() => {
    void api<{ apps: AppEntry[] }>('GET', '/api/settings/apps').then((r) => { if (r.status === 200) setApps(r.data.apps); else setFailed(true); }).catch(() => setFailed(true));
  }, []);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (apps ?? []).filter((a) => !t || a.name.toLowerCase().includes(t)).slice(0, 200);
  }, [apps, q]);
  const fileName = (p: string) => p.replace(/^.*[\\/]/, '').replace(/\.(exe|lnk|url)$/i, '');
  return (
    <Dialog title="Choose an app" className="modal picker" onClose={onClose}>
      {!manual ? (
        <>
          <p className="help">The apps from this PC’s Start menu and desktop. {many ? 'Tick the ones to have as buttons on the phone; untick to remove.' : 'The phone gets a button that opens it.'}</p>
          <input type="search" className="pick-search" placeholder="Search apps" aria-label="Search apps" value={q} autoFocus onChange={(e) => setQ(e.target.value)} />
          {!apps && !failed && <div className="help pad">Reading the Start menu…</div>}
          {failed && <div className="ferr block">Could not read the app list. You can still enter a program yourself.</div>}
          {apps && (
            <ul className="pick-list">
              {shown.map((a) => (
                <li key={a.path}>
                  {many ? (
                    <label className="pick-tick"><input type="checkbox" checked={ticked(a)} onChange={(e) => setTicks((x) => ({ ...x, [a.path]: e.target.checked }))} /><span><b>{a.name}</b><small>{appPlace(a)}</small></span></label>
                  ) : <button onClick={() => onPick(a)}><b>{a.name}</b><small>{appPlace(a)}</small></button>}
                </li>
              ))}
              {!shown.length && <li className="none">No app called “{q}”. Try part of the name, or enter it yourself below.</li>}
            </ul>
          )}
          <div className="foot">
            <button className="btn quiet" onClick={() => setManual(true)}>Enter a program myself…</button>
            <button className="btn" onClick={onClose}>Cancel</button>
            {many && (() => {
              const plus = add(apps ?? []), minus = drop(apps ?? []);
              return <button className="btn primary" disabled={!plus.length && !minus.length} onClick={() => many.onDone(plus, new Set(minus.map((a) => appKey(fromApp(a)))))}>{plus.length || minus.length ? [plus.length && `Add ${plus.length}`, minus.length && `Remove ${minus.length}`].filter(Boolean).join(', ') : 'No changes'}</button>;
            })()}
          </div>
        </>
      ) : (
        <>
          <Field label="Program to open" help="The full path of a program or shortcut file, like C:\Program Files\App\app.exe. Tip: in File Explorer, Shift + right-click the file and choose “Copy as path”.">
            <Text value={path} onChange={(v) => setPath(v ?? '')} placeholder="C:\Program Files\App\app.exe" autoFocus />
          </Field>
          <div className="foot">
            <button className="btn quiet" onClick={() => setManual(false)}>Back to the list</button>
            <button className="btn primary" disabled={!path.trim()} onClick={() => onPick({ name: fileName(path.trim().replace(/^"|"$/g, '')) || 'Program', path: path.trim().replace(/^"|"$/g, '') })}>Use this program</button>
          </div>
        </>
      )}
    </Dialog>
  );
}
/** What a picked app becomes in the config: Start-menu apps open the way Start opens them. */
const fromApp = (a: AppEntry): Cfg => (a.path.startsWith('shell:') ? { file: 'C:\\Windows\\explorer.exe', args: [a.path] } : { file: a.path, args: undefined });
/** What makes two shortcuts open the same thing. */
const appKey = (s: Cfg): string => `${String(s.file ?? '').toLowerCase()}|${(s.args ?? []).join(' ').toLowerCase()}`;
const appPlace = (a: AppEntry) => (a.path.startsWith('shell:') ? 'Start menu app' : a.path.replace(/^.*\\(Desktop|Start Menu)\\?/i, '$1 · ').slice(0, 70));
/** A short, human description of what a shortcut opens. */
function opens(s: Cfg): string {
  if (/explorer(\.exe)?$/i.test(s.file ?? '') && /^shell:AppsFolder\\/i.test(s.args?.[0] ?? '')) return 'a Start menu app';
  const f = String(s.file ?? '').replace(/^"|"$/g, '');
  return f ? f.replace(/^.*[\\/]/, '').replace(/\.(exe|lnk|url)$/i, '') : 'nothing yet';
}

// ----------------------------------------------------------------------------------------------- Buttons: shortcuts and what the phone may control
function Shortcuts({ d, set, pickFor, setPickFor }: SectionProps & { pickFor: number | 'new' | null; setPickFor: (v: number | 'new' | null) => void }) {
  const errs = useContext(ErrCtx);
  const list: Cfg[] = d.shortcuts ?? [];
  const [open, setOpen] = useState<number | null>(null);
  const put = (next: Cfg[]) => set('shortcuts', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((s, j) => (j === i ? tidy({ ...s, ...patch, ...(Object.keys(patch).includes('webhookSafe') && patch.webhookSafe === false ? { webhookSafe: undefined } : {}) }) : s)));
  const picked = (a: AppEntry) => {
    if (pickFor === 'new') {
      const next = [...list, tidy({ id: makeId(a.name, list.map((s) => s.id)), label: a.name.slice(0, 40), danger: 'safe', ...fromApp(a) })];
      put(next);
      setOpen(next.length - 1);
    } else if (typeof pickFor === 'number') upd(pickFor, fromApp(a));
    setPickFor(null);
  };
  return (
    <Card wide id="shortcuts" title="Shortcuts" help="Buttons on the phone that open an app on this PC. The app opens as you, so add only programs you trust.">
      {list.length > 0 && (
        <ul className="sc-list">
          {list.map((s, i) => {
            const bad = hasErrUnder(errs, `shortcuts[${i}]`);
            const isOpen = open === i || bad;
            return (
              <li key={i} className={isOpen ? 'open' : ''} data-item={`shortcuts[${i}]`}>
                <div className="sc-head">
                  <span className="sc-name"><b>{s.label || 'Untitled'}</b><small>Opens {opens(s)}{s.danger === 'confirm' ? ' · needs a hold' : ''}</small></span>
                  {bad && <span className="tag bad">Needs a fix</span>}
                  <button className="btn quiet" aria-expanded={isOpen} onClick={() => setOpen(isOpen && !bad ? null : i)}>{isOpen ? 'Done' : 'Edit'}</button>
                </div>
                {isOpen && (
                  <div className="sc-body">
                    <Here path={`shortcuts[${i}]`} />
                    <div className="row2">
                      <Field label="Name on the phone" path={`shortcuts[${i}].label`}><Text value={s.label} onChange={(v) => upd(i, { label: v })} placeholder="Calculator" /></Field>
                      <Field label="Opens" path={`shortcuts[${i}].file`}>
                        <div className="inline"><span className="readout">{opens(s)}</span><button className="btn" onClick={() => setPickFor(i)}>Change…</button></div>
                      </Field>
                    </div>
                    <Toggle label="Ask for a hold before running" help="The button needs a 1.5-second press, so it is never pressed by accident." value={s.danger === 'confirm'} onChange={(v) => upd(i, { danger: v ? 'confirm' : 'safe', ...(v ? { webhookSafe: undefined } : {}) })} />
                    <More open={hasErrUnder(errs, `shortcuts[${i}].id`) || hasErrUnder(errs, `shortcuts[${i}].args`)}>
                      <Field label="Program path" help="Filled in when you choose an app." path={`shortcuts[${i}].file`}><Text value={s.file} onChange={(v) => upd(i, { file: v })} /></Field>
                      <Field label="Arguments (one per line)" path={`shortcuts[${i}].args`}><Lines value={s.args} onChange={(v) => upd(i, { args: v })} /></Field>
                      <Field label="Id" help="Made for you from the name. Lowercase letters, digits and dashes." path={`shortcuts[${i}].id`}><Text value={s.id} onChange={(v) => upd(i, { id: v })} /></Field>
                      {s.danger !== 'confirm' && <Toggle label="Let an automation rule press it" help="Only for rules under Settings, Automation, which react to a signal from another service." value={!!s.webhookSafe} onChange={(v) => upd(i, { webhookSafe: v })} />}
                    </More>
                    <div className="row-btns end"><button className="btn danger" onClick={() => { put(list.filter((_, j) => j !== i)); setOpen(null); }}>Remove this shortcut</button></div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list.length > 0 && (
        <Field label="What the phone's buttons show" help="An app without an icon of its own always keeps its name.">
          <select value={d.display?.shortcutLook ?? ''} onChange={(e) => set('display.shortcutLook', e.target.value || undefined)}>
            <option value="">Icon and name</option>
            <option value="icon">Icon only</option>
            <option value="label">Name only</option>
          </select>
        </Field>
      )}
      {!list.length && <p className="empty">No shortcuts yet. Add one and a button appears on the phone.</p>}
      <div className="row-btns"><button className="btn primary" onClick={() => setPickFor('new')}>Add or remove apps</button></div>
      {pickFor !== null && <AppPicker onPick={picked} onClose={() => setPickFor(null)} many={pickFor !== 'new' ? undefined : {
        has: new Set(list.map(appKey)),
        onDone: (add, remove) => {
          const next = list.filter((s) => !remove.has(appKey(s)));
          for (const a of add) next.push(tidy({ id: makeId(a.name, next.map((s) => s.id)), label: a.name.slice(0, 40), danger: 'safe', ...fromApp(a) }));
          put(next);
          setOpen(null);
          setPickFor(null);
        },
      }} />}
    </Card>
  );
}

function Controls({ d, set }: SectionProps) {
  const c: Cfg = d.controls ?? {};
  return (
    <Card wide id="controls" title="What else the phone can do" help="Each one is off until you turn it on. A phone you no longer trust can be removed under Connect a phone.">
      <Group title="Music and sound">
        <Toggle label="Media keys" help="Play, pause, next, previous, volume up and down, and mute." value={!!c.media} onChange={(v) => set('controls.media', v ? true : undefined)} />
        <Toggle label="Volume and microphone" help="Sliders for the PC and each app, a microphone mute and a loudness meter. Also adds Panic mute and Push to talk. Nothing is recorded or sent to the phone." value={!!c.audio} onChange={(v) => set('controls.audio', v ? true : undefined)} />
        <Toggle label="Now playing" help="The song or video playing on this PC, with its cover, and buttons to pause, skip and seek." value={!!c.nowPlaying} onChange={(v) => set('controls.nowPlaying', v ? true : undefined)} />
        <Toggle label="Switch speakers and microphones" help="Choose which speakers, headphones or microphone the PC uses." value={!!c.audioDevices} onChange={(v) => set('controls.audioDevices', v ? true : undefined)} />
      </Group>
      <Group title="Power and privacy">
        <Toggle label="Power buttons" help="Shut down, restart, sleep and lock. Everything but Lock needs a hold, and a shutdown waits 30 seconds with a Cancel button." value={!!c.power?.enabled} onChange={(v) => set('controls.power', v ? tidy({ ...(c.power ?? {}), enabled: true }) : undefined)} />
        {c.power?.enabled && (
          <div className="sub-choices">
            {(['shutdown', 'restart', 'sleep', 'lock'] as const).map((a) => {
              const on = !c.power?.actions?.length || c.power.actions.includes(a);
              return (
                <label key={a} className="chip-check">
                  <input type="checkbox" checked={on} onChange={(e) => {
                    const all = ['shutdown', 'restart', 'sleep', 'lock'] as const;
                    const current = c.power?.actions?.length ? [...c.power.actions] : [...all];
                    const next = all.filter((x) => (x === a ? e.target.checked : current.includes(x)));
                    set('controls.power', tidy({ ...c.power, actions: next.length === all.length ? undefined : next }));
                  }} />
                  {{ shutdown: 'Shut down', restart: 'Restart', sleep: 'Sleep', lock: 'Lock' }[a]}
                </label>
              );
            })}
            {c.power?.actions?.length === 0 && <div className="warnline">Choose at least one, or turn Power buttons off.</div>}
          </div>
        )}
        <Toggle label="Camera on and off" help="The Windows camera privacy switch: blocks every app from using a camera. Turning it back on needs a hold." value={!!c.cameraAccess} onChange={(v) => set('controls.cameraAccess', v ? true : undefined)} />
        <Toggle label="Close programs" help="A close button next to programs in the Top lists. Each needs a hold and a second confirmation. Windows, security software and Phone Deck itself can never be closed." value={!!c.kill?.enabled} onChange={(v) => set('controls.kill', v ? tidy({ ...(c.kill ?? {}), enabled: true }) : undefined)} />
        {c.kill?.enabled && (
          <Field label="Only these programs (one per line, optional)" help="Leave empty to allow any program in the Top lists. Listing a few is safer." path="controls.kill.allow">
            <Lines value={c.kill?.allow} onChange={(v) => set('controls.kill', tidy({ ...c.kill, allow: v }))} placeholder={'chrome\nCode'} />
          </Field>
        )}
      </Group>
    </Card>
  );
}

// ----------------------------------------------------------------------------------------------- Widgets
function PlaceSearch({ name, lat, lon, onPick }: { name?: string; lat?: number; lon?: number; onPick: (p: { name: string; latitude: number; longitude: number }) => void }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<{ name: string; region: string; country: string; latitude: number; longitude: number }[] | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'fail'>('');
  const search = async () => {
    if (q.trim().length < 2) return;
    setState('busy');
    const r = await api<{ places: typeof res }>('GET', `/api/settings/places?q=${encodeURIComponent(q.trim())}`).catch(() => null);
    if (r?.status === 200) { setRes(r.data.places ?? []); setState(''); } else setState('fail');
  };
  return (
    <div className="place">
      <div className="place-now">
        <span className="lab">Your town</span>
        <b>{lat !== undefined && lon !== undefined ? (name || `${lat}, ${lon}`) : 'Not chosen yet'}</b>
      </div>
      <form className="inline" onSubmit={(e) => { e.preventDefault(); void search(); }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a town or city" aria-label="Find a town or city" />
        <button className="btn" type="submit" disabled={q.trim().length < 2 || state === 'busy'}>{state === 'busy' ? 'Looking…' : 'Find'}</button>
      </form>
      {state === 'fail' && <div className="ferr block">The place search did not answer. Check the PC’s internet connection, or enter the coordinates below.</div>}
      {res && (
        <ul className="pick-list compact">
          {res.map((p) => (
            <li key={`${p.latitude},${p.longitude}`}>
              <button onClick={() => { onPick({ name: p.name, latitude: p.latitude, longitude: p.longitude }); setRes(null); setQ(''); }}>
                <b>{p.name}</b><small>{[p.region, p.country].filter((x, i, a) => x && a.indexOf(x) === i).join(', ')}</small>
              </button>
            </li>
          ))}
          {!res.length && <li className="none">Nothing found for “{q}”.</li>}
        </ul>
      )}
    </div>
  );
}

function Stats({ d, set }: SectionProps) {
  const errs = useContext(ErrCtx);
  const s: Cfg = d.stats ?? {};
  const flag = (k: string, label: string, help: string, def = true) => <Toggle label={label} help={help} value={s[k] ?? def} onChange={(v) => set(`stats.${k}`, v === def ? undefined : v)} />;
  return (
    <Card id="pc" title="From this PC" help="Read straight from this PC. Nothing leaves your home network.">
      {flag('disks', 'Drive space', 'How full each drive is.')}
      {flag('network', 'Network speed', 'Download and upload right now.')}
      {flag('processes', 'Busiest programs', 'Names of the programs using the most memory and processor. Turn off if you would rather not show what is running.')}
      {flag('gpu', 'Graphics card', 'NVIDIA cards only.')}
      {flag('battery', 'Battery', 'On a laptop.')}
      {flag('wifi', 'Wi-Fi signal', 'This PC’s own Wi-Fi link.')}
      {s.wifi !== false && flag('wifiName', 'Show the Wi-Fi network name', 'Next to the signal.')}
      <Toggle label="Bluetooth batteries" help="Headphones, mouse and keyboard battery levels." value={!!s.deviceBatteries} onChange={(v) => set('stats.deviceBatteries', v ? true : undefined)} />
      <More label="Choose drives" open={hasErrUnder(errs, 'stats.diskPaths')}>
        <Field label="Drives to show (one per line)" help="Leave empty to show every drive." path="stats.diskPaths"><Lines value={s.diskPaths} onChange={(v) => set('stats.diskPaths', v)} placeholder={'C:\\\nD:\\'} /></Field>
      </More>
    </Card>
  );
}

const PRAYER_METHODS: [number, string][] = [
  [1, 'University of Islamic Sciences, Karachi'], [2, 'ISNA (North America)'], [3, 'Muslim World League'], [4, 'Umm Al-Qura, Makkah'], [5, 'Egyptian General Authority'],
  [8, 'Gulf Region'], [9, 'Kuwait'], [10, 'Qatar'], [11, 'Singapore'], [12, 'France (UOIF)'], [13, 'Turkey (Diyanet)'], [14, 'Russia'], [15, 'Moonsighting Committee'], [16, 'Dubai'],
];

function Feeds({ d, set, only }: SectionProps & { only?: string }) {
  const errs = useContext(ErrCtx);
  const show = (id: string) => !only || only === id;
  const f: Cfg = d.feeds ?? {};
  const [showUrl, setShowUrl] = useState(false);
  const on = (k: string, init: Cfg) => (v: boolean) => set(`feeds.${k}`, v ? init : undefined);
  const w = f.weather, p = f.prayer, cur = f.currency, cr = f.crypto, news = f.news, cal = f.calendar;
  return (
    <>
      {!only && <div className="note wide-note">These come from the internet. The PC fetches them, never the phone, and each is off until you turn it on. The services see this PC’s internet address, like any website.</div>}
      {show('weather') && <Card id="weather" title="Weather" help="From Open-Meteo. Only your town’s position is sent." path="feeds.weather">
        <Toggle label="Show the weather" value={!!w} onChange={on('weather', { units: 'metric' })} />
        {w && (
          <>
            <PlaceSearch name={w.name} lat={w.latitude} lon={w.longitude} onPick={(pl) => set('feeds.weather', tidy({ ...w, name: pl.name, latitude: pl.latitude, longitude: pl.longitude }))} />
            <Field label="Units" path="feeds.weather.units"><Select value={w.units ?? 'metric'} onChange={(v) => set('feeds.weather.units', v)}><option value="metric">°C and km/h</option><option value="imperial">°F and mph</option></Select></Field>
            <Toggle label="Air quality too" help="How clean the air is, from the same service." value={!!w.airQuality} onChange={(v) => set('feeds.weather.airQuality', v ? true : undefined)} />
            <More label="Enter the position yourself" open={hasErrUnder(errs, 'feeds.weather.latitude') || hasErrUnder(errs, 'feeds.weather.longitude')}>
              <div className="row3">
                <Field label="Latitude" path="feeds.weather.latitude"><Num value={w.latitude} onChange={(v) => set('feeds.weather.latitude', v)} min={-90} max={90} step={0.01} /></Field>
                <Field label="Longitude" path="feeds.weather.longitude"><Num value={w.longitude} onChange={(v) => set('feeds.weather.longitude', v)} min={-180} max={180} step={0.01} /></Field>
                <Field label="Name to show" path="feeds.weather.name"><Text value={w.name} onChange={(v) => set('feeds.weather.name', v)} /></Field>
              </div>
            </More>
          </>
        )}
      </Card>}
      {show('prayer') && <Card id="prayer" title="Prayer times" help="From Aladhan, for the town chosen under Weather." path="feeds.prayer">
        <Toggle label="Show prayer times" value={!!p} onChange={on('prayer', { method: 16 })} />
        {p && (
          <>
            <Field label="Calculation method" path="feeds.prayer.method">
              <Select value={String(p.method ?? 16)} onChange={(v) => set('feeds.prayer.method', Number(v))}>
                {!PRAYER_METHODS.some(([n]) => n === (p.method ?? 16)) && <option value={String(p.method)}>Method {p.method}</option>}
                {PRAYER_METHODS.map(([n, name]) => <option key={n} value={String(n)}>{name}</option>)}
              </Select>
            </Field>
            {!w?.latitude && p.latitude === undefined && <div className="warnline">Choose your town under Weather first, or enter a position below.</div>}
            <More label="Use a different place" open={hasErrUnder(errs, 'feeds.prayer.latitude') || hasErrUnder(errs, 'feeds.prayer.longitude')}>
              <div className="row2">
                <Field label="Latitude" path="feeds.prayer.latitude"><Num value={p.latitude} onChange={(v) => set('feeds.prayer.latitude', v)} step={0.01} /></Field>
                <Field label="Longitude" path="feeds.prayer.longitude"><Num value={p.longitude} onChange={(v) => set('feeds.prayer.longitude', v)} step={0.01} /></Field>
              </div>
            </More>
          </>
        )}
      </Card>}
      {show('currency') && <Card id="currency" title="Exchange rates" help="Daily rates from ExchangeRate-API for about 160 currencies. Only your currency’s code is sent." path="feeds.currency">
        <Toggle label="Show exchange rates" value={!!cur} onChange={on('currency', { base: 'USD', symbols: ['EUR'] })} />
        {cur && (
          <div className="row2">
            <Field label="Your currency" help="Three letters, like AED or USD." path="feeds.currency.base"><Text value={cur.base} onChange={(v) => set('feeds.currency.base', v?.toUpperCase())} placeholder="USD" /></Field>
            <Field label="Show prices in" help="Separate them with commas." path="feeds.currency.symbols"><Text value={(cur.symbols ?? []).join(', ')} onChange={(v) => set('feeds.currency.symbols', v ? v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean) : undefined)} placeholder="EUR, GBP, INR" /></Field>
          </div>
        )}
      </Card>}
      {show('calendar') && <Card id="calendar" title="Calendar" help="Your next events from a private calendar link. Only titles and times are read." path="feeds.calendar">
        <Toggle label="Show upcoming events" value={!!cal} onChange={on('calendar', { url: '' })} />
        {cal && (
          <>
            <Field label="Private calendar link" help="Google Calendar: Settings, your calendar, “Secret address in iCal format”. Anyone with this link can read your calendar, so keep it private." path="feeds.calendar.url">
              <div className="inline">
                <Text type={showUrl ? 'text' : 'password'} value={cal.url} onChange={(v) => set('feeds.calendar.url', v)} placeholder="https://calendar.google.com/calendar/ical/…/basic.ics" />
                <button type="button" className="btn" onClick={() => setShowUrl(!showUrl)} aria-pressed={showUrl}>{showUrl ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
            <div className="row2">
              <Field label="Days ahead" path="feeds.calendar.days"><Num value={cal.days} onChange={(v) => set('feeds.calendar.days', v)} min={1} max={30} /></Field>
              <Field label="Events to show" path="feeds.calendar.maxEvents"><Num value={cal.maxEvents} onChange={(v) => set('feeds.calendar.maxEvents', v)} min={1} max={8} /></Field>
            </div>
          </>
        )}
      </Card>}
      {show('crypto') && <Card id="crypto" title="Crypto prices" help="From CoinGecko, to look at only. Only the coin names are sent." path="feeds.crypto">
        <Toggle label="Show crypto prices" value={!!cr} onChange={on('crypto', { ids: ['bitcoin'] })} />
        {cr && (
          <div className="row2">
            <Field label="Coins" help="As named on coingecko.com, separated by commas: bitcoin, ethereum." path="feeds.crypto.ids"><Text value={(cr.ids ?? []).join(', ')} onChange={(v) => set('feeds.crypto.ids', v ? v.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) : undefined)} /></Field>
            <Field label="Price in" path="feeds.crypto.vs"><Text value={cr.vs} onChange={(v) => set('feeds.crypto.vs', v?.toLowerCase())} placeholder="usd" /></Field>
          </div>
        )}
      </Card>}
      {show('news') && <Card id="news" title="Tech headlines" help="Titles from the Hacker News front page." path="feeds.news">
        <Toggle label="Show headlines" value={!!news} onChange={on('news', { count: 5 })} />
        {news && <Field label="How many (1 to 8)" path="feeds.news.count"><Num value={news.count} onChange={(v) => set('feeds.news.count', v)} min={1} max={8} /></Field>}
      </Card>}
    </>
  );
}

// ----------------------------------------------------------------------------------------------- Connect a phone
type PhoneAddresses = { usb: { url: string }; wifi: { on: boolean; enrolled: number; ca: string | null; addresses: { name: string; url: string }[]; restartNeeded: boolean } };
interface Enrolment { device: { id: string; name: string; notAfter: string }; password: string; files: { name: string; base64: string; type: string }[]; pushed?: string; pushError?: string }

function download(f: { name: string; base64: string; type: string }) {
  const bytes = Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: f.type }));
  const a = document.createElement('a');
  a.href = url; a.download = f.name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** A QR code for the Android app's scanner. Dark on light so any phone camera reads it. */
function Qr({ text, label }: { text: string; label: string }) {
  const svg = useMemo(() => { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 4, margin: 3, scalable: true }); }, [text]);
  return <div className="qr" role="img" aria-label={label} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Pairs the Phone Deck app on a phone plugged in by USB: a one-time code that works for five minutes. */
function AppPairing({ notify }: { notify: (m: string) => void }) {
  const [pair, setPair] = useState<{ link: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!pair) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [pair]);
  const make = async () => {
    const r = await api<{ code: string; url: string; expiresIn: number }>('POST', '/api/settings/pair-code', { name: 'Phone Deck app' });
    if (r.status !== 200) return notify('Could not make a pairing code.');
    setPair({ link: `phonedeck://pair?url=${encodeURIComponent(r.data.url)}&code=${encodeURIComponent(r.data.code)}`, until: Date.now() + r.data.expiresIn * 1000 });
    setNow(Date.now());
  };
  const left = pair ? Math.max(0, Math.round((pair.until - now) / 1000)) : 0;
  return (
    <More label="Pair the Phone Deck app">
      <p className="help">With the phone plugged in, open the Phone Deck app and tap <b>Scan pairing code</b>. The code works once, for five minutes.</p>
      {pair && left > 0 ? (
        <div className="qr-row">
          <Qr text={pair.link} label="Pairing code for the Phone Deck app" />
          <p className="help">Works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more.</p>
        </div>
      ) : <div className="row-btns"><button className="btn" onClick={() => void make()}>{pair ? 'Make a new code' : 'Show a pairing code'}</button></div>}
    </More>
  );
}

function AppWifi({ addresses, ca, notify }: { addresses: { name: string; url: string }[]; ca: string | null; notify: (m: string) => void }) {
  const [wifi, setWifi] = useState<{ code: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (!wifi) return; const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, [wifi]);
  const make = async () => {
    const r = await api<{ code: string; expiresIn: number }>('POST', '/api/settings/wifi/app-code', { name: 'Phone Deck app' });
    if (r.status !== 200) return notify('Could not make a Wi-Fi code.');
    setWifi({ code: r.data.code, until: Date.now() + r.data.expiresIn * 1000 });
    setNow(Date.now());
  };
  const left = wifi ? Math.max(0, Math.round((wifi.until - now) / 1000)) : 0;
  return (
    <More label="Set up the Phone Deck app on Wi-Fi">
      <p className="help">With the phone plugged in over USB, open the Phone Deck app and tap <b>Scan pairing code</b>. The app gets its own Wi-Fi certificate, so nothing has to be installed in the phone’s settings. The code works once, for five minutes.</p>
      {wifi && left > 0 && ca ? (
        <div className="qr-row">
          {addresses.map((x) => <div key={x.url}><Qr text={`phonedeck://wifi?url=${encodeURIComponent(x.url)}&ca=${ca}&code=${encodeURIComponent(wifi.code)}`} label={`Wi-Fi code for ${x.name}`} /></div>)}
          <p className="help">Works for {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} more. If there are two codes, scan the one for the network the phone uses.</p>
        </div>
      ) : <div className="row-btns"><button className="btn" onClick={() => void make()}>{wifi ? 'Make a new code' : 'Show a Wi-Fi code'}</button></div>}
    </More>
  );
}

/** The FPS helper's state, with the one-time steps it may need: get Intel's PresentMon, and allow frame readings. */
function FpsSetup() {
  const [st, setSt] = useState<{ installed: boolean; allowed: boolean } | null>(null);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const load = () => void api<{ installed: boolean; allowed: boolean }>('GET', '/api/settings/fps').then((r) => r.status === 200 && setSt(r.data));
  useEffect(load, []);
  const run = async (what: 'install' | 'allow') => {
    setBusy(what); setMsg('');
    const r = await api<{ installed: boolean; allowed: boolean; error?: string }>('POST', `/api/settings/fps/${what}`, {});
    setBusy('');
    if (r.status === 200) { setSt(r.data); setMsg(what === 'allow' ? 'Done. Sign out of Windows and back in, then FPS shows on the game page.' : 'The FPS helper is ready.'); }
    else setMsg(r.data.error ?? 'That did not work.');
  };
  if (!st) return null;
  return (
    <div className="sub-choices">
      <div className="status-line"><Dot tone={st.installed ? 'good' : 'warn'} /><span>{st.installed ? 'Intel PresentMon is on this PC.' : 'The FPS helper (Intel PresentMon, about 1 MB, from Intel’s GitHub page) is not on this PC yet.'}</span></div>
      {!st.installed && <div className="row-btns"><button className="btn" disabled={busy === 'install'} onClick={() => void run('install')}>{busy === 'install' ? 'Getting it…' : 'Get the FPS helper'}</button></div>}
      <div className="status-line"><Dot tone={st.allowed ? 'good' : 'warn'} /><span>{st.allowed ? 'This Windows account may read frame timing.' : 'Windows lets only administrators and the Performance Log Users group read frame timing.'}</span></div>
      {!st.allowed && <div className="row-btns"><button className="btn" disabled={busy === 'allow'} onClick={() => void run('allow')}>{busy === 'allow' ? 'Waiting for Windows…' : 'Allow FPS readings'}</button></div>}
      {!st.allowed && <p className="help">Windows asks for administrator approval once, to add your account to that group. Then sign out and back in.</p>}
      {msg && <p className="help" role="status">{msg}</p>}
    </div>
  );
}

function Connect({ d, set, notify, ask }: SectionProps & { notify: (m: string) => void; ask: (a: Ask) => void }) {
  const st = useStatus();
  const [addr, setAddr] = useState<PhoneAddresses | null>(null);
  const [creds, setCreds] = useState<Cfg[]>([]);
  const [wifiPhones, setWifiPhones] = useState<{ devices: Cfg[]; available: boolean }>({ devices: [], available: false });
  const [pairName, setPairName] = useState('');
  const [made, setMade] = useState<string | null>(null);
  const [enrolName, setEnrolName] = useState('');
  const [push, setPush] = useState(true);
  const [enrolled, setEnrolled] = useState<Enrolment | null>(null);
  const [busy, setBusy] = useState('');
  const [firewall, setFirewall] = useState<'allowed' | 'missing' | 'unknown' | null>(null);
  const load = useCallback(async () => {
    const [a, c, w] = await Promise.all([api<PhoneAddresses>('GET', '/api/settings/addresses'), api<Cfg>('GET', '/api/credentials'), api<Cfg>('GET', '/api/settings/wifi/devices')]);
    if (a.status === 200) setAddr(a.data);
    setCreds(c.data.credentials ?? []);
    setWifiPhones(w.data as any);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pair = async () => {
    const r = await api<Cfg>('POST', '/api/pair', { name: pairName || 'phone' });
    if (r.status === 201) { setMade(r.data.secret); setPairName(''); await load(); } else notify('Could not create a pairing key.');
  };
  const setUpWifi = async () => {
    setBusy('setup');
    const r = await api<Cfg>('POST', '/api/settings/wifi/setup', {});
    setBusy('');
    if (r.status !== 200) return notify('Could not set up Wi-Fi.');
    await load();
    if (!d.wifi?.enabled) set('wifi.enabled', true);
    notify('Wi-Fi is set up. Save your changes to turn it on.');
  };
  const wifiSaved = !!addr?.wifi.on;
  useEffect(() => {
    if (!wifiSaved) return;
    void api<Cfg>('GET', '/api/settings/wifi/firewall').then((r) => setFirewall(r.status === 200 ? r.data.state : 'unknown'));
  }, [wifiSaved]);
  const allowFirewall = async () => {
    setBusy('firewall');
    const r = await api<Cfg>('POST', '/api/settings/wifi/firewall', {});
    setBusy('');
    if (r.status !== 200) return notify(`${r.data?.error ?? 'Windows could not add the rule'}.`.replace(/^\w/, (c) => c.toUpperCase()));
    setFirewall(r.data.state);
    notify(r.data.state === 'allowed' ? 'Phones on your home Wi-Fi can now reach this PC.' : 'Windows did not confirm the rule.');
  };
  const enrol = async () => {
    setBusy('enrol');
    const r = await api<Enrolment>('POST', '/api/settings/wifi/devices', { name: enrolName || 'phone', push });
    setBusy('');
    if (r.status !== 201) return notify(r.status === 409 ? 'Set up Wi-Fi first.' : 'Could not add the phone.');
    setEnrolled(r.data); setEnrolName(''); await load();
  };
  const revoke = (id: string, label: string, wifi: boolean) => ask({
    title: `Remove “${label}”?`, body: 'It stops working at once. To use it again you would connect it again.', label: 'Remove',
    run: async () => { await api('DELETE', wifi ? `/api/settings/wifi/devices/${id}` : `/api/credentials/${id}`); await load(); notify(`Removed ${label}.`); },
  });
  const phones = creds.filter((c) => c.role === 'device');
  const usbState = usbLine(st);
  const wifiOn = !!d.wifi?.enabled;
  return (
    <>
      <Card wide id="usb" title="With a USB cable" help="The simplest way: the phone stays charged and nothing goes over your network.">
        <div className="status-line"><Dot tone={usbState.tone} /><span>{usbState.text}</span></div>
        {st?.usb && !st.usb.found && <GetUsbTool />}
        {st?.usb?.found && !st.usb.phones.length && !st.usb.waiting?.length && (
          <More label="The phone is plugged in but nothing happens">
            <ol className="howto">
              <li>Check that <b>USB debugging</b> is on, and that the cable carries data: some cables only charge. A different USB port can help.</li>
              <li>When you plug in, pull down the phone’s notifications and set USB to <b>File transfer</b>. Some phones only allow debugging in that mode.</li>
              <li>Many phones, Samsung especially, need the maker’s USB driver on Windows. Install it from the maker’s website, then plug in again.</li>
              <li>Still nothing? Open Windows <b>Device Manager</b> with the phone plugged in: a yellow warning on the phone means its driver is missing.</li>
            </ol>
          </More>
        )}
        <ol className="howto">
          <li>On the phone, open <b>Settings › About phone</b> and tap <b>Build number</b> seven times to unlock Developer options.</li>
          <li>In <b>Settings › Developer options</b>, turn on <b>USB debugging</b>.</li>
          <li>Plug the phone into this PC and tap <b>Allow</b> when the phone asks. Phone Deck opens on the phone by itself.</li>
        </ol>
        {addr && <Copyable label="Address" text={addr.usb.url} />}
        <AppPairing notify={notify} />
        <More label="Pair a phone by hand">
          <p className="help">Only needed if the phone asks for a pairing key. The key is shown once; type or paste it into the phone.</p>
          {made && <div className="note" role="status">New pairing key: <span className="secret">{made}</span><div className="row-btns"><button className="btn" onClick={() => setMade(null)}>Done</button></div></div>}
          <div className="inline">
            <input type="text" value={pairName} onChange={(e) => setPairName(e.target.value)} placeholder="Name, like Kitchen phone" aria-label="Name for the phone" />
            <button className="btn" onClick={() => void pair()}>Make a pairing key</button>
          </div>
        </More>
      </Card>

      <Card wide id="wifi" title="Over Wi-Fi" help="No cable needed. Each phone gets its own certificate, so no other device on your network can get in." path="wifi">
        {st?.usb && !st.usb.found && <GetUsbTool why="Phone Deck uses Google’s free Android platform-tools to copy the app and certificates to a phone." />}
        {!wifiPhones.available ? (
          <>
            <p className="help">Wi-Fi is not set up on this PC yet. Setting it up creates a private certificate for Phone Deck. Nothing is opened to the network until you also save.</p>
            <div className="row-btns"><button className="btn primary" disabled={busy === 'setup'} onClick={() => void setUpWifi()}>{busy === 'setup' ? 'Setting up…' : 'Set up Wi-Fi'}</button></div>
          </>
        ) : (
          <>
            <Toggle label="Let phones connect over Wi-Fi" help="Opens a second, certificate-only door on this PC’s home network." value={wifiOn} onChange={(v) => set('wifi.enabled', v ? true : undefined)} />
            {wifiOn && addr?.wifi.addresses.map((x) => <Copyable key={x.url} label={x.name} text={x.url} />)}
            {wifiOn && addr?.wifi.on && addr.wifi.addresses.length > 0 && (
              <AppWifi addresses={addr.wifi.addresses} ca={addr.wifi.ca} notify={notify} />
            )}
            {wifiOn && !addr?.wifi.on && <div className="warnline">Save and apply your changes to start listening on Wi-Fi.</div>}
            {wifiOn && addr?.wifi.on && firewall === 'allowed' && <div className="status-line"><Dot tone="good" /><span>Windows Firewall lets phones on your home network in.</span></div>}
            {wifiOn && addr?.wifi.on && firewall === 'missing' && (
              <div className="warnline">
                Windows Firewall may block phones on Wi-Fi. Allowing it opens only the Phone Deck port, only on networks marked private, and Windows asks for administrator approval.
                <div className="row-btns"><button className="btn" disabled={busy === 'firewall'} onClick={() => void allowFirewall()}>{busy === 'firewall' ? 'Waiting for Windows…' : 'Allow on home networks'}</button></div>
              </div>
            )}
            {addr?.wifi.restartNeeded && <div className="warnline">This PC has a new network address. Save and apply, or restart Phone Deck, to use it.</div>}
            <h3 className="gh">Add a phone</h3>
            {!enrolled ? (
              <>
                <div className="inline">
                  <input type="text" value={enrolName} onChange={(e) => setEnrolName(e.target.value)} placeholder="Name, like Kitchen phone" aria-label="Name for the new phone" />
                  <button className="btn primary" disabled={busy === 'enrol'} onClick={() => void enrol()}>{busy === 'enrol' ? 'Adding…' : 'Add phone'}</button>
                </div>
                <Toggle label="Copy the certificate to the phone over USB" help="If the phone is plugged in now, its two files go straight into its Download folder." value={push} onChange={setPush} />
              </>
            ) : (
              <div className="enrol">
                <p><b>“{enrolled.device.name}” is added.</b> {enrolled.pushed ? 'Its two files are in the phone’s Download folder.' : enrolled.pushError ? `The files could not be copied to the phone (${enrolled.pushError}). Download them and move them to the phone.` : 'Download its two files and move them to the phone.'}</p>
                <div className="row-btns">{enrolled.files.map((f) => <button key={f.name} className="btn" onClick={() => download(f)}>Download {f.name.endsWith('.crt') ? 'Phone Deck certificate' : 'phone certificate'}</button>)}</div>
                <p className="help">Certificate password, shown once:</p>
                <Copyable text={enrolled.password} />
                <ol className="howto">
                  <li>On the phone, open <b>Settings</b> and search for <b>certificate</b>, then choose <b>Install a certificate</b>.</li>
                  <li>Choose <b>CA certificate</b> and pick <span className="mono">phonebox-ca.crt</span>. Android warns you; that is expected.</li>
                  <li>Choose <b>VPN and app user certificate</b>, pick the <span className="mono">.p12</span> file and enter the password above.</li>
                  <li>In the Phone Deck app, tap <b>Scan pairing code</b> and scan the code under <b>Set up the Phone Deck app on Wi-Fi</b>. Without the app, open the Wi-Fi address above in Chrome and choose the certificate when asked.</li>
                </ol>
                <div className="row-btns"><button className="btn" onClick={() => setEnrolled(null)}>Done</button></div>
              </div>
            )}
          </>
        )}
      </Card>

      <Card wide id="phones" title="Your phones" help="Every phone that can connect. Remove one you have lost or given away and it stops working at once.">
        <div className="tscroll">
          <table>
            <thead><tr><th>Name</th><th>Connects by</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {phones.map((c) => <tr key={c.id}><td>{c.name}</td><td>USB cable</td><td>{localDay(c.createdAt)}</td><td className="act"><button className="btn quiet" onClick={() => revoke(c.id, c.name, false)}>Remove</button></td></tr>)}
              {wifiPhones.devices.map((c) => <tr key={c.id}><td>{c.name}</td><td>Wi-Fi, until {localDay(c.notAfter)}</td><td>{localDay(c.createdAt)}</td><td className="act"><button className="btn quiet" onClick={() => revoke(c.id, c.name, true)}>Remove</button></td></tr>)}
              {!phones.length && !wifiPhones.devices.length && <tr><td colSpan={4} className="muted">No phones yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

// ----------------------------------------------------------------------------------------------- Advanced
function Rules({ d, set }: SectionProps) {
  const list: Cfg[] = d.rules ?? [];
  const ids: Cfg[] = (d.shortcuts ?? []).filter((s: Cfg) => s.id);
  const put = (next: Cfg[]) => set('rules', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <Card wide id="rules" title="Automation rules" help="When another service sends this PC a value (with a webhook key, below), press a shortcut. Only shortcuts with “Let an automation rule press it” turned on can run.">
      {list.map((r, i) => (
        <Item key={i} path={`rules[${i}]`} title={`Rule ${i + 1}`} onRemove={() => put(list.filter((_, j) => j !== i))}>
          <div className="row3">
            <Field label="When the value named" path={`rules[${i}].when.key`}><Text value={r.when?.key} onChange={(v) => upd(i, { when: { ...r.when, key: v ?? '' } })} placeholder="build" /></Field>
            <Field label="becomes" path={`rules[${i}].when.equals`}><Text value={r.when?.equals} onChange={(v) => upd(i, { when: { ...r.when, equals: v ?? '' } })} placeholder="done" /></Field>
            <Field label="press" path={`rules[${i}].run`}>
              <Select value={r.run ?? ''} onChange={(v) => upd(i, { run: v })}>
                <option value="">Choose a shortcut…</option>
                {ids.map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
              </Select>
            </Field>
          </div>
          <Field label="Then wait (seconds) before it can run again" path={`rules[${i}].cooldownMs`}><Num value={r.cooldownMs === undefined ? undefined : r.cooldownMs / 1000} onChange={(v) => upd(i, { cooldownMs: v === undefined ? undefined : Math.round(v * 1000) })} min={0} max={86400} /></Field>
        </Item>
      ))}
      {!list.length && <p className="empty">No rules.</p>}
      <div className="row-btns"><button className="btn" onClick={() => put([...list, { when: { key: '', equals: '' }, run: '' }])}>Add a rule</button></div>
    </Card>
  );
}

function Cameras({ d, set }: SectionProps) {
  const errs = useContext(ErrCtx);
  const cam: Cfg = d.cameras ?? {};
  const items: Cfg[] = cam.items ?? [];
  const [show, setShow] = useState<Record<number, boolean>>({});
  const put = (next: Cfg[]) => set('cameras.items', next.length ? next : undefined);
  const upd = (i: number, patch: Cfg) => put(items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <Card wide id="cameras" title="Security cameras" help="Live pictures from cameras on your home network, on any phone page you add them to in Layout. The PC reads the video (it needs the free program ffmpeg) and the camera’s password never leaves this PC." path="cameras.items">
      <FfmpegMissing lost="cameras show no picture" />
      {items.map((c, i) => (
        <Item key={i} path={`cameras.items[${i}]`} title={c.name || `Camera ${i + 1}`} onRemove={() => put(items.filter((_, j) => j !== i))}>
          <div className="row2">
            <Field label="Name on the phone" path={`cameras.items[${i}].name`}><Text value={c.name} onChange={(v) => upd(i, { name: v ?? '', ...(c.id?.startsWith('camera-') && v ? { id: makeId(v, items.filter((_, j) => j !== i).map((x) => x.id)) } : {}) })} placeholder="Front door" /></Field>
            <Field label="Camera address" help="From the camera’s app or manual. Usually starts with rtsp://" path={`cameras.items[${i}].url`}>
              <div className="inline">
                <Text type={show[i] ? 'text' : 'password'} value={c.url} onChange={(v) => upd(i, { url: v ?? '' })} placeholder="rtsp://user:password@192.168.1.20:554/stream1" />
                <button type="button" className="btn" onClick={() => setShow({ ...show, [i]: !show[i] })} aria-pressed={!!show[i]}>{show[i] ? 'Hide' : 'Show'}</button>
              </div>
            </Field>
          </div>
          <More open={hasErrUnder(errs, `cameras.items[${i}].id`)}><Field label="Id" path={`cameras.items[${i}].id`}><Text value={c.id} onChange={(v) => upd(i, { id: v ?? '' })} /></Field></More>
        </Item>
      ))}
      {items.length < 4 && <div className="row-btns"><button className="btn" onClick={() => put([...items, { id: `camera-${items.length + 1}`, name: '', url: '' }])}>Add a camera</button></div>}
      <More label="Where ffmpeg is" open={hasErrUnder(errs, 'cameras.path')}>
        <Field label="Path to ffmpeg" help="Leave empty if ffmpeg is installed normally." path="cameras.path"><Text value={cam.path ?? undefined} onChange={(v) => set('cameras.path', v)} placeholder="ffmpeg" /></Field>
      </More>
    </Card>
  );
}

function Advanced({ d, set, notify, only }: SectionProps & { notify: (m: string) => void; only?: string[] }) {
  const errs = useContext(ErrCtx);
  const show = (id: string) => !only || only.includes(id);
  const s: Cfg = d.stats ?? {};
  const c: Cfg = d.controls ?? {};
  const a: Cfg = d.adb ?? {};
  const w: Cfg = d.wifi ?? {};
  const ping: Cfg[] = s.ping ?? [];
  const putPing = (next: Cfg[]) => set('stats.ping', next.length ? next : undefined);
  const [hooks, setHooks] = useState<Cfg[]>([]);
  const [made, setMade] = useState<string | null>(null);
  const loadHooks = useCallback(async () => setHooks((((await api<Cfg>('GET', '/api/credentials')).data.credentials ?? []) as Cfg[]).filter((x) => x.role === 'webhook')), []);
  useEffect(() => { void loadHooks(); }, [loadHooks]);
  return (
    <>
      {show('ping') && <Card id="ping" title="Ping" help="Show how quickly up to six addresses answer, such as your router. Only addresses listed here are contacted." path="stats.ping">
        {ping.map((p, i) => (
          <Item key={i} path={`stats.ping[${i}]`} title={p.name || `Address ${i + 1}`} onRemove={() => putPing(ping.filter((_, j) => j !== i))}>
            <div className="row2">
              <Field label="Name" path={`stats.ping[${i}].name`}><Text value={p.name} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, name: v ?? '' } : x)))} placeholder="Router" /></Field>
              <Field label="Address" path={`stats.ping[${i}].host`}><Text value={p.host} onChange={(v) => putPing(ping.map((x, j) => (j === i ? { ...x, host: v ?? '' } : x)))} placeholder="192.168.1.1" /></Field>
            </div>
          </Item>
        ))}
        {ping.length < 6 && <div className="row-btns"><button className="btn" onClick={() => putPing([...ping, { name: '', host: '' }])}>Add an address</button></div>}
      </Card>}
      {show('docker') && <Card id="docker" title="Docker containers" help="List containers on the System page, and optionally start and stop them (each needs a hold and a second confirmation).">
        <Toggle label="Show containers" value={!!s.docker?.enabled} onChange={(v) => set('stats.docker', v ? tidy({ ...(s.docker ?? {}), enabled: true }) : undefined)} />
        {s.docker?.enabled && <Toggle label="Start, stop and restart from the phone" value={!!c.docker?.enabled} onChange={(v) => set('controls.docker', v ? tidy({ ...(c.docker ?? {}), enabled: true }) : undefined)} />}
        {c.docker?.enabled && <Field label="Only these containers (one per line, optional)" path="controls.docker.allow"><Lines value={c.docker?.allow} onChange={(v) => set('controls.docker', tidy({ ...c.docker, allow: v }))} placeholder={'web\ndb'} /></Field>}
        {s.docker?.enabled && <More open={hasErrUnder(errs, 'stats.docker.command')}><Field label="Docker command" help="Leave empty to use docker as installed." path="stats.docker.command"><Text value={s.docker?.command} onChange={(v) => set('stats.docker', tidy({ ...s.docker, command: v }))} placeholder="docker" /></Field></More>}
      </Card>}
      {show('cameras') && <Cameras d={d} set={set} />}
      {show('rules') && <Rules d={d} set={set} />}
      {show('webhooks') && <Card id="webhooks" title="Webhook keys" help="Let another service, like a build server, send values to the phone (and to your rules). Each key is shown once.">
        {made && <div className="note" role="status">New key: <span className="secret">{made}</span><div className="row-btns"><button className="btn" onClick={() => setMade(null)}>I have copied it</button></div></div>}
        <ul className="plain">{hooks.map((h) => <li key={h.id}><span>{h.name} <small className="muted">added {localDay(h.createdAt)}</small></span><button className="btn quiet" onClick={async () => { await api('DELETE', `/api/credentials/${h.id}`); await loadHooks(); notify(`Removed ${h.name}.`); }}>Remove</button></li>)}{!hooks.length && <li className="muted">No webhook keys.</li>}</ul>
        <div className="row-btns"><button className="btn" onClick={async () => { const r = await api<Cfg>('POST', '/api/webhooks', { name: 'webhook' }); if (r.status === 201) { setMade(r.data.secret); await loadHooks(); } }}>Make a webhook key</button></div>
      </Card>}
      {show('usb-adv') && <Card id="usb-adv" title="USB connection" help="How Phone Deck sets up a phone that is plugged in.">
        <Toggle label="Connect plugged-in phones automatically" value={a.enabled ?? true} onChange={(v) => set('adb.enabled', v ? undefined : false)} />
        <Toggle label="Open Phone Deck on the phone when it is plugged in" value={a.openOnConnect ?? true} onChange={(v) => set('adb.openOnConnect', v ? undefined : false)} />
        <Field label="Only this phone (serial number)" help="Leave empty to use any phone you have allowed. adb devices shows the serial." path="adb.serial"><Text value={a.serial ?? undefined} onChange={(v) => set('adb.serial', v)} /></Field>
        <Field label="Browser on the phone" path="adb.browser"><Text value={a.browser} onChange={(v) => set('adb.browser', v)} placeholder="com.android.chrome" /></Field>
        <Field label="Where adb is" help="Only if it is not found by itself." path="adb.path"><Text value={a.path ?? undefined} onChange={(v) => set('adb.path', v)} /></Field>
      </Card>}
      {show('wifi-adv') && <Card id="wifi-adv" title="Wi-Fi port" help="Only change these if something else on this PC uses the same port.">
        <div className="row2">
          <Field label="Port" help="8766 unless you change it." path="wifi.port"><Num value={w.port} onChange={(v) => set('wifi.port', v)} min={1024} max={65535} /></Field>
          <Field label="Network address" help="Leave empty for every network this PC is on, or enter one address to allow only that network." path="wifi.bind"><Text value={w.bind} onChange={(v) => set('wifi.bind', v)} placeholder="every network" /></Field>
        </div>
      </Card>}
    </>
  );
}

// ----------------------------------------------------------------------------------------------- History
const ACTION: Record<string, (detail: string) => string> = {
  run: (x) => `Pressed the shortcut “${x}”`,
  'run.denied': (x) => `Refused a shortcut: ${x}`,
  'config.changed': () => 'Changed settings',
  'settings.session': () => 'Opened Settings',
  'settings.code': () => 'Asked to open Settings',
  'settings.exchange.fail': () => 'Refused an expired Settings link',
  'auth.fail': (x) => `Refused a request without a valid key (${x})`,
  'credential.revoked': () => 'Removed a phone or key',
  'layout.save': () => 'Changed the phone layout',
  media: (x) => `Media key: ${x}`,
  'media.now': (x) => `Now playing: ${x}`,
  audio: (x) => `Sound: ${x}`,
  'audio.device': (x) => `Switched sound device: ${x}`,
  'audio.panic': (x) => `Panic mute: ${x}`,
  'audio.ptt': (x) => `Push to talk: ${x}`,
  power: (x) => `Power: ${x}`,
  'power.denied': (x) => `Refused a power action: ${x}`,
  'power.failed': (x) => `A power action failed: ${x}`,
  'process.kill': (x) => `Closed a program: ${x}`,
  'process.kill.denied': (x) => `Refused to close a program: ${x}`,
  'process.kill.failed': (x) => `Could not close a program: ${x}`,
  'camera.access': (x) => `Camera switch: ${x}`,
  'camera.view': (x) => `Watched the camera ${x}`,
  docker: (x) => `Container: ${x}`,
  push: (x) => `Value pushed: ${x}`,
  notify: (x) => `Notification: ${x}`,
  'wifi.setup': () => 'Set up Wi-Fi',
  'wifi.enrolled': (x) => `Added a Wi-Fi phone: ${x}`,
  'wifi.revoked': () => 'Removed a Wi-Fi phone',
  'wifi.denied': (x) => `Refused a Wi-Fi phone: ${x}`,
};

function History({ d, meta, onRestore }: { d: Cfg; meta: Meta; onRestore: (name: string) => void }) {
  const [rows, setRows] = useState<Cfg[] | null>(null);
  const [ok, setOk] = useState<boolean | null>(null);
  const [who, setWho] = useState<Record<string, string>>({});
  const [all, setAll] = useState(false);
  useEffect(() => {
    void api<Cfg>('GET', '/api/audit').then((r) => { setRows(r.data.entries ?? []); setOk(r.data.integrity?.ok ?? null); });
    void Promise.all([api<Cfg>('GET', '/api/credentials'), api<Cfg>('GET', '/api/settings/wifi/devices')]).then(([c, w]) => {
      const m: Record<string, string> = {};
      for (const x of (c.data.credentials ?? []) as Cfg[]) m[x.id] = x.name;
      for (const x of (w.data.devices ?? []) as Cfg[]) m[`wifi-${x.id}`] = x.name;
      setWho(m);
    });
  }, []);
  const actor = (a: string) => ({ admin: 'This PC', settings: 'Settings', anonymous: 'Unknown' } as Record<string, string>)[a] ?? who[a] ?? (a.startsWith('wifi-') ? 'A Wi-Fi phone' : 'A removed key');
  const label = (id: string) => ((d.shortcuts ?? []) as Cfg[]).find((x) => x.id === id)?.label ?? id;
  const noisy = (e: Cfg) => /^(auth\.fail|settings\.(code|session)|media\.now)$/.test(e.action);
  const list = (rows ?? []).slice().reverse().filter((e) => all || !noisy(e));
  return (
    <>
      <Card wide id="activity" title="What happened" help="Everything the phone or this page changed on this PC, newest first.">
        {ok === false && <div className="ferr block">The history file has been edited outside Phone Deck. Entries may be missing or changed.</div>}
        <Toggle label="Include sign-ins and refused requests" value={all} onChange={setAll} />
        <div className="tscroll">
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {list.slice(0, 100).map((e, i) => (
                <tr key={i}>
                  <td className="nowrap">{local(e.ts)}</td>
                  <td className="nowrap">{actor(e.actor)}</td>
                  <td>{(ACTION[e.action] ?? ((x: string) => `${e.action.replace(/[._]/g, ' ')}${x ? `: ${x}` : ''}`))(e.action === 'run' ? label(e.detail ?? '') : e.detail ?? '')}{e.action === 'config.changed' && e.detail && <small className="detail">{String(e.detail).split(' | ').slice(0, 4).join(' · ')}</small>}</td>
                </tr>
              ))}
              {rows && !list.length && <tr><td colSpan={3} className="muted">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Card>
      <Card wide id="backups" title="Earlier versions" help="Each save keeps the version before it (the last ten). Restoring shows you exactly what will change first.">
        <ul className="plain">
          {meta.backups.map((b) => <li key={b.name}><span>{local(b.at)}</span><button className="btn" onClick={() => onRestore(b.name)}>Restore…</button></li>)}
          {!meta.backups.length && <li className="muted">None yet. One is kept the first time you save a change.</li>}
        </ul>
        <p className="help small">The settings file is <span className="mono">{meta.path}</span></p>
      </Card>
    </>
  );
}


// ----------------------------------------------------------------------------------------------- the live preview of the phone
/** What the phone is allowed to do, in the shape the phone reads it, from the settings being edited. */
function controlsFrom(d: Cfg) {
  const c: Cfg = d.controls ?? {};
  const all = ['shutdown', 'restart', 'sleep', 'lock'];
  return { media: !!c.media, kill: !!c.kill?.enabled, audio: !!c.audio, nowPlaying: !!c.nowPlaying, audioDevices: !!c.audioDevices, cameraAccess: !!c.cameraAccess, docker: !!c.docker?.enabled, steam: !!c.steam, gameKeys: !!c.gameKeys, fps: !!c.fps, screen: !!c.screen, power: c.power?.enabled ? (c.power.actions?.length ? c.power.actions : all) : undefined };
}

/** The real phone panel, in a frame, at the phone's own size: it shows the unsaved settings and nothing in it can be pressed. */
function PhonePreview({ d, page, wide, theme, layout, maxW }: { d: Cfg; page: PageId; wide: boolean; theme: string; layout?: Cfg; maxW?: number }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [width, setWidth] = useState(800);
  const W = wide ? 814 : 384, H = wide ? 384 : 814;
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.type === 'pb-preview-ready') setReady(true); };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const msg = { type: 'pb-preview', layout: layout ?? d.layout ?? null, page, display: d.display, controls: controlsFrom(d), theme, games: d.games ?? {} };
  const key = JSON.stringify(msg);
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage(msg, location.origin); }, [ready, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const scale = Math.min(1, width / W, wide ? 1 : 520 / H, maxW ? maxW / W : 1);
  return (
    <div className="pv" ref={box}>
      <div className="pv-screen" style={{ width: W * scale, height: H * scale }}>
        <iframe ref={frame} src="/?preview=1" title="Live preview of the phone" tabIndex={-1} width={W} height={H} style={{ transform: `scale(${scale})` }} />
      </div>
    </div>
  );
}


/** Which tiles on the previewed page are showing sample data, with a way to set each up. */
function SampleNote({ d, page, open }: { d: Cfg; page: PageId; open: (id: string) => void }) {
  const cameras: { id: string; name: string }[] = (d.cameras?.items ?? []).filter((c: Cfg) => c.id).map((c: Cfg) => ({ id: c.id, name: c.name || c.id }));
  const res = resolveFull(d.layout, cameras);
  const items = (res.pages[page] ?? []).filter((x) => !x.hidden).map((x) => metaFor(x.w, cameras)).filter((m): m is WidgetMeta => !!m && !!m.needs && !m.needs.test(d));
  if (!items.length) return <p className="help small pv-note">Live from this PC. Unsaved changes show here first; nothing in the preview can be pressed.</p>;
  return (
    <p className="help small pv-note">Sample data until set up: {items.map((m, i) => <span key={m.id}>{i > 0 && ', '}<button className="linkish" onClick={() => open(m.id)}>{m.title}</button></span>)}. Everything else is live.</p>
  );
}
/**
 * One widget drawn by the real panel at a given size, cut out of the phone screen: the frame is the phone's own size,
 * and only the tile's rectangle is shown, so what you see is exactly what the phone draws.
 */
function TilePreview({ d, theme, item, onRect }: { d: Cfg; theme: string; item: Item; onRect?: (r: { w: number; h: number }) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const others = useMemo(() => WIDGETS.filter((m) => m.id !== item.w).map((m) => ({ w: m.id, hidden: true })), [item.w]);
  const msg = { type: 'pb-preview', layout: { v: 2, order: ['solo'], pages: { solo: [item, ...others] } }, page: 'solo', display: d.display, controls: controlsFrom(d), theme };
  const key = JSON.stringify(msg);
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.type === 'pb-preview-ready' && e.source === frame.current?.contentWindow) setReady(true); };
    window.addEventListener('message', on);
    return () => window.removeEventListener('message', on);
  }, []);
  useEffect(() => { if (ready) frame.current?.contentWindow?.postMessage(msg, location.origin); }, [ready, key]); // eslint-disable-line react-hooks/exhaustive-deps
  // find the tile inside the frame and follow it (sizes settle a moment after a change). A frame that loaded from the
  // cache can say it is ready before this page listens, so the widget is sent again until the frame shows only it.
  const msgRef = useRef(msg);
  msgRef.current = msg;
  useEffect(() => {
    const t = window.setInterval(() => {
      const doc = frame.current?.contentDocument;
      const tiles = doc?.querySelectorAll<HTMLElement>('.pg:not([data-off]) .lay .tile');
      if (doc && (!doc.documentElement.dataset.preview || (tiles?.length ?? 0) !== 1)) frame.current?.contentWindow?.postMessage(msgRef.current, location.origin);
      const el = tiles?.length === 1 ? tiles[0] : null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect((cur) => (cur && Math.abs(cur.x - r.left) < 1 && Math.abs(cur.y - r.top) < 1 && Math.abs(cur.w - r.width) < 1 && Math.abs(cur.h - r.height) < 1 ? cur : { x: r.left, y: r.top, w: r.width, h: r.height }));
    }, 400);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => { if (rect) onRect?.({ w: rect.w, h: rect.h }); }, [rect]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="tile-pv" style={rect ? { width: rect.w, height: rect.h } : { width: 120, height: 90 }}>
      <iframe ref={frame} src="/?preview=1&solo=1" title="Widget preview" allowTransparency tabIndex={-1} width={814} height={384} style={rect ? { transform: `translate(${-rect.x}px, ${-rect.y}px)` } : { opacity: 0 }} />
    </div>
  );
}

/** The selected widget at the sizes it can take on the phone, packed like a bento box on the phone's own grid. */
function WidgetSizes({ d, theme, item, meta }: { d: Cfg; theme: string; item: Item; meta: WidgetMeta }) {
  const current = spanOf(item, meta);
  const sizes: Span[] = [current, { cols: 4, rows: 2 }, { cols: 2, rows: 2 }, { cols: 2, rows: 1 }, { cols: 1, rows: 1 }]
    .filter((sp, i, all) => all.findIndex((x) => x.cols === sp.cols && x.rows === sp.rows) === i)
    .sort((a, b) => b.cols * b.rows - a.cols * a.rows);
  // packed by each copy's real size (the panel decides a tile's height), so nothing can overlap:
  // the taller sizes side by side, the one-row sizes stacked in a column next to them
  const fig = (sp: Span) => {
    const mine = sp.cols === current.cols && sp.rows === current.rows;
    return (
      <figure key={`${sp.cols}x${sp.rows}`} className="w-size" data-current={mine || undefined}>
        <TilePreview d={d} theme={theme} item={{ ...withSpan(item, meta, sp), hidden: undefined } as Item} />
        <figcaption>{spanLabel(sp)}</figcaption>
      </figure>
    );
  };
  const tall = sizes.filter((sp) => sp.rows > 1);
  const short = sizes.filter((sp) => sp.rows === 1);
  return (
    <div className="w-sizes">
      {tall.map(fig)}
      {short.length > 0 && <div className="w-stack">{short.map(fig)}</div>}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- per-widget settings
const GROUPS: [string, string[]][] = [
  ['Games', ['steam', 'game-now', 'play-history', 'steam-friends']],
  ['PC performance', ['cpu', 'memory', 'cores', 'trends', 'gauge', 'stat', 'gpu', 'drive', 'disks', 'network', 'wifi', 'uptime', 'battery', 'top-cpu', 'top-memory', 'ping', 'containers']],
  ['Data', ['weather', 'forecast', 'air', 'prayer', 'currency', 'crypto', 'news']],
  ['Time', ['clock', 'world', 'events', 'progress', 'sun', 'moon', 'month', 'countdown']],
  ['Sound and media', ['media', 'sound', 'now-playing', 'audio-devices', 'panic-mute', 'push-to-talk']],
  ['Tools', ['pomodoro', 'timer', 'stopwatch', 'breathing', 'notes', 'checklist', 'counter', 'messages', 'pushed', 'stack']],
  ['Buttons', ['shortcuts', 'power', 'camera-access']],
  ['Devices', ['phone-battery', 'device-batteries']],
];
/** Settings that several widgets share, so the page can say so. */
const SHARED: Record<string, string[]> = {
  weather: ['weather', 'forecast', 'sun', 'air'], prayer: ['prayer'], clock: ['clock', 'world'],
  sound: ['sound', 'panic-mute', 'push-to-talk'], 'top-cpu': ['top-cpu', 'top-memory'], disks: ['disks', 'drive'],
};
const sharedWith = (id: string): string[] => {
  for (const list of Object.values(SHARED)) if (list.includes(id)) return list.filter((x) => x !== id);
  return [];
};

/** An on/off setting by its path. `def` is what an absent value means (the PC's own data is on unless turned off). */
function Sw({ d, set, path, label, help, def = false }: SectionProps & { path: string; label: string; help?: string; def?: boolean }) {
  const v = path.split('.').reduce((o: any, k) => o?.[k], d);
  return <Toggle label={label} help={help} value={v === undefined ? def : !!v} onChange={(x) => set(path, x === def ? undefined : x)} />;
}
function PowerBlock({ d, set }: SectionProps) {
  const c: Cfg = d.controls ?? {};
  return (
    <>
      <Toggle label="Power buttons" help="Shut down, restart, sleep and lock. Everything but Lock needs a hold, and a shutdown waits 30 seconds with a Cancel button." value={!!c.power?.enabled} onChange={(v) => set('controls.power', v ? tidy({ ...(c.power ?? {}), enabled: true }) : undefined)} />
      {c.power?.enabled && (
        <div className="sub-choices">
          {(['shutdown', 'restart', 'sleep', 'lock'] as const).map((a) => {
            const on = !c.power?.actions?.length || c.power.actions.includes(a);
            return (
              <label key={a} className="chip-check">
                <input type="checkbox" checked={on} onChange={(e) => {
                  const all = ['shutdown', 'restart', 'sleep', 'lock'] as const;
                  const current = c.power?.actions?.length ? [...c.power.actions] : [...all];
                  const next = all.filter((x) => (x === a ? e.target.checked : current.includes(x)));
                  set('controls.power', tidy({ ...c.power, actions: next.length === all.length ? undefined : next }));
                }} />
                {{ shutdown: 'Shut down', restart: 'Restart', sleep: 'Sleep', lock: 'Lock' }[a]}
              </label>
            );
          })}
          {c.power?.actions?.length === 0 && <div className="warnline">Choose at least one, or turn Power buttons off.</div>}
        </div>
      )}
      <Toggle label="Let phones wake this PC" help="The Phone Deck app gets this PC’s network card address, so its Wake the PC button can turn the PC on from sleep or off, over your home network. The PC’s network card and BIOS must allow Wake-on-LAN; it works best with a cable." value={!!d.wifi?.wake} onChange={(v) => set('wifi.wake', v ? true : undefined)} />
    </>
  );
}
function KillBlock({ d, set }: SectionProps) {
  const c: Cfg = d.controls ?? {};
  return (
    <>
      <Sw d={d} set={set} path="stats.processes" def label="Show the busiest programs" help="Names of the programs using the most memory and processor." />
      <Toggle label="Let the phone close programs" help="A close button next to each program. Each needs a hold and a second confirmation. Windows, security software and Phone Deck itself can never be closed." value={!!c.kill?.enabled} onChange={(v) => set('controls.kill', v ? tidy({ ...(c.kill ?? {}), enabled: true }) : undefined)} />
      {c.kill?.enabled && (
        <Field label="Only these programs (one per line, optional)" help="Leave empty to allow any program in the list. Listing a few is safer." path="controls.kill.allow">
          <Lines value={c.kill?.allow} onChange={(v) => set('controls.kill', tidy({ ...c.kill, allow: v }))} placeholder={'chrome\nCode'} />
        </Field>
      )}
    </>
  );
}
function DisplayBlock({ d, set, world }: SectionProps & { world?: boolean }) {
  const dsp: Cfg = d.display ?? {};
  return (
    <>
      <Toggle label="24-hour time" help="For every clock on the phone." value={dsp.clock24 ?? true} onChange={(v) => set('display.clock24', v)} />
      {!world && (
        <Field label="Clock face" help="A tile can still pick its own face below." path="display.clockFace">
          <Select value={dsp.clockFace ?? 'digital'} onChange={(v) => set('display.clockFace', v)}><option value="digital">Digital</option><option value="analog">Analog</option><option value="words">Words</option></Select>
        </Field>
      )}
      <Field label="World clock cities" help="One time zone per line, like Europe/London or Asia/Tokyo. Up to six." path="display.worldClocks">
        <Lines value={dsp.worldClocks} onChange={(v) => set('display.worldClocks', v ?? [])} placeholder={'Europe/London\nAsia/Tokyo'} />
      </Field>
    </>
  );
}

/** A widget's own look options, from where it is placed. */
function TileOptions({ d, set, meta, cameras }: SectionProps & { meta: WidgetMeta; cameras: { id: string; name: string }[] }) {
  if (!meta.options?.length) return null;
  const res = resolveFull(d.layout, cameras);
  const at = res.order.map((p) => ({ p, i: (res.pages[p] ?? []).findIndex((x) => x.w === meta.id) })).find((x) => x.i >= 0);
  if (!at) return null;
  const item = res.pages[at.p]![at.i]!;
  const setOpt = (k: string, v: OptionValue | undefined) => {
    const pages = structuredClone(res.pages);
    const it = pages[at.p]![at.i]!;
    const opts = { ...(it.opts ?? {}) };
    if (v === undefined || v === '') delete opts[k]; else opts[k] = v;
    if (Object.keys(opts).length) it.opts = opts; else delete it.opts;
    set('layout', { v: 2, pages, order: res.order, ...(Object.keys(res.names).length ? { names: res.names } : {}) });
  };
  return (
    <Group title="How this tile looks">
      {meta.options.map((o) => {
        const cur = item.opts?.[o.key];
        return (
          <label className="f" key={o.key}><span className="lab">{o.label}</span>
            {o.kind === 'choice'
              ? <select value={String(cur ?? '')} onChange={(e) => setOpt(o.key, e.target.value)}>{(o.choices ?? []).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
              : o.kind === 'text' || o.kind === 'date'
              ? <input type={o.kind} maxLength={o.kind === 'text' ? (o.max ?? 40) : undefined} value={typeof cur === 'string' ? cur : ''} onChange={(e) => setOpt(o.key, e.target.value)} />
              : <input type="number" min={o.min} max={o.max} value={typeof cur === 'number' ? cur : ''} onChange={(e) => setOpt(o.key, e.target.value === '' ? undefined : Math.min(o.max ?? 99, Math.max(o.min ?? 1, Number(e.target.value))))} />}
            {o.help && <span className="hint">{o.help}</span>}
          </label>
        );
      })}
    </Group>
  );
}

/** The settings that belong to one widget: its data, and what it lets the phone do. */
function widgetBlocks(id: string, p: SectionProps & { notify: (m: string) => void; pickFor: number | 'new' | null; setPickFor: (v: number | 'new' | null) => void }): ReactNode {
  const { d, set } = p;
  const sw = (path: string, label: string, help?: string, def = false) => <Sw d={d} set={set} path={path} label={label} help={help} def={def} />;
  if (id.startsWith('cam-')) return <Cameras d={d} set={set} />;
  switch (id) {
    case 'clock': return <DisplayBlock d={d} set={set} />;
    case 'world': return <DisplayBlock d={d} set={set} world />;
    case 'events': return <Feeds d={d} set={set} only="calendar" />;
    case 'weather': case 'forecast': case 'sun': case 'air': return <Feeds d={d} set={set} only="weather" />;
    case 'prayer': return <Feeds d={d} set={set} only="prayer" />;
    case 'currency': return <Feeds d={d} set={set} only="currency" />;
    case 'crypto': return <Feeds d={d} set={set} only="crypto" />;
    case 'news': return <Feeds d={d} set={set} only="news" />;
    case 'gpu': return sw('stats.gpu', 'Read the graphics card', 'NVIDIA cards only.', true);
    case 'battery': return sw('stats.battery', 'Read the battery', 'On a laptop.', true);
    case 'network': return sw('stats.network', 'Read the network speed', 'Download and upload right now.', true);
    case 'wifi': return <>{sw('stats.wifi', 'Read the Wi-Fi signal', 'This PC’s own Wi-Fi link.', true)}{d.stats?.wifi !== false && sw('stats.wifiName', 'Show the network name', 'Next to the signal.', true)}</>;
    case 'drive': case 'disks': return (
      <>
        {sw('stats.disks', 'Read drive space', 'How full each drive is.', true)}
        <Field label="Drives to show (one per line)" help="Leave empty to show every drive." path="stats.diskPaths"><Lines value={d.stats?.diskPaths} onChange={(v) => set('stats.diskPaths', v)} placeholder={'C:\\\nD:\\'} /></Field>
      </>
    );
    case 'top-cpu': case 'top-memory': return <KillBlock d={d} set={set} />;
    case 'device-batteries': return sw('stats.deviceBatteries', 'Read Bluetooth batteries', 'Headphones, mouse and keyboard battery levels.');
    case 'ping': return <Advanced d={d} set={set} notify={p.notify} only={['ping']} />;
    case 'containers': return <Advanced d={d} set={set} notify={p.notify} only={['docker']} />;
    case 'shortcuts': return <Shortcuts d={d} set={set} pickFor={p.pickFor} setPickFor={p.setPickFor} />;
    case 'media': return sw('controls.media', 'Let the phone use media keys', 'Play, pause, next, previous, volume up and down, and mute.');
    case 'sound': case 'panic-mute': case 'push-to-talk': return sw('controls.audio', 'Let the phone change volume and the microphone', 'Sliders for the PC and each app, a microphone mute, a loudness meter, Panic mute and Push to talk. Nothing is recorded or sent to the phone.');
    case 'now-playing': return sw('controls.nowPlaying', 'Show what is playing', 'The song or video on this PC, with its cover, and buttons to pause, skip and seek.');
    case 'audio-devices': return sw('controls.audioDevices', 'Let the phone switch speakers and microphones');
    case 'power': return <PowerBlock d={d} set={set} />;
    case 'steam': return <>{sw('controls.steam', 'Let the phone see and start your Steam games', 'Read from Steam’s own files on this PC: no Steam sign-in, nothing sent anywhere. Starting or quitting a game is written to the history; quitting needs a hold.')}{sw('controls.gameKeys', 'Game shortcut buttons on the game page', 'Screenshot (Steam F12), save the last 30 seconds and record (Xbox Game Bar), the Steam overlay, and Discord mute and deafen. Each one presses that fixed key shortcut in the game.')}{sw('controls.fps', 'Show FPS on the game page', 'Frames per second, the 1% low and frame time, measured by Intel’s free PresentMon while a Steam game runs. Nothing is sent anywhere.')}{d.controls?.fps && <FpsSetup />}
      <Field label="Steam Web API key (optional)" help="For achievements and friends online on the game page. Get your own key at steamcommunity.com/dev/apikey (any domain name works). With a key, this PC asks Steam’s servers for that data; leave it empty to keep the game page fully on this PC. The key stays in this PC’s settings and is hidden in the change list." path="feeds.steam.key">
        <Text type="password" value={d.feeds?.steam?.key} onChange={(v) => set('feeds.steam', v ? { key: v } : undefined)} placeholder="32 letters and numbers" />
      </Field></>;
    case 'screen': return sw('controls.screen', 'Let the phone see this PC’s screen', 'Mirror: the screen as a live picture on the phone, only while it is open there. Everything on screen is visible, so turn it on only for phones you trust. Needs ffmpeg (the same as cameras).');
    case 'camera-access': return sw('controls.cameraAccess', 'Let the phone turn the camera on and off', 'The Windows camera privacy switch. Turning it back on needs a hold.');
    default: return null;
  }
}

function WidgetsPage(p: SectionProps & { theme: string; sel: string; setSel: (id: string) => void; notify: (m: string) => void; pickFor: number | 'new' | null; setPickFor: (v: number | 'new' | null) => void; showInLayout: (id: string) => void }) {
  const { d, set, sel, setSel } = p;
  const cameras: { id: string; name: string }[] = (d.cameras?.items ?? []).filter((c: Cfg) => c.id).map((c: Cfg) => ({ id: c.id, name: c.name || c.id }));
  const res = resolveFull(d.layout, cameras);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const all: WidgetMeta[] = WIDGETS.concat(cameras.map((c) => metaFor(`cam-${c.id}`, cameras)!));
  const findAt = (id: string) => { for (const pg of res.order) { const i = (res.pages[pg] ?? []).findIndex((x) => x.w === id); if (i >= 0) return { pg, i, hidden: !!res.pages[pg]![i]!.hidden }; } return null; };
  const where = (id: string) => { const at = findAt(id); return !at || at.hidden ? 'Not on the phone' : `On ${pageTitle(res, at.pg)}`; };
  const meta = metaFor(sel, cameras) ?? all[0]!;
  const at = findAt(meta.id);
  const setShown = (show: boolean) => {
    if (!at) return;
    const pages = structuredClone(res.pages);
    const it = pages[at.pg]![at.i]!;
    if (show) delete it.hidden; else it.hidden = true;
    set('layout', { v: 2, pages, order: res.order, ...(Object.keys(res.names).length ? { names: res.names } : {}) });
  };
  const groups: [string, WidgetMeta[]][] = [
    ...GROUPS.map(([g, ids]) => [g, ids.map((id) => all.find((m) => m.id === id)).filter((m): m is WidgetMeta => !!m)] as [string, WidgetMeta[]]),
    ['Cameras', all.filter((m) => m.id.startsWith('cam-'))],
    ['Other', all.filter((m) => !m.id.startsWith('cam-') && !GROUPS.some(([, ids]) => ids.includes(m.id)))],
  ];
  const shown = groups.filter(([, l]) => l.length);
  const mine = shown.find(([, l]) => l.some((m) => m.id === sel))?.[0] ?? shown[0]![0];
  const here = q.trim() ? '' : (shown.some(([g]) => g === cat) ? cat : mine);
  const match = (m: WidgetMeta) => !q.trim() || `${m.title} ${m.blurb}`.toLowerCase().includes(q.trim().toLowerCase());
  const blocks = widgetBlocks(meta.id, p);
  const needs = meta.needs && !meta.needs.test(d);
  const others = sharedWith(meta.id).map((x) => metaFor(x, cameras)?.title).filter(Boolean);
  return (
    <>
      <div className="w-split">
      <nav className="card w-list" data-card="pick" tabIndex={-1} aria-label="Widgets">
        <input type="search" value={q} aria-label="Find a widget" placeholder="Find a widget" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { const first = groups.flatMap(([, list]) => list).find(match); if (e.key === 'Enter' && first) setSel(first.id); }} />
        {!q.trim() && (
          <div className="w-cats" role="tablist" aria-label="Kinds of widget">
            {shown.map(([g, l]) => <button key={g} role="tab" aria-selected={g === here} onClick={() => setCat(g)}>{g}<small>{l.length}</small></button>)}
          </div>
        )}
        <div className="w-items">
          {groups.map(([g, list]) => (here === '' || g === here) && list.filter(match).length > 0 && (
            <div key={g} role="group" aria-label={g}>
              {here === '' && <h3>{g}</h3>}
              {list.filter(match).map((m) => {
                const on = where(m.id) !== 'Not on the phone';
                return <button key={m.id} aria-current={m.id === meta.id || undefined} data-on={on || undefined} title={where(m.id)} onClick={() => setSel(m.id)}>{m.title}{on && <span className="sr">, on the phone</span>}</button>;
              })}
            </div>
          ))}
          {!all.some(match) && <p className="help">No widget matches “{q}”.</p>}
        </div>
        <p className="help w-key">A dot means it is on the phone.</p>
      </nav>
      <section className="card wide" data-card={meta.id} tabIndex={-1}>
        <div className="w-head">
          <div><h2>{meta.title}</h2><p className="help">{meta.blurb}.</p></div>
          <div className="row-btns tight">
            <span className="muted">{where(meta.id)}</span>
            {at && <button className="btn quiet" onClick={() => p.showInLayout(meta.id)}>Show in Layout</button>}
            {at && (at.hidden ? <button className="btn" onClick={() => setShown(true)}>Add to {pageTitle(res, at.pg)}</button> : <button className="btn quiet" onClick={() => setShown(false)}>Remove from the page</button>)}
          </div>
        </div>
        <div className="w-preview">
          <WidgetSizes d={d} theme={p.theme} meta={meta} item={(() => { const it: Cfg = at ? { ...res.pages[at.pg]![at.i]! } : { w: meta.id }; delete it.hidden; return it as Item; })()} />
        </div>
        <div className="w-main">
        {needs && <div className="warnline">Not set up yet, so the phone leaves it out and the preview shows sample data. {meta.needs!.text.replace(/ under .*$| on the .*$/, '')} below.</div>}
        {others.length > 0 && <p className="help shared-note">These settings are shared with {others.join(', ')}.</p>}
        <div className="w-body">{blocks}</div>
        <TileOptions d={d} set={set} meta={meta} cameras={cameras} />
        {!blocks && !meta.options?.length && <p className="empty">The {meta.title} widget has nothing to set.</p>}
        </div>
      </section>
      </div>
    </>
  );
}

// ----------------------------------------------------------------------------------------------- About and updates
interface UpdateInfo { current: string; configured: boolean; latest?: string; newer?: boolean; url?: string }
function About({ d, set }: SectionProps) {
  const [info, setInfo] = useState<{ version: string; updates: boolean; install?: boolean } | null>(null);
  const [installing, setInstalling] = useState('');
  const [res, setRes] = useState<UpdateInfo | null>(null);
  const [state, setState] = useState<'' | 'busy' | 'error'>('');
  useEffect(() => { void api<{ version: string; updates: boolean; install?: boolean }>('GET', '/api/settings/about').then((r) => { if (r.status === 200) setInfo(r.data); }); }, []);
  const check = async () => {
    setState('busy');
    const r = await api<UpdateInfo>('POST', '/api/settings/updates', {});
    if (r.status !== 200) return setState('error');
    setState(''); setRes(r.data);
  };
  const install = async () => {
    setInstalling('Downloading and checking the new version…');
    const r = await api<{ status: string; version?: string; error?: string }>('POST', '/api/settings/updates/install', {});
    if (r.status !== 200) return setInstalling(`It was not installed: ${r.data.error ?? 'the release page did not answer'}.`);
    setInstalling(r.data.status === 'installing' ? `Installing ${r.data.version}. Phone Deck restarts in a minute.` : 'You already have the newest version.');
  };
  const safeUrl = res?.url && /^https:\/\/github\.com\//.test(res.url) ? res.url : undefined;
  return (
    <section className="card wide" data-card="about" tabIndex={-1}>
      <h2>About</h2>
      <p className="help">Phone Deck {info?.version ?? ''}. {info?.install ? 'It only installs releases signed with the Phone Deck key.' : 'This copy does not update itself.'}</p>
      {info?.install && <Sw d={d} set={set} path="updates.auto" label="Install new versions by itself" help="Looks once a day. Phone Deck restarts for about a minute." def />}
      {info && !info.updates ? <p className="help">Update checks start once Phone Deck has a public release page.</p> : (
        <>
          <div className="row-btns"><button className="btn" disabled={state === 'busy' || !info} onClick={() => void check()}>{state === 'busy' ? 'Checking…' : 'Check for updates'}</button></div>
          {state === 'error' && <div className="warnline">The release page did not answer. Try again later.</div>}
          {res && state !== 'error' && (res.newer
            ? <div className="status-line"><Dot tone="warn" /><span>Phone Deck {res.latest} is out. {safeUrl && <a href={safeUrl} target="_blank" rel="noreferrer">Open the release page</a>}</span>
                {info?.install && <button className="btn" onClick={() => void install()}>Install now</button>}</div>
            : <div className="status-line"><Dot tone="good" /><span>{res.latest ? `You have the newest version (${res.latest}).` : 'No releases are published yet.'}</span></div>)}
        </>
      )}
      {installing && <p className="help" role="status">{installing}</p>}
    </section>
  );
}

// ----------------------------------------------------------------------------------------------- sections with a few cards, one at a time
function Subs({ tab, active, onPick, children }: { tab: string; active: string; onPick: (id: string) => void; children: ReactNode }) {
  const items = SUBS[tab]!;
  const on = items.find((i) => i.id === active) ?? items[0]!;
  const box = useRef<HTMLDivElement>(null);
  // the cards stay built; only the chosen one is shown, so nothing is lost when you switch
  useLayoutEffect(() => { box.current?.querySelectorAll<HTMLElement>(':scope > section[data-card]').forEach((el) => { el.hidden = !on.cards.includes(el.dataset.card ?? ''); }); });
  return (
    <>
      <div className="subnav" role="tablist" aria-label="Choose what to see">
        {items.map((i) => (
          <Fragment key={i.id}>
            {i.split && <span className="subnav-sep" aria-hidden="true" />}
            <button role="tab" aria-selected={i.id === on.id} onClick={() => onPick(i.id)}>{i.label}</button>
          </Fragment>
        ))}
      </div>
      <div ref={box} style={{ display: 'contents' }}>{children}</div>
    </>
  );
}
interface PcDisplay { name: string; width: number; height: number; primary: boolean; virtual: boolean; output: number }
interface Driver { installed: boolean; canInstall: boolean }
const DRIVER_SAID: Record<string, string> = {
  cancelled: 'Windows was not given permission, so nothing was installed.',
  damaged: 'The driver file that came with Phone Deck is damaged. Install Phone Deck again.',
  unsigned: 'Windows could not confirm who signed the driver, so it was not installed.',
  failed: 'Windows did not accept the driver. Nothing was added.',
  waiting: 'Windows is still asking. Look for its window on the taskbar, answer it, then open this page again.',
};
const FFMPEG_SAID: Record<string, string> = {
  'no-winget': 'This Windows has no winget, so Phone Deck can’t install ffmpeg. Get “App Installer” from the Microsoft Store, then try again.',
  waiting: 'Still installing. Wait a few minutes, then check again.',
  failed: 'ffmpeg was not installed. Check that the PC is online, then try again.',
  installed: 'Installed, but ffmpeg still isn’t found. If you set a path under Security cameras, clear it.',
};
/** Shown only while the PC has no ffmpeg: what that stops, and a button that installs it. */
function FfmpegMissing({ lost }: { lost: string }) {
  const [found, setFound] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const load = () => void api<{ found: boolean }>('GET', '/api/settings/ffmpeg').then((r) => { if (r.status === 200) setFound(r.data.found); });
  useEffect(load, []);
  const install = async () => {
    setInstalling(true); setSaid('');
    const r = await api<{ result: string; found: boolean }>('POST', '/api/settings/ffmpeg/install');
    setInstalling(false);
    if (r.status !== 200) return setSaid(FFMPEG_SAID.failed!);
    setFound(r.data.found);
    if (!r.data.found) setSaid(FFMPEG_SAID[r.data.result] ?? FFMPEG_SAID.failed!);
  };
  if (found) return null;
  return (
    <div className="vdd">
      <div className="warnline">ffmpeg isn’t installed, so {lost}.</div>
      <p className="help">It’s a free program under the GPL licence. Installing downloads it with Windows’ own installer and accepts its terms.</p>
      <div className="row-btns">
        <button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Installing, a few minutes…' : 'Install ffmpeg'}</button>
        <button className="btn" disabled={installing} onClick={load}>Check again</button>
      </div>
      {said && <p className="help" role="status">{said}</p>}
    </div>
  );
}
function SoundCard({ d, set }: SectionProps) {
  return (
    <section className="card wide" data-card="sound" tabIndex={-1}>
      <h2>Phone as a speaker</h2>
      <p className="help">The phone plays whatever this PC is playing, so turn this on only for phones you trust. The PC’s own speakers keep playing; mute them if you want only the phone.</p>
      <Sw d={d} set={set} path="controls.sound" label="Let phones hear this PC" help="Save and restart, then switch it on in the phone’s settings, under Sound." />
    </section>
  );
}
const CABLE_SAID: Record<string, string> = {
  opened: 'In the window that opened, press Install Driver. Then restart this PC to finish.',
  declined: 'Windows was told no, so nothing was installed. Press the button again and choose Yes.',
  download: 'VB-CABLE could not be downloaded. Check that the PC is online, or get it from vb-audio.com.',
  untrusted: 'The download was not signed by VB-Audio, so it was not run. Get VB-CABLE from vb-audio.com.',
  failed: 'The installer did not start. Get VB-CABLE from vb-audio.com.',
};
function MicCard({ d, set }: SectionProps) {
  const [cable, setCable] = useState<boolean | null>(null);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const install = async () => {
    setInstalling(true);
    setSaid('');
    const r = await api<{ result: string }>('POST', '/api/settings/mic/install');
    setInstalling(false);
    setSaid((r.status === 200 && CABLE_SAID[r.data.result]) || CABLE_SAID.failed!);
  };
  useEffect(() => {
    const look = () => void api<{ cable: boolean }>('GET', '/api/settings/mic').then((r) => r.status === 200 && setCable(r.data.cable));
    look();
    window.addEventListener('focus', look); // back from installing it
    return () => window.removeEventListener('focus', look);
  }, []);
  return (
    <section className="card wide" data-card="mic" tabIndex={-1}>
      <h2>Phone as a microphone</h2>
      <p className="help">Talk into the phone and this PC hears it. It needs VB-CABLE, a free audio device from VB-Audio (they welcome donations).</p>
      {cable !== null && <div className="status-line"><Dot tone={cable ? 'good' : 'warn'} /><span>{cable ? 'VB-CABLE is on this PC.' : 'VB-CABLE is not on this PC yet.'}</span></div>}
      {cable === false && (
        <>
          <p className="help">This downloads it from VB-Audio and opens their installer; Windows asks you first. <a href="https://vb-audio.com/Cable/" target="_blank" rel="noreferrer">About VB-CABLE</a></p>
          <div className="row-btns"><button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Downloading…' : 'Install VB-CABLE'}</button></div>
          {said && <p className="help" role="status">{said}</p>}
        </>
      )}
      <Sw d={d} set={set} path="controls.mic" label="Let a phone be the microphone" help="Save and restart, then switch it on in the Phone Deck app’s settings, under Sound. In your call or recording app, pick CABLE Output as the microphone. With the speaker on too, use headphones on the phone or others hear an echo." />
    </section>
  );
}
interface PhoneCamState { supported: boolean; packaged: boolean; installed: boolean; current: boolean; running: boolean }
const PHONECAM_SAID: Record<string, string> = {
  ok: 'Done. Phone Deck Camera is on this PC.',
  declined: 'Windows was told no, so nothing changed. Press the button again and choose Yes.',
  damaged: 'The camera file that came with Phone Deck is damaged. Install Phone Deck again.',
  unsupported: 'The phone camera needs Windows 11.',
  missing: 'This copy of Phone Deck does not carry the camera.',
  waiting: 'Windows did not answer in time. Try again.',
  failed: 'The camera could not be changed. Try again, or restart this PC first.',
};
/** The camera Phone Deck itself puts on this PC: any Android phone, over the cable or Wi-Fi, in every app. Windows 11 only. */
function PhoneCamCard({ d, set }: SectionProps) {
  const [st, setSt] = useState<PhoneCamState | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const look = () => void api<PhoneCamState>('GET', '/api/settings/phonecam').then((r) => r.status === 200 && setSt(r.data));
  useEffect(() => {
    look();
    window.addEventListener('focus', look);
    return () => window.removeEventListener('focus', look);
  }, []);
  const change = async (what: 'install' | 'remove') => {
    setBusy(true); setSaid('');
    const r = await api<{ result: string; state: PhoneCamState }>('POST', `/api/settings/phonecam/${what}`);
    setBusy(false);
    if (r.status === 200) { setSt(r.data.state); setSaid(what === 'remove' && r.data.result === 'ok' ? 'Phone Deck Camera is off this PC.' : PHONECAM_SAID[r.data.result] ?? PHONECAM_SAID.failed!); }
    else setSaid(PHONECAM_SAID.failed!);
  };
  return (
    <section className="card wide" data-card="phonecam" tabIndex={-1}>
      <h2>Phone Deck Camera</h2>
      <p className="help">Your phone’s camera as a webcam on this PC, in every app. Any Android phone, over the cable or Wi-Fi. It needs Windows 11.</p>
      {st && !st.supported && <div className="status-line"><Dot tone="warn" /><span>This PC has an older Windows, so the camera cannot be added.</span></div>}
      {st && st.supported && !st.packaged && <div className="status-line"><Dot tone="warn" /><span>This copy of Phone Deck does not carry the camera.</span></div>}
      {st && st.supported && st.packaged && (
        <>
          <div className="status-line"><Dot tone={st.installed ? 'good' : 'warn'} /><span>{st.installed ? (st.current ? 'Phone Deck Camera is on this PC.' : 'Phone Deck Camera is on this PC, and a newer one came with this Phone Deck.') : 'Phone Deck Camera is not on this PC yet.'}</span></div>
          {!st.installed && <p className="help">Adding it copies one small file under Program Files, and Windows asks you first.</p>}
          <div className="row-btns">
            {(!st.installed || !st.current) && <button className="btn primary" disabled={busy} onClick={() => void change('install')}>{busy ? 'Waiting for Windows…' : st.installed ? 'Update the camera' : 'Add the camera'}</button>}
            {st.installed && <button className="btn quiet" disabled={busy} onClick={() => void change('remove')}>Remove</button>}
          </div>
          {said && <p className="help" role="status">{said}</p>}
          {st.installed && <Sw d={d} set={set} path="controls.phoneCamera" label="Let a phone be the webcam" help="Save and restart, then switch it on in the Phone Deck app’s settings, under Camera. In your call or recording app, pick Phone Deck Camera. It works while Phone Deck is open on the phone." />}
        </>
      )}
    </section>
  );
}
/** Windows can already do this, and as a real webcam every app sees, so Phone Deck only opens the page where it is switched on. */
function CameraCard() {
  const [said, setSaid] = useState('');
  const open = async () => {
    const r = await api<{ opened: boolean }>('POST', '/api/settings/camera/open');
    setSaid(r.status === 200 && r.data.opened ? 'Turn on “Use as a connected camera” for your phone.' : 'Windows could not open that page. Open Windows Settings › Bluetooth & devices › Mobile devices yourself.');
  };
  return (
    <section className="card wide" data-card="camera" tabIndex={-1}>
      <h2>Phone as a webcam</h2>
      <p className="help">Windows 11 can use your phone’s camera as a webcam over Wi-Fi, in every app. The phone needs Android 10 or later and the Link to Windows app.</p>
      <div className="row-btns"><button className="btn primary" onClick={() => void open()}>Set up the phone camera</button></div>
      {said && <p className="help" role="status">{said}</p>}
    </section>
  );
}
function SecondScreen({ d, set }: SectionProps) {
  const [all, setAll] = useState<PcDisplay[] | null>(null);
  const [driver, setDriver] = useState<Driver | null>(null);
  const [installing, setInstalling] = useState(false);
  const [said, setSaid] = useState('');
  const load = () => void api<{ displays: PcDisplay[]; driver: Driver | null }>('GET', '/api/settings/displays').then((r) => { if (r.status === 200) { setAll(r.data.displays); setDriver(r.data.driver); } });
  useEffect(load, []);
  const install = async () => {
    setInstalling(true); setSaid('');
    const before = all?.length ?? 0;
    const r = await api<{ result: string; driver: Driver }>('POST', '/api/settings/displays/install');
    setInstalling(false);
    if (r.status !== 200) return setSaid(DRIVER_SAID.failed!);
    setDriver(r.data.driver);
    if (r.data.result !== 'installed') return setSaid(DRIVER_SAID[r.data.result] ?? DRIVER_SAID.failed!);
    // Windows takes a moment to bring the new display up
    await new Promise((done) => setTimeout(done, 4000));
    const now = await api<{ displays: PcDisplay[] }>('GET', '/api/settings/displays');
    if (now.status === 200) setAll(now.data.displays);
    setSaid(now.status === 200 && now.data.displays.length > before
      ? 'Installed. Press Windows + P and choose Extend to use the new display.'
      : 'Installed, but no new display has appeared yet. Press Windows + P and choose Extend, or restart the PC.');
  };
  const others = (all ?? []).filter((x) => !x.primary && x.output >= 0);
  const chosen: string = d.controls?.screenDisplay ?? '';
  const made = others.some((x) => x.virtual);
  const label = (x: PcDisplay) => `${x.virtual ? 'Virtual display' : `Display ${x.name.replace(/\D/g, '')}`}, ${x.width} × ${x.height}`;
  return (
    <section className="card wide" data-card="screen" tabIndex={-1}>
      <h2>Phone as a second monitor</h2>
      <p className="help">The phone shows one of this PC’s displays on a Screen page, and you drag windows onto it (Windows + P, Extend). Everything on the display shown is visible on the phone, so turn this on only for phones you trust.</p>
      <Sw d={d} set={set} path="controls.screen" label="Show a display on the phone" help="A virtual display takes the phone’s shape by itself; if black bars stay, restart this PC once. Needs ffmpeg, the same as cameras. Save and restart Phone Deck after turning it on." />
      <FfmpegMissing lost="the phone gets no picture" />
      <Field label="Which display the phone shows" help="The mouse from the phone goes to the same one. Save and restart after changing it.">
        <select value={chosen} onChange={(e) => set('controls.screenDisplay', e.target.value || undefined)}>
          <option value="">{made ? 'Automatic: the virtual display' : 'Automatic: the second screen'}</option>
          {others.map((x) => <option key={x.name} value={x.name}>{label(x)}</option>)}
          {chosen && !others.some((x) => x.name === chosen) && <option value={chosen}>Display {chosen.replace(/\D/g, '')}, not connected now</option>}
        </select>
      </Field>
      {all && !made && !driver?.canInstall && <p className="help">{driver?.installed ? 'The virtual display driver is installed, but its display is not on. Press Windows + P and choose Extend.' : others.length ? 'No virtual display on this PC, so the phone copies a real screen you already have.' : 'This PC has one display, so there is nothing extra to show yet.'}</p>}
      {driver?.canInstall && (
        <div className="vdd">
          <p className="help">{others.length ? 'Right now the phone copies a screen you already have.' : 'This PC has one display.'} Add a monitor just for the phone with the free Virtual Display Driver. Windows asks for an administrator’s permission, and may ask you to trust SignPath Foundation. The driver stays if you remove Phone Deck; remove it in Device Manager, under Display adapters.</p>
          <button className="btn primary" disabled={installing} onClick={() => void install()}>{installing ? 'Waiting for Windows…' : 'Add a virtual display'}</button>
        </div>
      )}
      {said && <p className="help" role="status">{said}</p>}
      <Sw d={d} set={set} path="controls.screenInput" label="Let the phone use the mouse on that display" help="Tap to click, press and hold to right-click, drag to move windows, two fingers to scroll. Only on what the phone is shown; no typing. Each stretch of use is logged. Save and restart after turning it on." />
      <Sw d={d} set={set} path="controls.screenMain" label="Also show your main screen when there is only one display" help="For Duplicate and Second screen only. It also applies to PC screen only and to a missing second display. The phone then sees everything on your desktop, and can click anywhere on it if the mouse is on. Save and restart after turning it on." />
    </section>
  );
}
function PillsCard({ d, set }: SectionProps) {
  return (
    <section className="card wide" data-card="pills" tabIndex={-1}>
      <h2>Pill row</h2>
      <p className="help">A thin row of small capsules above every page on the phone, each showing one live thing. Tap one to open it. A pill appears only when its feature is set up. None ticked means no row.</p>
      <PillPicker value={(d.display as { pills?: string[] } | undefined)?.pills ?? []} onChange={(v) => set('display.pills', v.length ? v : undefined)} />
    </section>
  );
}

// ----------------------------------------------------------------------------------------------- search
interface Hit { tab: string; card: string; label: string; words: string }
/** Every setting a person might look for: where it lives (section and card), what it is called, and the words they may type. */
const INDEX: Hit[] = [
  { tab: 'home', card: 'status', label: 'Is my phone connected?', words: 'status connected online working' },
  { tab: 'layout', card: 'Phone layout', label: 'Arrange widgets on the phone', words: 'layout homescreen home screen drag move reorder order tiles place preview' },
  { tab: 'layout', card: 'Phone layout', label: 'Add, rename, reorder or delete pages', words: 'page tab screen swipe' },
  { tab: 'widgets', card: 'shortcuts', label: 'Shortcuts: buttons that open an app', words: 'button app program launch open exe start menu hold' },
  { tab: 'widgets', card: 'clock', label: 'Clock face and 24-hour time', words: 'analog digital words time 24 hour' },
  { tab: 'widgets', card: 'world', label: 'World clock cities', words: 'time zone city london tokyo' },
  { tab: 'widgets', card: 'weather', label: 'Weather and your town', words: 'temperature forecast location city town place units celsius fahrenheit air quality sun' },
  { tab: 'widgets', card: 'prayer', label: 'Prayer times', words: 'salah salat adhan azan fajr dhuhr asr maghrib isha mosque muslim method' },
  { tab: 'widgets', card: 'currency', label: 'Exchange rates', words: 'money currency dollar dirham aed usd eur' },
  { tab: 'widgets', card: 'events', label: 'Calendar events', words: 'google calendar ical link agenda next up' },
  { tab: 'widgets', card: 'crypto', label: 'Crypto prices', words: 'bitcoin ethereum coins' },
  { tab: 'widgets', card: 'news', label: 'Tech headlines', words: 'news hacker front page' },
  { tab: 'widgets', card: 'power', label: 'Let phones wake this PC', words: 'wake on lan wol turn on start pc from phone mac' },
  { tab: 'widgets', card: 'media', label: 'Media keys', words: 'play pause next previous mute volume music' },
  { tab: 'widgets', card: 'sound', label: 'Volume and microphone', words: 'audio speaker mic microphone mute slider loudness panic push to talk' },
  { tab: 'widgets', card: 'now-playing', label: 'Now playing', words: 'music song spotify album art cover seek player' },
  { tab: 'widgets', card: 'audio-devices', label: 'Switch speakers and microphones', words: 'audio output input headphones default device' },
  { tab: 'widgets', card: 'power', label: 'Power buttons', words: 'power off turn off shutdown reboot restart sleep lock' },
  { tab: 'widgets', card: 'steam', label: 'Steam games', words: 'steam games library launch play recent' },
  { tab: 'widgets', card: 'steam', label: 'Steam Web API key', words: 'steam api key achievements friends online web' },
  { tab: 'widgets', card: 'steam', label: 'Show FPS on the game page', words: 'fps frames per second frame time presentmon 1% low performance' },
  { tab: 'widgets', card: 'steam', label: 'Game shortcut buttons', words: 'screenshot clip record overlay discord mute deafen keys shortcut game bar' },
  { tab: 'widgets', card: 'camera-access', label: 'Camera on and off', words: 'webcam camera block allow privacy' },
  { tab: 'widgets', card: 'top-cpu', label: 'Busiest programs and closing them', words: 'kill close quit force stop process end top' },
  { tab: 'widgets', card: 'disks', label: 'Drive space', words: 'disk storage free drives' },
  { tab: 'widgets', card: 'gpu', label: 'Graphics card', words: 'gpu nvidia video' },
  { tab: 'widgets', card: 'ping', label: 'Ping (latency)', words: 'latency router internet host' },
  { tab: 'widgets', card: 'containers', label: 'Docker containers', words: 'docker container' },
  { tab: 'widgets', card: 'device-batteries', label: 'Bluetooth batteries', words: 'headphones mouse keyboard bluetooth battery batteries' },
  { tab: 'widgets', card: 'battery', label: 'PC battery', words: 'battery laptop charge power level' },
  { tab: 'widgets', card: 'phone-battery', label: 'Phone battery', words: 'battery charge' },
  { tab: 'settings', card: 'sound', label: 'Phone as a speaker', words: 'sound audio speaker hear listen music headphones' },
  { tab: 'settings', card: 'mic', label: 'Phone as a microphone', words: 'mic microphone talk voice call record vb-cable audio' },
  { tab: 'settings', card: 'phonecam', label: 'Phone Deck Camera', words: 'camera webcam video call phone deck camera virtual obs teams zoom' },
  { tab: 'settings', card: 'camera', label: 'Phone as a webcam', words: 'camera webcam video call link to windows' },
  { tab: 'settings', card: 'screen', label: 'Phone as a second monitor', words: 'screen monitor second display extend duplicate mirror main screen mouse touch only' },
  { tab: 'settings', card: 'pills', label: 'Pill row above the phone’s pages', words: 'pill capsule strip top row weather prayer' },
  { tab: 'settings', card: 'usb', label: 'Connect with a USB cable', words: 'cable usb debugging adb platform-tools install plug android connect phone' },
  { tab: 'settings', card: 'wifi', label: 'Connect over Wi-Fi', words: 'wifi wireless certificate network lan' },
  { tab: 'settings', card: 'phones', label: 'Your phones (remove a lost phone)', words: 'devices remove revoke lost phone keys pair' },
  { tab: 'settings', card: 'style', label: 'Style', words: 'theme look colours graphite glazed ink dot matrix midnight glass frosted drift' },
  { tab: 'settings', card: 'rules', label: 'Automation rules', words: 'webhook trigger automation' },
  { tab: 'settings', card: 'webhooks', label: 'Webhook keys', words: 'webhook token outside service push' },
  { tab: 'settings', card: 'cameras', label: 'Security cameras', words: 'camera video stream rtsp cctv ffmpeg' },
  { tab: 'settings', card: 'usb-adv', label: 'USB connection options', words: 'adb serial browser path open on connect' },
  { tab: 'settings', card: 'wifi-adv', label: 'Wi-Fi port', words: 'port bind 8766 network address' },
  { tab: 'settings', card: 'activity', label: 'What happened (activity)', words: 'audit history log who changed' },
  { tab: 'settings', card: 'backups', label: 'Earlier versions (restore)', words: 'backup undo restore previous' },
  { tab: 'settings', card: 'about', label: 'Version and updates', words: 'about version update upgrade new release check' },
];

function find(q: string): Hit[] {
  const norm = (x: string) => x.toLowerCase().replace(/-/g, ''); // "wi-fi" and "wifi" are the same word
  const toks = norm(q).split(/\s+/).filter(Boolean);
  if (!toks.length) return [];
  return INDEX
    .map((h) => {
      const label = norm(h.label);
      const hay = `${label} ${norm(h.card)} ${h.words}`;
      if (!toks.every((t) => hay.includes(t))) return null;
      return { h, score: toks.reduce((n, t) => n + (label.includes(t) ? 2 : 0), 0) };
    })
    .filter((x): x is { h: Hit; score: number } => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map((x) => x.h);
}

function SearchBox({ onPick }: { onPick: (h: Hit) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const box = useRef<HTMLInputElement>(null);
  const uid = useId();
  const hits = find(q);
  useEffect(() => { setI(0); }, [q]);
  // "/" or Ctrl+K jumps to the search from anywhere that is not a field
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if (((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); box.current?.focus(); box.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const pick = (h: Hit) => { setOpen(false); setQ(''); box.current?.blur(); onPick(h); };
  return (
    <div className="search" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <input
        ref={box}
        type="search"
        role="combobox"
        aria-label="Search settings"
        aria-expanded={open && q.trim().length > 0}
        aria-controls={`${uid}l`}
        aria-activedescendant={open && hits[i] ? `${uid}o${i}` : undefined}
        placeholder="Search settings"
        autoComplete="off"
        value={q}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(hits.length - 1, n + 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(0, n - 1)); }
          else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); pick(hits[i]!); }
          else if (e.key === 'Escape') { if (q) setQ(''); else box.current?.blur(); setOpen(false); }
        }}
      />
      <kbd className="kbd" aria-hidden="true">/</kbd>
      {open && q.trim() && (
        <ul id={`${uid}l`} role="listbox" className="results">
          {hits.map((h, n) => (
            <li key={h.label} id={`${uid}o${n}`} role="option" aria-selected={n === i} tabIndex={-1} className={n === i ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(h)}>
              <b>{h.label}</b><small>{TABS.find((t) => t.id === (placeOf(h.card)?.tab ?? h.tab))?.label}</small>
            </li>
          ))}
          {!hits.length && <li className="none" role="option" aria-selected="false" aria-disabled="true">Nothing matches “{q}”. Try a plainer word, like “wifi” or “weather”.</li>}
        </ul>
      )}
    </div>
  );
}

// ----------------------------------------------------------------------------------------------- the app
export function SettingsApp() {
  const [auth, setAuth] = useState<'checking' | 'signedout' | 'ready'>('checking');
  const [saved, setSaved] = useState<Cfg>({});
  const [draft, setDraft] = useState<Cfg>({});
  const [meta, setMeta] = useState<Meta>({ supervised: false, path: '', backups: [], existed: false });
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [check, setCheck] = useState<Check>({ errors: [], warnings: [], changes: [], dangerous: false });
  const [tab, setTabRaw] = useState(() => (TABS.some((t) => t.id === location.hash.slice(1)) ? location.hash.slice(1) : 'home'));
  const [pending, setPending] = useState<Pending | null>(null);
  const [problemsOpen, setProblemsOpen] = useState(false);
  const [asking, setAsking] = useState<Ask | null>(null);
  const [styleOpen, setStyleOpen] = useState(false);
  const [pickFor, setPickFor] = useState<number | 'new' | null>(null);
  const [widget, setWidget] = useState('clock');
  const [sub, setSub] = useState<Record<string, string>>({});
  const mainRef = useRef<HTMLElement>(null);
  const [setup, setSetup] = useState(false);
  const [view, setView] = useState<{ page: PageId; wide: boolean }>({ page: 'home', wide: true });
  const [layoutSel, setLayoutSel] = useState<string | null>(null);
  const [theme, setTheme] = useTheme();
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const booted = useRef(false);
  const booted2 = useRef(false);
  const noticeTimer = useRef<number>(0);

  const setTab = useCallback((t: string) => {
    const id = OLD_TAB[t] ?? t;
    setTabRaw(id);
    if (location.hash.slice(1) !== id && !/code=/.test(location.hash)) history.replaceState(null, '', `#${id}`);
    window.scrollTo({ top: 0 });
  }, []);

  // switching pages: each card first shows as a faint outline, one after another, then fills in with its content
  const swapKey = `${tab}:${sub[tab] ?? ''}`;
  const lastSwap = useRef(swapKey);
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el || lastSwap.current === swapKey) { lastSwap.current = swapKey; return; }
    lastSwap.current = swapKey;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let n = 0;
    el.querySelectorAll<HTMLElement>(':scope > .card:not([hidden]), :scope > div > .card:not([hidden]), :scope > .w-split > .card').forEach((c) => c.style.setProperty('--i', String(n++)));
    el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
    const t = window.setTimeout(() => el.classList.remove('swap'), 380 + n * 90);
    return () => window.clearTimeout(t);
  }, [swapKey]);

  const notify = useCallback((msg: string, undo?: () => void) => {
    setNotice({ msg, undo });
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), undo ? 9000 : 5500);
  }, []);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const load = useCallback(async (): Promise<boolean> => {
    const r = await api<Cfg>('GET', '/api/settings');
    if (r.status === 401 || r.status === 403) { sessionStorage.removeItem(TOKEN_KEY); setAuth('signedout'); return false; }
    if (r.status !== 200) return false;
    setSaved(r.data.config ?? {});
    setDraft(r.data.config ?? {});
    setMeta({ supervised: !!r.data.supervised, path: r.data.path ?? '', backups: r.data.backups ?? [], existed: !!r.data.existed });
    setLoadErrors(r.data.errors ?? []);
    if (!r.data.existed && !booted2.current) setSetup(true);
    booted2.current = true;
    setAuth('ready');
    return true;
  }, []);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void (async () => {
      const m = /code=([A-Za-z0-9_-]{10,100})/.exec(location.hash);
      if (m) {
        history.replaceState(null, '', location.pathname); // the code is single-use and does not stay in the address bar
        const r = await api<{ token?: string }>('POST', '/api/settings/exchange', { code: m[1] });
        if (r.status === 200 && r.data.token) sessionStorage.setItem(TOKEN_KEY, r.data.token);
      }
      if (sessionStorage.getItem(TOKEN_KEY)) await load();
      else setAuth('signedout');
    })();
  }, [load]);

  useEffect(() => {
    const out = () => setAuth('signedout');
    window.addEventListener('pb-signedout', out);
    return () => window.removeEventListener('pb-signedout', out);
  }, []);

  // leaving with unsaved changes asks first
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [dirty]);

  // live validation of the draft
  useEffect(() => {
    if (auth !== 'ready' || !dirty) { setCheck({ errors: [], warnings: [], changes: [], dangerous: false }); return; }
    const t = window.setTimeout(async () => {
      const r = await api<Check>('POST', '/api/settings/validate', { config: draft });
      if (r.status === 200) setCheck(r.data);
    }, 400);
    return () => window.clearTimeout(t);
  }, [draft, auth, dirty]);

  const set = (path: string, value: unknown) => {
    // removing a whole shortcut, rule or address is the one edit that can lose real work: offer to bring it back
    const list = path === 'shortcuts' || path === 'rules' || path === 'stats.ping' || path === 'cameras.items';
    const before = list ? (path.split('.').reduce((o: any, k) => o?.[k], draft) as unknown[] | undefined) : undefined;
    if (list && Array.isArray(before) && before.length > (Array.isArray(value) ? value.length : 0)) {
      const kept = draft;
      notify('Removed.', () => { setDraft(kept); setNotice(null); });
    }
    setDraft((cur) => setIn(cur, path, value));
  };

  const problems = parseProblems(check.errors);
  const byPath: Record<string, string[]> = {};
  for (const p of problems) (byPath[p.path] ??= []).push(p.msg);

  /** Switch to the section, then put the cursor on the field (or the nearest card) the problem is about. */
  const goTo = (path: string) => {
    setProblemsOpen(false);
    const w = widgetFor(path);
    if (w && !/^layout\b/.test(path)) setWidget(w);
    setTab(tabFor(path));
    const cardOf = [[/^controls\.screen/, 'screen'], [/^display\.pills/, 'pills'], [/^display\.wallpaper/, 'style'], [/^rules\b/, 'rules'], [/^cameras\b/, 'cameras'], [/^adb\b/, 'usb-adv'], [/^wifi\b/, 'wifi-adv']] as [RegExp, string][];
    const hit = cardOf.find(([re]) => re.test(path));
    const where2 = hit && placeOf(hit[1]);
    if (where2) setSub((cur) => ({ ...cur, [where2.tab]: where2.sub }));
    window.setTimeout(() => {
      let p = path;
      let el: HTMLElement | null = null;
      while (p && !el) {
        el = document.querySelector<HTMLElement>(`[data-path="${CSS.escape(p)}"]`) ?? document.querySelector<HTMLElement>(`[data-item="${CSS.escape(p)}"]`);
        const shorter = p.replace(/(\.[^.[\]]+|\[\d+\])$/, '');
        if (shorter === p) break;
        p = shorter;
      }
      el ??= document.querySelector<HTMLElement>('main section');
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }, 160);
  };
  /** Open the section, then bring the card into view and flash it so the eye lands on it. */
  const goToCard = (t: string, card?: string) => {
    const tabId = OLD_TAB[t] ?? t;
    const place = card ? placeOf(card) : null;
    if (place) { setSub((cur) => ({ ...cur, [place.tab]: place.sub })); setTab(place.tab); }
    else if (tabId === 'widgets' && card && metaFor(card)) { setWidget(card); setTab('widgets'); return; }
    else setTab(t);
    if (!card) return;
    window.setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>('main section[data-card]')].find((c) => c.dataset.card === card);
      if (!el) return;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      el.focus({ preventScroll: true });
      el.classList.add('flash');
      window.setTimeout(() => el.classList.remove('flash'), 1600);
    }, 140);
  };
  const tabErrors = (id: string) => problems.filter((p) => tabFor(p.path) === id).length;

  const openReview = useCallback(async () => {
    if (!dirty) return;
    setBusy('Checking…');
    const r = await api<Check>('POST', '/api/settings/validate', { config: draft });
    setBusy('');
    if (r.status !== 200) return notify('Could not check the settings.');
    setCheck(r.data);
    if (r.data.errors.length) { setProblemsOpen(true); return; }
    if (!r.data.changes.length) return notify('Nothing has changed.');
    setAck(false);
    setPending({ kind: 'save', changes: r.data.changes, dangerous: r.data.dangerous });
  }, [dirty, draft, notify]);

  // Ctrl+S opens the review instead of the browser's "save page"
  const reviewRef = useRef(openReview);
  reviewRef.current = openReview;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (!document.querySelector('[role="dialog"]')) void reviewRef.current(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const discard = () => {
    const kept = draft;
    setDraft(saved);
    notify('Changes undone.', () => { setDraft(kept); setNotice(null); });
  };

  const openRestore = async (name: string) => {
    const r = await api<Cfg>('POST', '/api/settings/restore', { name, dryRun: true });
    if (r.status === 400) return notify('That version has problems and cannot be restored.');
    if (r.status !== 200) return notify('Could not read that version.');
    if (r.data.unchanged) return notify('That version is the same as the current settings.');
    setAck(false);
    setPending({ kind: 'restore', name, changes: r.data.changes, dangerous: r.data.dangerous });
  };

  const waitForAgent = async () => {
    setBusy('Applying…');
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 750));
      try {
        if (await load()) { setBusy(''); return notify('Saved and applied.'); }
      } catch { /* still restarting */ }
    }
    setBusy('');
    notify('Phone Deck did not come back within 30 seconds. Use “Restart Phone Deck” in the Start menu.');
  };

  const apply = async (restart: boolean) => {
    if (!pending) return;
    setBusy('Saving…');
    const body = pending.kind === 'save' ? { config: draft, confirmDangerous: ack, restart } : { name: pending.name, confirmDangerous: ack, restart };
    const r = await api<Cfg>('POST', pending.kind === 'save' ? '/api/settings/save' : '/api/settings/restore', body);
    setBusy('');
    if (r.status === 200) {
      setPending(null);
      if (r.data.restarting) return void waitForAgent();
      await load();
      return notify(restart && !meta.supervised ? 'Saved. Restart Phone Deck to apply it.' : 'Saved. It applies the next time Phone Deck restarts.');
    }
    if (r.status === 409) return notify('Tick the box to confirm the highlighted changes.');
    if (r.status === 400) { setPending(null); return notify(`Not saved: ${(r.data.errors ?? ['invalid']).join('; ')}`); }
    notify('Could not save.');
  };

  if (auth === 'checking') return <div className="center" role="status">Opening…</div>;
  if (auth === 'signedout') {
    return (
      <div className="center card">
        <h1>Open Settings from this PC</h1>
        <p className="help">For your safety, Settings only opens from this PC. Use <b>Phone Deck Settings</b> in the Start menu.</p>
      </div>
    );
  }

  const body = { d: draft, set };
  const status = busy || notice?.msg || (problems.length ? `${problems.length} thing${problems.length > 1 ? 's' : ''} to fix before saving` : dirty ? 'You have changes that are not saved yet' : 'Everything is saved');
  const current = THEMES.find((t) => t.id === theme) ?? THEMES[0]!;

  return (
    <ErrCtx.Provider value={byPath}>
      <div className="app">
        <header className="top">
          <div className="brand">
            <h1>Phone Deck</h1>
            <span className="agentline" role="status"><Dot tone="good" />Running on this PC</span>
          </div>
          <div className="tools">
            <SearchBox onPick={(h) => goToCard(h.tab, h.card)} />
            <button className="btn" onClick={() => goToCard('look', 'style')} aria-label={`Style: ${current.name}`}><span className="swatches" aria-hidden="true">{current.swatches.map((c) => <i key={c} style={{ background: c }} />)}</span>Style</button>
            <button className="btn quiet" onClick={() => setAsking({ title: 'Sign out?', body: dirty ? 'Your unsaved changes will be lost.' : 'To come back, open Phone Deck Settings from the Start menu again.', label: 'Sign out', run: async () => { sessionStorage.removeItem(TOKEN_KEY); setAuth('signedout'); } })}>Sign out</button>
          </div>
        </header>
        {loadErrors.length > 0 && (
          <section className="card warn-card">
            <h2>Some settings could not be read</h2>
            <p className="help">The rest are in use. Saving here writes a clean file and keeps the old one as an earlier version.</p>
            {loadErrors.map((e, i) => <div className="warnline" key={i}>{e}</div>)}
          </section>
        )}
        <div className="layout">
          <nav className="nav" aria-label="Settings sections">
            {TABS.map((t) => (
              <span key={t.id} style={{ display: 'contents' }}>
                {t.group && <div className="group">{t.group}</div>}
                <button aria-current={tab === t.id ? 'page' : undefined} onClick={() => setTab(t.id)}>
                  {t.label}{tabErrors(t.id) > 0 && <span className="badge" aria-label={`${tabErrors(t.id)} to fix`}>{tabErrors(t.id)}</span>}
                </button>
              </span>
            ))}
            <p className="nav-note">Night dimming and keeping the screen on are set on each phone, under the gear.</p>
          </nav>
          <main ref={mainRef}>
            <h1 className="page-title">{TABS.find((t) => t.id === tab)?.label}</h1>
            {tab === 'home' && <AskReports />}
            {tab === 'home' && setup && <SetupFlow {...body} theme={theme} setTheme={setTheme} onSave={() => void openReview()} onDone={() => setSetup(false)} />}
            {tab === 'home' && !setup && <Home onSetup={() => setSetup(true)} d={draft} set={set} theme={theme} go={goToCard} addShortcut={() => { setWidget('shortcuts'); setTab('widgets'); setPickFor('new'); }} />}
            {tab === 'layout' && (
              <LayoutEditor
                d={draft} set={set} onSettings={(id) => { setWidget(id); setTab('widgets'); }} onView={(page, wide) => setView({ page, wide })} select={layoutSel}
                preview={<div className="pv-block"><PhonePreview d={draft} page={view.page} wide={view.wide} theme={theme} /><SampleNote d={draft} page={view.page} open={(id) => { setWidget(id); setTab('widgets'); }} /></div>}
              />
            )}
            {tab === 'widgets' && <WidgetsPage {...body} theme={theme} sel={widget} setSel={setWidget} notify={notify} pickFor={pickFor} setPickFor={setPickFor} showInLayout={(id) => { setLayoutSel(id); setTab('layout'); }} />}
            {tab === 'phone' && (
              <Subs tab="phone" active={sub.phone ?? ''} onPick={(id) => setSub((c) => ({ ...c, phone: id }))}>
                <Connect d={draft} set={set} notify={notify} ask={setAsking} />
                <Advanced d={draft} set={set} notify={notify} only={['usb-adv', 'wifi-adv']} />
                <SecondScreen {...body} />
                <SoundCard {...body} />
                <MicCard {...body} />
                <PhoneCamCard {...body} />
                <CameraCard />
              </Subs>
            )}
            {tab === 'look' && (
              <Subs tab="look" active={sub.look ?? ''} onPick={(id) => setSub((c) => ({ ...c, look: id }))}>
                <Card wide id="style" title="Style" help="How this page and the phone look on this device. Each device keeps its own choice.">
                  <StylePicker value={theme} onChange={setTheme} />
                </Card>
                <Card wide id="wallpaper" title="Wallpaper" help="The picture behind the widgets on the phone.">
                  <WallpaperPicker value={(draft.display as { wallpaper?: string } | undefined)?.wallpaper ?? 'drift'} onChange={(v) => set('display.wallpaper', v === 'drift' ? undefined : v)} />
                </Card>
                <PillsCard {...body} />
              </Subs>
            )}
            {tab === 'automation' && (
              <Subs tab="automation" active={sub.automation ?? ''} onPick={(id) => setSub((c) => ({ ...c, automation: id }))}>
                <Advanced d={draft} set={set} notify={notify} only={['rules', 'webhooks', 'cameras']} />
              </Subs>
            )}
            {tab === 'system' && (
              <Subs tab="system" active={sub.system ?? ''} onPick={(id) => setSub((c) => ({ ...c, system: id }))}>
                <History d={draft} meta={meta} onRestore={(n) => void openRestore(n)} />
                <About d={draft} set={set} />
                <FeedbackPage />
              </Subs>
            )}
          </main>
        </div>
      </div>

      <div className="bar" data-dirty={dirty || undefined}>
        <div className={problems.length && !busy && !notice ? 'msg bad' : 'msg'} role="status" aria-live="polite">{status}</div>
        <div className="btns">
          {notice?.undo && <button className="btn" onClick={notice.undo}>Undo</button>}
          {!busy && problems.length > 0 && <button className="btn" onClick={() => setProblemsOpen(true)}>Show what to fix</button>}
          {dirty && <button className="btn quiet" onClick={discard}>Undo changes</button>}
          <button className="btn primary" disabled={!dirty || !!busy} onClick={() => void openReview()}>Review and save</button>
        </div>
      </div>

      {problemsOpen && (
        <Dialog title={`${problems.length} thing${problems.length > 1 ? 's' : ''} to fix before saving`} className="modal" onClose={() => setProblemsOpen(false)}>
          <p className="help">Each one takes you to the setting it is about.</p>
          <div>
            {problems.map((p, i) => (
              <div className="problem" key={i}>
                <div><div className="where">{where(p.path)}</div><div className="what">{p.msg}</div></div>
                <button className="btn" onClick={() => goTo(p.path)}>Go to it</button>
              </div>
            ))}
          </div>
          <div className="foot"><button className="btn" onClick={() => setProblemsOpen(false)}>Close</button></div>
        </Dialog>
      )}

      {pending && (
        <Dialog title={pending.kind === 'restore' ? 'Restore this version?' : 'Check your changes'} className="modal" dismissOnBackdrop={false} onClose={() => setPending(null)}>
          <p className="help">This is exactly what will change.{pending.dangerous && ' Changes marked “Check this” let the phone do more on this PC.'}</p>
          {pending.changes.map((c, i) => (
            <div key={i} className={c.danger ? 'chg danger' : 'chg'}>
              <span className="area">{c.area}</span>
              <span>{c.text}</span>
              {c.danger && <span className="tag bad">Check this</span>}
            </div>
          ))}
          {check.warnings.length > 0 && pending.kind === 'save' && check.warnings.map((w, i) => <div className="warnline" key={i}>Note: {w}</div>)}
          {pending.dangerous && (
            <label className="check confirm">
              <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span className="txt"><b>I want these changes.</b><small>They let the phone open a program or do something on this PC.</small></span>
            </label>
          )}
          <div className="foot">
            <button className="btn quiet" onClick={() => setPending(null)}>Cancel</button>
            {meta.supervised && <button className="btn" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(false)}>Save for later</button>}
            <button className="btn primary" disabled={(pending.dangerous && !ack) || !!busy} onClick={() => void apply(meta.supervised)}>{meta.supervised ? 'Save and apply' : 'Save'}</button>
          </div>
          <p className="consequence">
            {meta.supervised
              ? 'Applying restarts Phone Deck for about a second; the phone reconnects by itself.'
              : 'Phone Deck was started by hand, so restart it yourself to apply the changes.'}
          </p>
        </Dialog>
      )}

      {styleOpen && (
        <Dialog title="Style" className="modal" onClose={() => setStyleOpen(false)}>
          <p className="help">How this page and the phone look on this device. Each device keeps its own choice.</p>
          <StylePicker value={theme} onChange={setTheme} />
          <div className="foot"><button className="btn primary" onClick={() => setStyleOpen(false)}>Done</button></div>
        </Dialog>
      )}

      {asking && (
        <Dialog title={asking.title} className="modal" onClose={() => setAsking(null)}>
          <p className="help">{asking.body}</p>
          <div className="foot">
            <button className="btn quiet" onClick={() => setAsking(null)}>Cancel</button>
            <button className="btn danger" onClick={() => { const a = asking; setAsking(null); void a.run(); }}>{asking.label}</button>
          </div>
        </Dialog>
      )}
    </ErrCtx.Provider>
  );
}
