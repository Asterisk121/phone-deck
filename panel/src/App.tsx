import { loadFavs, toggleFav } from './gameextras';
import { appCanDraw, appCanDrawGame, appHome, SIZE_PAGES } from './nativehome';
import { GameDot, GamePage, GAME_PAGE, recordSession, type GamesDraft, sessionSamples } from './gamepage';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { slideIn, stillOf } from './motion';
import { Dialog } from './a11y';
import { exchangePairCode, getWake, PREVIEW, saveDisplay } from './api';
import { withSamples } from './preview';
import { applyTheme } from './theme';
import { certMode, clearKey, saveLayout, dockerAction, powerAction, type PowerAction, clearNotices, dismissNotice, getKey, getShortcuts, getState, killProcess, media, run, setKey, type MediaAction, type Shortcut, type State } from './api';
import { PageActive } from './active';
import { Dashboard, type Ctx } from './dashboard';
import { PillRow } from './pills';
import { DevicesPage, hasDevices, ScreenPage } from './devices';
import { HoldButton } from './HoldButton';
import { IconCheck, IconClose, IconCloud, IconDevices, IconGauge, IconHome, IconMonitor, IconSliders, IconTimer, IconWarning } from './icons';
import { PageOverview } from './pack';

/** true inside the Phone Deck Android app (its WebView adds PhoneDeckApp to the user agent) */
const inApp = /\bPhoneDeckApp\//.test(navigator.userAgent);
import { IDLE_CHOICES, inNightWindow, NIGHT_MAX, NIGHT_MIN, useSettings, validZone, CITY_ZONES, zoneCity, type Settings } from './settings';
import { Breathing, Notes, Pomodoro, Stopwatch, Timer } from './tools';
import { useAbout, type About } from './about';
import { usePcSound } from './sound';
import { useFullscreen, useFullscreenGate, useWakeLock } from './wakelock';
import { canVibrate, confirmed, setHaptics, tick } from './haptics';
import { evenRows, FitRows, HomePage, InfoPage, SystemPage, useFit } from './widgets';
import { StylePicker, useTheme } from './theme';
import './themes.css';
import './panel.css';
import './responsive.css';
import './sound.css';
import './ambient.css';
import './refine.css';
import './art-motion.css';
import './pack.css';
import './compact.css';
import './nowplaying.css';
import './polish.css';

import { isArranged, metaFor, pageTitle, place, resolveFull, spanOf, type Item, type Layout, type PageId } from './catalog';
const PAGES: { id: PageId; label: string; icon: ReactNode }[] = [
  { id: 'home', label: 'Home', icon: <IconHome /> },
  { id: 'system', label: 'System', icon: <IconGauge /> },
  { id: 'info', label: 'Info', icon: <IconCloud /> },
  { id: 'tools', label: 'Tools', icon: <IconTimer /> },
  { id: 'devices', label: 'Devices', icon: <IconDevices /> },
];

/** Dims the whole screen at night (black overlay, dim clock). A tap wakes it for 30 s and is swallowed, so it can never press a button underneath. */
function Night({ s, wakeUntil, onWake }: { s: Settings; wakeUntil: number; onWake: () => void }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 5000);
    return () => window.clearInterval(id);
  }, []);
  const inWindow = inNightWindow(now, s.nightStart, s.nightEnd);
  useEffect(() => {
    if (inWindow) document.documentElement.dataset.nightHours = '';
    else delete document.documentElement.dataset.nightHours;
  }, [inWindow]);
  const active = s.nightOn && inWindow && now.getTime() > wakeUntil;
  if (!active) return null;
  const shade = Math.round(s.nightLevel * 255);
  return (
    <div className="night" onPointerUp={() => window.setTimeout(onWake, 350)} style={{ color: `rgb(${shade},${shade},${shade})` }} role="img" aria-label="Screen dimmed. Tap to wake.">
      <div className="t">{now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !s.clock24 })}</div>
    </div>
  );
}

