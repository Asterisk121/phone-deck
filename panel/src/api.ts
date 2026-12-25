// Served by the agent in production (same origin); the Vite dev server talks to it cross-origin.
export const BASE = import.meta.env.DEV ? 'http://127.0.0.1:8765' : '';
const KEY = 'phonebox.deviceKey';

/** The Settings page shows this panel in a frame as a live preview: it reads with the Settings sign-in and never acts. */
export const PREVIEW = typeof location !== 'undefined' && new URLSearchParams(location.search).has('preview');
export const getKey = () => (PREVIEW ? sessionStorage.getItem('phonebox.settingsToken') : localStorage.getItem(KEY));
export const setKey = (k: string) => localStorage.setItem(KEY, k);
export const clearKey = () => localStorage.removeItem(KEY);

/**
 * Over Wi-Fi the page is served via HTTPS and the phone's client certificate IS its identity:
 * there is no key to paste, and the agent ignores any key sent over that connection.
 */
export const certMode = () => location.protocol === 'https:';

export interface State {
  /** how clocks look, the same on every phone (set on the PC or from any phone's settings sheet) */
  display?: { shortcutLook?: 'icon' | 'label'; clock24?: boolean; clockFace?: 'digital' | 'analog' | 'words'; worldClocks?: string[]; game?: Partial<Record<'art' | 'perf' | 'highlights' | 'keys' | 'sound' | 'friends' | 'library', boolean>> & { playing?: string[]; idle?: string[] } };
  metrics: { cpuPercent: number; memUsedPercent: number; uptimeSec: number; cores?: number[] };
  disks?: { name: string; usedPercent: number; freeGB: number; totalGB: number }[];
  net?: { rxBps: number; txBps: number } | null;
  top?: { name: string; memMB: number }[];
  topCpu?: { name: string; cpuPercent: number }[];
  gpu?: { name: string; loadPercent: number; tempC: number | null; memUsedMB: number; memTotalMB: number }[];
  battery?: { percent: number; charging: boolean } | null;
  ping?: { name: string; ms: number | null }[];
  containers?: { name: string; running: boolean; status: string }[];
  /** why there is no container list: Docker is not running, or not on this PC */
  dockerDown?: 'stopped' | 'missing';
  // optional internet feeds, fetched by the agent (absent unless configured)
  weather?: { name: string; temp: number; feels: number; humidity: number; wind: number; text: string; icon: string; high: number | null; low: number | null; units: 'metric' | 'imperial'; days?: { date: string; text: string; high: number; low: number; sunrise: string | null; sunset: string | null; uv: number | null }[] };
  air?: { aqi: number; pm25: number | null; level: string };
  currency?: { base: string; date: string; rates: { symbol: string; rate: number }[] };
  crypto?: { vs: string; coins: { id: string; price: number; change24h: number | null }[] };
  news?: { items: { title: string; points: number }[] };
  calendar?: { events: { title: string; start: string; end: string | null; allDay: boolean }[] };
  prayer?: { name: string; tz: string; date: string; method: string; times: { fajr: string; sunrise: string; dhuhr: string; asr: string; maghrib: string; isha: string } };
  wifi?: { percent: number; ssid: string | null };
  /** the Steam game running on the PC, when Steam games are turned on */
  game?: { id: number; name: string; since: number; size?: number; lastPlayed?: number; playtime?: number; input?: boolean; buttons?: { id: string; label: string }[]; alerts?: { temp?: number; fps?: number }; fps?: { status: 'off' | 'blocked' | 'missing' | 'no-permission' | 'waiting' | 'live'; fps?: number; low1?: number; frameMs?: number } };
  /** which actions on the PC the agent has been configured to allow */
  controls?: { media: boolean; kill: boolean; audio?: boolean; nowPlaying?: boolean; audioDevices?: boolean; cameraAccess?: boolean; steam?: boolean; screen?: boolean; screenInput?: boolean; sound?: boolean; mic?: boolean; phoneCamera?: boolean; gameKeys?: boolean; docker?: boolean; power?: string[] };
  /** battery levels of connected Bluetooth devices (headphones, mouse, ...) */
  deviceBatteries?: { name: string; percent: number }[];
  /** live cameras the agent can show; names only */
  cameras?: { id: string; name: string }[];
  /** the last few minutes of CPU, memory and network, one point every stepSec seconds */
  history?: { stepSec: number; cpu: number[]; mem: number[]; rx: number[]; tx: number[] };
  /** messages pushed by webhooks, newest first */
  notifications?: Notice[];
  values: Record<string, string>;
  /** where the widgets sit, when the owner has arranged them (absent: the built-in arrangement) */
  layout?: Layout;
}
import type { Layout } from './catalog';
export type { Layout };
export interface Notice { id: string; at: number; title: string; body: string; level: 'info' | 'warn' | 'crit' }
export interface Shortcut { id: string; label: string; danger: 'safe' | 'confirm'; /** the program's own icon, read on the PC (PNG data URL) */ icon?: string }

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> {
  const cert = certMode();
  const key = getKey();
  if (!cert && !key) throw new Error('not paired');
  if (PREVIEW && (init.method ?? 'GET') !== 'GET') return { status: 409, data: {} as T }; // the preview only looks
  // A key this PC refuses (the preview's session has ended; the phone was paired with another PC, or removed) is not sent
  // again and again: a fast poller (the sound meter asks 5 times a second) would trip the agent's lockout within a second,
  // and then nobody could connect, not even with a fresh pairing code.
  if (refused && refused.key === key && Date.now() - refused.at < (PREVIEW ? 10_000 : 20_000)) throw new Error('unauthorized');
  if (refused) refused = { key, at: Date.now() }; // one careful try every 10 seconds, or at once with a new sign-in
  const res = await fetch(BASE + path, {
    method: init.method ?? 'GET',
    headers: {
      // Header only: credentials never go in the URL. (Not sent at all in certificate mode.)
      ...(!cert && key ? { Authorization: `Bearer ${key}` } : {}),
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
    cache: 'no-store',
    // 'omit' also stops Chrome from presenting the client certificate, which Wi-Fi mode needs.
    // There are no cookies, so same-origin sends nothing extra.
    credentials: cert ? 'same-origin' : 'omit',
  });
  refused = res.status === 401 ? { key, at: Date.now() } : refused && res.ok ? null : refused;
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}
let refused: { key: string | null; at: number } | null = null;

/** Throws when the agent cannot be reached or refuses this phone, so the panel can say so instead of showing old numbers as if live. */
export interface WakeTarget { name: string; mac: string; ip: string; netmask: string }
/** This PC's network card addresses, for the app's Wake the PC button; null when the owner hasn't turned waking on. */
export async function getWake(): Promise<WakeTarget[] | null> {
  const r = await call<{ targets: WakeTarget[] }>('/api/wake');
  return r.status === 200 && Array.isArray(r.data.targets) ? r.data.targets : null;
}

export async function getState(): Promise<State> {
  const r = await call<State>('/api/state');
  if (r.status === 401 || r.status === 403) throw new Error('unauthorized');
  if (r.status !== 200 || !r.data?.metrics) throw new Error('unavailable');
  return r.data;
}
/** Swaps the one-time code the PC put in the address (when it opened this page over USB) for this phone's own key. */
export async function exchangePairCode(code: string): Promise<string | null> {
  // a locked-out PC answers 429 without using the code up, and a cable can drop for a moment: the code is good for five minutes
  for (let i = 0; i < 6; i++) {
    try {
      const r = await fetch(BASE + '/api/pair/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }), cache: 'no-store', credentials: 'omit' });
      if (r.status === 200) return ((await r.json()) as { secret?: string }).secret ?? null;
      if (r.status !== 429) return null;
    } catch { /* not reachable right now */ }
    await new Promise((f) => window.setTimeout(f, 15_000));
  }
  return null;
}
export async function saveDisplay(display: Record<string, unknown>): Promise<boolean> {
  try { return (await call('/api/display', { method: 'POST', body: { display } })).status === 200; } catch { return false; }
}
/** Throws when the PC refuses, so a refusal is never taken for a list. */
export const getShortcuts = async () => {
  const r = await call<{ shortcuts: Shortcut[]; iconsPending?: boolean }>('/api/shortcuts');
  if (r.status !== 200 || !Array.isArray(r.data.shortcuts)) throw new Error('unavailable');
  return r.data;
};

export type MediaAction = 'playpause' | 'next' | 'prev' | 'volup' | 'voldown' | 'mute';

/** Media and volume keys on the PC. Resolves with 'ok' or a short reason. */
export async function media(action: MediaAction, steps = 1): Promise<string> {
  const r = await call<{ error?: string }>('/api/media', { method: 'POST', body: { action, steps } });
  return r.status === 200 ? 'ok' : (r.data.error ?? 'failed');
}

/**
 * Ends a program shown in the Top lists. Same two-step pattern as dangerous shortcuts: the first call
 * returns a short-lived token, and the second (only after the hold completes) uses it.
 * "close" asks the program to quit; "force" ends it immediately.
 */
export async function killProcess(name: string, mode: 'close' | 'force', hold: () => Promise<boolean>): Promise<string> {
  const first = await call<{ confirm?: string; error?: string }>('/api/kill', { method: 'POST', body: { name, mode } });
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return 'cancelled';
    const second = await call<{ error?: string }>('/api/kill', { method: 'POST', body: { name, mode, confirm: first.data.confirm } });
    return second.status === 200 ? 'done' : (second.data.error ?? 'failed');
  }
  return first.data.error ?? 'failed';
}

/** Dangerous shortcuts: first call returns a challenge, the second (after the hold) confirms. */
export async function run(id: string, hold: () => Promise<boolean>): Promise<string> {
  const first = await call<{ needsConfirm?: boolean; confirm?: string; error?: string }>('/api/run', { method: 'POST', body: { id } });
  if (first.status === 200) return 'done';
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return 'cancelled';
    const second = await call<{ error?: string }>('/api/run', { method: 'POST', body: { id, confirm: first.data.confirm } });
    return second.status === 200 ? 'done' : (second.data.error ?? 'failed');
  }
  return first.data.error ?? 'failed';
}

