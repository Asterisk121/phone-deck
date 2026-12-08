import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NowGame } from './steam.ts';

/**
 * What the owner sets for games (config.games):
 * - which games may get key presses and FPS readings. Both are OFF in every game until that game is ticked, because
 *   online games have anti-cheat, Phone Deck can't always recognise it, and a ban can't be undone
 * - the game page's buttons, with the owner's own key shortcuts, and a different set per game
 * - alerts (GPU temperature, low FPS), play history, and games from outside Steam
 */
export interface GamePer { input?: boolean; fps?: boolean; buttons?: string[] }
export interface CustomKey { id: string; label: string; keys: string }
export interface OtherGame { id: number; name: string; path: string }
export interface GamesConfig {
  per?: Record<string, GamePer>;
  buttons?: string[];
  custom?: CustomKey[];
  alerts?: { temp?: number; fps?: number };
  history?: boolean;
  others?: OtherGame[];
}

/** Virtual-key codes for the names an owner may use in a shortcut. The Windows key is left out on purpose. */
const VK: Record<string, number> = {
  ctrl: 0x11, shift: 0x10, alt: 0x12, tab: 0x09, space: 0x20, enter: 0x0d, esc: 0x1b, insert: 0x2d, delete: 0x2e, home: 0x24, end: 0x23,
  pageup: 0x21, pagedown: 0x22, left: 0x25, up: 0x26, right: 0x27, down: 0x28, printscreen: 0x2c, pause: 0x13,
};
for (let i = 1; i <= 24; i++) VK[`f${i}`] = 0x6f + i;
for (let i = 0; i < 10; i++) VK[String(i)] = 0x30 + i;
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i;
const MODS = new Set(['ctrl', 'shift', 'alt']);

/** "Ctrl+Shift+F9" as key codes: any modifiers first, then exactly one key. Null when it isn't a shortcut. */
export function parseChord(text: unknown): number[] | null {
  if (typeof text !== 'string' || text.length > 40) return null;
  const parts = text.split('+').map((x) => x.trim().toLowerCase());
  const last = parts.pop() ?? '';
  if (!Object.hasOwn(VK, last) || MODS.has(last) || new Set(parts).size !== parts.length || !parts.every((x) => MODS.has(x))) return null;
  return [...parts, last].map((x) => VK[x]!);
}

/** The built-in buttons and their keys (0x5B is the Windows key, used only by Xbox Game Bar's own shortcuts). */
export const BUILTIN_BUTTONS: Record<string, { label: string; keys: number[] }> = {
  screenshot: { label: 'Screenshot', keys: [0x7b] },
  clip: { label: 'Save last 30 s', keys: [0x5b, 0x12, 0x47] },
  record: { label: 'Record', keys: [0x5b, 0x12, 0x52] },
  overlay: { label: 'Steam overlay', keys: [0x10, 0x09] },
  discordMute: { label: 'Discord mute', keys: [0x11, 0x10, 0x4d] },
  discordDeafen: { label: 'Discord deafen', keys: [0x11, 0x10, 0x44] },
};

export function buttonKeys(cfg: GamesConfig, id: unknown): number[] | null {
  if (typeof id !== 'string') return null;
  if (Object.hasOwn(BUILTIN_BUTTONS, id)) return BUILTIN_BUTTONS[id]!.keys;
  const c = cfg.custom?.find((x) => x.id === id);
  return c ? parseChord(c.keys) : null;
}

/** The buttons a game's page shows, in order: its own list, else the general list, else the built-in six. */
export function buttonsFor(cfg: GamesConfig, gameId: number): { id: string; label: string }[] {
  const ids = cfg.per?.[String(gameId)]?.buttons ?? cfg.buttons ?? Object.keys(BUILTIN_BUTTONS);
  return ids.flatMap((id) => {
    const label = BUILTIN_BUTTONS[id]?.label ?? cfg.custom?.find((c) => c.id === id)?.label;
    return label ? [{ id, label }] : [];
  }).slice(0, 9);
}

