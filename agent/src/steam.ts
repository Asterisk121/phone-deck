import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawn } from 'node:child_process';
import type { OtherGame } from './games.ts';

/**
 * Steam games on this PC, read only from Steam's own local files: no Steam login, no web API, nothing sent
 * anywhere. Off until the owner turns on "Steam games" in Settings (controls.steam).
 * - the library: steamapps/libraryfolders.vdf, then each library's appmanifest_<id>.acf
 * - the running game: HKCU\Software\Valve\Steam\RunningAppID, or Running = 1 under HKCU\Software\Valve\Steam\Apps\<id>
 *   (Steam does not always fill in the first), and only while one of the game's own programs is really there
 * - cover art: appcache/librarycache/<id>/library_600x900.jpg (newer Steam puts it one folder deeper)
 */
export interface SteamGame {
  id: number;
  name: string;
  /** seconds since 1970, 0 when never played */
  lastPlayed: number;
  installed: boolean;
  /** 0..1 while Steam is downloading or updating it */
  download?: number;
  /** bytes on disk */
  size?: number;
  /** total minutes played, from Steam's own local settings */
  playtime?: number;
}
/** the running game, for the game page: since = when this agent first saw it running (ms since 1970) */
export interface NowGame { id: number; name: string; since: number; size?: number; lastPlayed?: number; playtime?: number }
/** Where a game's own processes are: its install folder, or (games from outside Steam) exactly one program. */
export interface GameTarget { path: string; exact: boolean }
export type QuitMode = 'close' | 'force';
export type QuitResult = 'ok' | 'not-running' | 'needs-confirm' | 'bad-confirm' | 'failed';

const ART = {
  cover: ['library_600x900.jpg', 'library_capsule.jpg', 'header.jpg', 'library_header.jpg'],
  hero: ['library_hero.jpg', 'header.jpg', 'library_header.jpg'],
  logo: ['logo.png'],
  icon: [] as string[],
} as const;
export interface SteamState { found: boolean; running: number | null; games: SteamGame[] }

type RegRead = (key: string, value: string) => Promise<string | null>;

const realReg: RegRead = (key, value) => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve(null);
  execFile('reg.exe', ['query', key, '/v', value], { windowsHide: true, timeout: 4000 }, (err, out) => {
    if (err) return resolve(null);
    const m = new RegExp(`${value}\\s+REG_\\w+\\s+(.+)`).exec(out);
    resolve(m ? m[1]!.trim() : null);
  });
});

/** The games Steam itself marks as running, whatever RunningAppID says. */
const realRunningApps = () => new Promise<number[]>((resolve) => {
  if (process.platform !== 'win32') return resolve([]);
  execFile('reg.exe', ['query', 'HKCU\\Software\\Valve\\Steam\\Apps', '/s', '/v', 'Running'], { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024 }, (err, out) => resolve(err ? [] : parseRunningApps(String(out))));
});
export function parseRunningApps(out: string): number[] {
  const ids: number[] = [];
  let id = 0;
  for (const line of out.split(/\r?\n/)) {
    const key = /\\Apps\\(\d{1,10})\s*$/.exec(line);
    if (key) id = Number(key[1]);
    else if (id && /^\s+Running\s+REG_DWORD\s+0x1\s*$/.test(line)) ids.push(id);
  }
  return ids;
}

/** Steam's text format (VDF): nested "key" "value" pairs and "key" { ... } blocks. */
export function parseVdf(text: string): Record<string, unknown> {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) ?? [];
  let i = 0;
  const unq = (t: string) => t.slice(1, -1).replace(/\\\\/g, '\\').replace(/\\"/g, '"');
  const block = (): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    while (i < tokens.length) {
      const t = tokens[i++]!;
      if (t === '}') return out;
      if (t === '{') continue;
      const key = unq(t);
      const next = tokens[i++];
      if (next === undefined) break;
      out[key] = next === '{' ? block() : unq(next);
    }
    return out;
  };
  return block();
}