export async function dismissNotice(id: string): Promise<boolean> {
  return (await call('/api/notify/dismiss', { method: 'POST', body: { id } })).status === 200;
}
export async function clearNotices(): Promise<boolean> {
  return (await call('/api/notify/clear', { method: 'POST', body: {} })).status === 200;
}

// ---------------------------------------------------------------- sound, camera switch, containers, cameras
export interface AudioState { volume: number; muted: boolean; micMuted: boolean; panicked?: boolean; sessions: { pid: number; name: string; volume: number; muted: boolean }[] }

export async function getAudio(): Promise<AudioState | null> {
  const r = await call<AudioState>('/api/audio');
  return r.status === 200 ? r.data : null;
}
export async function getLevel(): Promise<[number, number] | null> {
  const r = await call<{ level?: [number, number] }>('/api/audio/level');
  return r.status === 200 && r.data.level ? r.data.level : null;
}
export type AudioChange = { volume: number } | { muted: boolean } | { micMuted: boolean } | { panic: boolean } | { session: { pid: number; volume: number } };
/** Touch on the Screen page: positions are fractions (0..1) of the PC's second display. */
export type ScreenEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; x: number; y: number; b: 'left' | 'right' }
  | { t: 'wheel'; x: number; y: number; dy: number };
export async function sendScreenInput(events: ScreenEvent[]): Promise<number> {
  return (await call('/api/screen/input', { method: 'POST', body: { events } })).status;
}