/** Ids for games from outside Steam: above any Steam app id. */
export const OTHER_BASE = 9_000_000_000;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
export function validateGames(input: unknown, err: (path: string, msg: string) => void): GamesConfig | undefined {
  if (!isObj(input)) { err('games', 'must be an object'); return undefined; }
  const only = (o: Record<string, unknown>, keys: string[], at: string) => { for (const k of Object.keys(o)) if (!keys.includes(k)) err(`${at}.${k}`, 'unknown setting'); };
  const bool = (v: unknown, at: string) => { if (v === undefined || typeof v === 'boolean') return v as boolean | undefined; err(at, 'must be true or false'); return undefined; };
  const label = (v: unknown, at: string, max: number) => { if (typeof v === 'string' && v.trim().length > 0 && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v)) return v; err(at, `must be text of 1 to ${max} characters`); return undefined; };
  const whole = (v: unknown, at: string, lo: number, hi: number) => { if (v === undefined) return undefined; if (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi) return v as number; err(at, `must be a whole number from ${lo} to ${hi}`); return undefined; };
  only(input, ['per', 'buttons', 'custom', 'alerts', 'history', 'others'], 'games');
  const out: GamesConfig = {};

  const custom: CustomKey[] = [];
  if (input.custom !== undefined) {
    if (!Array.isArray(input.custom) || input.custom.length > 12) err('games.custom', 'must be a list of at most 12 buttons');
    else input.custom.forEach((c, i) => {
      const at = `games.custom[${i}]`;
      if (!isObj(c)) return err(at, 'must be an object');
      only(c, ['id', 'label', 'keys'], at);
      const id = typeof c.id === 'string' && /^c-[a-z0-9]{1,12}$/.test(c.id) && !custom.some((x) => x.id === c.id) ? c.id : (err(`${at}.id`, 'must be a unique id such as c-a1'), undefined);
      const l = label(c.label, `${at}.label`, 20);
      if (!parseChord(c.keys)) return err(`${at}.keys`, 'must be a shortcut such as Ctrl+Shift+F9 (the Windows key is not allowed)');
      if (id && l) custom.push({ id, label: l, keys: c.keys as string });
    });
    if (custom.length) out.custom = custom;
  }
  const buttons = (v: unknown, at: string): string[] | undefined => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 9 || new Set(v).size !== v.length || !v.every((x) => typeof x === 'string' && (Object.hasOwn(BUILTIN_BUTTONS, x) || custom.some((c) => c.id === x)))) { err(at, 'must be up to 9 different buttons that exist'); return undefined; }
    return v as string[];
  };
  const b = buttons(input.buttons, 'games.buttons');
  if (b) out.buttons = b;

  if (input.per !== undefined) {
    if (!isObj(input.per) || Object.keys(input.per).length > 200) err('games.per', 'must be an object with at most 200 games');
    else {
      const per: Record<string, GamePer> = {};
      for (const [id, g] of Object.entries(input.per)) {
        const at = `games.per.${id}`;
        if (!/^\d{1,10}$/.test(id) || !isObj(g)) { err(at, 'must be a game id with its settings'); continue; }
        only(g, ['input', 'fps', 'buttons'], at);
        const one: GamePer = {};
        const i = bool(g.input, `${at}.input`); if (i) one.input = true;
        const f = bool(g.fps, `${at}.fps`); if (f) one.fps = true;
        const bs = buttons(g.buttons, `${at}.buttons`); if (bs) one.buttons = bs;
        if (Object.keys(one).length) per[id] = one;
      }
      if (Object.keys(per).length) out.per = per;
    }
  }
  if (input.alerts !== undefined) {
    if (!isObj(input.alerts)) err('games.alerts', 'must be an object');
    else {
      only(input.alerts, ['temp', 'fps'], 'games.alerts');
      const temp = whole(input.alerts.temp, 'games.alerts.temp', 50, 110);
      const fps = whole(input.alerts.fps, 'games.alerts.fps', 10, 240);
      if (temp !== undefined || fps !== undefined) out.alerts = { ...(temp !== undefined ? { temp } : {}), ...(fps !== undefined ? { fps } : {}) };
    }
  }
  const h = bool(input.history, 'games.history');
  if (h === false) out.history = false;
  if (input.others !== undefined) {
    if (!Array.isArray(input.others) || input.others.length > 30) err('games.others', 'must be a list of at most 30 games');
    else {
      const others: OtherGame[] = [];
      input.others.forEach((g, i) => {
        const at = `games.others[${i}]`;
        if (!isObj(g)) return err(at, 'must be an object');
        only(g, ['id', 'name', 'path'], at);
        const id = whole(g.id, `${at}.id`, OTHER_BASE + 1, OTHER_BASE + 9_999);
        const name = label(g.name, `${at}.name`, 60);
        const path = typeof g.path === 'string' ? g.path.trim() : '';
        // a program on a local drive; nothing from Windows itself (its shells and tools are not games)
        if (path.length > 260 || !/^[A-Za-z]:\\[^"<>|*?\u0000-\u001f]+\.exe$/i.test(path) || /\\\.\.?\\/.test(path) || /^[A-Za-z]:\\Windows\\/i.test(path)) return err(`${at}.path`, 'must be the full path of a game\'s .exe, such as D:\\Games\\My Game\\game.exe');
        if (id === undefined || !name) return;
        if (others.some((o) => o.id === id)) return err(`${at}.id`, 'is used twice');
        others.push({ id, name, path });
      });
      if (others.length) out.others = others;
    }
  }
  return out;
}

/** File or folder names that show a game ships anti-cheat. Finding none proves nothing; it is only a hint for Settings. */
const ANTICHEAT = /anti-?cheat|battleye|beservice|start_protected_game|equ8|xigncode|gameguard|nprotect|punkbuster|denuvo.*ac|\bace-/i;
/** Games known to have anti-cheat whose files don't show it. */
const KNOWN_ANTICHEAT = new Set([2767030]); // Marvel Rivals
const scanCache = new Map<string, boolean>();
export function hasAntiCheat(id: number, dir: string | undefined): boolean {
  if (KNOWN_ANTICHEAT.has(id)) return true;
  if (!dir) return false;
  const hit = scanCache.get(dir);
  if (hit !== undefined) return hit;
  let budget = 400; // folders looked at, so a huge game can't hold the agent up
  const scan = (d: string, depth: number): boolean => {
    if (budget-- <= 0) return false;
    let list;
    try { list = readdirSync(d, { withFileTypes: true }); } catch { return false; }
    if (list.some((e) => ANTICHEAT.test(e.name))) return true;
    return depth > 0 && list.some((e) => e.isDirectory() && scan(join(d, e.name), depth - 1));
  };
  const r = scan(dir, 4);
  scanCache.set(dir, r);
  return r;
}

export interface Session { id: number; name: string; start: number; end: number }
const RESUME_MS = 10 * 60_000;

/**
 * Play history, kept only on this PC (games-history.json): which game, from when to when. It also lets a session's
 * time carry on when the agent restarts in the middle of it.
 */
export class PlayHistory {
  private readonly file: string;
  private readonly keep: boolean;
  private readonly now: () => number;
  private current: Session | null = null;
  private sessions: Session[] = [];
  private savedAt = 0;

  constructor(o: { dataDir: string; keep?: boolean; now?: () => number }) {
    this.file = join(o.dataDir, 'games-history.json');
    this.keep = o.keep !== false;
    this.now = o.now ?? Date.now;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as { sessions?: unknown; current?: unknown };
      const ok = (s: unknown): s is Session => isObj(s) && Number.isFinite(s.id) && typeof s.name === 'string' && Number.isFinite(s.start) && Number.isFinite(s.end) && (s.end as number) >= (s.start as number);
      if (Array.isArray(j.sessions)) this.sessions = j.sessions.filter(ok).slice(-3000);
      if (ok(j.current)) this.current = j.current;
    } catch { /* no history yet */ }
  }

  /** Called whenever the running game is looked up. Returns when the session started. */
  see(game: { id: number; name: string } | null): number {
    const t = this.now();
    const c = this.current;
    // a minute's grace when nothing is found, so one failed look doesn't cut a session in two
    if (c && (game ? game.id !== c.id || t - c.end > RESUME_MS : t - c.end > 60_000)) {
      if (this.keep && c.end - c.start >= 60_000) this.sessions.push(c);
      this.current = null;
      if (!game) this.save();
    }
    if (!game) return t;
    if (!this.current) { this.current = { id: game.id, name: game.name, start: t, end: t }; this.save(); }
    else { this.current.end = t; if (t - this.savedAt > 60_000) this.save(); }
    return this.current.start;
  }

  private save() {
    this.savedAt = this.now();
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ sessions: this.sessions.slice(-3000), current: this.current }), { mode: 0o600 });
      renameSync(tmp, this.file);
    } catch { /* history is a nicety: never stop the agent for it */ }
  }

  clear() { this.sessions = []; this.save(); }

  /** The last 14 days (oldest first), the most played games of the last 7, and the latest sessions. */
  summary(): { days: { day: string; minutes: number }[]; week: { name: string; minutes: number }[]; recent: Session[] } {
    const t = this.now();
    const all = this.current && this.keep ? [...this.sessions, this.current] : this.sessions;
    const midnight = new Date(t); midnight.setHours(0, 0, 0, 0);
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const a = new Date(midnight); a.setDate(a.getDate() - i);
      const b = new Date(a); b.setDate(b.getDate() + 1);
      const ms = all.reduce((sum, s) => sum + Math.max(0, Math.min(s.end, b.getTime()) - Math.max(s.start, a.getTime())), 0);
      days.push({ day: `${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, '0')}-${String(a.getDate()).padStart(2, '0')}`, minutes: Math.round(ms / 60_000) });
    }
    const from = new Date(midnight); from.setDate(from.getDate() - 6);
    const by = new Map<number, { name: string; ms: number }>();
    for (const s of all) {
      const ms = Math.max(0, s.end - Math.max(s.start, from.getTime()));
      if (ms > 0) { const e = by.get(s.id) ?? { name: s.name, ms: 0 }; e.ms += ms; by.set(s.id, e); }
    }
    const week = [...by.values()].sort((x, y) => y.ms - x.ms).slice(0, 5).map((x) => ({ name: x.name, minutes: Math.round(x.ms / 60_000) }));
    return { days, week, recent: all.slice(-8).reverse() };
  }
}

/** What the panel gets with the running game: whether keys are allowed, its buttons and the alerts. */
export function gameExtras(cfg: GamesConfig, game: NowGame, o: { keys: boolean }) {
  const per = cfg.per?.[String(game.id)];
  return { input: o.keys && per?.input === true, ...(o.keys ? { buttons: buttonsFor(cfg, game.id) } : {}), ...(cfg.alerts ? { alerts: cfg.alerts } : {}) };
}

/** Removes a half-written history file left by a crash. */
export function cleanHistoryTemp(dataDir: string) { const f = join(dataDir, 'games-history.json.tmp'); if (existsSync(f)) rmSync(f, { force: true }); }