/** Not games: Steam's own tools and runtimes. */
const TOOL = /redistributable|steamworks common|proton|steam linux runtime|steamvr|dedicated server|soundtrack/i;
const ID_RE = /^\d{1,10}$/;

export class Steam {
  private readonly reg: RegRead;
  private rootCache: { at: number; root: string | null } | null = null;

  private readonly others: OtherGame[];
  private readonly see: ((g: { id: number; name: string } | null) => number) | null;
  private readonly running: () => Promise<Set<string>>;
  private readonly apps: () => Promise<number[]>;
  private readonly iconOf: ((path: string) => Promise<string | null>) | null;

  constructor(o: { reg?: RegRead; root?: string; others?: OtherGame[]; see?: (g: { id: number; name: string } | null) => number; running?: () => Promise<Set<string>>; apps?: () => Promise<number[]>; icon?: (path: string) => Promise<string | null> } = {}) {
    this.iconOf = o.icon ?? null;
    this.reg = o.reg ?? realReg;
    this.others = o.others ?? [];
    this.see = o.see ?? null;
    this.running = o.running ?? runningPrograms;
    this.apps = o.apps ?? (o.reg ? async () => [] : realRunningApps);
    if (o.root) this.rootCache = { at: Infinity, root: o.root };
  }

  private async root(): Promise<string | null> {
    if (this.rootCache && Date.now() - this.rootCache.at < 60_000) return this.rootCache.root;
    const p = await this.reg('HKCU\\Software\\Valve\\Steam', 'SteamPath');
    const root = p && existsSync(join(p, 'steamapps')) ? p.replace(/\//g, '\\') : null;
    this.rootCache = { at: Date.now(), root };
    return root;
  }

  private libraries(root: string): string[] {
    // Windows paths: the same folder can be written c:/games and C:\Games, so compare them without case or slash style
    const norm = (p: string) => p.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase();
    const libs = new Map<string, string>([[norm(root), root]]);
    try {
      const v = parseVdf(readFileSync(join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'));
      const top = (v.libraryfolders ?? v.LibraryFolders) as Record<string, unknown> | undefined;
      for (const entry of Object.values(top ?? {})) {
        const path = typeof entry === 'string' ? entry : (entry as Record<string, unknown>)?.path;
        if (typeof path === 'string' && existsSync(join(path, 'steamapps'))) libs.set(norm(path), path);
      }
    } catch { /* only the main library */ }
    return [...libs.values()];
  }

  /** Installed games, most recently played first (at most `max`), and the running one. */
  async state(max = 12): Promise<SteamState> {
    const root = await this.root();
    if (!root && !this.others.length) return { found: false, running: null, games: [] };
    const games: SteamGame[] = [];
    for (const lib of root ? this.libraries(root) : []) {
      let files: string[] = [];
      try { files = readdirSync(join(lib, 'steamapps')).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
      for (const f of files) {
        try {
          const a = parseVdf(readFileSync(join(lib, 'steamapps', f), 'utf8')).AppState as Record<string, string> | undefined;
          if (!a || !ID_RE.test(a.appid ?? '') || !a.name || TOOL.test(a.name) || games.some((g) => g.id === Number(a.appid))) continue;
          const flags = Number(a.StateFlags) || 0;
          const toGet = Number(a.BytesToDownload) || 0;
          const got = Number(a.BytesDownloaded) || 0;
          games.push({
            id: Number(a.appid),
            name: a.name.slice(0, 80),
            lastPlayed: Number(a.LastPlayed) || 0,
            installed: (flags & 4) === 4,
            ...(toGet > 0 && got < toGet ? { download: Math.min(1, got / toGet) } : {}),
            ...(Number(a.SizeOnDisk) > 0 ? { size: Number(a.SizeOnDisk) } : {}),
          });
          if (a.installdir && !/[\\/]|^\.\.?$/.test(a.installdir)) this.dirs.set(Number(a.appid), join(lib, 'steamapps', 'common', a.installdir));
        } catch { /* a half-written manifest */ }
      }
    }
    const played = root ? this.playtimes(root) : new Map<number, number>();
    for (const g of games) { const m = played.get(g.id); if (m) g.playtime = m; }
    games.sort((x, y) => y.lastPlayed - x.lastPlayed || x.name.localeCompare(y.name));
    let running = Number(await this.reg('HKCU\\Software\\Valve\\Steam', 'RunningAppID')) || 0;
    // Steam can leave the value behind after a game ends, so one of the game's own programs must really be running.
    // A game whose programs can't be listed is taken at Steam's word.
    if (running) {
      const programs = gamePrograms(this.dirs.get(running));
      if (programs.size) { const names = await this.running(); if (names.size && ![...programs].some((x) => names.has(x))) running = 0; }
    }
    // Steam can also leave it at 0 while a game runs; its own mark on the game, with the game's program there, is enough
    if (!running && games.length) {
      const marked = new Set(await this.apps());
      const likely = games.filter((g) => g.installed && marked.has(g.id) && !/wallpaper engine/i.test(g.name));
      if (likely.length) {
        const names = await this.running();
        running = likely.find((g) => [...gamePrograms(this.dirs.get(g.id))].some((x) => names.has(x)))?.id ?? 0;
      }
    }
    if (this.others.length) {
      for (const o of this.others) games.push({ id: o.id, name: o.name, lastPlayed: 0, installed: existsSync(o.path) });
      // games from outside Steam are recognised by their program's name
      if (!running) { const names = await this.running(); running = this.others.find((o) => names.has(basename(o.path.replace(/\\/g, '/')).toLowerCase()))?.id ?? 0; }
    }
    return { found: true, running: running > 0 ? running : null, games: games.slice(0, max) };
  }

  /** each installed game's folder, filled in by state(); used only to find the running game's own processes */
  private readonly dirs = new Map<number, string>();
  private playCache: { at: number; minutes: Map<number, number> } | null = null;

  /**
   * Total minutes played per game, from Steam's local settings (userdata/<account>/config/localconfig.vdf). With
   * more than one Steam account on the PC, the most recently used one counts.
   */
  private playtimes(root: string): Map<number, number> {
    if (this.playCache && Date.now() - this.playCache.at < 60_000) return this.playCache.minutes;
    const minutes = new Map<number, number>();
    try {
      const accounts = readdirSync(join(root, 'userdata')).filter((d) => /^\d+$/.test(d))
        .map((d) => join(root, 'userdata', d, 'config', 'localconfig.vdf')).filter((f) => existsSync(f))
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
      if (accounts[0]) {
        const v = parseVdf(readFileSync(accounts[0], 'utf8'));
        const find = (o: unknown, path: string[]): unknown => path.reduce((x: any, k) => (x && typeof x === 'object' ? (x[k] ?? x[Object.keys(x).find((y) => y.toLowerCase() === k.toLowerCase()) ?? '']) : undefined), o);
        const apps = find(v, ['UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps']) as Record<string, Record<string, string>> | undefined;
        for (const [id, a] of Object.entries(apps ?? {})) {
          const m = Number(a?.Playtime);
          if (ID_RE.test(id) && Number.isFinite(m) && m > 0) minutes.set(Number(id), m);
        }
      }
    } catch { /* no playtimes */ }
    this.playCache = { at: Date.now(), minutes };
    return minutes;
  }

  /** Where the game's own processes are, or undefined when it isn't installed here. */
  target(id: number): GameTarget | undefined {
    const o = this.others.find((x) => x.id === id);
    if (o) return { path: o.path, exact: true };
    const dir = this.dirs.get(id);
    return dir ? { path: dir, exact: false } : undefined;
  }

  private quitChallenge: { token: string; id: number; mode: QuitMode; exp: number } | null = null;
  /**
   * Quits the running game. Step 1 returns a single-use token valid for 5 seconds (the phone asks for a hold); step 2
   * acts. "close" asks the game's windows to close, so it can still save or ask; "force" ends it at once and can lose
   * unsaved progress. Only the game's own processes are touched.
   */
  async quit(mode: unknown, confirm: unknown, run: (t: GameTarget, mode: QuitMode) => Promise<void> = endGameProcesses): Promise<{ result: QuitResult; confirm?: string }> {
    const m: QuitMode = mode === 'force' ? 'force' : 'close';
    const game = await this.now();
    const target = game ? this.target(game.id) : undefined;
    if (!game || !target) return { result: 'not-running' };
    if (typeof confirm !== 'string') {
      const token = randomBytes(12).toString('base64url');
      this.quitChallenge = { token, id: game.id, mode: m, exp: Date.now() + 5000 };
      return { result: 'needs-confirm', confirm: token };
    }
    const c = this.quitChallenge;
    this.quitChallenge = null;
    if (!c || c.token !== confirm || c.id !== game.id || c.mode !== m || Date.now() > c.exp) return { result: 'bad-confirm' };
    try { await run(target, m); this.nowCache = null; return { result: 'ok' }; } catch { return { result: 'failed' }; }
  }

  /**
   * The newest Steam screenshot of a game taken since a moment (at most a minute ago), as its small thumbnail when
   * there is one: so the phone can show that the Screenshot button worked.
   */
  async latestShot(id: number, since: number): Promise<{ found: boolean; art?: string }> {
    const root = await this.root();
    if (!root) return { found: false };
    const from = Math.max(since, Date.now() - 60_000);
    let best: { file: string; at: number } | null = null;
    try {
      for (const acc of readdirSync(join(root, 'userdata')).filter((d) => /^\d+$/.test(d))) {
        const dir = join(root, 'userdata', acc, '760', 'remote', String(id), 'screenshots');
        let files: string[] = [];
        try { files = readdirSync(dir).filter((f) => /\.(jpe?g|png)$/i.test(f)); } catch { continue; }
        for (const f of files) {
          const at = statSync(join(dir, f)).mtimeMs;
          if (at >= from && (!best || at > best.at)) best = { file: join(dir, f), at };
        }
      }
    } catch { /* none */ }
    if (!best) return { found: false };
    for (const f of [join(best.file, '..', 'thumbnails', basename(best.file.replace(/\\/g, '/'))), best.file]) {
      try {
        if (statSync(f).size > 1_500_000) continue;
        const b = readFileSync(f);
        const type = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null;
        if (type) return { found: true, art: `data:${type};base64,${b.toString('base64')}` };
      } catch { /* try the full picture */ }
    }
    return { found: true };
  }

  private nowCache: { at: number; game: NowGame | null } | null = null;
  /** when this agent first saw the running game, for "Playing for 25 min" (kept while the same game runs) */
  private session: { id: number; since: number } | null = null;
  /**
   * The game running right now, however it was started (from Steam on the PC or from the phone), checked at most
   * every 5 seconds (each phone asks every 2).
   */
  async now(): Promise<NowGame | null> {
    if (this.nowCache && Date.now() - this.nowCache.at < 5000) return this.nowCache.game;
    const s = await this.state(500).catch(() => null);
    const g = s?.running ? s.games.find((x) => x.id === s.running) : undefined;
    const seen = this.see?.(s?.running ? { id: s.running, name: g?.name ?? 'a Steam game' } : null);
    if (!s?.running) this.session = null;
    else if (seen !== undefined) this.session = { id: s.running, since: seen };
    else if (this.session?.id !== s.running) this.session = { id: s.running, since: Date.now() };
    const game = s?.running ? { id: s.running, name: g?.name ?? 'a Steam game', since: this.session!.since, ...(g?.size ? { size: g.size } : {}), ...(g?.lastPlayed ? { lastPlayed: g.lastPlayed } : {}), ...(g?.playtime ? { playtime: g.playtime } : {}) } : null;
    this.nowCache = { at: Date.now(), game };
    return game;
  }

  /**
   * The running game's main process (the one with a window, from its own install folder), for the FPS reader.
   * The folder goes to PowerShell in an environment variable, never in the script text.
   */
  async gamePid(): Promise<number | null> {
    const game = await this.now();
    const target = game ? this.target(game.id) : undefined;
    if (!target || process.platform !== 'win32') return null;
    const script = [
      MATCH_GAME,
      '$p = @(Get-CimInstance Win32_Process | Where-Object { Test-Game $_.ExecutablePath })',
      '$w = $p | Where-Object { try { (Get-Process -Id $_.ProcessId -ErrorAction Stop).MainWindowHandle -ne 0 } catch { $false } } | Select-Object -First 1',
      'if ($w) { $w.ProcessId } elseif ($p) { ($p | Sort-Object WorkingSetSize -Descending | Select-Object -First 1).ProcessId }',
    ].join('; ');
    return new Promise((resolve) => {
      execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
        { windowsHide: true, timeout: 15_000, env: gameEnv(target) }, (err, out) => {
          const n = Number(String(out ?? '').trim().split(/\s+/)[0]);
          resolve(!err && Number.isInteger(n) && n > 0 ? n : null);
        });
    });
  }

  private idCache: { at: number; id: string | null } | null = null;
  /** The Steam account most recently signed in on this PC (its 64-bit id), from Steam's config/loginusers.vdf. */
  steamId(): string | null {
    if (this.idCache && Date.now() - this.idCache.at < 60_000) return this.idCache.id;
    let id: string | null = null;
    try {
      const root = this.rootCache?.root;
      if (root) {
        const users = (parseVdf(readFileSync(join(root, 'config', 'loginusers.vdf'), 'utf8')).users ?? {}) as Record<string, Record<string, string>>;
        const ids = Object.keys(users).filter((k) => /^7656\d{13}$/.test(k));
        id = ids.find((k) => users[k]?.MostRecent === '1' || users[k]?.mostrecent === '1') ?? ids[0] ?? null;
      }
    } catch { /* not signed in */ }
    this.idCache = { at: Date.now(), id };
    return id;
  }

  /** The cover of an installed game as a data URL, or null. */
  cover(id: unknown): Promise<string | null> { return this.art(id, 'cover'); }

  /**
   * A game's art from Steam's own cache, as a data URL: the portrait cover, the wide hero picture behind the game
   * page, its logo, or its small icon (the page dot). Newer Steam keeps each one a folder deeper, under a hash.
   */
  async art(id: unknown, kind: unknown): Promise<string | null> {
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof kind !== 'string' || !(kind in ART)) return null;
    // a game from outside Steam has only its program's own icon
    const other = this.others.find((o) => o.id === Number(id));
    if (other) return kind === 'icon' || kind === 'cover' ? (await this.iconOf?.(other.path)) ?? null : null;
    const root = await this.root();
    if (!root) return null;
    const dir = join(root, 'appcache', 'librarycache', id);
    const subs: string[] = [];
    let top: string[] = [];
    try {
      top = readdirSync(dir);
      for (const sub of top) if (statSync(join(dir, sub)).isDirectory()) subs.push(join(dir, sub));
    } catch { /* none */ }
    const names = ART[kind as keyof typeof ART];
    const candidates = names.flatMap((name) => [join(dir, name), ...subs.map((s) => join(s, name))]);
    // the icon is the small file named by its hash, right in the game's folder
    if (kind === 'icon') candidates.push(...top.filter((f) => /^[0-9a-f]{40}\.jpg$/.test(f)).map((f) => join(dir, f)));
    for (const c of candidates) {
      try {
        const st = statSync(c);
        if (!st.isFile() || st.size === 0 || st.size > 1_500_000) continue;
        const b = readFileSync(c);
        const type = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : null;
        if (type) return `data:${type};base64,${b.toString('base64')}`;
      } catch { /* try the next */ }
    }
    return null;
  }

  /** Starts an installed game through Steam (steam://rungameid/<id>). Only ids in this PC's own library are accepted. */
  async launch(id: unknown, run: (url: string) => Promise<void> = openUrl, start: (path: string) => Promise<void> = startProgram): Promise<'ok' | 'not-found' | 'bad-request'> {
    const n = typeof id === 'number' ? id : typeof id === 'string' && ID_RE.test(id) ? Number(id) : NaN;
    if (!Number.isInteger(n) || n <= 0) return 'bad-request';
    const s = await this.state(500);
    if (!s.games.some((g) => g.id === n && g.installed)) return 'not-found';
    const other = this.others.find((o) => o.id === n);
    if (other) { await start(other.path); return 'ok'; }
    await run(`steam://rungameid/${n}`);
    return 'ok';
  }
}

/**
 * PowerShell that decides whether a program belongs to the game: anything in its install folder, or exactly one program
 * for a game from outside Steam. The path arrives in an environment variable, never in the script text, so a folder
 * name can't change what runs.
 */
const MATCH_GAME = [
  "$x = $env:PD_GAME_EXACT -eq '1'",
  "$d = $env:PD_GAME_PATH",
  "if (-not $x) { $d = $d.TrimEnd('\\') + '\\' }",
  'function Test-Game($q) { if (-not $q) { return $false }; if ($x) { return $q -ieq $d }; return $q.StartsWith($d, [StringComparison]::OrdinalIgnoreCase) }',
].join('; ');
const gameEnv = (t: GameTarget) => ({ ...process.env, PD_GAME_PATH: t.path, PD_GAME_EXACT: t.exact ? '1' : '0' });

const endGameProcesses = (t: GameTarget, mode: QuitMode) => new Promise<void>((resolve, reject) => {
  const script = [
    MATCH_GAME,
    '$p = @(Get-CimInstance Win32_Process | Where-Object { Test-Game $_.ExecutablePath })',
    mode === 'force'
      ? 'foreach ($q in $p) { Stop-Process -Id $q.ProcessId -Force -ErrorAction SilentlyContinue }'
      : 'foreach ($q in $p) { try { [void](Get-Process -Id $q.ProcessId -ErrorAction Stop).CloseMainWindow() } catch {} }',
  ].join('; ');
  execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 20_000, env: gameEnv(t) }, (err) => (err ? reject(err) : resolve()));
});

