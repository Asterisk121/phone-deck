import { buttonKeys, gameExtras, hasAntiCheat, type GamesConfig, type PlayHistory } from './games.ts';
import type { Display } from './displays.ts';
import type { DriverState, Installed } from './vdd.ts';
import type { FfmpegInstalled } from './ffmpeg-install.ts';
import type { CableInstalled } from './cable-install.ts';
import { CHANNELS, RATE, type SoundHub } from './sound.ts';
import type { MicHub } from './mic.ts';
import type { PhoneCameraHub } from './camera.ts';
import type { CameraResult, CameraState } from './phonecam.ts';
import { cleanEvents, type InputEvent } from './screen-input.ts';
import type { SteamWeb } from './steamweb.ts';
import type { FpsReader } from './fps.ts';
import type { Steam } from './steam.ts';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer, type Server as HttpsServer } from 'node:https';
import { dirname, extname, join, resolve, sep } from 'node:path';
import type { TLSSocket } from 'node:tls';
import { describeChanges, Problems, validateDisplay, validateLayout, type AppConfig, type ConfigStore, type DisplayConfig, type LayoutConfig } from './config.ts';
import type { PcControls } from './controls.ts';
import type { SettingsSessions } from './sessions.ts';
import { lanAddresses, wakeTargets, type DeviceRecord, type HostSet, type WifiPki } from './wifi.ts';
import { AuditLog } from './audit.ts';
import { bearer, Credentials, FailureLimiter, type Principal, type Role } from './auth.ts';
import { snapshot } from './metrics.ts';
import type { CameraHub } from './cameras.ts';
import { Notifications } from './notifications.ts';
import { RuleEngine, type Rule } from './rules.ts';
import { Shortcuts, type Runner, type ShortcutDef } from './shortcuts.ts';
import type { FetchFn } from './online.ts';
import type { UpdateInfo } from './updates.ts';
import type { UpdateResult } from './selfupdate.ts';
import type { Reports } from './reports.ts';
import { listAllApps, searchPlaces, wifiEnrol, wifiSetup, type AppEntry } from './settings-helpers.ts';

export interface AgentOptions {
  dataDir: string;
  shortcuts: ShortcutDef[];
  rules?: Rule[];
  runner: Runner;
  /** Each shortcut's own icon as a PNG data URL, read on the PC; and whether icons are still being read. */
  shortcutIcons?: { get(id: string): string | undefined; readonly isPending: boolean };
  /** Browser origins allowed to call the API cross-origin (e.g. a dev panel). Default: none. */
  allowedOrigins?: string[];
  /** How many times, and how often, to retry the main port while a previous agent still holds it. */
  listenRetries?: number;
  listenRetryMs?: number;
  port?: number;
  /** Failed logins within a minute before a one-minute lockout (default 8). */
  maxAuthFailures?: number;
  /**
   * Folder with the built panel (index.html + assets). Served to GET/HEAD requests outside /api
   * without authentication: it is public code and contains no secrets. Must not contain the data dir.
   */
  panelDir?: string;
  /** Read-only machine stats for the panel widgets (CPU, memory, disks, network, top programs). */
  stats?: () => object;
  reports?: Reports;
  /** the phone app that came with this copy, when there is one */
  app?: () => { apk: string; code: number; name: string } | null;
  /** Messages pushed by webhooks and shown on the panel. A fresh in-memory store is used when absent. */
  notifications?: Notifications;
  /** Media/volume keys and ending programs. Absent or switched off in config = those endpoints do not exist. */
  controls?: PcControls;
  /** Steam games, when the owner turned them on (controls.steam) */
  steam?: Steam;
  /** what the owner set for games, and the play history */
  games?: { config: GamesConfig; history: PlayHistory };
  /** FPS for the game page, when the owner turned it on (controls.fps) */
  fps?: FpsReader;
  /** achievements and friends from Steam's Web API, when the owner set a key (feeds.steam.key) */
  steamWeb?: SteamWeb;
  /** live video from cameras on the local network (optional) */
  cameras?: CameraHub;
  /** Mirror: this PC's screen as a picture stream, present only while controls.screen is on */
  screen?: CameraHub;
  /** the PC's sound for a phone to play, present only while controls.sound is on */
  sound?: SoundHub;
  /** takes a phone's microphone, present only while controls.mic is on */
  mic?: MicHub;
  /** takes a phone's camera for the virtual webcam, present only while controls.phoneCamera is on */
  camera?: PhoneCameraHub;
  /** whether VB-CABLE is on this PC, for Settings while the microphone is still off */
  cableFound?: () => Promise<boolean>;
  /** false when there is no second display to show; asked before each viewing */
  screenReady?: (fit?: string | null) => Promise<boolean | 'main'>;
  /** whether the program that takes the screen's picture is there */
  ffmpegFound?: () => boolean;
  ffmpegInstall?: () => Promise<FfmpegInstalled>;
  cableInstall?: () => Promise<CableInstalled>;
  openCameraSettings?: () => Promise<boolean>;
  /** the Phone Deck Camera on this PC (Windows only): what it is, put it on, take it off */
  phoneCam?: { state: () => Promise<CameraState>; install: () => Promise<{ result: CameraResult; code: number }>; remove: () => Promise<{ result: CameraResult; code: number }> };
  /** the PC's displays, for choosing in Settings which one the phone shows */
  displays?: () => Promise<Display[]>;
  /** the bundled virtual display driver: whether it is there, and installing it */
  driver?: { state: () => Promise<DriverState>; install: () => Promise<Installed> };
  /** touch on the Screen page, present only while controls.screen and controls.screenInput are both on */
  screenInput?: { send: (events: InputEvent[]) => void };
  /**
   * The settings page's API. Reachable only on the loopback listener and only with the admin key or a
   * settings session, never over Wi-Fi. Absent = the endpoints do not exist.
   */
  settings?: {
    store: ConfigStore;
    sessions: SettingsSessions;
    /** true when a supervisor (the login script) will start the agent again after it exits */
    supervised: boolean;
    /** exits the agent so the supervisor restarts it with the new config */
    restart: () => void;
    /** lets the page set up Wi-Fi mode, enrol phones, and list and revoke them */
    pki?: WifiPki;
    /** for the place search (tests pass a fake) */
    fetchFn?: FetchFn;
    /** lists programs for the shortcut picker (tests pass a fake) */
    apps?: () => Promise<AppEntry[]> | AppEntry[];
    /** the USB tunnel: whether adb was found and which phones are plugged in (null = tunnel turned off) */
    usb?: () => { found: boolean; phones: string[]; problem?: string; waiting?: { serial: string; state: string }[]; sight?: string; app?: string } | null;
    /** fetches adb (winget, or Google's zip) and starts the USB tunnel; absent = no button */
    installAdb?: () => Promise<{ via: 'winget' | 'download' }>;
    /** Windows' own file and folder pickers on this PC, and the look through a folder for games */
    gameTools?: { pick: (kind: 'folder' | 'program') => Promise<string | null>; scan: (folder: string) => { name: string; path: string }[] };
    /** the FPS helper: is it here, may this account read frame timing, get it, allow it */
    fpsSetup?: { status: () => Promise<{ installed: boolean; allowed: boolean }>; install: () => Promise<void>; allow: () => Promise<void> };
    /** the Windows Firewall rule for the Wi-Fi port: read it, or add it (Windows asks for admin rights) */
    firewall?: { state: () => Promise<'allowed' | 'missing' | 'unknown'>; allow: () => Promise<void> };
    /** this build's version, and a check of the release page that runs only when asked */
    updates?: { version: string; configured: boolean; check: () => Promise<UpdateInfo>; install?: () => Promise<UpdateResult> };
  };
  /**
   * Wi-Fi mode: a second, HTTPS listener that accepts ONLY phones presenting a client certificate
   * issued by this agent's private CA and still enrolled. Those phones get the limited `device`
   * role; the admin and webhook keys do not work over Wi-Fi.
   */
  wifi?: {
    pki: WifiPki;
    /** addresses/names the server certificate must cover (and the only Host values accepted) */
    hosts: HostSet;
    port?: number;
    /** interface to listen on (default 0.0.0.0 = all; give one LAN address to restrict it) */
    bind?: string;
  };
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
};

const PANEL_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; " +
  "img-src 'self' data: blob:; font-src 'self'; manifest-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"; // framed only by its own Settings page (the live preview)

const MAX_BODY = 16 * 1024;
const LOOPBACK_HOST = /^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/;
const KEY_RE = /^[A-Za-z0-9._-]{1,64}$/;

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Agent {
  server: Server;
  credentials: Credentials;
  auditPath: string;
  /** present only when Wi-Fi mode is configured */
  wifiServer?: HttpsServer;
  listen(): Promise<number>;
  /** A one-time code (5 minutes, single use) that a phone on the USB tunnel swaps for its own device key. */
  pairCode(name: string): string;
  /** starts the Wi-Fi (mutual TLS) listener; resolves with its port */
  listenWifi(): Promise<number>;
  close(): Promise<void>;
}