export async function setAudio(change: AudioChange): Promise<boolean> {
  return (await call('/api/audio', { method: 'POST', body: change })).status === 200;
}

/** What is playing on the PC. `serverNow` is the PC's clock when this was read, so the position does not depend on the phone's clock. */
export interface NowTrack { player: string; playerName: string; status: 'playing' | 'paused' | 'stopped'; title: string; artist: string; album: string; position: number; duration: number; at: number; serverNow: number; canSeek: boolean; canNext: boolean; canPrev: boolean; canToggle: boolean; coverKey: string | null }
export interface NowPlaying { players: { id: string; name: string; status: 'playing' | 'paused' | 'stopped' }[]; selected: string | null; track: NowTrack | null }
export async function getNow(): Promise<NowPlaying | null> {
  const r = await call<NowPlaying>('/api/media/now');
  return r.status === 200 ? r.data : null;
}
/** The cover as a data: address. The agent has checked it is a real picture. */
export async function getCover(key: string): Promise<string | null> {
  const r = await call<{ cover?: { type: string; data: string } | null }>(`/api/media/cover?k=${encodeURIComponent(key)}`).catch(() => null);
  const c = r?.status === 200 ? r.data.cover : null;
  return c && /^image\/(jpeg|png|webp|gif|bmp)$/.test(c.type) && /^[A-Za-z0-9+/=]+$/.test(c.data) ? `data:${c.type};base64,${c.data}` : null;
}
export async function nowControl(body: { action: 'toggle' | 'next' | 'prev' } | { action: 'seek'; position: number } | { player: string | null }): Promise<boolean> {
  return (await call('/api/media/control', { method: 'POST', body }).catch(() => ({ status: 0 }))).status === 200;
}
export interface SteamGame { id: number; name: string; lastPlayed: number; installed: boolean; download?: number; playtime?: number }
export interface SteamState { found: boolean; running: number | null; games: SteamGame[] }
export async function getSteam(all = false): Promise<SteamState | null> {
  const r = await call<SteamState>(all ? '/api/steam?all=1' : '/api/steam');
  return r.status === 200 && Array.isArray(r.data.games) ? r.data : null;
}
/** A game's cover as a data: address, checked to be a plain JPEG. */
export async function getSteamCover(id: number): Promise<string | null> {
  const r = await call<{ cover?: string }>(`/api/steam/cover?id=${id}`).catch(() => null);
  const c = r?.status === 200 ? r.data.cover : null;
  return typeof c === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(c) ? c : null;
}
/** A game's hero picture, logo or icon from Steam's cache, checked to be a plain JPEG or PNG. */
export async function getSteamArt(id: number, kind: 'hero' | 'logo' | 'icon'): Promise<string | null> {
  const r = await call<{ art?: string }>(`/api/steam/art?id=${id}&kind=${kind}`).catch(() => null);
  const a = r?.status === 200 ? r.data.art : null;
  return typeof a === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(a) ? a : null;
}
/** Presses one of the game page's buttons on the PC; `at` is when, by the PC's clock. */
export async function gameKey(action: string): Promise<{ ok: boolean; at: number; error: string }> {
  const r = await call<{ error?: string; at?: number }>('/api/game/key', { method: 'POST', body: { action } }).catch(() => ({ status: 0, data: {} as { error?: string; at?: number } }));
  return { ok: r.status === 200, at: r.data.at ?? 0, error: r.data.error ?? 'the PC did not answer' };
}
/** Has a screenshot been saved since then? With its picture when there is one. */
export async function getShot(since: number): Promise<{ found: boolean; art?: string }> {
  const r = await call<{ found?: boolean; art?: string }>(`/api/game/shot?since=${since}`).catch(() => null);
  const a = r?.status === 200 ? r.data.art : undefined;
  return { found: r?.status === 200 && !!r.data.found, ...(typeof a === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(a) ? { art: a } : {}) };
}
export interface GameHistory { days: { day: string; minutes: number }[]; week: { name: string; minutes: number }[]; recent: { id: number; name: string; start: number; end: number }[] }
export async function getGameHistory(): Promise<GameHistory | null> {
  const r = await call<GameHistory>('/api/games/history').catch(() => null);
  return r?.status === 200 && Array.isArray(r.data.days) ? r.data : null;
}
/** Asks the running game to close ("force" ends it at once). The agent wants a hold first, like the power buttons. */
export async function quitGame(mode: 'close' | 'force', hold: () => Promise<boolean>): Promise<string> {
  const first = await call<{ confirm?: string; error?: string }>('/api/steam/quit', { method: 'POST', body: { mode } });
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return 'cancelled';
    const second = await call<{ error?: string }>('/api/steam/quit', { method: 'POST', body: { mode, confirm: first.data.confirm } });
    return second.status === 200 ? 'done' : (second.data.error ?? 'failed');
  }
  return first.data.error ?? 'failed';
}
export interface SteamWebData { achievements?: { done: number; total: number; recent: { name: string; at: number }[] }; friends: { name: string; status: 'online' | 'away' | 'busy' | 'offline'; game?: string }[]; problem?: string }
/** Achievements and friends online from Steam's Web API; null when no key is set in Settings. */
export async function getSteamWeb(): Promise<SteamWebData | null> {
  const r = await call<SteamWebData>('/api/steam/web').catch(() => null);
  return r?.status === 200 && Array.isArray(r.data.friends) ? r.data : null;
}
export async function launchSteam(id: number): Promise<boolean> {
  return (await call('/api/steam/launch', { method: 'POST', body: { id } }).catch(() => ({ status: 0 }))).status === 200;
}
export interface SoundDevice { id: string; name: string; isDefault: boolean }
export interface SoundDevices { outputs: SoundDevice[]; inputs: SoundDevice[] }
export async function getSoundDevices(): Promise<SoundDevices | null> {
  const r = await call<SoundDevices>('/api/audio/devices');
  return r.status === 200 ? r.data : null;
}
export async function setSoundDevice(id: string): Promise<boolean> {
  return (await call('/api/audio/devices', { method: 'POST', body: { id } }).catch(() => ({ status: 0 }))).status === 200;
}
/** Starts or renews (true) or ends (false) a push-to-talk hold. 'live' means the microphone was already on, so nothing was held. */
export async function setPtt(on: boolean): Promise<'open' | 'live' | 'closed' | 'failed'> {
  const r = await call<{ active?: boolean }>('/api/audio/ptt', { method: 'POST', body: { on } }).catch(() => null);
  if (r?.status !== 200) return 'failed';
  return on ? (r.data.active ? 'open' : 'live') : 'closed';
}

