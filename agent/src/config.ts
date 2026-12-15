import { validateGames, type GamesConfig } from './games.ts';
import { DISPLAY_NAME } from './displays.ts';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { POWER_ACTIONS, type ControlsConfig, type PowerAction } from './controls.ts';
import { isPingHost } from './local-extras.ts';
import { calendarHostOk, type FeedsConfig } from './online.ts';
import type { Rule } from './rules.ts';
import type { ShortcutDef } from './shortcuts.ts';
import { unquote } from './launch.ts';

// ---- the shape of config.json ------------------------------------------------------------------
export interface AdbConfig { enabled?: boolean; serial?: string | null; openOnConnect?: boolean; fullscreen?: boolean; path?: string | null; browser?: string }
export interface StatsConfig {
  disks?: boolean; network?: boolean; processes?: boolean; gpu?: boolean; battery?: boolean; wifi?: boolean; wifiName?: boolean;
  diskPaths?: string[];
  ping?: { name: string; host: string }[];
  docker?: { enabled?: boolean; command?: string };
  deviceBatteries?: boolean;
}
/** Where each widget sits on the phone. Widgets are named by the panel; the agent only checks the shape. */
/** Pages are the owner's own: up to 8, each named by a short id. The first five ids are what an untouched phone starts with. */
export const MAX_PAGES = 8;
const PAGE_ID = /^[a-z][a-z0-9]{0,11}$/;
export type LayoutSize = 't' | 's' | 'n' | 'w' | 'l' | 'f' | 'x';
export interface LayoutItem { w: string; size?: LayoutSize; x?: number; y?: number; /** free size in grid cells: columns (1 to 8) and rows (1 to 6); wins over `size`. An older layout without `v: 2` counted in cells twice as big. */ cols?: number; rows?: number; hidden?: boolean; opts?: Record<string, string | number | boolean> }
export interface LayoutConfig {
  /** 2 = the finer grid (8 columns by 4 rows on a landscape screen) */
  v?: 2;
  pages: Record<string, LayoutItem[]>;
  /** the order the phone swipes through them (pages missing here follow, in the order of `pages`) */
  order?: string[];
  /** optional names; a page without one is just "Page 1", "Page 2", ... by position */
  names?: Record<string, string>;
}
export interface CameraItem { id: string; name: string; url: string }
export interface CamerasConfig { path?: string | null; items?: CameraItem[] }
export interface WifiConfig { enabled?: boolean; port?: number; bind?: string; /** let paired phones learn this PC's network card address, so they can wake it (Wake-on-LAN) */ wake?: boolean }
export interface AppConfig {
  shortcuts?: ShortcutDef[];
  rules?: Rule[];
  adb?: AdbConfig;
  stats?: StatsConfig;
  wifi?: WifiConfig;
  controls?: ControlsConfig;
  feeds?: FeedsConfig;
  cameras?: CamerasConfig;
  layout?: LayoutConfig;
  display?: DisplayConfig;
  updates?: { auto?: boolean };
  games?: GamesConfig;
}

/** How widgets show the time, shared by every phone: set on the Settings page, or from a phone's own settings sheet. */
/** the wallpapers behind the Frosted Glass style (panel/src/art-glass*.css); drift, the slowly moving light, is the default */
export const WALLPAPERS = ['drift', 'dusk', 'ocean', 'ember', 'forest', 'rose', 'graphite'] as const;
export const PILLS = ['weather', 'prayer', 'system', 'now-playing', 'sound', 'shortcuts'] as const;
export interface DisplayConfig { /** shortcut keys with only the app's icon, or only the name; both when unset */ shortcutLook?: 'icon' | 'label'; /** the pill row above every page, chosen on the PC */ pills?: (typeof PILLS)[number][]; wallpaper?: (typeof WALLPAPERS)[number]; clock24?: boolean; clockFace?: 'digital' | 'analog' | 'words'; worldClocks?: string[]; /** parts of the built-in game page left out (false); all are shown by default */ game?: Partial<Record<GamePart, boolean>> & { playing?: SidePart[]; idle?: SidePart[] } }
export const GAME_PARTS = ['art', 'perf', 'highlights', 'keys', 'sound', 'friends', 'library'] as const;
export type GamePart = (typeof GAME_PARTS)[number];
/** the right-hand side of the game page, in the owner's order: one list while playing, one when idle */
export const SIDE_PLAYING = ['keys', 'sound', 'music', 'friends', 'achievements', 'session', 'library'] as const;
export const SIDE_IDLE = ['library', 'history', 'sound', 'music', 'friends'] as const;
/** a game page part, or "w:" and the name of any widget */
export type SidePart = (typeof SIDE_PLAYING)[number] | (typeof SIDE_IDLE)[number] | `w:${string}`;
const SIDE_WIDGET = /^w:[a-z0-9][a-z0-9-]{0,39}$/;

export interface Validation { config: AppConfig; errors: string[]; warnings: string[] }

// ---- validation ------------------------------------------------------------------------------------
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const CTRL = /[\u0000-\u001f\u007f]/;

export class Problems {
  errors: string[] = [];
  warnings: string[] = [];
  err(path: string, msg: string) { this.errors.push(`${path}: ${msg}`); }
  warn(path: string, msg: string) { this.warnings.push(`${path}: ${msg}`); }
}

function onlyKeys(o: Obj, allowed: string[], path: string, p: Problems) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.err(`${path}${path ? '.' : ''}${k}`, 'unknown setting');
}
function bool(v: unknown, path: string, p: Problems): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'boolean') { p.err(path, 'must be true or false'); return undefined; }
  return v;
}
function text(v: unknown, path: string, p: Problems, o: { min?: number; max: number; re?: RegExp; what?: string; required?: boolean }): string | undefined {
  if (v === undefined) {
    if (o.required) p.err(path, 'is required');
    return undefined;
  }
  if (typeof v !== 'string' || v.length < (o.min ?? 1) || v.length > o.max || CTRL.test(v) || (o.re && !o.re.test(v))) {
    p.err(path, o.what ?? `must be text of ${o.min ?? 1} to ${o.max} characters`);
    return undefined;
  }
  return v;
}
function int(v: unknown, path: string, p: Problems, min: number, max: number): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) { p.err(path, `must be a whole number from ${min} to ${max}`); return undefined; }
  return v;
}
function num(v: unknown, path: string, p: Problems, min: number, max: number): number | undefined {
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) { p.err(path, `must be a number from ${min} to ${max}`); return undefined; }
  return v;
}
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,31}$/;
const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