const programCache = new Map<string, { at: number; names: Set<string> }>();
/** The names of a game's own programs (its .exe files), in lower case, without crash reporters and installers. */
export function gamePrograms(dir: string | undefined): Set<string> {
  if (!dir) return new Set();
  const c = programCache.get(dir);
  if (c && Date.now() - c.at < 10 * 60_000) return c.names;
  const names = new Set<string>();
  let budget = 3000; // folders looked at
  const scan = (d: string, depth: number) => {
    if (budget-- <= 0) return;
    let list;
    try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isDirectory()) { if (depth > 0) scan(join(d, e.name), depth - 1); }
      else if (/\.exe$/i.test(e.name) && !/crash|report|setup|install|redist|unins|handler/i.test(e.name)) names.add(e.name.toLowerCase());
    }
  };
  scan(dir, 6);
  programCache.set(dir, { at: Date.now(), names });
  return names;
}

/** The names of the programs running now, in lower case. */
const runningPrograms = () => new Promise<Set<string>>((resolve) => {
  if (process.platform !== 'win32') return resolve(new Set());
  execFile('tasklist.exe', ['/NH', '/FO', 'CSV'], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
    resolve(new Set(err ? [] : String(out).split(/\r?\n/).map((l) => /^"([^"]+)"/.exec(l)?.[1]?.toLowerCase() ?? '').filter(Boolean)));
  });
});

/** Starts a game the owner added by its own path: the program alone, with no arguments and no shell. */
const startProgram = (path: string) => new Promise<void>((resolve, reject) => {
  const child = spawn(path, [], { cwd: join(path, '..'), detached: true, stdio: 'ignore' });
  child.once('error', reject);
  child.once('spawn', () => { child.unref(); resolve(); });
});

const openUrl = (url: string) => new Promise<void>((resolve, reject) => {
  // a fixed program with the URL as its only argument; no shell
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, timeout: 8000 }, (err) => (err ? reject(err) : resolve()));
});