export async function getCameraAccess(): Promise<'allowed' | 'blocked' | null> {
  const r = await call<{ access?: 'allowed' | 'blocked' | null }>('/api/camera-access');
  return r.status === 200 ? (r.data.access ?? null) : null;
}
/** Blocking is one step. Allowing again needs the hold, like the other risky actions. */
export async function setCameraAccess(allowed: boolean, hold: () => Promise<boolean>): Promise<string> {
  const first = await call<{ confirm?: string; error?: string }>('/api/camera-access', { method: 'POST', body: { allowed } });
  if (first.status === 200) return 'done';
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return 'cancelled';
    const second = await call<{ error?: string }>('/api/camera-access', { method: 'POST', body: { allowed, confirm: first.data.confirm } });
    return second.status === 200 ? 'done' : (second.data.error ?? 'failed');
  }
  return first.data.error ?? 'failed';
}

export type PowerAction = 'shutdown' | 'restart' | 'sleep' | 'lock' | 'cancel';

/**
 * Shut down, restart, sleep or lock the PC, or cancel a countdown. Shutdown, restart and sleep use the same two-step pattern as the other risky
 * actions: the first call returns a short-lived token, and the second (only after the hold completes) uses it. A shutdown or restart answers with the
 * number of seconds Windows will wait, so it can still be cancelled.
 */