/** Camera streams are pulled by the agent, so only addresses on your own network are accepted: never a public host. */
export function cameraUrlOk(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if ((u.protocol !== 'rtsp:' && u.protocol !== 'rtsps:') || raw.length > 500 || CTRL.test(raw)) return false;
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (m.slice(1).some((x) => Number(x) > 255)) return false;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (h.includes(':')) return h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h);
  return /^[a-z0-9-]+\.(local|lan|home|internal)$/.test(h);
}

/** Checks the shared display choices. Used by config.json and by the phone's own settings sheet. */
export function validateDisplay(input: unknown, p: Problems, at = 'display'): DisplayConfig | undefined {
  if (!isObj(input)) { p.err(at, 'must be an object'); return undefined; }
  onlyKeys(input, ['clock24', 'clockFace', 'worldClocks', 'game', 'wallpaper', 'pills', 'shortcutLook'], at, p);
  const out: DisplayConfig = {};
  if (input.shortcutLook !== undefined) {
    if (input.shortcutLook === 'icon' || input.shortcutLook === 'label') out.shortcutLook = input.shortcutLook;
    else p.err(`${at}.shortcutLook`, 'must be icon or label');
  }
  if (input.pills !== undefined) {
    if (Array.isArray(input.pills) && input.pills.every((x) => (PILLS as readonly unknown[]).includes(x))) out.pills = PILLS.filter((x) => (input.pills as unknown[]).includes(x));
    else p.err(`${at}.pills`, `must be a list of ${PILLS.join(', ')}`);
  }
  if (input.wallpaper !== undefined) {
    if ((WALLPAPERS as readonly unknown[]).includes(input.wallpaper)) out.wallpaper = input.wallpaper as DisplayConfig['wallpaper'];
    else p.err(`${at}.wallpaper`, `must be one of ${WALLPAPERS.join(', ')}`);
  }
  const c24 = bool(input.clock24, `${at}.clock24`, p);
  if (c24 !== undefined) out.clock24 = c24;
  if (input.clockFace !== undefined) {
    if (input.clockFace === 'digital' || input.clockFace === 'analog' || input.clockFace === 'words') out.clockFace = input.clockFace;
    else p.err(`${at}.clockFace`, 'must be digital, analog or words');
  }
  if (input.worldClocks !== undefined) {
    const list = input.worldClocks;
    const zoneOk = (z: unknown) => { if (typeof z !== 'string' || !/^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}(@[A-Za-z][A-Za-z .'\-]{0,23})?$/.test(z) || z.length > 64) return false; try { new Intl.DateTimeFormat('en', { timeZone: z.split('@')[0] }); return true; } catch { return false; } };
    if (!Array.isArray(list) || list.length > 6 || !list.every(zoneOk)) p.err(`${at}.worldClocks`, 'must be up to six time zones, like Europe/London');
    else out.worldClocks = list as string[];
  }
  if (input.game !== undefined) {
    if (!isObj(input.game)) p.err(`${at}.game`, 'must be an object');
    else {
      onlyKeys(input.game, [...GAME_PARTS, 'playing', 'idle'], `${at}.game`, p);
      const game: NonNullable<DisplayConfig['game']> = {};
      for (const [k, parts] of [['playing', SIDE_PLAYING], ['idle', SIDE_IDLE]] as const) {
        const v = input.game[k];
        if (v === undefined) continue;
        if (!Array.isArray(v) || v.length > 8 || new Set(v).size !== v.length || !v.every((x) => (parts as readonly unknown[]).includes(x) || (typeof x === 'string' && SIDE_WIDGET.test(x)))) p.err(`${at}.game.${k}`, `must be a list of ${parts.join(', ')} (each once)`);
        else game[k] = v as SidePart[];
      }
      for (const k of GAME_PARTS) { const v = bool(input.game[k], `${at}.game.${k}`, p); if (v !== undefined) game[k] = v; }
      if (Object.keys(game).length) out.game = game;
    }
  }
  return out;
}

/** Checks the arrangement of widgets. Used by config.json and by the phone's own "edit layout" endpoint. */
export function validateLayout(input: unknown, p: Problems, at = 'layout'): LayoutConfig | undefined {
  if (!isObj(input)) { p.err(at, 'must be an object'); return undefined; }
  onlyKeys(input, ['pages', 'v', 'order', 'names'], at, p);
  if (input.v !== undefined && input.v !== 2) p.err(`${at}.v`, 'must be 2');
  const out: LayoutConfig = input.v === 2 ? { v: 2, pages: {} } : { pages: {} };
  if (input.pages !== undefined && !isObj(input.pages)) { p.err(`${at}.pages`, 'must be an object'); return undefined; }
  const seen = new Set<string>();
  for (const [page, list] of Object.entries(input.pages ?? {})) {
    const pa = `${at}.pages.${page}`;
    if (!PAGE_ID.test(page)) { p.err(pa, 'is not a valid page name'); continue; }
    if (Object.keys(out.pages).length >= MAX_PAGES) { p.err(`${at}.pages`, `can have at most ${MAX_PAGES} pages`); break; }
    if (!Array.isArray(list) || list.length > 100) { p.err(pa, 'must be a list of at most 100 widgets'); continue; }
    const items: LayoutItem[] = [];
    list.forEach((it, i) => {
      const ia = `${pa}[${i}]`;
      if (!isObj(it)) return p.err(ia, 'must be an object');
      onlyKeys(it, ['w', 'size', 'cols', 'rows', 'x', 'y', 'hidden', 'opts'], ia, p);
      const w = text(it.w, `${ia}.w`, p, { max: 40, re: /^[a-z0-9][a-z0-9-]{0,39}$/, what: 'must be a widget name', required: true });
      const dup = !!w && seen.has(w);
      if (dup) p.err(`${ia}.w`, `"${w}" is placed twice`);
      if (w) seen.add(w);
      if (it.size !== undefined && !['t', 's', 'n', 'w', 'l', 'f', 'x'].includes(it.size as string)) p.err(`${ia}.size`, 'must be "t", "s", "n", "w", "l", "f" or "x"');
      const hidden = bool(it.hidden, `${ia}.hidden`, p);
      let opts: LayoutItem['opts'];
      if (it.opts !== undefined) {
        if (!isObj(it.opts) || Object.keys(it.opts).length > 8) p.err(`${ia}.opts`, 'must be an object with at most 8 options');
        else {
          opts = {};
          for (const [k, v] of Object.entries(it.opts)) {
            const okVal = typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v.length <= 40 && !CTRL.test(v));
            if (!/^[a-zA-Z][a-zA-Z0-9]{0,23}$/.test(k) || !okVal) p.err(`${ia}.opts.${k.slice(0, 24)}`, 'is not a valid option');
            else opts[k] = v as string | number | boolean;
          }
        }
      }
      const size = (['t', 's', 'n', 'w', 'l', 'f', 'x'] as const).find((z) => z === it.size);
      const cols = int(it.cols, `${ia}.cols`, p, 1, 8);
      const rows = int(it.rows, `${ia}.rows`, p, 1, 6);
      // a cell the owner chose: column 0 to 7, row 0 downwards; one without the other means nothing
      const x = int(it.x, `${ia}.x`, p, 0, 7);
      const y = int(it.y, `${ia}.y`, p, 0, 99);
      if ((it.x === undefined) !== (it.y === undefined)) p.err(`${ia}.x`, 'needs both "x" and "y"');
      if (w && !dup) items.push(clean({ w, size, cols, rows, x, y, hidden: hidden || undefined, opts: opts && Object.keys(opts).length ? opts : undefined }) as LayoutItem);
    });
    out.pages[page] = items;
  }
  if (input.order !== undefined) {
    if (!Array.isArray(input.order) || input.order.length > MAX_PAGES || input.order.some((k) => typeof k !== 'string' || !PAGE_ID.test(k))) p.err(`${at}.order`, 'must be a list of page names');
    else {
      const seenOrder = new Set<string>();
      out.order = (input.order as string[]).filter((k) => k in out.pages && !seenOrder.has(k) && !!seenOrder.add(k));
    }
  }
  if (input.names !== undefined) {
    if (!isObj(input.names)) p.err(`${at}.names`, 'must be an object');
    else {
      const names: Record<string, string> = {};
      for (const [k, v] of Object.entries(input.names)) {
        if (!(k in out.pages)) continue;
        const nm = text(v, `${at}.names.${k}`, p, { max: 20, what: 'must be 1 to 20 characters' });
        if (nm) names[k] = nm;
      }
      if (Object.keys(names).length) out.names = names;
    }
  }
  return out;
}

export function validateConfig(input: unknown, ctx: { mainPort: number }): Validation {
  const p = new Problems();
  const out: AppConfig = {};
  if (!isObj(input)) { p.err('config', 'must be a JSON object'); return { config: out, errors: p.errors, warnings: p.warnings }; }
  onlyKeys(input, ['shortcuts', 'rules', 'adb', 'stats', 'wifi', 'controls', 'feeds', 'cameras', 'layout', 'display', 'games', 'updates'], '', p);

  if (input.games !== undefined) {
    const g = validateGames(input.games, (at, msg) => p.err(at, msg));
    if (g && Object.keys(g).length) out.games = g;
  }

  // shortcuts
  const ids = new Set<string>();
  if (input.shortcuts !== undefined) {
    if (!Array.isArray(input.shortcuts) || input.shortcuts.length > 60) p.err('shortcuts', 'must be a list of at most 60 shortcuts');
    else {
      out.shortcuts = [];
      input.shortcuts.forEach((s, i) => {
        const at = `shortcuts[${i}]`;
        if (!isObj(s)) return p.err(at, 'must be an object');
        onlyKeys(s, ['id', 'label', 'file', 'args', 'danger', 'webhookSafe'], at, p);
        const id = text(s.id, `${at}.id`, p, { max: 32, re: /^[a-z0-9-]{1,32}$/, what: 'must be 1 to 32 lowercase letters, digits or dashes', required: true });
        if (id && ids.has(id)) p.err(`${at}.id`, `"${id}" is used twice`);
        if (id) ids.add(id);
        const label = text(s.label, `${at}.label`, p, { max: 40, required: true });
        const rawFile = text(s.file, `${at}.file`, p, { max: 260, what: 'the program to run is required (up to 260 characters)', required: true });
        const file = rawFile && unquote(rawFile); // "Copy as path" in Explorer adds quotes; the program path never contains them
        if (file && file.includes('"')) p.err(`${at}.file`, 'the program path cannot contain quote marks');
        let args: string[] | undefined;
        if (s.args !== undefined) {
          if (!Array.isArray(s.args) || s.args.length > 20 || s.args.some((a) => typeof a !== 'string' || a.length > 500 || CTRL.test(a))) p.err(`${at}.args`, 'must be a list of up to 20 text values');
          else args = s.args as string[];
        }
        const danger = s.danger === undefined ? 'safe' : s.danger;
        if (danger !== 'safe' && danger !== 'confirm') p.err(`${at}.danger`, 'must be "safe" or "confirm"');
        const webhookSafe = bool(s.webhookSafe, `${at}.webhookSafe`, p);
        if (danger === 'confirm' && webhookSafe) p.err(`${at}.webhookSafe`, 'a shortcut that needs confirmation can never be triggered by a webhook');
        if (id && label && file && (danger === 'safe' || danger === 'confirm')) out.shortcuts!.push(clean({ id, label, file, args, danger, webhookSafe }) as ShortcutDef);
      });
    }
  }

  // rules
  if (input.rules !== undefined) {
    if (!Array.isArray(input.rules) || input.rules.length > 30) p.err('rules', 'must be a list of at most 30 rules');
    else {
      out.rules = [];
      input.rules.forEach((r, i) => {
        const at = `rules[${i}]`;
        if (!isObj(r)) return p.err(at, 'must be an object');
        onlyKeys(r, ['when', 'run', 'cooldownMs'], at, p);
        if (!isObj(r.when)) return p.err(`${at}.when`, 'must have a key and a value to match');
        onlyKeys(r.when, ['key', 'equals'], `${at}.when`, p);
        const key = text(r.when.key, `${at}.when.key`, p, { max: 64, re: /^[A-Za-z0-9._-]{1,64}$/, what: 'letters, digits, dots, underscores or dashes (up to 64)', required: true });
        const equals = text(r.when.equals, `${at}.when.equals`, p, { min: 0, max: 256, required: true });
        const run = text(r.run, `${at}.run`, p, { max: 32, required: true });
        const cooldownMs = int(r.cooldownMs, `${at}.cooldownMs`, p, 0, 86_400_000);
        if (run && !ids.has(run)) p.err(`${at}.run`, `there is no shortcut "${run}"`);
        else if (run && Array.isArray(out.shortcuts)) {
          const sc = out.shortcuts.find((s) => s.id === run);
          if (sc && !sc.webhookSafe) p.warn(`${at}.run`, `"${run}" is not marked webhook-safe, so this rule will never run it`);
        }
        if (key && equals !== undefined && run) out.rules!.push(clean({ when: { key, equals }, run, cooldownMs }) as Rule);
      });
    }
  }

  // adb
  if (input.adb !== undefined) {
    if (!isObj(input.adb)) p.err('adb', 'must be an object');
    else {
      const a = input.adb;
      onlyKeys(a, ['enabled', 'serial', 'openOnConnect', 'fullscreen', 'path', 'browser'], 'adb', p);
      const serial = a.serial === null ? null : text(a.serial, 'adb.serial', p, { max: 64, re: /^[A-Za-z0-9._:-]{1,64}$/, what: 'letters, digits and . _ : - only' });
      const path = a.path === null ? null : text(a.path, 'adb.path', p, { max: 260 });
      out.adb = clean({
        enabled: bool(a.enabled, 'adb.enabled', p), serial, openOnConnect: bool(a.openOnConnect, 'adb.openOnConnect', p), fullscreen: bool(a.fullscreen, 'adb.fullscreen', p), path,
        browser: text(a.browser, 'adb.browser', p, { max: 80, re: /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/, what: 'an Android package name like com.android.chrome' }),
      });
    }
  }

  // stats
  if (input.stats !== undefined) {
    if (!isObj(input.stats)) p.err('stats', 'must be an object');
    else {
      const s = input.stats;
      onlyKeys(s, ['disks', 'network', 'processes', 'gpu', 'battery', 'wifi', 'wifiName', 'diskPaths', 'ping', 'docker', 'deviceBatteries'], 'stats', p);
      let diskPaths: string[] | undefined;
      if (s.diskPaths !== undefined) {
        if (!Array.isArray(s.diskPaths) || s.diskPaths.length > 8 || s.diskPaths.some((d) => typeof d !== 'string' || !d || d.length > 260 || CTRL.test(d))) p.err('stats.diskPaths', 'must be a list of up to 8 drive or folder paths');
        else diskPaths = s.diskPaths as string[];
      }
      let ping: { name: string; host: string }[] | undefined;
      if (s.ping !== undefined) {
        if (!Array.isArray(s.ping) || s.ping.length > 6) p.err('stats.ping', 'must be a list of at most 6 hosts');
        else {
          ping = [];
          s.ping.forEach((h, i) => {
            const at = `stats.ping[${i}]`;
            if (!isObj(h)) return p.err(at, 'must have a name and a host');
            onlyKeys(h, ['name', 'host'], at, p);
            const host = text(h.host, `${at}.host`, p, { max: 253, what: 'must be a host name or IP address', required: true });
            if (host && !isPingHost(host)) p.err(`${at}.host`, 'must be a plain host name or IP address');
            const name = text(h.name, `${at}.name`, p, { max: 24, required: true });
            if (host && isPingHost(host) && name) ping!.push({ name, host });
          });
        }
      }
      let docker: StatsConfig['docker'];
      if (s.docker !== undefined) {
        if (!isObj(s.docker)) p.err('stats.docker', 'must be an object');
        else {
          onlyKeys(s.docker, ['enabled', 'command'], 'stats.docker', p);
          docker = clean({ enabled: bool(s.docker.enabled, 'stats.docker.enabled', p), command: text(s.docker.command, 'stats.docker.command', p, { max: 260 }) });
        }
      }
      out.stats = clean({
        disks: bool(s.disks, 'stats.disks', p), network: bool(s.network, 'stats.network', p), processes: bool(s.processes, 'stats.processes', p),
        gpu: bool(s.gpu, 'stats.gpu', p), battery: bool(s.battery, 'stats.battery', p), wifi: bool(s.wifi, 'stats.wifi', p), wifiName: bool(s.wifiName, 'stats.wifiName', p),
        diskPaths, ping, docker, deviceBatteries: bool(s.deviceBatteries, 'stats.deviceBatteries', p),
      });
    }
  }

  // wifi
  if (input.wifi !== undefined) {
    if (!isObj(input.wifi)) p.err('wifi', 'must be an object');
    else {
      const w = input.wifi;
      onlyKeys(w, ['enabled', 'port', 'bind', 'wake'], 'wifi', p);
      const port = int(w.port, 'wifi.port', p, 1024, 65535);
      if (port === ctx.mainPort) p.err('wifi.port', `must differ from the main port (${ctx.mainPort})`);
      const bind = text(w.bind, 'wifi.bind', p, { max: 15, re: IPV4, what: 'must be an IPv4 address such as 0.0.0.0 or 192.168.1.20' });
      out.wifi = clean({ enabled: bool(w.enabled, 'wifi.enabled', p), port: port === ctx.mainPort ? undefined : port, bind, wake: bool(w.wake, 'wifi.wake', p) });
    }
  }

  // controls
  if (input.controls !== undefined) {
    if (!isObj(input.controls)) p.err('controls', 'must be an object');
    else {
      const c = input.controls;
      onlyKeys(c, ['media', 'kill', 'audio', 'nowPlaying', 'audioDevices', 'cameraAccess', 'docker', 'power', 'steam', 'gameKeys', 'fps', 'screen', 'screenInput', 'screenMain', 'screenDisplay', 'sound', 'mic', 'phoneCamera'], 'controls', p);
      let kill: ControlsConfig['kill'];
      if (c.kill !== undefined) {
        if (!isObj(c.kill)) p.err('controls.kill', 'must be an object');
        else {
          onlyKeys(c.kill, ['enabled', 'allow'], 'controls.kill', p);
          let allow: string[] | undefined;
          if (c.kill.allow !== undefined) {
            if (!Array.isArray(c.kill.allow) || c.kill.allow.length > 30 || c.kill.allow.some((n) => typeof n !== 'string' || !NAME_RE.test(n))) p.err('controls.kill.allow', 'must be a list of up to 30 program names');
            else allow = c.kill.allow as string[];
          }
          kill = clean({ enabled: bool(c.kill.enabled, 'controls.kill.enabled', p), allow });
        }
      }
      let dockerCtl: ControlsConfig['docker'];
      if (c.docker !== undefined) {
        if (!isObj(c.docker)) p.err('controls.docker', 'must be an object');
        else {
          onlyKeys(c.docker, ['enabled', 'allow'], 'controls.docker', p);
          let allow: string[] | undefined;
          if (c.docker.allow !== undefined) {
            if (!Array.isArray(c.docker.allow) || c.docker.allow.length > 30 || c.docker.allow.some((n) => typeof n !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(n))) p.err('controls.docker.allow', 'must be a list of up to 30 container names');
            else allow = c.docker.allow as string[];
          }
          dockerCtl = clean({ enabled: bool(c.docker.enabled, 'controls.docker.enabled', p), allow });
        }
      }
      let power: ControlsConfig['power'];
      if (c.power !== undefined) {
        if (!isObj(c.power)) p.err('controls.power', 'must be an object');
        else {
          onlyKeys(c.power, ['enabled', 'actions'], 'controls.power', p);
          let actions: PowerAction[] | undefined;
          if (c.power.actions !== undefined) {
            if (!Array.isArray(c.power.actions) || c.power.actions.length > 4 || c.power.actions.some((a) => !POWER_ACTIONS.includes(a as PowerAction)) || new Set(c.power.actions).size !== c.power.actions.length) p.err('controls.power.actions', `must be a list of ${POWER_ACTIONS.join(', ')} (each once)`);
            else actions = c.power.actions as PowerAction[];
          }
          power = clean({ enabled: bool(c.power.enabled, 'controls.power.enabled', p), actions });
        }
      }
      out.controls = clean({ media: bool(c.media, 'controls.media', p), kill, audio: bool(c.audio, 'controls.audio', p), nowPlaying: bool(c.nowPlaying, 'controls.nowPlaying', p), audioDevices: bool(c.audioDevices, 'controls.audioDevices', p), cameraAccess: bool(c.cameraAccess, 'controls.cameraAccess', p), steam: bool(c.steam, 'controls.steam', p), gameKeys: bool(c.gameKeys, 'controls.gameKeys', p), fps: bool(c.fps, 'controls.fps', p), screen: bool(c.screen, 'controls.screen', p), screenInput: bool(c.screenInput, 'controls.screenInput', p), screenMain: bool(c.screenMain, 'controls.screenMain', p), screenDisplay: typeof c.screenDisplay === 'string' && DISPLAY_NAME.test(c.screenDisplay) ? c.screenDisplay : undefined, docker: dockerCtl, power, sound: bool(c.sound, 'controls.sound', p), mic: bool(c.mic, 'controls.mic', p), phoneCamera: bool(c.phoneCamera, 'controls.phoneCamera', p) });
    }
  }

  // whether an installed copy puts new releases on by itself (on unless switched off)
  if (input.updates !== undefined) {
    if (!isObj(input.updates)) p.err('updates', 'must be an object');
    else {
      onlyKeys(input.updates, ['auto'], 'updates', p);
      out.updates = clean({ auto: bool(input.updates.auto, 'updates.auto', p) });
    }
  }

  // display (clock style and world clocks, the same on every phone)
  if (input.display !== undefined) {
    const dsp = validateDisplay(input.display, p);
    if (dsp) out.display = dsp;
  }

  // layout (where each widget sits on the phone)
  if (input.layout !== undefined) {
    const l = validateLayout(input.layout, p);
    if (l) out.layout = l;
  }

  // cameras (live video from cameras on your own network)
  if (input.cameras !== undefined) {
    if (!isObj(input.cameras)) p.err('cameras', 'must be an object');
    else {
      const c = input.cameras;
      onlyKeys(c, ['path', 'items'], 'cameras', p);
      const path = c.path === null ? null : text(c.path, 'cameras.path', p, { max: 260 });
      const items: CameraItem[] = [];
      if (c.items !== undefined) {
        if (!Array.isArray(c.items) || c.items.length > 4) p.err('cameras.items', 'must be a list of at most 4 cameras');
        else {
          const seen = new Set<string>();
          c.items.forEach((it, i) => {
            const at = `cameras.items[${i}]`;
            if (!isObj(it)) return p.err(at, 'must have an id, a name and a stream address');
            onlyKeys(it, ['id', 'name', 'url'], at, p);
            const id = text(it.id, `${at}.id`, p, { max: 24, re: /^[a-z0-9-]{1,24}$/, what: 'must be 1 to 24 lowercase letters, digits or dashes', required: true });
            const dup = !!id && seen.has(id);
            if (dup) p.err(`${at}.id`, `"${id}" is used twice`);
            if (id) seen.add(id);
            const name = text(it.name, `${at}.name`, p, { max: 24, required: true });
            const url = text(it.url, `${at}.url`, p, { max: 500, required: true });
            if (url && !cameraUrlOk(url)) p.err(`${at}.url`, 'must be an rtsp:// or rtsps:// address on your own network (a private, loopback or link-local address)');
            if (id && !dup && name && url && cameraUrlOk(url)) items.push({ id, name, url });
          });
        }
      }
      out.cameras = clean({ path, items });
    }
  }

  // feeds
  if (input.feeds !== undefined) {
    if (!isObj(input.feeds)) p.err('feeds', 'must be an object');
    else {
      const f = input.feeds;
      onlyKeys(f, ['weather', 'prayer', 'currency', 'crypto', 'news', 'calendar', 'steam'], 'feeds', p);
      const feeds: FeedsConfig = {};
      if (f.weather !== undefined) {
        if (!isObj(f.weather)) p.err('feeds.weather', 'must be an object');
        else {
          const w = f.weather;
          onlyKeys(w, ['latitude', 'longitude', 'name', 'units', 'airQuality'], 'feeds.weather', p);
          const latitude = num(w.latitude, 'feeds.weather.latitude', p, -90, 90);
          const longitude = num(w.longitude, 'feeds.weather.longitude', p, -180, 180);
          if (w.units !== undefined && w.units !== 'metric' && w.units !== 'imperial') p.err('feeds.weather.units', 'must be "metric" or "imperial"');
          if (latitude === undefined || longitude === undefined) { if (!p.errors.some((e) => e.startsWith('feeds.weather'))) p.err('feeds.weather', 'needs a latitude and a longitude'); }
          else feeds.weather = clean({ latitude, longitude, name: text(w.name, 'feeds.weather.name', p, { max: 40 }), units: w.units as 'metric' | 'imperial' | undefined, airQuality: bool(w.airQuality, 'feeds.weather.airQuality', p) });
        }
      }
      if (f.prayer !== undefined) {
        if (!isObj(f.prayer)) p.err('feeds.prayer', 'must be an object');
        else {
          const w = f.prayer;
          onlyKeys(w, ['latitude', 'longitude', 'method', 'name'], 'feeds.prayer', p);
          const latitude = num(w.latitude, 'feeds.prayer.latitude', p, -90, 90);
          const longitude = num(w.longitude, 'feeds.prayer.longitude', p, -180, 180);
          const method = int(w.method, 'feeds.prayer.method', p, 0, 99);
          if ((latitude === undefined || longitude === undefined) && !feeds.weather) p.err('feeds.prayer', 'needs its own latitude and longitude, or a weather location to borrow');
          feeds.prayer = clean({ latitude, longitude, method, name: text(w.name, 'feeds.prayer.name', p, { max: 40 }) });
        }
      }
      if (f.currency !== undefined) {
        if (!isObj(f.currency)) p.err('feeds.currency', 'must be an object');
        else {
          onlyKeys(f.currency, ['base', 'symbols'], 'feeds.currency', p);
          const base = text(f.currency.base, 'feeds.currency.base', p, { max: 3, re: /^[A-Z]{3}$/, what: 'must be a 3-letter code like USD', required: true });
          const sy = f.currency.symbols;
          if (!Array.isArray(sy) || !sy.length || sy.length > 8 || sy.some((s) => typeof s !== 'string' || !/^[A-Z]{3}$/.test(s))) p.err('feeds.currency.symbols', 'must be 1 to 8 three-letter codes');
          else if (base) feeds.currency = { base, symbols: sy as string[] };
        }
      }
      if (f.crypto !== undefined) {
        if (!isObj(f.crypto)) p.err('feeds.crypto', 'must be an object');
        else {
          onlyKeys(f.crypto, ['ids', 'vs'], 'feeds.crypto', p);
          const ids2 = f.crypto.ids;
          if (!Array.isArray(ids2) || !ids2.length || ids2.length > 10 || ids2.some((s) => typeof s !== 'string' || !/^[a-z0-9-]{1,40}$/.test(s))) p.err('feeds.crypto.ids', 'must be 1 to 10 coin ids like "bitcoin"');
          else feeds.crypto = clean({ ids: ids2 as string[], vs: text(f.crypto.vs, 'feeds.crypto.vs', p, { max: 5, re: /^[a-z]{3,5}$/, what: 'must be lowercase letters like "usd"' }) });
        }
      }
      if (f.news !== undefined) {
        if (!isObj(f.news)) p.err('feeds.news', 'must be an object');
        else { onlyKeys(f.news, ['count'], 'feeds.news', p); feeds.news = clean({ count: int(f.news.count, 'feeds.news.count', p, 1, 8) }); }
      }
      if (f.calendar !== undefined) {
        if (!isObj(f.calendar)) p.err('feeds.calendar', 'must be an object');
        else {
          const c = f.calendar;
          onlyKeys(c, ['url', 'days', 'maxEvents'], 'feeds.calendar', p);
          let url: string | undefined;
          try {
            const u = new URL(String(c.url));
            if (u.protocol !== 'https:' || u.username || u.password || !calendarHostOk(u.hostname) || String(c.url).length > 2000) throw new Error();
            url = String(c.url);
          } catch { p.err('feeds.calendar.url', 'must be an https link to a public host'); }
          const days = int(c.days, 'feeds.calendar.days', p, 1, 30);
          const maxEvents = int(c.maxEvents, 'feeds.calendar.maxEvents', p, 1, 8);
          if (url) feeds.calendar = clean({ url, days, maxEvents });
        }
      }
      if (f.steam !== undefined) {
        if (!isObj(f.steam)) p.err('feeds.steam', 'must be an object');
        else {
          onlyKeys(f.steam, ['key'], 'feeds.steam', p);
          const key = typeof f.steam.key === 'string' ? f.steam.key.trim().toUpperCase() : '';
          if (!/^[0-9A-F]{32}$/.test(key)) p.err('feeds.steam.key', 'must be a Steam Web API key: 32 letters and numbers (0-9, A-F)');
          else feeds.steam = { key };
        }
      }
      out.feeds = feeds;
    }
  }
  return { config: out, errors: p.errors, warnings: p.warnings };
}

// ---- what a change means, in plain language ----------------------------------------------------
export interface Change { area: string; text: string; danger: boolean }

const flat = (v: unknown, prefix = '', acc: Record<string, unknown> = {}): Record<string, unknown> => {
  if (isObj(v)) for (const [k, x] of Object.entries(v)) flat(x, prefix ? `${prefix}.${k}` : k, acc);
  else acc[prefix] = v;
  return acc;
};
const show = (v: unknown) => (v === undefined ? 'not set' : Array.isArray(v) ? (v.length ? v.map((x) => (isObj(x) ? JSON.stringify(x) : String(x))).join(', ') : 'none') : String(v));
const cmdLine = (s: ShortcutDef) => [s.file, ...(s.args ?? [])].join(' ');

export function describeChanges(before: AppConfig, after: AppConfig): Change[] {
  const out: Change[] = [];
  const bs = new Map((before.shortcuts ?? []).map((s) => [s.id, s]));
  const as_ = new Map((after.shortcuts ?? []).map((s) => [s.id, s]));
  for (const [id, s] of as_) {
    const o = bs.get(id);
    if (!o) out.push({ area: 'Shortcuts', text: `Add "${s.label}" (${id}): runs ${cmdLine(s)}${s.danger === 'confirm' ? ' [needs confirmation]' : ''}${s.webhookSafe ? ' [may be run by webhook rules]' : ''}`, danger: true });
    else {
      if (cmdLine(o) !== cmdLine(s)) out.push({ area: 'Shortcuts', text: `"${s.label}" (${id}) now runs ${cmdLine(s)} (was ${cmdLine(o)})`, danger: true });
      if (o.danger !== s.danger) out.push({ area: 'Shortcuts', text: `"${s.label}" confirmation: ${o.danger} to ${s.danger}`, danger: s.danger === 'safe' });
      if (!!o.webhookSafe !== !!s.webhookSafe) out.push({ area: 'Shortcuts', text: `"${s.label}" may be run by webhook rules: ${!!o.webhookSafe} to ${!!s.webhookSafe}`, danger: !!s.webhookSafe });
      if (o.label !== s.label) out.push({ area: 'Shortcuts', text: `Rename "${o.label}" to "${s.label}"`, danger: false });
    }
  }
  for (const [id, s] of bs) if (!as_.has(id)) out.push({ area: 'Shortcuts', text: `Remove "${s.label}" (${id})`, danger: false });

  const rule = (r: Rule) => `when "${r.when.key}" = "${r.when.equals}" run ${r.run}${r.cooldownMs !== undefined ? ` (cooldown ${r.cooldownMs} ms)` : ''}`;
  const br = new Set((before.rules ?? []).map(rule));
  const ar = new Set((after.rules ?? []).map(rule));
  for (const r of ar) if (!br.has(r)) out.push({ area: 'Rules', text: `Add rule: ${r}`, danger: true });
  for (const r of br) if (!ar.has(r)) out.push({ area: 'Rules', text: `Remove rule: ${r}`, danger: false });

  const SECRET = /(^|\.)(url|key)$/;
  const DANGER: [RegExp, (n: unknown, o: unknown) => boolean][] = [
    [/^controls\.media$/, (n) => n === true],
    [/^controls\.kill\.enabled$/, (n) => n === true],
    [/^controls\.kill\.allow$/, (n, o) => (Array.isArray(n) ? n : []).some((x) => !(Array.isArray(o) ? o : []).includes(x)) || (Array.isArray(o) && o.length > 0 && !(Array.isArray(n) && n.length)) ],
    [/^wifi\.(enabled|bind|port)$/, () => true],
    [/^adb\.path$/, () => true],
    [/^stats\.docker\.(enabled|command)$/, (n) => n !== false],
    [/^controls\.(audio|nowPlaying|audioDevices|cameraAccess|steam|gameKeys|screen|screenInput|screenMain|sound|mic|phoneCamera)$/, (n) => n === true],
    [/^games\.per\.\d+\.(input|fps)$/, (n) => n === true],
    [/^games\.(custom|others)$/, (n) => Array.isArray(n) && n.length > 0],
    [/^controls\.docker\.enabled$/, (n) => n === true],
    [/^controls\.power\.enabled$/, (n) => n === true],
    [/^controls\.power\.actions$/, (n, o) => (Array.isArray(n) ? n : []).some((x) => !(Array.isArray(o) ? o : []).includes(x)) || (Array.isArray(o) && o.length > 0 && !(Array.isArray(n) && n.length))],
    [/^controls\.power\.enabled$/, (n) => n === true],
    [/^controls\.power\.actions$/, (n, o) => (Array.isArray(n) ? n : []).some((x) => !(Array.isArray(o) ? o : []).includes(x)) || (Array.isArray(o) && o.length > 0 && !(Array.isArray(n) && n.length))],
    [/^controls\.docker\.allow$/, (n, o) => (Array.isArray(n) ? n : []).some((x) => !(Array.isArray(o) ? o : []).includes(x)) || (Array.isArray(o) && o.length > 0 && !(Array.isArray(n) && n.length))],
    [/^stats\.deviceBatteries$/, (n) => n === true],
    [/^cameras\.path$/, () => true],
  ];
  const NICE: Record<string, string> = { 'controls.sound': 'let phones hear this PC', 'controls.mic': 'let a phone be the microphone', 'controls.phoneCamera': 'let a phone be the webcam', 'updates.auto': 'install new versions by itself', 'controls.screenMain': 'let the phone see the MAIN screen when Windows has only one display', 'wifi.wake': 'let phones wake this PC', 'display.clock24': '24-hour time', 'display.clockFace': 'clock face', 'display.worldClocks': 'world clocks', 'display.shortcutLook': 'shortcut buttons' };
  for (const area of ['controls', 'wifi', 'adb', 'stats', 'feeds', 'display', 'games', 'updates'] as const) {
    const b = flat(before[area] ?? {}, area);
    const a = flat(after[area] ?? {}, area);
    for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
      if (JSON.stringify(b[key]) === JSON.stringify(a[key])) continue;
      const mask = SECRET.test(key);
      const d = DANGER.some(([re, f]) => re.test(key) && f(a[key], b[key]));
      out.push({
        area: area[0]!.toUpperCase() + area.slice(1),
        text: mask ? `${key.slice(area.length + 1)}: changed (hidden)` : `${NICE[key] ?? key.slice(area.length + 1)}: ${show(b[key])} to ${show(a[key])}`,
        danger: d,
      });
    }
  }
  // layout: a short summary, never dangerous (it only moves tiles around)
  const pageKeys = [...new Set([...Object.keys(before.layout?.pages ?? {}), ...Object.keys(after.layout?.pages ?? {})])];
  const count = (l?: LayoutConfig) => Object.fromEntries(pageKeys.map((pg) => [pg, (l?.pages[pg] ?? []).filter((i) => !i.hidden).length]));
  const lb = count(before.layout);
  const la = count(after.layout);
  if (JSON.stringify(before.layout ?? null) !== JSON.stringify(after.layout ?? null)) {
    const parts = pageKeys.filter((pg) => lb[pg] !== la[pg]).map((pg) => `${pg} ${lb[pg]} to ${la[pg]} widgets`);
    out.push({ area: 'Layout', text: !before.layout ? 'Widgets arranged on the phone (the pages now follow this layout)' : parts.length ? `Widgets shown: ${parts.join(', ')}` : 'Widgets moved or resized', danger: false });
  }
  // cameras: compared by id, and the address is never shown
  const bc = new Map((before.cameras?.items ?? []).map((c) => [c.id, c]));
  const ac = new Map((after.cameras?.items ?? []).map((c) => [c.id, c]));
  for (const [id, c] of ac) {
    const o = bc.get(id);
    if (!o) out.push({ area: 'Cameras', text: `Add camera "${c.name}" (${id}): the agent will pull its video stream and show it on your phone`, danger: true });
    else {
      if (o.url !== c.url) out.push({ area: 'Cameras', text: `"${c.name}" (${id}): stream address changed (hidden)`, danger: true });
      if (o.name !== c.name) out.push({ area: 'Cameras', text: `Rename "${o.name}" to "${c.name}"`, danger: false });
    }
  }
  for (const [id, c] of bc) if (!ac.has(id)) out.push({ area: 'Cameras', text: `Remove camera "${c.name}" (${id})`, danger: false });
  if ((before.cameras?.path ?? null) !== (after.cameras?.path ?? null)) out.push({ area: 'Cameras', text: `ffmpeg program: ${before.cameras?.path ?? 'not set'} to ${after.cameras?.path ?? 'not set'}`, danger: true });
  return out;
}

// ---- the file on disk -------------------------------------------------------------------------------
export class ConfigStore {
  readonly path: string;
  private readonly backupDir: string;
  private readonly mainPort: number;
  private lastStamp = 0;

  constructor(dir: string, mainPort: number) {
    this.path = join(dir, 'config.json');
    this.backupDir = join(dir, 'config-backups');
    this.mainPort = mainPort;
  }

  /** Reads and validates config.json. Anything valid is kept; invalid parts are dropped and reported. */
  load(): Validation & { existed: boolean } {
    if (!existsSync(this.path)) return { config: {}, errors: [], warnings: [], existed: false };
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(this.path, 'utf8'));
    } catch (e) {
      return { config: {}, errors: [`config.json is not valid JSON (${(e as Error).message.slice(0, 120)})`], warnings: [], existed: true };
    }
    return { ...validateConfig(raw, { mainPort: this.mainPort }), existed: true };
  }

  validate(input: unknown): Validation { return validateConfig(input, { mainPort: this.mainPort }); }

  /** Writes atomically; the previous file is kept as a timestamped backup (the last 10 are kept). */
  save(config: AppConfig, o: { backup?: boolean } = {}): { backup: string | null } {
    mkdirSync(this.backupDir, { recursive: true });
    let backup: string | null = null;
    if (existsSync(this.path) && o.backup !== false) {
      // millisecond timestamps that only ever increase, so names sort in the order they were made
      let t = Math.max(Date.now(), this.lastStamp + 1);
      const nameAt = (ms: number) => `config-${new Date(ms).toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').slice(0, 19)}.json`;
      while (existsSync(join(this.backupDir, nameAt(t)))) t++;
      this.lastStamp = t;
      backup = nameAt(t);
      writeFileSync(join(this.backupDir, backup), readFileSync(this.path), { mode: 0o600 });
      const all = this.backups();
      for (const old of all.slice(10)) rmSync(join(this.backupDir, old.name), { force: true });
    }
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* best effort on Windows */ }
    renameSync(tmp, this.path);
    return { backup };
  }

  /** Newest first. */
  backups(): { name: string; at: string }[] {
    if (!existsSync(this.backupDir)) return [];
    return readdirSync(this.backupDir)
      .filter((f) => /^config-\d{8}-\d{6}-\d{3}\.json$/.test(f))
      .sort().reverse()
      .map((name) => ({ name, at: `${name.slice(7, 11)}-${name.slice(11, 13)}-${name.slice(13, 15)} ${name.slice(16, 18)}:${name.slice(18, 20)}:${name.slice(20, 22)} UTC` }));
  }

  readBackup(name: string): Validation | null {
    if (!this.backups().some((b) => b.name === name)) return null;
    try { return validateConfig(JSON.parse(readFileSync(join(this.backupDir, name), 'utf8')), { mainPort: this.mainPort }); } catch { return null; }
  }
}