/** Ends a program from the Top lists. Each button needs a 1.5 s hold, and the agent asks for it separately. */
function KillSheet({ name, onClose }: { name: string; onClose: () => void }) {
  const [msg, setMsg] = useState('');
  const act = async (mode: 'close' | 'force', hold: () => Promise<boolean>) => {
    setMsg('Working…');
    const r = await killProcess(name, mode, hold);
    setMsg(r === 'done' ? `Sent to ${name}.` : r === 'cancelled' ? 'Cancelled.' : r);
  };
  return (
    <Dialog title={`End “${name}”?`} onClose={onClose} className="sheet">
      <p className="help">Close asks the program to quit; it may ask to save, and only works for programs with a window. Force quit ends it at once and can lose unsaved work. Press and hold to confirm.</p>
      <div className="shortcuts">
        <HoldButton s={{ id: 'close', label: 'Close', danger: 'confirm' }} onRun={(_s, hold) => act('close', hold)} />
        <HoldButton s={{ id: 'force', label: 'Force quit', danger: 'confirm' }} onRun={(_s, hold) => act('force', hold)} />
      </div>
      <p role="status" aria-live="polite" className="help" style={{ marginTop: 12, minHeight: 22 }}>{msg}</p>
      <div className="foot"><button className="btn" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

/** Start, stop or restart a listed container. Each button needs the 1.5 s hold, and the agent asks for it separately. */
function ContainerSheet({ name, running, onClose }: { name: string; running: boolean | undefined; onClose: () => void }) {
  const [msg, setMsg] = useState('');
  const act = async (action: 'start' | 'stop' | 'restart', hold: () => Promise<boolean>) => {
    setMsg('Working…');
    const r = await dockerAction(name, action, hold);
    setMsg(r === 'done' ? `Sent: ${action} ${name}.` : r === 'cancelled' ? 'Cancelled.' : r);
  };
  return (
    <Dialog title={`Container “${name}”`} onClose={onClose} className="sheet">
      <p className="help">Stopping or restarting a container interrupts whatever it is serving. Press and hold to confirm.</p>
      <div className="shortcuts">
        {!running && <HoldButton s={{ id: 'start', label: 'Start', danger: 'confirm' }} onRun={(_s, hold) => act('start', hold)} />}
        {running && <HoldButton s={{ id: 'stop', label: 'Stop', danger: 'confirm' }} onRun={(_s, hold) => act('stop', hold)} />}
        {running && <HoldButton s={{ id: 'restart', label: 'Restart', danger: 'confirm' }} onRun={(_s, hold) => act('restart', hold)} />}
      </div>
      <p role="status" aria-live="polite" className="help" style={{ marginTop: 12, minHeight: 22 }}>{msg}</p>
      <div className="foot"><button className="btn" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

function Switch({ label, help, checked, onChange }: { label: string; help?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="switch-row">
      <span>{label}{help && <small style={{ display: 'block', color: 'var(--muted)' }}>{help}</small>}</span>
      <input type="checkbox" role="switch" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function SettingsSheet({ s, set, wake, fs, onUnpair, onArrange, onClose, pages = [], games = false, sound, about }: {
  pages?: string[]; games?: boolean; sound?: [boolean, (on: boolean) => void, number, (v: number) => void]; about: About;
  s: Settings; set: (p: Partial<Settings>) => void; wake: ReturnType<typeof useWakeLock>; fs: ReturnType<typeof useFullscreen>; onUnpair?: () => void; onArrange?: () => void; onClose: () => void;
}) {
  const zones = useMemo(() => { try { return Intl.supportedValuesOf('timeZone'); } catch { return [] as string[]; } }, []);
  const label = zoneCity;
  const [theme, setTheme] = useTheme();
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  useEffect(() => {
    if (!confirmUnpair) return;
    const id = window.setTimeout(() => setConfirmUnpair(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmUnpair]);
  return (
    <Dialog title="Settings" onClose={onClose} className="sheet settings-sheet">
      <p className="help">Kept on this phone only.</p>
      <section className="set-style">
        <h3>Style</h3>
        <StylePicker value={theme} onChange={setTheme} />
      </section>
      {onArrange && (
        <section className="set-style">
          <h3>Widgets</h3>
          <p className="help">Move, resize, hide or add the tiles on each page. You can also press and hold on a page.</p>
          <button className="btn" onClick={onArrange}>Arrange widgets</button>
        </section>
      )}
      <div className="set-cols">
        <section>
          <h3>Screen</h3>
          {wake.supported && <Switch label="Keep the screen on" help={wake.active ? 'On' : wake.wanted ? 'Waiting for the browser to allow it' : 'Off: the screen may sleep'} checked={wake.wanted} onChange={() => wake.toggle()} />}
          {fs.supported && <Switch label="Full screen" checked={fs.on} onChange={() => void fs.toggle()} />}
          {canVibrate && <Switch label="Vibrate on touch" help="A short tick on each press, and a double pulse when a held action goes through." checked={s.haptics} onChange={(v) => set({ haptics: v })} />}
          {inApp && <Switch label="Dim in a dark room" help="Uses the phone's light sensor: the screen dims when the lights go off and comes back when they're on." checked={s.darkDim} onChange={(v) => set({ darkDim: v })} />}
          <Switch label="Burn-in shift" help="Moves the panel a pixel or two every 2 minutes." checked={s.burnShift} onChange={(v) => set({ burnShift: v })} />
          {appHome && <Switch label="Smoother pages" help="The app draws the pages itself." checked={s.nativeHome} onChange={(v) => set({ nativeHome: v })} />}
          {appHome && <Switch label="Widget size pages" help="Extra pages showing each widget at every size." checked={s.sizePages} onChange={(v) => set({ sizePages: v })} />}
          <label className="field-row"><span>Return to first page</span>
            <select value={s.idleHome} onChange={(e) => set({ idleHome: Number(e.target.value) })}>
              {IDLE_CHOICES.map((m) => <option key={m} value={m}>{m ? `After ${m} min idle` : 'Never'}</option>)}
            </select>
          </label>
          <h3>Night</h3>
          <Switch label="Dim the screen at night" help="Only a dim clock stays. Tap to wake it for 30 seconds." checked={s.nightOn} onChange={(v) => set({ nightOn: v })} />
          {s.nightOn && (
            <>
              <div className="timepair">
                <label className="field-row"><span>From</span><input type="time" value={s.nightStart} onChange={(e) => e.target.value && set({ nightStart: e.target.value })} /></label>
                <label className="field-row"><span>Until</span><input type="time" value={s.nightEnd} onChange={(e) => e.target.value && set({ nightEnd: e.target.value })} /></label>
              </div>
              <label className="field-row"><span>Clock brightness</span><input type="range" min={NIGHT_MIN} max={NIGHT_MAX} step={0.01} value={s.nightLevel} onChange={(e) => set({ nightLevel: Number(e.target.value) })} /></label>
            </>
          )}
        </section>
        <section>
          <h3>Clock</h3>
          <Switch label="24-hour clock" checked={s.clock24} onChange={(v) => set({ clock24: v })} />
          <div className="seg" role="group" aria-label="Clock face">
            {(['digital', 'analog', 'words'] as const).map((f) => (
              <button key={f} type="button" aria-pressed={s.clockFace === f} onClick={() => set({ clockFace: f })}>{f === 'digital' ? 'Digital' : f === 'analog' ? 'Analog' : 'Words'}</button>
            ))}
          </div>
          <div>
            <div className="label" style={{ margin: '8px 0 4px' }}>World clocks{s.worldClocks.length >= 6 ? ' (6 is the most)' : ''}</div>
            <div className="chips">
              {s.worldClocks.map((z) => (
                <span className="chip-x" key={z}>{label(z)}<button aria-label={`Remove ${label(z)}`} onClick={() => set({ worldClocks: s.worldClocks.filter((x) => x !== z) })}><IconClose /></button></span>
              ))}
            </div>
            {s.worldClocks.length < 6 && (
              <select
                aria-label="Add a city to the world clock"
                value=""
                onChange={(e) => { const z = e.target.value; if (validZone(z) && !s.worldClocks.includes(z)) set({ worldClocks: [...s.worldClocks, z] }); }}
              >
                <option value="">Add a city…</option>
                {[...CITY_ZONES, ...zones].map((z) => <option key={z} value={z}>{z.replace(/^(.*)@(.*)$/, '$2 ($1)').replace(/_/g, ' ')}</option>)}
              </select>
            )}
          </div>
          {games && (
            <>
              <h3>Games</h3>
              {pages.length > 1 && (
                <label className="field-row"><span>During a game</span>
                  <select value={s.gamePage} onChange={(e) => set({ gamePage: e.target.value })}>
                    <option value="game">Show the game page</option>
                    <option value="">Stay here</option>
                    {pages.filter((p) => p !== 'game').map((p, i) => <option key={p} value={p}>{`Show page ${i + 1}`}</option>)}
                  </select>
                </label>
              )}
              <label className="field-row"><span>Break reminder</span>
                <select value={s.breakEvery} onChange={(e) => set({ breakEvery: Number(e.target.value) })}>
                  {[0, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m ? `After ${m >= 120 ? `${m / 60} h` : `${m} min`}` : 'Off'}</option>)}
                </select>
              </label>
            </>
          )}
        </section>
        <section>
          {sound && (
            <>
              <h3>Sound</h3>
              <Switch label="Play this PC’s sound" help="Comes out of this phone. The PC keeps playing too" checked={sound[0]} onChange={sound[1]} />
              {sound[0] && <label className="field-row"><span>Volume</span><input type="range" min={0} max={1} step={0.01} value={sound[2]} onChange={(e) => sound[3](Number(e.target.value))} /></label>}
            </>
          )}
          <h3>This phone</h3>
          <p className="about-line">{about.pc ? `Phone Deck ${about.pc} on the PC` : 'Phone Deck'}</p>
          {about.action && <button className="btn" disabled={about.busy} onClick={about.press}>{about.action === 'update' ? 'Update' : 'Check for updates'}</button>}
          {about.said && <p className="about-line" role="status">{about.said}</p>}
          {onUnpair && (
            <>
              <button
                className={confirmUnpair ? 'btn danger' : 'btn'}
                onClick={() => (confirmUnpair ? onUnpair() : setConfirmUnpair(true))}
              >
                {confirmUnpair ? 'Tap again to unpair' : 'Unpair this phone'}
              </button>
            </>
          )}
        </section>
      </div>
      <div className="foot"><button className="btn primary" onClick={onClose}>Done</button></div>
    </Dialog>
  );
}

/** Arranging widgets on the phone is switched off for now (the owner's choice): pages are set up in Settings on the PC. */
const PHONE_ARRANGE: boolean = false;

/** The app's own grid knows few default sizes, so every widget goes to it with its columns and rows spelled out. */
const sized = (items: Item[] | undefined, cameras: State['cameras']) => items?.map((it) => {
  const m = metaFor(it.w, cameras ?? []);
  return m ? { ...it, ...spanOf(it, m) } : it;
});

export function App() {
  const fit = useFit();
  // A few seconds after the panel opens it is "settled": styles that paint things on arrival (brushed titles,
  // pulled lines, rising bars) do it once, not again on every page swipe, where it cost the phone ~4 s of half frame rate.
  useEffect(() => {
    const id = window.setTimeout(() => { document.documentElement.dataset.settled = ''; }, 6000);
    return () => window.clearTimeout(id);
  }, []);
  const [paired, setPaired] = useState(certMode() || !!getKey()); // Wi-Fi: the certificate is the pairing
  // Plugged in over USB, the PC opens this page with a one-time pairing code: an unpaired phone pairs itself with it.
  // The code is removed from the address at once. A phone whose key this PC still accepts ignores it; one that was paired
  // with another PC (or with this one before it was set up again) takes the new key.
  useEffect(() => {
    const m = /pair=([A-Za-z0-9_-]{16,80})/.exec(location.hash);
    if (!m || PREVIEW) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (certMode()) return;
    // a fresh start once paired: the paired panel sets up more than the pairing screen does
    const take = () => void exchangePairCode(m[1]!).then((k) => { if (k) { setKey(k); location.replace(location.pathname + location.search); } });
    if (!getKey()) return take();
    void getState().catch((e: Error) => { if (e.message === 'unauthorized') take(); });
  }, []);
  const [state, setState] = useState<State | null>(null);
  const [lastOk, setLastOk] = useState<number | null>(null);
  const [fails, setFails] = useState(0);
  const [authLost, setAuthLost] = useState(false);
  const [shortcuts, setShortcuts] = useState<Shortcut[]>([]);
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const [input, setInput] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [theme, setTheme] = useTheme();
  // a newer app draws the settings itself; an older one, a browser and the PC's preview use the sheet below
  const [appSheet, setAppSheet] = useState(() => !!appHome?.settings && !PREVIEW);
  const sentSheet = useRef('{"open":false}');
  const [killTarget, setKillTarget] = useState<string | null>(null);
  const [boxTarget, setBoxTarget] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Layout | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);
  const [wakeUntil, setWakeUntil] = useState(0);
  const [settings, setSettings] = useSettings();
  // the live preview on the Settings page: the unsaved layout, page and display choices arrive as messages
  const [pv, setPv] = useState<{ layout?: Layout | null; page?: PageId; display?: State['display']; controls?: State['controls']; theme?: string; games?: GamesDraft } | null>(null);
  useEffect(() => {
    if (!PREVIEW) return;
    document.documentElement.dataset.preview = '';
    if (new URLSearchParams(location.search).has('solo')) document.documentElement.dataset.solo = '';
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.type !== 'pb-preview') return;
      if (typeof e.data.theme === 'string') applyTheme(e.data.theme);
      setPv(e.data);
    };
    window.addEventListener('message', on);
    window.parent.postMessage({ type: 'pb-preview-ready' }, location.origin);
    return () => window.removeEventListener('message', on);
  }, []);
  // clock style and world clocks are shared by every phone and kept on the PC; this phone's own copy is the fallback
  const shared = (PREVIEW ? pv?.display : undefined) ?? state?.display;
  // the wallpaper behind the Frosted Glass style, chosen on the PC for every phone
  const wallpaper = (shared as { wallpaper?: string } | undefined)?.wallpaper;
  useEffect(() => { if (wallpaper) document.documentElement.dataset.wallpaper = wallpaper; else delete document.documentElement.dataset.wallpaper; }, [wallpaper]);
  const view = {
    ...settings,
    ...(shared?.clock24 !== undefined ? { clock24: shared.clock24 } : {}),
    ...(shared?.clockFace ? { clockFace: shared.clockFace } : {}),
    ...(shared?.worldClocks ? { worldClocks: shared.worldClocks } : {}),
  };
  const changeSettings = (patch: Partial<typeof settings>) => {
    setSettings(patch);
    const d: Record<string, unknown> = {};
    for (const k of ['clock24', 'clockFace', 'worldClocks'] as const) if (k in patch) d[k] = patch[k];
    if (Object.keys(d).length) void saveDisplay(d);
  };
  // the first time this phone meets a PC with no shared display choices, its own become the shared ones
  const sharedSent = useRef(false);
  useEffect(() => {
    if (PREVIEW || !state || state.display || sharedSent.current) return;
    sharedSent.current = true;
    if (settings.clockFace !== 'digital' || !settings.clock24 || settings.worldClocks.length) void saveDisplay({ clock24: settings.clock24, clockFace: settings.clockFace, worldClocks: settings.worldClocks });
  }, [state, settings]);
  const wake = useWakeLock();
  const [hearing, setHearing, hearVolume, setHearVolume] = usePcSound((why) => notify(why, true));
  const about = useAbout(showSettings);
  const hasSound = !!state?.controls?.sound;
  // In the Phone Deck app: keep this PC's wake address on the phone, so the app can wake the PC while it's off.
  // The app reads it from this page's own storage; the page can't call into the app.
  useEffect(() => {
    if (!inApp || PREVIEW || !state) return;
    // checked again every 2 minutes, so turning waking on or off in Settings reaches the phone without a reload
    const check = () => void getWake().then((t) => { if (t?.length) localStorage.setItem('phonebox.wake', JSON.stringify(t)); else localStorage.removeItem('phonebox.wake'); });
    check();
    const t = window.setInterval(check, 120_000);
    return () => window.clearInterval(t);
  }, [!!state]);
  // a light tick on every press of a button on the panel (held actions add their own pulse)
  useEffect(() => {
    setHaptics(settings.haptics);
    const on = (e: PointerEvent) => { if ((e.target as Element | null)?.closest?.('button, [role="button"], [role="switch"], input[type="checkbox"], label.switch-row, a.btn')) tick(); };
    window.addEventListener('pointerdown', on, { passive: true });
    return () => window.removeEventListener('pointerdown', on);
  }, [settings.haptics]);
  const fs = useFullscreen();
  const fsGate = useFullscreenGate();
  const toastTimer = useRef<number | undefined>(undefined);
  const lastToast = useRef<{ text: string; bad: boolean } | null>(null); // what a leaving toast still says
  if (toast) lastToast.current = toast;
  const said = toast ?? lastToast.current;
  const [overview, setOverview] = useState(false);
  const [, setFavTick] = useState(0); // redraws, so a new favourite reaches the app's game list
  const idleGo = useRef<() => void>(() => {});
  const gameGo = useRef<(playing: boolean) => void>(() => {});
  const beforeGame = useRef<string | null>(null);

  // The real screen height for the layout. Chrome on the phone can keep a stale, taller 100dvh after a reload into full
  // screen, which pushed the bottom row off the screen. The on-screen keyboard must not squash the page, so typing is skipped.
  useEffect(() => {
    const root = document.documentElement;
    const timers: number[] = [];
    const set = () => {
      if (document.activeElement?.matches('input, textarea')) return;
      root.style.setProperty('--app-h', `${window.innerHeight}px`);
    };
    const changed = () => { set(); timers.push(window.setTimeout(set, 250), window.setTimeout(set, 800)); };
    changed();
    window.addEventListener('resize', changed);
    window.addEventListener('orientationchange', changed);
    document.addEventListener('fullscreenchange', changed);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('resize', changed);
      window.removeEventListener('orientationchange', changed);
      document.removeEventListener('fullscreenchange', changed);
    };
  }, []);

  const notify = (text: string, bad = false) => {
    setToast({ text, bad });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    if (!paired) return;
    let alive = true;
    const tick = async () => {
      try {
        const s = await getState();
        if (!alive) return;
        setState(s); setLastOk(Date.now()); setFails(0); setAuthLost(false);
      } catch (e) {
        if (!alive) return;
        if ((e as Error).message === 'unauthorized') {
          setAuthLost(true);
        }
        setFails((n) => n + 1);
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2000);
    return () => { alive = false; window.clearInterval(id); };
  }, [paired]);

  // (re)load the shortcut list whenever the PC is reachable and we have none yet
  useEffect(() => {
    if (!paired || fails > 0 || shortcuts.length > 0) return;
    let stop = false;
    let timer: number | undefined;
    // The PC reads each program's icon in the background after it starts; ask again a few times until they are in.
    const load = (tries: number) => getShortcuts().then((r) => {
      if (stop) return;
      setShortcuts(r.shortcuts);
      if (r.iconsPending && tries > 0) timer = window.setTimeout(() => load(tries - 1), 4000);
    }).catch(() => {});
    void load(5);
    return () => { stop = true; window.clearTimeout(timer); };
  }, [paired, fails, shortcuts.length]);

  // any touch wakes the night screen for 30 s
  useEffect(() => {
    // a touch on the dim screen itself wakes it when it ends (see Night); anywhere else this keeps it awake
    const onDown = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest?.('.night')) setWakeUntil(Date.now() + 30_000); };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, []);

  // burn-in shift: a slow walk around a 5 x 5 pixel square, one step every 2 minutes
  useEffect(() => {
    const root = document.documentElement;
    if (!settings.burnShift) { delete root.dataset.burn; root.style.removeProperty('--burn-x'); root.style.removeProperty('--burn-y'); return; }
    const walk = [[0, 0], [1, 0], [2, 1], [1, 2], [0, 2], [-1, 1], [-2, 0], [-1, -1], [0, -2], [1, -1]] as const;
    let i = 0;
    root.dataset.burn = '';
    const id = window.setInterval(() => {
      i = (i + 1) % walk.length;
      root.style.setProperty('--burn-x', `${walk[i]![0]}px`);
      root.style.setProperty('--burn-y', `${walk[i]![1]}px`);
    }, 120_000);
    return () => window.clearInterval(id);
  }, [settings.burnShift]);

  // go back to the first page after a while without a touch
  useEffect(() => {
    if (!settings.idleHome) return;
    let last = Date.now();
    const touched = () => { last = Date.now(); };
    window.addEventListener('pointerdown', touched);
    window.addEventListener('keydown', touched);
    const id = window.setInterval(() => {
      if (Date.now() - last < settings.idleHome * 60_000) return;
      last = Date.now();
      idleGo.current();
    }, 5000);
    return () => { window.removeEventListener('pointerdown', touched); window.removeEventListener('keydown', touched); window.clearInterval(id); };
  }, [settings.idleHome]);

  // the Phone Deck app reads this mark and swaps the stale panel for its clock screen with Wake the PC
  useEffect(() => {
    if (fails >= 3 && !authLost) document.documentElement.dataset.pcAway = '1';
    else delete document.documentElement.dataset.pcAway;
    appHome?.away?.(fails >= 3 && !authLost); // the app's clock screen comes at once, before this page changes
  }, [fails >= 3, authLost]);
  const playing = !!state?.game;
  useEffect(() => { const a = recordSession(state); if (a && !PREVIEW) { confirmed(); notify(a, true); } }, [state]);
  useEffect(() => { if (!PREVIEW) gameGo.current(playing); }, [playing]);
  // a newer app draws the pairing screen itself, over the web one below (which stays for browsers and older apps)
  useEffect(() => {
    if (paired || PREVIEW || !appHome?.pairing || !appHome.settings) return;
    appHome.settings(JSON.stringify({ open: true, sheet: 'pair', theme: document.documentElement.dataset.theme }));
    const on = (e: Event) => {
      const what = String((e as CustomEvent).detail);
      if (!what.startsWith('key:')) return;
      setKey(what.slice(4));
      appHome!.settings!('{"open":false}');
      location.replace(location.pathname + location.search);
    };
    window.addEventListener('phonedeck', on);
    return () => window.removeEventListener('phonedeck', on);
  }, [paired]);
  if (!paired) {
    return (
      <main className="pair">
        <div className="pair-lead">
          <h1>Pair this phone</h1>
          <p>On the PC, open <b>Phone Deck Settings</b>, then <b>Settings › With a USB cable</b>.</p>
        </div>
        {/* no hooks here: this screen returns early, so the open/closed state lives in <details> */}
        <div className="pair-act">
          {inApp && <a className="btn primary pair-scan" href="phonedeck://scan">Scan pairing code</a>}
          <details className="pair-key" open={!inApp}>
            <summary>{inApp ? 'Paste a key instead' : 'Paste the key from Pair a phone by hand'}</summary>
            <div className="pair-row">
              <input id="key" type="text" aria-label="Device key" value={input} onChange={(e) => setInput(e.target.value.trim())} autoComplete="off" autoCapitalize="off" spellCheck={false} placeholder="Device key" />
              <button className="btn primary" disabled={!input} onClick={() => { setKey(input); location.replace(location.pathname + location.search); }}>Pair</button>
            </div>
          </details>
        </div>
      </main>
    );
  }

  // ---- connection: never show old numbers as if they were live
  const onDismissNotice = (id: string) => { setState((s) => (s ? { ...s, notifications: s.notifications?.filter((n) => n.id !== id) } : s)); void dismissNotice(id); };
  const onClearNotices = () => { setState((s) => (s ? { ...s, notifications: [] } : s)); void clearNotices(); };
  const stale = fails >= 3;
  const lastSeen = lastOk ? new Date(lastOk).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !view.clock24 }) : null;
  const banner = authLost
    ? { warn: true, text: 'This phone is no longer paired with the PC.', action: !certMode() ? { label: 'Pair again', run: () => { clearKey(); location.replace(location.pathname + location.search); } } : null }
    : stale
      ? { warn: true, text: lastSeen ? `PC unreachable · last seen ${lastSeen}` : 'PC unreachable', action: null }
      : !state ? { warn: false, text: 'Connecting to your PC…', action: null } : null;

  // Arranged phones swipe through the owner's own pages; an untouched one has the five built-in pages (Devices only when the PC has something for it)
  // in the preview, the layout being edited on the Settings page (null: the built-in arrangement) and sample data where none is set up
  const liveLayout = PREVIEW && pv ? (pv.layout ?? undefined) : state?.layout;
  // the Settings preview shows the unsaved choices: its controls, and the shared display (clock, game page parts)
  const shown = PREVIEW && state ? { ...withSamples(state, pv?.controls), ...(pv?.display ? { display: pv.display } : {}) } : state;
  const owned = (draft ?? liveLayout) ? resolveFull(draft ?? liveLayout, state?.cameras) : null;
  const basePages: { id: PageId }[] = owned ? owned.order.map((id) => ({ id })) : PAGES.filter((p) => p.id !== 'devices' || hasDevices(state));
  // then the game page (Steam games on in Settings) and, last of all, the second-monitor page
  const sizePages = appHome && !PREVIEW && (!certMode() || !!appHome.wifi) && settings.nativeHome && settings.sizePages ? SIZE_PAGES.map((id) => ({ id })) : [];
  const pages: { id: PageId }[] = [...basePages, ...sizePages, ...(state?.controls?.steam ? [{ id: GAME_PAGE }] : []), ...(state?.controls?.screen ? [{ id: 'screen' as PageId }] : [])];
  // the Settings preview can ask for the game page as it looks while playing ('game') or with nothing playing ('game:idle')
  const previewAs: 'playing' | 'idle' | undefined = PREVIEW && pv?.page?.startsWith('game') ? (pv.page === 'game:idle' ? 'idle' : 'playing') : undefined;
  const want = PREVIEW && pv?.page ? (previewAs ? GAME_PAGE : pv.page) : settings.page;
  const page: PageId = pages.some((p) => p.id === want) ? want : (pages[0]?.id ?? 'home');
  // a picture of the page as it was when a change was asked for: the next page's widgets slide in over it
  const leaving = useRef<ReturnType<typeof stillOf>>(null);
  const go = (p: PageId) => { if (p !== page) leaving.current = stillOf(slideRef.current); setSettings({ page: p }); };
  const turned = useRef(false); // the page was changed for the owner, not by them
  // game mode: jump to the chosen page while a Steam game runs, and back to where the phone was when it closes
  gameGo.current = (playing: boolean) => {
    if (playing) {
      if (!settings.gamePage || settings.gamePage === page || !pages.some((p) => p.id === settings.gamePage)) return;
      beforeGame.current = page;
      turned.current = true;
      go(settings.gamePage as PageId);
    } else if (beforeGame.current) {
      const back = beforeGame.current;
      beforeGame.current = null;
      if (page === settings.gamePage && pages.some((p) => p.id === back)) { turned.current = true; go(back as PageId); }
    }
    window.scrollTo({ top: 0 });
  };
  idleGo.current = () => {
    const typing = document.activeElement?.matches('input, textarea, select');
    if (editing || typing || showSettings || overview || document.querySelector('.overlay')) return; // never pull the page away from something in progress
    const first = pages[0]?.id;
    if (first && first !== page) { go(first); window.scrollTo({ top: 0 }); }
  };
  const slideRef = useRef<HTMLDivElement>(null);
  // (its settings and page overview are opaque, so the page under it stays and nothing swaps when settings close)
  // the app's own page may cover this one only when it would show the same thing; older apps draw Home alone
  // a phone with no saved layout shows the built-in arrangement, which the app can draw too
  const layout = owned?.pages[page] ?? (appHome?.layoutPages ? resolveFull(undefined, state?.cameras).pages[page] : undefined);
  const laid = appHome?.layoutPages ? (appHome.rest ? !!layout : !!layout?.length) : !!owned && page === 'home' && pages[0]?.id === 'home';
  const nativeFits = !!appHome && !PREVIEW && (!certMode() || !!appHome.wifi) && settings.nativeHome
    && !editing && !(showSettings && !appSheet) && !(overview && !(appSheet && appHome?.overview)) && !killTarget && !boxTarget && !banner && !fsGate.open
    && (!!appHome.extras || (!(shared as { pills?: string[] } | undefined)?.pills?.length && !state?.notifications?.length))
    // an app from before free placement would close up the gaps, so such a page stays a web page there
    && ((laid && (!!appHome.freePlace || !isArranged(layout ?? [], state?.cameras ?? [])) && appCanDraw(layout ?? owned?.pages[page] ?? [], view.clockFace, state?.controls))
      || (page === GAME_PAGE && appCanDrawGame(state))
      || (page === 'screen' && !!appHome.screen)
      || page.startsWith('size:'));
  const sent = useRef({ json: '', page });
  useEffect(() => {
    if (!appHome) return;
    const dark = !!document.querySelector('.night');
    const show = nativeFits && !document.querySelector('.overlay') && (!dark || !!appHome.night);
    const came = sent.current.page !== page;
    const order = pages.map((p) => p.id);
    const dir = order.indexOf(page) < order.indexOf(sent.current.page) ? -1 : 1;
    sent.current.page = page;
    const msg = { show, speaker: hearing, soundVolume: hearVolume, theme: document.documentElement.dataset.theme ?? 'graphite', gameDot: pages.some((p) => p.id === GAME_PAGE), screenDot: pages.some((p) => p.id === 'screen'), page: page === GAME_PAGE ? 'game' : page === 'screen' || page.startsWith('size:') || (laid && appHome.layoutPages) ? page : 'home', items: laid && appHome.layoutPages ? sized(layout, state?.cameras) : undefined, at: pages.findIndex((p) => p.id === page), breakEvery: settings.breakEvery, samples: sessionSamples(state?.game?.id), pages: pages.length, haptics: settings.haptics, burn: settings.burnShift, favs: loadFavs(), zones: settings.worldClocks, kept: Object.fromEntries(['notes', 'checklist', 'counter'].map((k) => [k, localStorage.getItem(`phonebox.${k}`) ?? ''])), toast: toast?.text ?? '', bad: !!toast?.bad, night: dark ? settings.nightLevel : 0 };
    const json = JSON.stringify(msg);
    if (json === sent.current.json) return;
    sent.current.json = json;
    try {
      appHome.view(JSON.stringify({ ...msg, slide: show && came ? dir : 0 }));
      if (show) document.documentElement.dataset.covered = ''; else delete document.documentElement.dataset.covered;
    } catch { delete document.documentElement.dataset.covered; } // an app that doesn't match this panel: stay a web page
  });
  useEffect(() => {
    if (!appSheet) return;
    const over = overview && !!appHome!.overview;
    const json = JSON.stringify(over ? {
      open: true, sheet: 'pages', theme, page,
      pages: pages.map(({ id }) => ({
        id,
        title: id === GAME_PAGE ? 'Game' : id === 'screen' ? 'Screen' : id.startsWith('size:') ? metaFor(id.slice(5), state?.cameras ?? [])?.title ?? id.slice(5)
          : owned ? pageTitle(owned, id) : PAGES.find((x) => x.id === id)?.label ?? id,
        // [columns, rows, column, row]; an app from before free placement reads only the first two
        tiles: [...place(owned?.pages[id] ?? [], state?.cameras ?? []).values()].map((s) => [s.cols, s.rows, s.x, s.y]),
      })),
    } : showSettings ? {
      open: true, theme, s: view, games: !!state?.controls?.steam, pages: pages.map((p) => p.id),
      wake: wake.supported, awake: wake.wanted, unpair: !certMode(), sound: hasSound ? hearing : null, soundVolume: hearVolume, mic: !!state?.controls?.mic, phoneCamera: !!state?.controls?.phoneCamera,
      about: { pc: about.pc, said: about.said, action: about.action, busy: about.busy },
    // connecting, and a key the PC no longer accepts; an unreachable PC has the app's own clock screen
    } : appHome!.banners && (!certMode() || !!appHome!.wifi) && settings.nativeHome && banner && (authLost || (!stale && !state)) ? {
      open: true, sheet: 'notice', theme: document.documentElement.dataset.theme ?? 'graphite', text: banner.text, again: authLost && !certMode(), scan: authLost && certMode(),
    } : { open: false });
    if (json === sentSheet.current) return;
    sentSheet.current = json;
    try { appHome!.settings!(json); } catch { setAppSheet(false); }
  });
  // a fresh load: the pairing screen returns early, so it cannot take over this page's state
  const unpair = () => { clearKey(); if (appSheet) appHome?.settings?.('{"open":false}'); location.replace(location.pathname + location.search); };
  const fromApp = useRef<(what: string) => void>(() => {});
  fromApp.current = (what) => {
    const to = pages[pages.findIndex((p) => p.id === page) + (what === 'next' ? 1 : -1)];
    if ((what === 'next' || what === 'prev') && to) go(to.id);
    else if (what.startsWith('fav:')) { toggleFav(Number(what.slice(4))); setFavTick((n) => n + 1); }
    else if (what === 'settings') setShowSettings(true);
    else if (what === 'settings-closed') setShowSettings(false);
    else if (what === 'overview-closed') setOverview(false);
    else if (what.startsWith('page:')) { go(what.slice(5) as PageId); setOverview(false); }
    else if (what.startsWith('set:')) { setWakeUntil(Date.now() + 30_000); changeSettings(JSON.parse(what.slice(4))); }
    else if (what.startsWith('theme:')) setTheme(what.slice(6));
    else if (what === 'wake') void wake.toggle();
    else if (what === 'sound') setHearing(!hearing);
    else if (what.startsWith('vol:')) { const v = Number(what.slice(4)); if (Number.isFinite(v)) setHearVolume(v); }
    else if (what === 'about') about.press();
    else if (what === 'unpair' && !certMode()) unpair();
    else if (what === 'overview') setOverview(true);
    else if (what === 'home' && pages[0]) go(pages[0].id);
    else if (what === 'edit' && state) startEdit();
    else if (what === 'touch') setWakeUntil(Date.now() + 30_000);
  };
  useEffect(() => {
    const on = (e: Event) => fromApp.current(String((e as CustomEvent).detail));
    window.addEventListener('phonedeck', on);
    return () => window.removeEventListener('phonedeck', on);
  }, []);
  // every page change, however it happened, builds the new page in (not the first one shown)
  const lastPage = useRef(page);
  useLayoutEffect(() => {
    turned.current = false;
    if (lastPage.current === page) return;
    const ids = pages.map((p) => p.id);
    const dir = ids.indexOf(page) < ids.indexOf(lastPage.current) ? -1 : 1;
    lastPage.current = page;
    const el = slideRef.current;
    if (!el || nativeFits) { leaving.current = null; return; } // the app slides its own page in
    slideIn(el, leaving.current, dir);
    leaving.current = null;
  }, [page]);
  const drag = useRef<{ x: number; y: number; on: boolean } | null>(null);
  const nextPage = (dx: number): PageId | null => {
    const ids = pages.map((p) => p.id);
    const i = ids.indexOf(page) + (dx < 0 ? 1 : -1);
    return i >= 0 && i < ids.length ? ids[i]! : null;
  };
  /** The page stays put under the finger; on release the next one's widgets slide in over it. */
  const settle = (dx: number) => {
    const next = Math.abs(dx) > 70 ? nextPage(dx) : null;
    if (!next) return;
    go(next);
    window.scrollTo({ top: 0 });
  };

  const onRun = async (sc: Shortcut, hold: () => Promise<boolean>) => {
    const r = await run(sc.id, hold);
    if (r === 'cancelled') return;
    notify(r === 'done' ? `${sc.label}: done` : `${sc.label}: ${r}`, r !== 'done');
  };
  const [powerPending, setPowerPending] = useState<{ what: string; until: number } | null>(null);
  const onPower = async (a: PowerAction, hold: () => Promise<boolean>) => {
    const r = await powerAction(a, hold);
    if (r.status === 'cancelled') return;
    if (r.status !== 'done') { notify(`Power: ${r.status}`, true); return; }
    if (a === 'cancel') { setPowerPending(null); notify('Cancelled. The PC will stay on.'); return; }
    if (r.grace) { setPowerPending({ what: a === 'shutdown' ? 'Shutting down' : 'Restarting', until: Date.now() + r.grace * 1000 }); notify(a === 'shutdown' ? `Shutting down in ${r.grace} seconds. Press Cancel to stop it.` : `Restarting in ${r.grace} seconds. Press Cancel to stop it.`); return; }
    notify(a === 'sleep' ? 'Going to sleep.' : 'Locked.');
  };
  const onMedia = async (a: MediaAction) => {
    const r = await media(a);
    if (r !== 'ok') notify(`Media: ${r}`, true);
    return r;
  };

  const startEdit = () => { if (!PHONE_ARRANGE) return; { const r = resolveFull(draft ?? state?.layout, state?.cameras); setDraft({ v: 2, pages: r.pages, order: r.order, ...(Object.keys(r.names).length ? { names: r.names } : {}) }); } setEditing(true); setShowSettings(false); };
  const changeLayout = (next: Layout) => {
    setDraft(next);
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => { if (!(await saveLayout(next))) notify('Could not save the layout to the PC', true); }, 500);
  };
  const doneEditing = async () => {
    window.clearTimeout(saveTimer.current);
    setEditing(false);
    if (draft && !(await saveLayout(draft))) notify('Could not save the layout to the PC', true);
    // the PC's copy arrives with the next refresh; keep showing ours until then
    window.setTimeout(() => setDraft(null), 6000);
  };
  const ctx: Ctx = {
    state: shown, updatedAt: lastOk, clock24: view.clock24, clocks: view.worldClocks, face: view.clockFace, shortcuts, fit,
    onRun, onMedia, onPower, powerPending, onEnd: setKillTarget, onContainer: setBoxTarget, onDismissNotice, onClearNotices, onToast: notify, openCamera: () => {},
    speaker: hasSound ? { on: hearing, toggle: () => setHearing(!hearing), volume: hearVolume, setVolume: setHearVolume } : undefined,
  };
  // arranging: a local draft is shown at once and saved to the PC a moment after the last change
  const arranged = !!(draft ?? liveLayout);
  // the pill row sits above every page, except the second monitor (it has the whole screen) and while arranging
  const shortcutLook = (shared as { shortcutLook?: string } | undefined)?.shortcutLook;
  useEffect(() => {
    if (shortcutLook) document.documentElement.dataset.sclook = shortcutLook;
    else delete document.documentElement.dataset.sclook;
  }, [shortcutLook]);
  // the app reads this for its disconnected screen
  useEffect(() => { document.documentElement.dataset.clock24 = view.clock24 ? '1' : '0'; }, [view.clock24]);
  const pills = (!editing && page !== 'screen' && (shared as { pills?: string[] } | undefined)?.pills) || [];

  return (
    <div className="shell" data-pills={pills.length ? '' : undefined}>
      {pills.length > 0 && <PillRow ids={pills} ctx={ctx} />}
      <main
        className="page"
        data-stale={stale || authLost}
        onTouchStart={(e) => {
          const t = e.touches[0]!;
          drag.current = editing || (e.target as HTMLElement).closest('textarea, input, select, .cam, .screen-page[data-touch]') ? null : { x: t.clientX, y: t.clientY, on: false };
        }}
        onTouchMove={(e) => {
          const a = drag.current;
          if (!a) return;
          if ((e.target as HTMLElement).closest('.ptt-key[data-hold]')) { drag.current = null; return; } // talking: the finger may wander
          const t = e.touches[0]!;
          const dx = t.clientX - a.x, dy = t.clientY - a.y;
          if (!a.on && Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.5) a.on = true;
        }}
        onTouchEnd={(e) => {
          const a = drag.current;
          drag.current = null;
          if (a?.on) settle(e.changedTouches[0]!.clientX - a.x);
        }}
        onTouchCancel={() => { drag.current = null; }}
      >
        <div className="slide" ref={slideRef}>
        {banner && (
          <div className={banner.warn ? 'banner' : 'banner info'} role="status">
            {banner.warn && <IconWarning />}
            <span style={{ flex: 1 }}>{banner.text}</span>
            {banner.action && <button className="btn" onClick={banner.action.run}>{banner.action.label}</button>}
          </div>
        )}
        {arranged && editing && <Dashboard page={page} layout={draft ?? state?.layout} ctx={ctx} editing onChange={changeLayout} onDone={() => void doneEditing()} onLongPress={startEdit} />}
        {arranged && !editing && page === GAME_PAGE && <GamePage state={shown} onToast={notify} breakEvery={view.breakEvery} previewAs={previewAs} draft={PREVIEW ? pv?.games ?? {} : undefined} ctx={ctx} />}
        {arranged && !editing && basePages.map((p) => (
          // every page stays built so a swipe only reveals it; the hidden ones are skipped by the renderer and cannot be reached
          <PageActive.Provider key={p.id} value={p.id === page}>
            <div className="pg" data-off={p.id === page ? undefined : ''} inert={p.id === page ? undefined : true} aria-hidden={p.id === page ? undefined : true}>
              <Dashboard page={p.id} active={p.id === page} layout={liveLayout} ctx={ctx} onLongPress={startEdit} />
            </div>
          </PageActive.Provider>
        ))}
        {page === 'screen' && !(nativeFits && appHome?.screen) && <ScreenPage touch={!!state?.controls?.screenInput} onLeave={() => { if (pages[0]) go(pages[0].id); }} />}
        {!arranged && page === GAME_PAGE && <GamePage state={shown} onToast={notify} breakEvery={view.breakEvery} previewAs={previewAs} draft={PREVIEW ? pv?.games ?? {} : undefined} ctx={ctx} />}
        {!arranged && page === 'home' && <HomePage state={shown} updatedAt={lastOk} face={view.clockFace} onDismissNotice={onDismissNotice} clock24={view.clock24} clocks={view.worldClocks} shortcuts={shortcuts} onRun={onRun} onMedia={onMedia} />}
        {!arranged && page === 'system' && <SystemPage state={shown} onEnd={setKillTarget} onContainer={setBoxTarget} />}
        {!arranged && page === 'info' && <InfoPage state={shown} clock24={view.clock24} clocks={view.worldClocks} onDismissNotice={onDismissNotice} onClearNotices={onClearNotices} />}
        {!arranged && page === 'devices' && <DevicesPage state={shown} onToast={notify} onPower={onPower} powerPending={powerPending} />}
        {!arranged && page === 'tools' && (fit ? (
          <FitRows layout={[[<Pomodoro key="p" />, <Timer key="t" />], [<Stopwatch key="s" />, <Breathing key="b" />, <Notes key="n" />]]} />
        ) : (
          <div className="bento">
            <Pomodoro />
            <Timer />
            <Stopwatch />
            <Breathing />
            <Notes />
          </div>
        ))}
        </div>
      </main>

      <button className="pager" aria-label="Show all pages" aria-haspopup="dialog" onClick={() => setOverview(true)}>{pages.map((p, i) => (p.id === GAME_PAGE ? <span key={p.id} className="pg-icon pg-game" data-on={p.id === page}><GameDot state={state} /></span> : p.id === 'screen' ? <span key={p.id} className="pg-icon" data-on={p.id === page}><IconMonitor size={15} /></span> : i === 0 ? <span key={p.id} className="pg-icon pg-home" data-on={p.id === page}><IconHome size={15} /></span> : <i key={p.id} data-on={p.id === page} />))}</button>
      <button className="gear" aria-label="Settings" aria-haspopup="dialog" onClick={() => setShowSettings(true)}><IconSliders /></button>

      {fsGate.open && !PREVIEW && <button className="fs-gate" onClick={() => void fsGate.enter()}><span>Touch the screen for full screen</span></button>}

      <div className={said?.bad ? 'toast bad' : 'toast'} role={said?.bad ? 'alert' : 'status'} aria-live="polite" hidden={!toast}>
        {said && (said.bad ? <IconWarning /> : <IconCheck />)}
        <span>{said?.text}</span>
      </div>

      {showSettings && !appSheet && (
        <SettingsSheet
          s={view} set={changeSettings} wake={wake} fs={fs} pages={pages.map((p) => p.id)} games={!!state?.controls?.steam}
          onArrange={PHONE_ARRANGE && state ? startEdit : undefined}
          onUnpair={!certMode() ? unpair : undefined}
          sound={hasSound ? [hearing, setHearing, hearVolume, setHearVolume] : undefined} about={about}
          onClose={() => setShowSettings(false)}
        />
      )}
      {overview && !(appSheet && appHome?.overview) && (
        <PageOverview
          order={pages.map((p) => p.id)} page={page} cameras={state?.cameras ?? []}
          title={(p) => (owned ? pageTitle(owned, p) : PAGES.find((x) => x.id === p)?.label ?? p)}
          items={(p) => owned?.pages[p] ?? resolveFull(undefined, state?.cameras).pages[p] ?? []}
          onPick={(p) => { go(p); window.scrollTo({ top: 0 }); setOverview(false); }}
          onClose={() => setOverview(false)}
        />
      )}
      {boxTarget && <ContainerSheet name={boxTarget} running={state?.containers?.find((c) => c.name === boxTarget)?.running} onClose={() => setBoxTarget(null)} />}
      {killTarget && <KillSheet name={killTarget} onClose={() => setKillTarget(null)} />}
      {!PREVIEW && <Night s={settings} wakeUntil={wakeUntil} onWake={() => setWakeUntil(Date.now() + 30_000)} />}
    </div>
  );
}