export async function powerAction(action: PowerAction, hold: () => Promise<boolean>): Promise<{ status: string; grace?: number }> {
  const first = await call<{ confirm?: string; error?: string; graceSeconds?: number }>('/api/power', { method: 'POST', body: { action } });
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return { status: 'cancelled' };
    const second = await call<{ error?: string; graceSeconds?: number }>('/api/power', { method: 'POST', body: { action, confirm: first.data.confirm } });
    return second.status === 200 ? { status: 'done', grace: second.data.graceSeconds } : { status: second.data.error ?? 'failed' };
  }
  if (first.status === 200) return { status: 'done', grace: first.data.graceSeconds };
  return { status: first.data.error ?? 'failed' };
}

export async function dockerAction(name: string, action: 'start' | 'stop' | 'restart', hold: () => Promise<boolean>): Promise<string> {
  const first = await call<{ confirm?: string; error?: string }>('/api/docker', { method: 'POST', body: { name, action } });
  if (first.status === 202 && first.data.confirm) {
    if (!(await hold())) return 'cancelled';
    const second = await call<{ error?: string }>('/api/docker', { method: 'POST', body: { name, action, confirm: first.data.confirm } });
    return second.status === 200 ? 'done' : (second.data.error ?? 'failed');
  }
  return first.data.error ?? 'failed';
}