export function createAgent(opts: AgentOptions): Agent {
  const credentials = new Credentials(opts.dataDir);
  const auditPath = join(opts.dataDir, 'audit.jsonl');
  const audit = new AuditLog(auditPath);
  const shortcuts = new Shortcuts(opts.shortcuts, opts.runner);
  const rules = new RuleEngine(opts.rules ?? [], shortcuts, (a, d) => audit.record('rules', a, d));
  const limiter = new FailureLimiter(opts.maxAuthFailures ?? 8);
  const values = new Map<string, string>();
  const notices = opts.notifications ?? new Notifications();
  let errorPosts: number[] = [];
  let layoutSaves: number[] = [];
  let inputHits: number[] = [];
  let lastInputAudit = 0;
  let lastLayoutSave = 0; // when a phone last saved the layout, for backing up once per arranging session
  let layoutCache: { at: number; layout: LayoutConfig | undefined; display: DisplayConfig | undefined; wake: boolean } | null = null;
  let lastPhone: { at: number; via: 'usb' | 'wifi' } | null = null;
  // pairing codes handed to a plugged-in phone; only a hash is kept, each works once
  const pairCodes = new Map<string, { name: string; exp: number }>();
  /** a one-time code (5 minutes, single use, stored hashed) that a phone on the USB tunnel swaps for its own key */
  function newPairCode(name: string): string {
    const now = Date.now();
    for (const [k, v] of pairCodes) if (v.exp < now) pairCodes.delete(k);
    const code = randomBytes(18).toString('base64url');
    pairCodes.set(codeHash(code), { name: name.slice(0, 40), exp: now + 5 * 60_000 });
    return code;
  }
  const codeHash = (c: string) => createHash('sha256').update(c).digest('hex');
  let aboutAnswer: { at: number; info: Promise<UpdateInfo> } | null = null;
  // Wi-Fi codes for the Android app: made by the owner in Settings, swapped once over the USB tunnel for a Wi-Fi
  // certificate that the app keeps itself (so nothing has to be installed in Android's settings)
  let picking = false; // one Windows picker at a time
  const wifiCodes = new Map<string, { name: string; exp: number }>();
  function newWifiCode(name: string): string {
    const now = Date.now();
    for (const [k, v] of wifiCodes) if (v.exp < now) wifiCodes.delete(k);
    const code = randomBytes(18).toString('base64url');
    wifiCodes.set(codeHash(code), { name: name.slice(0, 40), exp: now + 5 * 60_000 });
    return code;
  }
  /** The arrangement of widgets (and the shared display choices), read live from config.json so a change shows without a restart. */
  function liveConfig() {
    const now = Date.now();
    if (!layoutCache || now - layoutCache.at > 2000) {
      const c = opts.settings!.store.load().config;
      layoutCache = { at: now, layout: c.layout, display: c.display, wake: c.wifi?.wake === true };
    }
    return layoutCache;
  }
  function currentLayout(): LayoutConfig | undefined {
    return opts.settings ? liveConfig().layout : undefined;
  }
  function currentDisplay(): DisplayConfig | undefined {
    return opts.settings ? liveConfig().display : undefined;
  }
  const auditThrottle = new Map<string, number>(); // keeps a busy slider from flooding the audit log
  const allowedOrigins = new Set(opts.allowedOrigins ?? []);
  const panelRoot = opts.panelDir ? resolve(opts.panelDir) : null;

  /** Serves one file from the panel folder. Allowlisted extensions only; no dotfiles; no escaping the root. */
  async function serveStatic(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<void> {
    if (!panelRoot) throw new HttpError(404, 'not found');
    let rel: string;
    try {
      rel = decodeURIComponent(pathname);
    } catch {
      throw new HttpError(400, 'bad path');
    }
    if (rel.includes('\0') || rel.includes('\\')) throw new HttpError(400, 'bad path');
    if (rel === '/') rel = '/index.html';
    if (rel.split('/').some((seg) => seg.startsWith('.'))) throw new HttpError(404, 'not found');
    const type = MIME[extname(rel).toLowerCase()];
    if (!type) throw new HttpError(404, 'not found');
    let data: Buffer;
    try {
      const full = await realpath(resolve(panelRoot, '.' + rel)); // follows symlinks
      const root = await realpath(panelRoot);
      if (!full.startsWith(root + sep)) throw new HttpError(404, 'not found');
      data = await readFile(full);
    } catch (e) {
      throw e instanceof HttpError ? e : new HttpError(404, 'not found');
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Security-Policy': PANEL_CSP,
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const send = (res: ServerResponse, status: number, body: unknown, origin?: string) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    };
    if (origin && allowedOrigins.has(origin)) {
      headers['Access-Control-Allow-Origin'] = origin;
      headers['Vary'] = 'Origin';
    }
    res.writeHead(status, headers);
    res.end(JSON.stringify(body));
  };

  async function readJson(req: IncomingMessage, limit = MAX_BODY): Promise<Record<string, unknown>> {
    const type = (req.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'application/json') throw new HttpError(415, 'content-type must be application/json');
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > limit) throw new HttpError(413, 'body too large');
      chunks.push(chunk as Buffer);
    }
    try {
      const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error();
      return v as Record<string, unknown>;
    } catch {
      throw new HttpError(400, 'invalid JSON');
    }
  }

  const need = (p: Principal, ...roles: Role[]) => {
    if (!roles.includes(p.role)) throw new HttpError(403, 'forbidden for this credential');
  };

  async function route(req: IncomingMessage, p: Principal, url: URL): Promise<[number, unknown]> {
    const m = req.method ?? 'GET';
    const path = url.pathname;

    if (m === 'GET' && path === '/api/state') {
      need(p, 'admin', 'device');
      const s = opts.stats ? opts.stats() : { metrics: snapshot(), disks: [], net: null, top: [] };
      const layout = currentLayout();
      const display = currentDisplay();
      const game = opts.steam ? await opts.steam.now() : null;
      const fps = opts.fps ? await opts.fps.reading(!!game, !!game && opts.games?.config.per?.[String(game.id)]?.fps === true).catch(() => null) : null;
      const extra = game && opts.games ? gameExtras(opts.games.config, game, { keys: !!opts.controls?.info.gameKeys }) : null;
      return [200, { ...s, ...(game ? { game: { ...game, ...(fps ? { fps } : {}), ...(extra ?? {}) } } : {}), values: Object.fromEntries(values), notifications: notices.list(), ...(opts.cameras?.size ? { cameras: opts.cameras.list() } : {}), ...(layout ? { layout } : {}), ...(display ? { display } : {}) }];
    }
    if (m === 'POST' && path === '/api/errors') {
      // a screen or a phone app saying something broke: noted here, sent only if this PC's owner allows it
      need(p, 'admin', 'device');
      const body = await readJson(req, 16 * 1024);
      const now = Date.now();
      errorPosts = errorPosts.filter((t) => now - t < 60_000);
      if (errorPosts.length >= 10) throw new HttpError(429, 'slow down');
      errorPosts.push(now);
      if (typeof body.message !== 'string') throw new HttpError(400, 'bad request');
      opts.reports?.add(body.crash === true ? 'crash' : 'error', body.where === 'phone' ? 'phone' : 'screen', body.message.slice(0, 2000), typeof body.stack === 'string' ? body.stack.slice(0, 8000) : '');
      return [200, { ok: true }];
    }
    if (m === 'GET' && path === '/api/app') {
      need(p, 'admin', 'device');
      const app = opts.app?.();
      if (!app) throw new HttpError(404, 'not found');
      return [200, { code: app.code, name: app.name }];
    }
    // the phone's About section. Installing only ever runs an installer signed with the release key.
    if (path === '/api/about' || path === '/api/about/check' || path === '/api/about/install') {
      need(p, 'admin', 'device');
      const u = opts.settings?.updates;
      if (!u) throw new HttpError(404, 'not available');
      if (m === 'GET' && path === '/api/about') return [200, { version: u.version, updates: u.configured, install: !!u.install }];
      if (m === 'POST' && path === '/api/about/check') {
        // GitHub allows few anonymous questions an hour, so phones share one answer for a minute
        if (!aboutAnswer || Date.now() - aboutAnswer.at > 60_000) aboutAnswer = { at: Date.now(), info: u.check() };
        try { return [200, await aboutAnswer.info]; } catch { aboutAnswer = null; throw new HttpError(502, 'the release page did not answer'); }
      }
      if (m === 'POST' && path === '/api/about/install') {
        if (!u.install) throw new HttpError(404, 'only an installed copy can update itself');
        audit.record(p.id, 'updates.install', 'from a phone');
        try { return [200, await u.install()]; } catch (e) { throw new HttpError(502, (e as Error).message); }
      }
    }
    if (m === 'GET' && path === '/api/wake') {
      // only when the owner turned on "Let phones wake this PC" in Settings; the phone itself sends the wake packet
      need(p, 'admin', 'device');
      if (!opts.settings || !liveConfig().wake) throw new HttpError(404, 'waking this PC is turned off in Settings');
      return [200, { targets: wakeTargets() }];
    }
    if (path === '/api/game/key' || path === '/api/game/shot' || path === '/api/games/history') {
      need(p, 'admin', 'device');
      if (!opts.steam || !opts.games) throw new HttpError(404, 'Steam games are turned off in Settings');
      if (m === 'GET' && path === '/api/games/history') return [200, opts.games.history.summary()];
      const game = await opts.steam.now();
      if (!game) throw new HttpError(409, 'no game is running');
      if (!opts.controls?.info.gameKeys) throw new HttpError(404, 'game buttons are turned off in Settings');
      // off in every game until the owner ticks it on the PC: online games have anti-cheat
      if (opts.games.config.per?.[String(game.id)]?.input !== true) throw new HttpError(403, 'turned off for this game in Settings');
      if (m === 'GET' && path === '/api/game/shot') return [200, await opts.steam.latestShot(game.id, Number(url.searchParams.get('since')) || 0)];
      if (m === 'POST' && path === '/api/game/key') {
        const body = await readJson(req);
        const target = opts.steam.target(game.id);
        if (!target) throw new HttpError(409, 'the game was not found on this PC');
        const at = Date.now();
        const r = await opts.controls.gameKey(buttonKeys(opts.games.config, body.action), target);
        if (r === 'bad-action') throw new HttpError(400, 'that button does not exist');
        if (r === 'rate-limited') throw new HttpError(429, 'slow down');
        if (r === 'not-in-front') throw new HttpError(409, 'the game is not in front on the PC');
        if (r !== 'ok') throw new HttpError(502, 'the PC could not do that');
        audit.record(p.id, 'game.key', `${String(body.action)} in game ${game.id}`);
        return [200, { ok: true, at }];
      }
    }
    if (m === 'GET' && path === '/api/steam/web') {
      need(p, 'admin', 'device');
      if (!opts.steam || !opts.steamWeb) throw new HttpError(404, 'no Steam Web API key in Settings');
      const game = await opts.steam.now();
      const [achievements, friends] = await Promise.all([game ? opts.steamWeb.achievements(game.id) : Promise.resolve(null), opts.steamWeb.onlineFriends()]);
      return [200, { ...(achievements ? { achievements } : {}), friends, ...(opts.steamWeb.problem() ? { problem: opts.steamWeb.problem() } : {}) }];
    }
    if (m === 'POST' && path === '/api/steam/quit') {
      need(p, 'admin', 'device');
      if (!opts.steam) throw new HttpError(404, 'Steam games are turned off in Settings');
      const body = await readJson(req);
      const r = await opts.steam.quit(body.mode, body.confirm);
      if (r.result === 'needs-confirm') return [202, { confirm: r.confirm }];
      if (r.result === 'not-running') throw new HttpError(409, 'no game is running');
      if (r.result === 'bad-confirm') throw new HttpError(403, 'hold the button to confirm');
      if (r.result !== 'ok') throw new HttpError(502, 'the PC could not quit the game');
      audit.record(p.id, 'steam.quit', body.mode === 'force' ? 'force quit the running game' : 'asked the running game to close');
      return [200, { ok: true }];
    }
    if (path === '/api/steam' || path === '/api/steam/cover' || path === '/api/steam/art' || path === '/api/steam/launch') {
      need(p, 'admin', 'device');
      if (!opts.steam) throw new HttpError(404, 'Steam games are turned off in Settings');
      if (m === 'GET' && path === '/api/steam') return [200, await opts.steam.state(url.searchParams.get('all') === '1' ? 500 : 12)];
      if (m === 'GET' && path === '/api/steam/cover') {
        const cover = await opts.steam.cover(url.searchParams.get('id'));
        if (!cover) throw new HttpError(404, 'no cover');
        return [200, { cover }];
      }
      if (m === 'GET' && path === '/api/steam/art') {
        const art = await opts.steam.art(url.searchParams.get('id'), url.searchParams.get('kind'));
        if (!art) throw new HttpError(404, 'no picture');
        return [200, { art }];
      }
      if (m === 'POST' && path === '/api/steam/launch') {
        const body = await readJson(req);
        const r = await opts.steam.launch(body.id);
        if (r === 'bad-request') throw new HttpError(400, 'bad request');
        if (r === 'not-found') throw new HttpError(404, 'that game is not installed on this PC');
        audit.record(p.id, 'steam.launch', `started Steam game ${String(body.id).slice(0, 12)}`);
        return [200, { ok: true }];
      }
    }
    if (m === 'GET' && path === '/api/shortcuts') {
      need(p, 'admin', 'device');
      const icons = opts.shortcutIcons;
      return [200, { shortcuts: shortcuts.list().map((x) => { const icon = icons?.get(x.id); return icon ? { ...x, icon } : x; }), iconsPending: icons?.isPending ?? false }];
    }
    if (m === 'POST' && path === '/api/run') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const id = typeof body.id === 'string' ? body.id : '';
      const confirm = typeof body.confirm === 'string' ? body.confirm : undefined;
      const r = await shortcuts.execute(id, confirm);
      if (r === 'unknown') throw new HttpError(404, 'unknown shortcut');
      if (r === 'bad-confirm') {
        audit.record(p.id, 'run.denied', `${id}: bad or expired confirmation`);
        throw new HttpError(403, 'confirmation invalid or expired');
      }
      if (r === 'needs-confirm') {
        return [202, { needsConfirm: true, confirm: shortcuts.challenge(id), expiresInMs: 5000 }];
      }
      audit.record(p.id, 'run', id);
      return [200, { ok: true }];
    }
    if (m === 'POST' && path === '/api/media') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const r = opts.controls ? await opts.controls.media(body.action, body.steps) : 'disabled';
      if (r === 'disabled') throw new HttpError(404, 'not found');
      if (r === 'bad-action') throw new HttpError(400, 'unknown action');
      if (r === 'rate-limited') throw new HttpError(429, 'slow down');
      if (r === 'unsupported') throw new HttpError(501, 'not supported on this PC');
      if (r === 'failed') throw new HttpError(502, 'the PC could not do that');
      audit.record(p.id, 'media', String(body.action));
      return [200, { ok: true }];
    }
    if (path === '/api/media/now' || path === '/api/media/cover' || path === '/api/media/control') {
      need(p, 'admin', 'device');
      if (!opts.controls) throw new HttpError(404, 'not found');
      const fail = (r: string): never => {
        if (r === 'disabled') throw new HttpError(404, 'not found');
        if (r === 'bad-request') throw new HttpError(400, 'bad request');
        if (r === 'rate-limited') throw new HttpError(429, 'slow down');
        if (r === 'unsupported') throw new HttpError(501, 'not supported on this PC');
        throw new HttpError(502, 'the PC could not do that');
      };
      if (m === 'GET' && path === '/api/media/now') {
        const r = await opts.controls.nowPlaying();
        // the PC's clock goes with it, so a phone whose clock differs still works out the position correctly
        return r.result === 'ok' ? [200, { ...r.now, track: r.now.track ? { ...r.now.track, serverNow: Date.now() } : null }] : fail(r.result);
      }
      if (m === 'GET' && path === '/api/media/cover') {
        const r = await opts.controls.nowCover(url.searchParams.get('k'));
        return r.result === 'ok' ? [200, { cover: r.cover }] : fail(r.result);
      }
      if (m === 'POST' && path === '/api/media/control') {
        const body = await readJson(req);
        const r = await opts.controls.nowControl(body);
        if (r !== 'ok') fail(r);
        audit.record(p.id, 'media.now', body.player !== undefined ? 'choose player' : String(body.action));
        return [200, { ok: true }];
      }
      throw new HttpError(405, 'method not allowed');
    }
    if (m === 'POST' && path === '/api/kill') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const out = opts.controls ? await opts.controls.kill(body.name, body.mode, body.confirm) : { result: 'disabled' as const };
      const what = `${String(body.name).slice(0, 40)} (${String(body.mode).slice(0, 8)})`;
      switch (out.result) {
        case 'disabled': throw new HttpError(404, 'not found');
        case 'bad-request': throw new HttpError(400, 'bad request');
        case 'not-listed': throw new HttpError(404, 'that program is not in the list');
        case 'protected':
          audit.record(p.id, 'process.kill.denied', `${what}: protected`);
          throw new HttpError(403, 'that program is protected');
        case 'not-allowed':
          audit.record(p.id, 'process.kill.denied', `${what}: not on the allow list`);
          throw new HttpError(403, 'that program is not on the allow list');
        case 'needs-confirm': return [202, { needsConfirm: true, confirm: out.confirm, expiresInMs: 5000 }];
        case 'bad-confirm':
          audit.record(p.id, 'process.kill.denied', `${what}: bad or expired confirmation`);
          throw new HttpError(403, 'confirmation invalid or expired');
        case 'rate-limited': throw new HttpError(429, 'too many in a row, wait a minute');
        case 'unsupported': throw new HttpError(501, 'not supported on this PC');
        case 'failed':
          audit.record(p.id, 'process.kill.failed', what);
          throw new HttpError(502, 'could not end it: Close only works for programs with a window, so try Force quit (or it already closed)');
        case 'ok':
          audit.record(p.id, 'process.kill', what);
          return [200, { ok: true }];
      }
    }
    if (path === '/api/layout') {
      // Where widgets sit. A phone may rearrange them (and nothing else in config.json); the Settings page does the same with its own key.
      need(p, 'admin', 'device');
      if (!opts.settings) throw new HttpError(404, 'not found');
      if (m === 'GET') return [200, { layout: currentLayout() ?? { pages: {} } }];
      if (m === 'POST') {
        const body = await readJson(req, 64 * 1024);
        const nowMs = Date.now();
        layoutSaves = layoutSaves.filter((t) => nowMs - t < 60_000);
        if (layoutSaves.length >= 30) throw new HttpError(429, 'slow down');
        const pr = new Problems();
        const l = validateLayout(body.layout, pr);
        if (!l || pr.errors.length) return [400, { errors: pr.errors }];
        const S = opts.settings;
        const cur = S.store.load().config;
        // A phone saves after every edit while it arranges, and only ten backups are kept, so not every save is backed up:
        // one at the start of an arranging session (no layout save for 5 minutes) captures the layout as it was before,
        // and a big drop (a reset, or most tiles gone) is always backed up so it can be undone from History.
        const visible = (x: typeof l | undefined) => Object.values(x?.pages ?? {}).reduce((n, list) => n + (list ?? []).filter((i) => !i.hidden).length, 0);
        const changed = JSON.stringify(cur.layout ?? null) !== JSON.stringify(l);
        const sessionStart = nowMs - lastLayoutSave > 5 * 60_000;
        const bigDrop = visible(cur.layout) > 0 && (Object.keys(l.pages).length === 0 || visible(l) < visible(cur.layout) / 2);
        S.store.save({ ...cur, layout: l }, { backup: changed && (sessionStart || bigDrop) });
        lastLayoutSave = nowMs;
        layoutCache = null;
        layoutSaves.push(nowMs);
        audit.record(p.id, 'layout.save', Object.keys(l.pages).map((pg) => `${pg} ${(l.pages[pg] ?? []).filter((i) => !i.hidden).length}`).join(', ').slice(0, 300));
        return [200, { ok: true, layout: l }];
      }
    }
    if (path === '/api/display') {
      // The clock style and world clocks every phone shows. A phone may change these (and nothing else) from its settings sheet.
      need(p, 'admin', 'device');
      if (!opts.settings) throw new HttpError(404, 'not found');
      if (m === 'GET') return [200, { display: currentDisplay() ?? {} }];
      if (m === 'POST') {
        const body = await readJson(req, 4 * 1024);
        const nowMs = Date.now();
        layoutSaves = layoutSaves.filter((t) => nowMs - t < 60_000);
        if (layoutSaves.length >= 30) throw new HttpError(429, 'slow down');
        const pr = new Problems();
        const dsp = validateDisplay(body.display, pr);
        if (!dsp || pr.errors.length) return [400, { errors: pr.errors }];
        delete dsp.game; // what the game page shows is chosen in Settings on the PC, not from a phone
        delete dsp.pills; // so is the pill row
        delete dsp.shortcutLook; // and how shortcut buttons look
        const S = opts.settings;
        const cfg = S.store.load().config;
        const merged = { ...(cfg.display ?? {}), ...dsp };
        S.store.save({ ...cfg, display: merged }, { backup: false });
        layoutCache = null;
        layoutSaves.push(nowMs);
        audit.record(p.id, 'display.save', Object.keys(dsp).join(', '));
        return [200, { ok: true, display: merged }];
      }
    }
    if (path === '/api/audio/devices') {
      need(p, 'admin', 'device');
      if (!opts.controls) throw new HttpError(404, 'not found');
      if (m === 'GET') {
        const r = await opts.controls.soundDevices();
        if (r.result === 'disabled') throw new HttpError(404, 'not found');
        if (r.result === 'unsupported') throw new HttpError(501, 'not supported on this PC');
        if (r.result === 'failed') throw new HttpError(502, 'the PC could not read its sound devices');
        return [200, r.devices];
      }
      if (m === 'POST') {
        const body = await readJson(req);
        const r = await opts.controls.setSoundDevice(body.id);
        if (r === 'disabled') throw new HttpError(404, 'not found');
        if (r === 'bad-request') throw new HttpError(400, 'that device is not available');
        if (r === 'rate-limited') throw new HttpError(429, 'slow down');
        if (r === 'unsupported') throw new HttpError(501, 'not supported on this PC');
        if (r === 'failed') throw new HttpError(502, 'the PC could not switch device');
        audit.record(p.id, 'audio.device', 'switched default device');
        return [200, { ok: true }];
      }
      throw new HttpError(405, 'method not allowed');
    }
    if (m === 'POST' && path === '/api/audio/ptt') {
      need(p, 'admin', 'device');
      if (!opts.controls) throw new HttpError(404, 'not found');
      const body = await readJson(req);
      const r = await opts.controls.ptt(body.on);
      if (r.result === 'disabled') throw new HttpError(404, 'not found');
      if (r.result === 'bad-request') throw new HttpError(400, 'bad request');
      if (r.result === 'rate-limited') throw new HttpError(429, 'slow down');
      if (r.result === 'unsupported') throw new HttpError(501, 'not supported on this PC');
      if (r.result === 'failed') throw new HttpError(502, 'the PC could not do that');
      if (r.changed) audit.record(p.id, 'audio.ptt', r.active ? 'microphone opened' : 'microphone closed');
      return [200, { ok: true, active: !!r.active }];
    }
    if (m === 'GET' && (path === '/api/audio' || path === '/api/audio/level')) {
      need(p, 'admin', 'device');
      if (!opts.controls) throw new HttpError(404, 'not found');
      const r = path === '/api/audio' ? await opts.controls.audioState() : await opts.controls.audioLevel();
      if (r.result === 'disabled') throw new HttpError(404, 'not found');
      if (r.result === 'unsupported') throw new HttpError(501, 'not supported on this PC');
      if (r.result === 'failed') throw new HttpError(502, 'the PC could not read the sound state');
      return [200, 'state' in r ? r.state : { level: r.level }];
    }
    if (m === 'POST' && path === '/api/audio') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const r = opts.controls ? await opts.controls.audioSet(body) : 'disabled';
      if (r === 'disabled') throw new HttpError(404, 'not found');
      if (r === 'bad-request') throw new HttpError(400, 'bad request');
      if (r === 'rate-limited') throw new HttpError(429, 'slow down');
      if (r === 'unsupported') throw new HttpError(501, 'not supported on this PC');
      if (r === 'failed') throw new HttpError(502, 'the PC could not do that');
      // a slider sends many values: one audit line per kind every few seconds is enough
      const kind = Object.keys(body)[0] ?? 'audio';
      const nowMs = Date.now();
      if (kind === 'panic') audit.record(p.id, 'audio.panic', body.panic ? 'muted everything' : 'restored');
      else if (nowMs - (auditThrottle.get(`audio.${kind}`) ?? 0) > 5_000) { auditThrottle.set(`audio.${kind}`, nowMs); audit.record(p.id, 'audio', kind); }
      return [200, { ok: true }];
    }
    if (m === 'POST' && path === '/api/screen/input') {
      need(p, 'admin', 'device');
      if (!opts.screenInput || !opts.screen) throw new HttpError(404, 'touch control is off on this PC');
      const body = await readJson(req, 16 * 1024);
      const events = cleanEvents(body.events);
      const nowMs = Date.now();
      inputHits = inputHits.filter((t) => nowMs - t < 1000);
      if (inputHits.length >= 60) throw new HttpError(429, 'slow down');
      inputHits.push(nowMs);
      opts.screenInput.send(events);
      // logged once per stretch of use, not for every touch
      if (nowMs - lastInputAudit > 2 * 60_000) audit.record(p.id, 'screen.input', 'touch control on the second display');
      lastInputAudit = nowMs;
      return [200, { ok: true, n: events.length }];
    }
    if (m === 'GET' && path === '/api/camera-access') {
      need(p, 'admin', 'device');
      const r = opts.controls ? await opts.controls.cameraAccessState() : 'disabled';
      if (r === 'disabled') throw new HttpError(404, 'not found');
      return [200, { access: r }];
    }
    if (m === 'POST' && path === '/api/camera-access') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const out = opts.controls ? await opts.controls.cameraAccessSet(body.allowed, body.confirm) : { result: 'disabled' as const };
      switch (out.result) {
        case 'disabled': throw new HttpError(404, 'not found');
        case 'bad-request': throw new HttpError(400, 'bad request');
        case 'unsupported': throw new HttpError(501, 'not supported on this PC');
        case 'needs-confirm': return [202, { needsConfirm: true, confirm: out.confirm, expiresInMs: 5000 }];
        case 'bad-confirm':
          audit.record(p.id, 'camera.access.denied', 'bad or expired confirmation');
          throw new HttpError(403, 'confirmation invalid or expired');
        case 'failed':
          audit.record(p.id, 'camera.access.failed', body.allowed === true ? 'allow' : 'block');
          throw new HttpError(502, 'Windows would not change the camera setting');
        case 'ok':
          audit.record(p.id, 'camera.access', body.allowed === true ? 'apps may use the camera' : 'apps blocked from the camera');
          return [200, { ok: true }];
      }
    }
    if (m === 'POST' && path === '/api/power') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const out = opts.controls ? await opts.controls.power(body.action, body.confirm) : { result: 'disabled' as const };
      const what = String(body.action).slice(0, 10);
      switch (out.result) {
        case 'disabled': throw new HttpError(404, 'not found');
        case 'bad-request': throw new HttpError(400, 'bad request');
        case 'not-allowed':
          audit.record(p.id, 'power.denied', `${what}: not switched on`);
          throw new HttpError(403, 'that power action is not switched on');
        case 'unsupported': throw new HttpError(501, 'power buttons only work on Windows');
        case 'needs-confirm': return [202, { needsConfirm: true, confirm: out.confirm, expiresInMs: 5000 }];
        case 'bad-confirm':
          audit.record(p.id, 'power.denied', `${what}: bad or expired confirmation`);
          throw new HttpError(403, 'confirmation invalid or expired');
        case 'rate-limited': throw new HttpError(429, 'too many in a row, wait a minute');
        case 'failed':
          audit.record(p.id, 'power.failed', what);
          throw new HttpError(502, 'Windows would not do that');
        case 'ok':
          audit.record(p.id, 'power', what);
          return [200, { ok: true, ...(out.graceSeconds ? { graceSeconds: out.graceSeconds } : {}) }];
      }
    }
    if (m === 'POST' && path === '/api/docker') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      const out = opts.controls ? await opts.controls.docker(body.name, body.action, body.confirm) : { result: 'disabled' as const };
      const what = `${String(body.name).slice(0, 40)} (${String(body.action).slice(0, 8)})`;
      switch (out.result) {
        case 'disabled': throw new HttpError(404, 'not found');
        case 'bad-request': throw new HttpError(400, 'bad request');
        case 'not-listed': throw new HttpError(404, 'that container is not in the list');
        case 'not-allowed':
          audit.record(p.id, 'docker.denied', `${what}: not on the allow list`);
          throw new HttpError(403, 'that container is not on the allow list');
        case 'needs-confirm': return [202, { needsConfirm: true, confirm: out.confirm, expiresInMs: 5000 }];
        case 'bad-confirm':
          audit.record(p.id, 'docker.denied', `${what}: bad or expired confirmation`);
          throw new HttpError(403, 'confirmation invalid or expired');
        case 'rate-limited': throw new HttpError(429, 'too many in a row, wait a minute');
        case 'failed':
          audit.record(p.id, 'docker.failed', what);
          throw new HttpError(502, 'Docker could not do that');
        case 'ok':
          audit.record(p.id, 'docker', what);
          return [200, { ok: true }];
      }
    }
    if (m === 'POST' && path === '/api/push') {
      need(p, 'admin', 'webhook');
      const body = await readJson(req);
      const key = typeof body.key === 'string' ? body.key : '';
      const value = typeof body.value === 'string' ? body.value : '';
      if (!KEY_RE.test(key) || value.length > 256) throw new HttpError(400, 'bad key or value');
      if (!values.has(key) && values.size >= 200) throw new HttpError(429, 'too many keys');
      values.set(key, value);
      audit.record(p.id, 'push', key);
      const fired = await rules.onValue(key, value);
      return [200, { ok: true, fired }];
    }
    if (m === 'POST' && path === '/api/notify') {
      need(p, 'admin', 'webhook'); // the phone can read and dismiss messages but never create them
      const body = await readJson(req);
      const r = notices.add(body);
      if (!r.ok) throw new HttpError(r.reason === 'rate-limited' ? 429 : 400, r.reason === 'rate-limited' ? 'too many messages, wait a minute' : 'a title (up to 60 characters) and a level of info, warn or crit are needed');
      audit.record(p.id, 'notify', r.notice.title.slice(0, 40));
      return [201, { ok: true, id: r.notice.id }];
    }
    if (m === 'POST' && path === '/api/notify/dismiss') {
      need(p, 'admin', 'device');
      const body = await readJson(req);
      if (!notices.dismiss(body.id)) throw new HttpError(404, 'no such message');
      return [200, { ok: true }];
    }
    if (m === 'POST' && path === '/api/notify/clear') {
      need(p, 'admin', 'device');
      return [200, { ok: true, cleared: notices.clear() }];
    }
    if (m === 'POST' && (path === '/api/pair' || path === '/api/webhooks')) {
      need(p, 'admin');
      const body = await readJson(req);
      const name = typeof body.name === 'string' && body.name ? body.name : 'unnamed';
      const role = path === '/api/pair' ? 'device' : 'webhook';
      const { credential, secret } = credentials.create(role, name);
      audit.record(p.id, `${role}.created`, credential.id);
      return [201, { id: credential.id, role, secret, note: 'shown once; only a hash is stored' }];
    }
    if (m === 'GET' && path === '/api/credentials') {
      need(p, 'admin');
      return [200, { credentials: credentials.list() }];
    }
    if (m === 'DELETE' && path.startsWith('/api/credentials/')) {
      need(p, 'admin');
      const id = path.slice('/api/credentials/'.length);
      if (!credentials.revoke(id)) throw new HttpError(404, 'no such credential');
      audit.record(p.id, 'credential.revoked', id);
      return [200, { ok: true }];
    }
    if (m === 'GET' && path === '/api/audit') {
      need(p, 'admin');
      return [200, { entries: AuditLog.tail(auditPath, 100), integrity: AuditLog.verify(auditPath) }];
    }
    if (path === '/api/settings' || path.startsWith('/api/settings/')) {
      need(p, 'admin'); // Wi-Fi phones are `device`, so they can never reach this
      if (!opts.settings) throw new HttpError(404, 'not found');
      return settingsRoute(req, p, m, path);
    }
    throw new HttpError(404, 'not found');
  }

  /** Validates, shows what would change, and (only when asked and confirmed) writes config.json. */
  function applyConfig(p: Principal, next: AppConfig, body: Record<string, unknown>): [number, unknown] {
    const S = opts.settings!;
    const cur = S.store.load().config;
    const changes = describeChanges(cur, next);
    if (!changes.length) return [200, { ok: true, unchanged: true, changes: [] }];
    // dryRun: show what WOULD change (used to review a restore) without writing anything
    if (body.dryRun === true) return [200, { dryRun: true, changes, dangerous: changes.some((c) => c.danger) }];
    if (changes.some((c) => c.danger) && body.confirmDangerous !== true) return [409, { needsConfirm: true, changes }];
    const { backup } = S.store.save(next);
    layoutCache = null;
    audit.record(p.id, 'config.changed', changes.map((c) => `${c.area}: ${c.text}`).join(' | ').slice(0, 1500));
    const restarting = body.restart === true && S.supervised;
    if (restarting) {
      S.sessions.saveHandoff(); // so the page is not signed out by the restart it asked for
      setTimeout(S.restart, 400);
    }
    return [200, { ok: true, changes, backup, restarting, supervised: S.supervised }];
  }

  async function settingsRoute(req: IncomingMessage, p: Principal, m: string, path: string): Promise<[number, unknown]> {
    const S = opts.settings!;
    const BIG = 256 * 1024;
    if (m === 'POST' && path === '/api/settings/session') {
      audit.record(p.id, 'settings.code', 'one-time sign-in code issued');
      return [200, S.sessions.issueCode()];
    }
    if (m === 'GET' && path === '/api/settings') {
      const l = S.store.load();
      return [200, { config: l.config, errors: l.errors, warnings: l.warnings, existed: l.existed, supervised: S.supervised, path: S.store.path, backups: S.store.backups() }];
    }
    if (m === 'POST' && path === '/api/settings/validate') {
      const body = await readJson(req, BIG);
      const v = S.store.validate(body.config);
      const changes = v.errors.length ? [] : describeChanges(S.store.load().config, v.config);
      return [200, { errors: v.errors, warnings: v.warnings, changes, dangerous: changes.some((c) => c.danger) }];
    }
    if (m === 'POST' && path === '/api/settings/save') {
      const body = await readJson(req, BIG);
      const v = S.store.validate(body.config);
      if (v.errors.length) return [400, { errors: v.errors }];
      return applyConfig(p, v.config, body);
    }
    if (m === 'POST' && path === '/api/settings/restore') {
      const body = await readJson(req);
      const b = typeof body.name === 'string' ? S.store.readBackup(body.name) : null;
      if (!b) throw new HttpError(404, 'no such backup');
      if (b.errors.length) return [400, { errors: b.errors }];
      return applyConfig(p, b.config, body);
    }
    if (m === 'GET' && path === '/api/settings/addresses') {
      // where a phone opens the panel: over the USB tunnel, and over the network when Wi-Fi mode is listening
      const main = server.address();
      const usbPort = typeof main === 'object' && main ? main.port : opts.port;
      const lan = wifiServer?.listening ? wifiServer.address() : null;
      const wifiPort = typeof lan === 'object' && lan ? lan.port : null;
      const bind = opts.wifi?.bind ?? '0.0.0.0';
      const live = lanAddresses().filter((x) => bind === '0.0.0.0' || x.ip === bind);
      const served = opts.wifi?.hosts.ips ?? [];
      return [200, {
        usb: { url: `http://127.0.0.1:${usbPort}/` },
        wifi: {
          on: wifiPort !== null,
          enrolled: S.pki?.listDevices().length ?? 0,
          // SHA-256 of this PC's Phone Deck CA (lowercase hex): the Android app trusts only this CA on Wi-Fi
          ca: S.pki?.hasCa() ? S.pki.caFingerprint().replace(/:/g, '').toLowerCase() : null,
          addresses: wifiPort === null ? [] : live.filter((x) => served.includes(x.ip)).map((x) => ({ name: x.name, url: `https://${x.ip}:${wifiPort}/` })),
          // the PC got a new address since the agent started: its certificate does not cover it until a restart
          restartNeeded: wifiPort !== null && live.some((x) => !served.includes(x.ip)),
        },
      }];
    }
    if (m === 'GET' && path === '/api/settings/wifi/devices') {
      return [200, { devices: (S.pki?.listDevices() ?? []).map(({ id, name, createdAt, notAfter }) => ({ id, name, createdAt, notAfter })), available: !!S.pki?.hasCa() }];
    }
    if (m === 'GET' && path === '/api/settings/status') {
      return [200, {
        phone: lastPhone ? { secondsAgo: Math.round((Date.now() - lastPhone.at) / 1000), via: lastPhone.via } : null,
        usb: S.usb?.() ?? null,
        wifi: { setUp: !!S.pki?.hasCa(), listening: !!wifiServer?.listening, enrolled: S.pki?.listDevices().length ?? 0 },
      }];
    }
    if (m === 'GET' && path === '/api/settings/apps') {
      return [200, { apps: await (S.apps ?? listAllApps)() }];
    }
    if (m === 'GET' && path === '/api/settings/places') {
      const q = new URL(req.url ?? '/', 'http://localhost').searchParams.get('q') ?? '';
      try {
        return [200, { places: await searchPlaces(S.fetchFn ?? (fetch as FetchFn), q) }];
      } catch {
        throw new HttpError(502, 'the place search did not answer');
      }
    }
    if (m === 'GET' && path === '/api/settings/about') {
      return [200, { version: S.updates?.version ?? '', updates: !!S.updates?.configured, install: !!S.updates?.install }];
    }
    if (m === 'POST' && path === '/api/settings/updates') {
      if (!S.updates) throw new HttpError(404, 'not available');
      try {
        return [200, await S.updates.check()];
      } catch {
        throw new HttpError(502, 'the release page did not answer');
      }
    }
    if (m === 'GET' && path === '/api/settings/displays') return [200, { displays: opts.displays ? await opts.displays() : [], driver: opts.driver ? await opts.driver.state() : null }];
    if (m === 'POST' && path === '/api/settings/displays/install') {
      if (!opts.driver || !(await opts.driver.state()).canInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.driver.install();
      audit.record(p.id, 'displays.driver', result === 'failed' ? `failed ${code}` : result);
      // so a failure on someone else's PC is not invisible (sent only if they allow reports)
      if (result === 'failed' || result === 'unsigned' || result === 'damaged') opts.reports?.add('error', 'pc', `virtual display driver install: ${result}, code ${code}`);
      return [200, { result, driver: await opts.driver.state() }];
    }
    if (m === 'GET' && path === '/api/settings/mic') return [200, { cable: opts.mic ? await opts.mic.available() : await (opts.cableFound?.() ?? false) }];
    if (m === 'POST' && path === '/api/settings/mic/install') {
      if (!opts.cableInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.cableInstall();
      audit.record(p.id, 'cable.install', result === 'failed' ? `failed ${code}` : result);
      if (result !== 'opened' && result !== 'declined') opts.reports?.add('error', 'pc', `VB-CABLE install: ${result}, code ${code}`);
      return [200, { result }];
    }
    if (m === 'GET' && path === '/api/settings/phonecam') {
      if (!opts.phoneCam) return [200, { supported: false, packaged: false, installed: false, current: false, running: false }];
      return [200, await opts.phoneCam.state()];
    }
    if (m === 'POST' && (path === '/api/settings/phonecam/install' || path === '/api/settings/phonecam/remove')) {
      if (!opts.phoneCam) throw new HttpError(404, 'there is nothing to install');
      const removing = path.endsWith('/remove');
      const { result, code } = await (removing ? opts.phoneCam.remove() : opts.phoneCam.install());
      audit.record(p.id, removing ? 'phonecam.remove' : 'phonecam.install', result === 'failed' ? `failed ${code}` : result);
      if (result === 'failed' || result === 'damaged') opts.reports?.add('error', 'pc', `phone camera ${removing ? 'removal' : 'install'}: ${result}, code ${code}`);
      return [200, { result, state: await opts.phoneCam.state() }];
    }
    if (m === 'POST' && path === '/api/settings/camera/open') {
      if (!opts.openCameraSettings) throw new HttpError(404, 'there is nothing to open');
      const opened = await opts.openCameraSettings();
      audit.record(p.id, 'camera.open', opened ? 'opened' : 'failed');
      return [200, { opened }];
    }
    if (m === 'GET' && path === '/api/settings/ffmpeg') return [200, { found: opts.ffmpegFound ? opts.ffmpegFound() : true }];
    if (m === 'POST' && path === '/api/settings/ffmpeg/install') {
      if (!opts.ffmpegInstall) throw new HttpError(404, 'there is nothing to install');
      const { result, code } = await opts.ffmpegInstall();
      audit.record(p.id, 'ffmpeg.install', result === 'failed' ? `failed ${code}` : result);
      if (result === 'failed' || result === 'no-winget') opts.reports?.add('error', 'pc', `ffmpeg install: ${result}, code ${code}`);
      return [200, { result, found: opts.ffmpegFound ? opts.ffmpegFound() : true }];
    }
    if (path === '/api/settings/reports') {
      const R = opts.reports;
      if (!R) throw new HttpError(404, 'not available');
      if (m === 'GET') return [200, R.view()];
      if (m === 'POST') {
        const body = await readJson(req, 1024);
        if (typeof body.auto !== 'boolean') throw new HttpError(400, 'bad request');
        R.setAuto(body.auto);
        audit.record(p.id, 'reports.auto', body.auto ? 'on' : 'off');
        return [200, R.view()];
      }
    }
    if (m === 'POST' && path === '/api/settings/feedback') {
      const R = opts.reports;
      if (!R) throw new HttpError(404, 'not available');
      const body = await readJson(req, 16 * 1024);
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 2000) : '';
      if (!text || (body.kind !== 'bug' && body.kind !== 'idea')) throw new HttpError(400, 'write something first');
      // the owner's own words are cleaned too, and shown back before anything is sent
      const report = R.make(body.kind, 'pc', text);
      if (body.preview === true) return [200, { report }];
      if (!(await R.feedback(report))) throw new HttpError(502, 'it could not be sent, try again later');
      audit.record(p.id, 'reports.feedback', body.kind);
      return [200, { report }];
    }
    if (m === 'POST' && path === '/api/settings/updates/install') {
      if (!S.updates?.install) throw new HttpError(404, 'only an installed copy can update itself');
      try {
        return [200, await S.updates.install()];
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
    }
    if (m === 'POST' && path === '/api/settings/pair-code') {
      // for the Android app's QR scanner: the USB address plus a one-time code (the code only works over the tunnel)
      const body = await readJson(req);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/[\u0000-\u001f]/g, '') : 'Phone Deck app';
      const code = newPairCode(name);
      audit.record(p.id, 'pair.code', `QR pairing code for ${name.slice(0, 40)}`);
      const a = server.address();
      return [200, { code, url: `http://127.0.0.1:${typeof a === 'object' && a ? a.port : opts.port ?? 8765}/`, expiresIn: 300 }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/app-code') {
      // for the Android app: a one-time code it swaps over the USB cable for its own Wi-Fi certificate
      if (!S.pki?.hasCa()) throw new HttpError(409, 'set up Wi-Fi first');
      const body = await readJson(req);
      const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().replace(/[\u0000-\u001f]/g, '') : 'Phone Deck app';
      const code = newWifiCode(name);
      audit.record(p.id, 'wifi.app.code', `Wi-Fi code for the Phone Deck app on ${name.slice(0, 40)}`);
      return [200, { code, expiresIn: 300 }];
    }
    if (m === 'POST' && path === '/api/settings/games/pick') {
      if (!S.gameTools) throw new HttpError(404, 'not available');
      if (picking) throw new HttpError(409, 'a window is already open on this PC');
      const body = await readJson(req);
      const kind = body.kind === 'folder' ? 'folder' : 'program';
      picking = true;
      try {
        const chosen = await S.gameTools.pick(kind);
        return [200, { path: chosen, ...(chosen && kind === 'folder' ? { games: S.gameTools.scan(chosen) } : {}) }];
      } catch (e) { throw new HttpError(502, (e as Error).message); } finally { picking = false; }
    }
    if (path === '/api/settings/games' || path === '/api/settings/games/history') {
      if (!opts.steam || !opts.games) throw new HttpError(404, 'turn on Steam games, then save');
      if (m === 'DELETE' && path === '/api/settings/games/history') {
        opts.games.history.clear();
        audit.record(p.id, 'games.history.clear', 'cleared the play history');
        return [200, { ok: true }];
      }
      if (m === 'GET' && path === '/api/settings/games') {
        const st = await opts.steam.state(500);
        return [200, { games: st.games.filter((g) => g.installed).map((g) => { const t = opts.steam!.target(g.id); return { id: g.id, name: g.name, antiCheat: hasAntiCheat(g.id, t?.exact ? dirname(t.path) : t?.path) }; }) }];
      }
    }
    if (path === '/api/settings/fps' || path === '/api/settings/fps/install' || path === '/api/settings/fps/allow') {
      if (!S.fpsSetup) throw new HttpError(404, 'not available');
      if (m === 'GET' && path === '/api/settings/fps') return [200, await S.fpsSetup.status()];
      if (m === 'POST' && path === '/api/settings/fps/install') {
        try { await S.fpsSetup.install(); } catch (e) { throw new HttpError(502, (e as Error).message); }
        audit.record(p.id, 'fps.install', 'downloaded Intel PresentMon (checked against its expected SHA-256)');
        return [200, await S.fpsSetup.status()];
      }
      if (m === 'POST' && path === '/api/settings/fps/allow') {
        try { await S.fpsSetup.allow(); } catch (e) { throw new HttpError(502, (e as Error).message); }
        audit.record(p.id, 'fps.allow', 'added this account to Performance Log Users (takes effect after signing in again)');
        return [200, await S.fpsSetup.status()];
      }
    }
    if (m === 'POST' && path === '/api/settings/usb/install') {
      if (!S.installAdb) throw new HttpError(404, 'not available');
      if (adbInstalling) throw new HttpError(409, 'already getting the USB tool');
      adbInstalling = true;
      try {
        const r = await S.installAdb();
        audit.record(p.id, 'usb.adb-installed', r.via === 'winget' ? 'Android platform-tools from winget' : 'Android platform-tools downloaded from Google');
        return [200, r];
      } catch (e) {
        audit.record(p.id, 'usb.adb-failed', (e as Error).message.slice(0, 200));
        throw new HttpError(502, (e as Error).message);
      } finally { adbInstalling = false; }
    }
    if (m === 'GET' && path === '/api/settings/wifi/firewall') {
      return [200, { state: S.firewall ? await S.firewall.state() : 'unknown' }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/firewall') {
      if (!S.firewall) throw new HttpError(404, 'not available');
      try {
        await S.firewall.allow();
      } catch (e) {
        throw new HttpError(502, (e as Error).message);
      }
      const state = await S.firewall.state();
      audit.record(p.id, 'wifi.firewall', state === 'allowed' ? 'allowed the Wi-Fi port on private networks' : 'tried to allow the Wi-Fi port');
      return [200, { state }];
    }
    if (m === 'POST' && path === '/api/settings/wifi/setup') {
      if (!S.pki) throw new HttpError(404, 'not available');
      const r = wifiSetup(S.pki);
      audit.record(p.id, 'wifi.setup', r.created ? 'created the Wi-Fi certificate authority' : 'checked the Wi-Fi certificates');
      return [200, r];
    }
    if (m === 'POST' && path === '/api/settings/wifi/devices') {
      if (!S.pki?.hasCa()) throw new HttpError(409, 'set up Wi-Fi first');
      const body = await readJson(req);
      const name = typeof body.name === 'string' ? body.name : 'phone';
      const r = await wifiEnrol(S.pki, name, body.push === true);
      audit.record(p.id, 'wifi.enrolled', `${r.device.name} (${r.device.id})${r.pushed ? ', files copied over USB' : ''}`);
      return [201, r];
    }
    if (m === 'DELETE' && path.startsWith('/api/settings/wifi/devices/')) {
      if (!S.pki) throw new HttpError(404, 'Wi-Fi mode is not set up');
      const id = path.slice('/api/settings/wifi/devices/'.length);
      if (!S.pki.revoke(id)) throw new HttpError(404, 'no such phone');
      audit.record(p.id, 'wifi.revoked', id);
      return [200, { ok: true }];
    }
    throw new HttpError(404, 'not found');
  }

  type Transport = 'loopback' | 'lan';
  let wifiServer: HttpsServer | undefined;
  let adbInstalling = false;
  let certTimer: NodeJS.Timeout | undefined;
  const deniedAt = new Map<string, number>(); // throttles audit entries for refused certificates

  async function handle(req: IncomingMessage, res: ServerResponse, transport: Transport): Promise<void> {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const selfOrigin = `${transport === 'lan' ? 'https' : 'http'}://${req.headers.host}`;
    let lanDevice: DeviceRecord | null = null;
    try {
      if (transport === 'loopback') {
        // 1. Host must be loopback with the port we actually listen on (blocks DNS rebinding).
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const hm = LOOPBACK_HOST.exec(req.headers.host ?? '');
        if (!hm || Number(hm[2]) !== port) throw new HttpError(403, 'bad host');
      } else {
        // 1b. Wi-Fi: Host must be one of this PC's own addresses/names on the Wi-Fi port, and the
        // TLS handshake must have presented a certificate from our CA that is still enrolled.
        const wifi = opts.wifi!;
        const addr = wifiServer?.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        const hm = /^([A-Za-z0-9.-]+):(\d{1,5})$/.exec(req.headers.host ?? '');
        const allowed = new Set([...wifi.hosts.ips, ...wifi.hosts.dns].map((h) => h.toLowerCase()));
        if (!hm || Number(hm[2]) !== port || !allowed.has(hm[1]!.toLowerCase())) throw new HttpError(403, 'bad host');
        const sock = req.socket as TLSSocket;
        const peer = sock.authorized ? sock.getPeerCertificate() : null;
        lanDevice = peer?.fingerprint256 ? wifi.pki.findByFingerprint(peer.fingerprint256) : null;
        if (!lanDevice) {
          const fp = peer?.fingerprint256 ?? 'none';
          if (Date.now() - (deniedAt.get(fp) ?? 0) > 60_000) {
            deniedAt.set(fp, Date.now());
            audit.record('wifi', 'wifi.denied', `certificate not enrolled (${fp.slice(0, 23)})`);
          }
          throw new HttpError(403, 'device not enrolled');
        }
      }

      // The public panel files (GET/HEAD, never under /api) need no key and no cross-site check:
      // they hold no secrets, a cross-site page cannot read them, and frame-ancestors/X-Frame-Options
      // stop them being embedded. Opening the panel from another app (e.g. an Android intent) is
      // marked "cross-site" by the browser, so refusing it here would only break launching.
      const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
      const isApi = pathname === '/api' || pathname.startsWith('/api/');
      if (!isApi && (req.method === 'GET' || req.method === 'HEAD')) {
        await serveStatic(req, res, pathname);
        return;
      }

      // 2. Browser guards for everything else (the API): a cross-site request is refused
      // unless its origin is explicitly allowed.
      const site = req.headers['sec-fetch-site'];
      if (site && site !== 'same-origin' && site !== 'none' && !(origin && allowedOrigins.has(origin))) {
        throw new HttpError(403, 'cross-site request refused');
      }
      if (origin && !allowedOrigins.has(origin) && origin !== selfOrigin) {
        throw new HttpError(403, 'origin not allowed');
      }

      // CORS preflight is answered without credentials, only for allowed origins.
      if (req.method === 'OPTIONS') {
        if (!origin || !allowedOrigins.has(origin)) throw new HttpError(403, 'origin not allowed');
        res.writeHead(204, {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Headers': 'Authorization, Content-Type',
          'Access-Control-Allow-Methods': 'GET, POST, DELETE',
          'Access-Control-Max-Age': '600',
          'Vary': 'Origin',
        });
        res.end();
        return;
      }

      // Phone pairing: a phone the agent opened over USB swaps its one-time code for a device key, so nobody types a key.
      // Loopback only (the USB tunnel); wrong codes count against the same lockout as wrong keys.
      if (transport === 'loopback' && req.method === 'POST' && pathname === '/api/pair/exchange') {
        if (limiter.locked()) throw new HttpError(429, 'too many failed attempts');
        const body = await readJson(req);
        const h = typeof body.code === 'string' ? codeHash(body.code) : '';
        const entry = h ? pairCodes.get(h) : undefined;
        if (h) pairCodes.delete(h); // single use
        if (!entry || entry.exp < Date.now()) {
          limiter.fail();
          audit.record('anonymous', 'pair.exchange.fail', 'invalid or expired pairing code');
          throw new HttpError(401, 'invalid or expired code');
        }
        const { credential, secret } = credentials.create('device', entry.name);
        audit.record(credential.id, 'device.paired', `${entry.name}, paired over USB with a one-time code`);
        send(res, 200, { secret, name: entry.name }, origin);
        return;
      }

      // Wi-Fi for the Android app: a one-time code from Settings becomes a Wi-Fi certificate the app keeps itself.
      // Loopback only (the USB tunnel), single use, and wrong codes count against the same lockout as wrong keys.
      if (transport === 'loopback' && req.method === 'POST' && pathname === '/api/wifi/claim') {
        if (limiter.locked()) throw new HttpError(429, 'too many failed attempts');
        const body = await readJson(req);
        const h = typeof body.code === 'string' ? codeHash(body.code) : '';
        const entry = h ? wifiCodes.get(h) : undefined;
        if (h) wifiCodes.delete(h); // single use
        if (!entry || entry.exp < Date.now() || !opts.settings?.pki?.hasCa()) {
          limiter.fail();
          audit.record('anonymous', 'wifi.claim.fail', 'invalid or expired Wi-Fi code');
          throw new HttpError(401, 'invalid or expired code');
        }
        const { device, p12, password, caPem } = opts.settings.pki.issueClient(entry.name);
        audit.record('wifi', 'wifi.enrolled', `${device.name} (${device.id}), set up in the Phone Deck app over USB`);
        send(res, 200, { p12: p12.toString('base64'), password, ca: caPem, name: device.name }, origin);
        return;
      }

      // Settings sign-in: swaps a one-time code (from a local command) for a short-lived session token.
      // Loopback only; wrong codes count against the same lockout as wrong keys.
      if (transport === 'loopback' && opts.settings && req.method === 'POST' && pathname === '/api/settings/exchange') {
        if (limiter.locked()) throw new HttpError(429, 'too many failed attempts');
        const body = await readJson(req);
        const token = opts.settings.sessions.exchange(body.code);
        if (!token) {
          limiter.fail();
          audit.record('anonymous', 'settings.exchange.fail', 'invalid or expired code');
          throw new HttpError(401, 'invalid or expired code');
        }
        audit.record('settings', 'settings.session', 'signed in with a one-time code');
        send(res, 200, { token }, origin);
        return;
      }

      // 3. EVERY API request is authenticated.
      let principal: Principal | null;
      if (transport === 'lan') {
        // Identity is the enrolled client certificate. Bearer keys are ignored on Wi-Fi, so the
        // admin and webhook keys can never be used over the network, and the role is always `device`.
        principal = { role: 'device', id: `wifi-${lanDevice!.id}` };
      } else {
        if (limiter.locked()) throw new HttpError(429, 'too many failed attempts');
        const token = bearer(req.headers.authorization);
        principal = token ? credentials.authenticate(token) : null;
        // a live settings session counts as admin (loopback only: this whole branch is skipped for Wi-Fi)
        if (!principal && token && opts.settings?.sessions.authenticate(token)) principal = { role: 'admin', id: 'settings' };
        if (!principal) {
          // no key at all is not a guess
          if (token) limiter.fail(Date.now(), token);
          audit.record('anonymous', 'auth.fail', `${req.method} ${(req.url ?? '').split('?')[0]}`);
          throw new HttpError(401, 'authentication required');
        }
      }
      // for the Settings home page: when a phone last talked to this PC, and how
      if (principal.role === 'device') lastPhone = { at: Date.now(), via: transport === 'lan' ? 'wifi' : 'usb' };

      // Live camera video: a long-lived response, so it is answered here instead of through route().
      // The PC's own screen (Mirror) uses the same stream as a camera, from its own hub.
      const isScreen = req.method === 'GET' && pathname === '/api/screen/stream';
      const cam = isScreen ? (['', 'screen'] as RegExpExecArray) : req.method === 'GET' ? /^\/api\/camera\/([a-z0-9-]{1,24})\/stream$/.exec(pathname) : null;
      if (cam) {
        need(principal, 'admin', 'device');
        const hub = isScreen ? opts.screen : opts.cameras;
        if (!hub?.size) throw new HttpError(404, isScreen ? 'screen sharing is off on this PC' : 'not found');
        const ready = isScreen && opts.screenReady ? await opts.screenReady(new URL(req.url ?? '/', 'http://localhost').searchParams.get('fit')) : true;
        if (!ready) throw new HttpError(404, 'this PC has no second display');
        const BOUNDARY = 'pbframe';
        let timer: NodeJS.Timeout | undefined;
        let ended = false;
        // the screen's answer waits for its first picture, so that without one the phone is told why
        let waiting: NodeJS.Timeout | undefined;
        const finish = (why?: string) => {
          if (ended) return;
          ended = true;
          if (timer) clearTimeout(timer);
          if (waiting) clearTimeout(waiting);
          sub?.unsubscribe();
          try {
            if (isScreen && !res.headersSent) send(res, 502, { error: why ?? 'the PC screen gave no picture' }, origin);
            else res.end();
          } catch { /* closed */ }
        };
        const sub = (() => {
          const r = hub.subscribe(cam[1]!, (frame) => {
            if (ended || res.writableLength > Math.max(300_000, frame.length * 2)) return; // a slow phone skips frames instead of falling behind
            if (!res.headersSent) {
              res.writeHead(200, { 'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
            }
            res.write(`--${BOUNDARY}\r\nContent-Type: image/jpeg\r\nContent-Length: ${frame.length}\r\n\r\n`);
            res.write(frame);
            res.write('\r\n');
            if (waiting) { clearTimeout(waiting); waiting = undefined; }
          }, finish);
          return r.ok ? r : null;
        })();
        if (!sub) {
          const busy = hub.list().some((c) => c.id === cam[1]);
          throw new HttpError(busy ? 503 : 404, busy ? 'too many cameras are being watched, try again in a moment' : 'unknown camera');
        }
        if (!isScreen) {
          if (!res.headersSent) res.writeHead(200, { 'Content-Type': `multipart/x-mixed-replace; boundary=${BOUNDARY}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          res.flushHeaders();
        } else if (!res.headersSent && !ended) waiting = setTimeout(() => finish(), 10_000);
        audit.record(principal.id, isScreen ? 'screen.view' : 'camera.view', ready === 'main' ? 'main screen' : cam[1]!);
        req.on('close', () => finish());
        timer = setTimeout(() => finish(), 10 * 60_000); // the phone reconnects if it is still watching
        timer.unref();
        return;
      }

      // The PC's sound, as raw 16-bit PCM for as long as the phone plays it
      if (req.method === 'GET' && pathname === '/api/sound/stream') {
        need(principal, 'admin', 'device');
        if (!opts.sound) throw new HttpError(404, 'sound sharing is off on this PC');
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Audio-Rate': String(RATE), 'X-Audio-Channels': String(CHANNELS) });
        res.flushHeaders();
        let timer: NodeJS.Timeout | undefined;
        let stop: (() => void) | undefined;
        const finish = () => { if (timer) clearTimeout(timer); stop?.(); stop = undefined; try { res.end(); } catch { /* closed */ } };
        stop = opts.sound.subscribe({
          // a slow phone skips sound instead of falling ever further behind
          data: (chunk) => { if (res.writableLength < 200_000) res.write(chunk); },
          end: finish,
        });
        req.on('close', finish);
        timer = setTimeout(finish, 10 * 60_000); // the phone reconnects, which checks its key again
        timer.unref();
        audit.record(principal.id, 'sound.listen', 'started');
        return;
      }

      // The phone's microphone: raw 16-bit mono PCM for as long as the phone sends it
      if (req.method === 'POST' && pathname === '/api/mic/stream') {
        need(principal, 'admin', 'device');
        if (!opts.mic) throw new HttpError(404, 'the phone microphone is off on this PC');
        if (!await opts.mic.available()) throw new HttpError(404, 'VB-CABLE is not installed on the PC');
        let done = false;
        const finish = (status: number, body: object) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          line?.close();
          try { send(res, status, body, origin); } catch { /* closed */ }
          req.resume(); // whatever is still on its way is read and thrown away
        };
        const line = opts.mic.open(() => finish(502, { error: 'the PC could not play into VB-CABLE' }));
        if (!line) throw new HttpError(409, 'another phone is already the microphone');
        // under Node's own 5 minute limit for a request; the phone starts the next one, which checks its key again
        const timer = setTimeout(() => finish(200, { ok: true }), 290_000);
        timer.unref();
        req.on('data', (chunk: Buffer) => { if (!done) line.write(chunk); });
        req.on('end', () => finish(200, { ok: true }));
        req.on('close', () => finish(200, { ok: true }));
        audit.record(principal.id, 'mic.talk', 'started');
        return;
      }

      // The phone's camera: frames (4 byte length, then a JPEG) for as long as the phone sends them
      if (req.method === 'POST' && pathname === '/api/camera/stream') {
        need(principal, 'admin', 'device');
        if (!opts.camera) throw new HttpError(404, 'the phone camera is off on this PC');
        let done = false;
        const finish = (status: number, body: object) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          line?.close();
          try { send(res, status, body, origin); } catch { /* closed */ }
          req.resume();
        };
        const line = opts.camera.open();
        if (!line) throw new HttpError(409, 'another phone is already the camera');
        const timer = setTimeout(() => finish(200, { ok: true }), 290_000);
        timer.unref();
        req.on('data', (chunk: Buffer) => { if (!done && !line.write(chunk)) finish(400, { error: 'not camera frames' }); });
        req.on('end', () => finish(200, { ok: true }));
        req.on('close', () => finish(200, { ok: true }));
        audit.record(principal.id, 'camera.stream', 'started');
        return;
      }

      // the phone app that came with this copy, for a phone on Wi-Fi to update itself from
      if (req.method === 'GET' && req.url === '/api/app.apk') {
        if (principal.role !== 'admin' && principal.role !== 'device') throw new HttpError(403, 'forbidden for this credential');
        const app = opts.app?.();
        if (!app) throw new HttpError(404, 'not found');
        const size = statSync(app.apk).size;
        audit.record(principal.id, 'app.download', app.name);
        res.writeHead(200, { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Length': size, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        createReadStream(app.apk).pipe(res);
        return;
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const [status, body] = await route(req, principal, url);
      send(res, status, body, origin);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message }, origin);
      else {
        opts.reports?.add('error', 'pc', (e as Error)?.message ?? String(e), (e as Error)?.stack);
        send(res, 500, { error: 'internal error' }, origin);
      }
    }
  }

  const server = createServer((req, res) => { void handle(req, res, 'loopback'); });

  function wifiContext() {
    const w = opts.wifi!;
    const { key, cert, renewed } = w.pki.ensureServerCert(w.hosts);
    return {
      renewed,
      options: {
        key,
        cert,
        ca: w.pki.caPem(),
        requestCert: true, // the phone MUST present a client certificate...
        rejectUnauthorized: true, // ...from our CA, or the handshake fails before any request is read
        minVersion: 'TLSv1.2' as const,
      },
    };
  }

  return {
    server,
    get wifiServer() { return wifiServer; },
    credentials,
    auditPath,
    listenWifi: () =>
      new Promise((resolvePort, reject) => {
        if (!opts.wifi) { reject(new Error('Wi-Fi mode is not configured')); return; }
        const ctx = wifiContext();
        const s = createHttpsServer(ctx.options, (req, res) => { void handle(req, res, 'lan'); });
        s.on('tlsClientError', () => { /* handshake refused (no/unknown certificate): nothing to log or answer */ });
        wifiServer = s;
        // renew the server certificate before it expires, without a restart
        certTimer = setInterval(() => {
          try {
            const c = wifiContext();
            if (c.renewed) s.setSecureContext(c.options);
          } catch { /* keep serving with the current certificate */ }
        }, 12 * 3_600_000);
        certTimer.unref();
        s.once('error', reject);
        s.listen(opts.wifi.port ?? 8766, opts.wifi.bind ?? '0.0.0.0', () => {
          const a = s.address();
          resolvePort(typeof a === 'object' && a ? a.port : 0);
        });
      }),
    listen: () =>
      new Promise((resolve, reject) => {
        // After a restart the previous agent can hold the port for a moment: wait for it (up to ~15 s)
        // instead of crashing and being restarted 10 s later.
        let tries = 0;
        const attempt = () => {
          const onError = (e: NodeJS.ErrnoException) => {
            if (e.code === 'EADDRINUSE' && opts.port && ++tries < (opts.listenRetries ?? 30)) {
              if (tries === 1) console.log(`port ${opts.port} is still in use; waiting for it to be free`);
              setTimeout(attempt, opts.listenRetryMs ?? 500);
            } else reject(e);
          };
          server.once('error', onError);
          // Loopback only. There is deliberately no option to bind another interface.
          server.listen(opts.port ?? 0, '127.0.0.1', () => {
            server.off('error', onError);
            const a = server.address();
            resolve(typeof a === 'object' && a ? a.port : 0);
          });
        };
        attempt();
      }),
    pairCode: newPairCode,
    close: () =>
      new Promise((resolve) => {
        if (certTimer) clearInterval(certTimer);
        opts.cameras?.close();
        opts.controls?.close();
        wifiServer?.close();
        wifiServer?.closeAllConnections();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
