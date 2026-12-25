import { metaFor, type Item, type OptionValue, type PageId, pageTitle, resolveFull, type Span, spanLabel, spanOf, unpin, type WidgetMeta, WIDGETS, withSpan } from '../catalog';
import { api } from './api';
import { Advanced, Cameras } from './Automation';
import { Feeds } from './Feeds';
import { Dot, Field, Group, Sw, Lines, Select, Text, Toggle } from './Fields';
import { type Cfg, type SectionProps, tidy } from './settingsModel';
import { Shortcuts } from './Shortcuts';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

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

// ----------------------------------------------------------------------------------------------- the live preview of the phone
/** What the phone is allowed to do, in the shape the phone reads it, from the settings being edited. */
function controlsFrom(d: Cfg) {
  const c: Cfg = d.controls ?? {};
  const all = ['shutdown', 'restart', 'sleep', 'lock'];
  return { media: !!c.media, kill: !!c.kill?.enabled, audio: !!c.audio, nowPlaying: !!c.nowPlaying, audioDevices: !!c.audioDevices, cameraAccess: !!c.cameraAccess, docker: !!c.docker?.enabled, steam: !!c.steam, gameKeys: !!c.gameKeys, fps: !!c.fps, screen: !!c.screen, power: c.power?.enabled ? (c.power.actions?.length ? c.power.actions : all) : undefined };
}

/** The real phone panel, in a frame, at the phone's own size: it shows the unsaved settings and nothing in it can be pressed. */
export function PhonePreview({ d, page, wide, theme, layout, maxW }: { d: Cfg; page: PageId; wide: boolean; theme: string; layout?: Cfg; maxW?: number }) {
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
export function SampleNote({ d, page, open }: { d: Cfg; page: PageId; open: (id: string) => void }) {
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
        <TilePreview d={d} theme={theme} item={{ ...unpin(withSpan(item, meta, sp)), hidden: undefined } as Item} />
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

export function WidgetsPage(p: SectionProps & { theme: string; sel: string; setSel: (id: string) => void; notify: (m: string) => void; pickFor: number | 'new' | null; setPickFor: (v: number | 'new' | null) => void; showInLayout: (id: string) => void }) {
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
