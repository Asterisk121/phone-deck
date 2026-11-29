import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Steam games on this PC, read only from Steam's own local files: no Steam login, no web API, nothing sent
 * anywhere. Off until the owner turns on "Steam games" in Settings (controls.steam).
 * - the library: steamapps/libraryfolders.vdf, then each library's appmanifest_<id>.acf
 * - the running game: HKCU\Software\Valve\Steam\RunningAppID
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
}
/** the running game, for the game page: since = when this agent first saw it running (ms since 1970) */
export interface NowGame { id: number; name: string; since: number; size?: number; lastPlayed?: number }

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

  constructor(o: { reg?: RegRead; root?: string } = {}) {
    this.reg = o.reg ?? realReg;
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
    if (!root) return { found: false, running: null, games: [] };
    const games: SteamGame[] = [];
    for (const lib of this.libraries(root)) {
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
        } catch { /* a half-written manifest */ }
      }
    }
    games.sort((x, y) => y.lastPlayed - x.lastPlayed || x.name.localeCompare(y.name));
    const running = Number(await this.reg('HKCU\\Software\\Valve\\Steam', 'RunningAppID')) || 0;
    return { found: true, running: running > 0 ? running : null, games: games.slice(0, max) };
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
    if (!s?.running) this.session = null;
    else if (this.session?.id !== s.running) this.session = { id: s.running, since: Date.now() };
    const game = s?.running ? { id: s.running, name: g?.name ?? 'a Steam game', since: this.session!.since, ...(g?.size ? { size: g.size } : {}), ...(g?.lastPlayed ? { lastPlayed: g.lastPlayed } : {}) } : null;
    this.nowCache = { at: Date.now(), game };
    return game;
  }

  /** The cover of an installed game as a data URL, or null. */
  cover(id: unknown): Promise<string | null> { return this.art(id, 'cover'); }

  /**
   * A game's art from Steam's own cache, as a data URL: the portrait cover, the wide hero picture behind the game
   * page, its logo, or its small icon (the page dot). Newer Steam keeps each one a folder deeper, under a hash.
   */
  async art(id: unknown, kind: unknown): Promise<string | null> {
    if (typeof id !== 'string' || !ID_RE.test(id) || typeof kind !== 'string' || !(kind in ART)) return null;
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
  async launch(id: unknown, run: (url: string) => Promise<void> = openUrl): Promise<'ok' | 'not-found' | 'bad-request'> {
    const n = typeof id === 'number' ? id : typeof id === 'string' && ID_RE.test(id) ? Number(id) : NaN;
    if (!Number.isInteger(n) || n <= 0) return 'bad-request';
    const s = await this.state(500);
    if (!s.games.some((g) => g.id === n && g.installed)) return 'not-found';
    await run(`steam://rungameid/${n}`);
    return 'ok';
  }
}

const openUrl = (url: string) => new Promise<void>((resolve, reject) => {
  // a fixed program with the URL as its only argument; no shell
  execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true, timeout: 8000 }, (err) => (err ? reject(err) : resolve()));
});