/** The phone's screen size, for the PC to give its virtual display the same shape. Only from a phone, not the preview. */
const phoneShape = () => {
  if (PREVIEW || !window.matchMedia('(pointer: coarse)').matches || innerWidth <= innerHeight) return '';
  return `?fit=${Math.round(innerWidth * devicePixelRatio)}x${Math.round(innerHeight * devicePixelRatio)}`;
};

/**
 * Opens a camera and calls `onFrame` with a picture URL for every frame until `signal` aborts.
 * The agent sends a multipart stream of JPEGs; they are cut out by their start and end markers.
 * Resolves with why it stopped.
 */
export async function watchCamera(id: string, onFrame: (url: string) => void, signal: AbortSignal, onJpeg?: (jpeg: Blob) => void, onError?: (why: string) => void): Promise<'ended' | 'busy' | 'unavailable' | 'stopped'> {
  const cert = certMode();
  const key = getKey();
  if (!cert && !key) return 'unavailable';
  let res: Response;
  try {
    res = await fetch(id === '@screen' ? `${BASE}/api/screen/stream${phoneShape()}` : `${BASE}/api/camera/${encodeURIComponent(id)}/stream`, {
      headers: !cert && key ? { Authorization: `Bearer ${key}` } : {},
      cache: 'no-store',
      credentials: cert ? 'same-origin' : 'omit',
      signal,
    });
  } catch { return signal.aborted ? 'stopped' : 'unavailable'; }
  if (res.status === 503) return 'busy';
  if (res.status === 502 && onError) onError(String(((await res.json().catch(() => ({}))) as { error?: unknown }).error ?? ''));
  if (res.status !== 200 || !res.body) return 'unavailable';
  const reader = res.body.getReader();
  let buf = new Uint8Array(0);
  let last = '';
  let scanned = 0; // how far the end marker has been searched for, so a big frame arriving in pieces isn't searched again
  const find = (second: number, from: number) => {
    for (let i = buf.indexOf(0xff, from); i >= 0 && i + 1 < buf.length; i = buf.indexOf(0xff, i + 1)) if (buf[i + 1] === second) return i;
    return -1;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return 'ended';
      const merged = new Uint8Array(buf.length + value.length);
      merged.set(buf); merged.set(value, buf.length);
      buf = merged;
      for (;;) {
        const a = find(0xd8, 0);
        if (a < 0) { buf = buf.length > 1 ? buf.slice(buf.length - 1) : buf; scanned = 0; break; }
        if (a > 0) { buf = buf.slice(a); scanned = Math.max(0, scanned - a); }
        const b = find(0xd9, Math.max(2, scanned));
        if (b < 0) { scanned = Math.max(2, buf.length - 1); if (buf.length > 3_000_000) { buf = new Uint8Array(0); scanned = 0; } break; }
        const jpeg = new Blob([buf.subarray(0, b + 2)], { type: 'image/jpeg' });
        buf = buf.slice(b + 2);
        scanned = 0;
        if (onJpeg) { onJpeg(jpeg); continue; }
        const url = URL.createObjectURL(jpeg);
        onFrame(url);
        if (last) URL.revokeObjectURL(last);
        last = url;
      }
    }
  } catch { return signal.aborted ? 'stopped' : 'ended'; }
  finally { if (last) setTimeout(() => URL.revokeObjectURL(last), 1000); }
}

/** The phone may rearrange widgets (and nothing else in the PC settings). */
export async function saveLayout(layout: Layout): Promise<boolean> {
  return (await call("/api/layout", { method: "POST", body: { layout } })).status === 200;
}

/** What the phone's About section shows, and its two buttons. */
export const getAbout = () => call<{ version: string; updates: boolean; install: boolean }>('/api/about');
export const checkAbout = () => call<{ latest?: string; newer?: boolean; error?: string }>('/api/about/check', { method: 'POST', body: {} });
export const installAbout = () => call<{ status?: string; version?: string; error?: string }>('/api/about/install', { method: 'POST', body: {} });
