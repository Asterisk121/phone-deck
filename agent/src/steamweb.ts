import { safeGet, type FetchFn } from './online.ts';

/**
 * Achievements and friends for the game page, from Steam's Web API with the owner's own key (feeds.steam.key).
 * Unlike the rest of the game page this does leave the PC: the agent asks api.steampowered.com, through the same
 * gate as every other internet feed (https only, this one host, no redirects, a time and size limit). The phone
 * never contacts Steam. Only names and counts are kept; no pictures are fetched.
 */
const HOSTS = new Set(['api.steampowered.com']);
const ID64 = /^7656\d{13}$/;

export interface Achievements { done: number; total: number; recent: { name: string; at: number }[] }
export interface Friend { name: string; status: 'online' | 'away' | 'busy' | 'offline'; game?: string }

const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '');

export function parseAchievements(json: unknown): Achievements | null {
  const list = (json as { playerstats?: { achievements?: unknown[] } })?.playerstats?.achievements;
  if (!Array.isArray(list)) return null;
  const items = list.map((a) => a as { achieved?: number; unlocktime?: number; name?: string; apiname?: string })
    .filter((a) => typeof a.achieved === 'number');
  const done = items.filter((a) => a.achieved === 1);
  const recent = done.filter((a) => typeof a.unlocktime === 'number' && a.unlocktime > 0)
    .sort((a, b) => b.unlocktime! - a.unlocktime!).slice(0, 3)
    .map((a) => ({ name: clip(a.name || a.apiname, 80), at: a.unlocktime! }));
  return { done: done.length, total: items.length, recent };
}

const STATE: Record<number, Friend['status']> = { 0: 'offline', 1: 'online', 2: 'busy', 3: 'away', 4: 'away', 5: 'online', 6: 'online' };
export function parseFriends(json: unknown): Friend[] {
  const players = (json as { response?: { players?: unknown[] } })?.response?.players;
  if (!Array.isArray(players)) return [];
  return players.map((p) => p as { personaname?: string; personastate?: number; gameextrainfo?: string })
    .map((p) => ({ name: clip(p.personaname, 40), status: STATE[p.personastate ?? 0] ?? 'offline', ...(p.gameextrainfo ? { game: clip(p.gameextrainfo, 60) } : {}) }))
    .filter((f) => f.name && f.status !== 'offline')
    .sort((a, b) => Number(!!b.game) - Number(!!a.game) || a.name.localeCompare(b.name))
    .slice(0, 12);
}

export class SteamWeb {
  private readonly key: string;
  private readonly fetchFn: FetchFn;
  private readonly steamId: () => string | null;
  private ach = new Map<number, { at: number; data: Achievements | null }>();
  private friends: { at: number; data: Friend[] } | null = null;
  private lastError = '';

  constructor(o: { key: string; steamId: () => string | null; fetchFn?: FetchFn }) {
    if (!/^[0-9A-F]{32}$/.test(o.key)) throw new Error('bad Steam Web API key');
    this.key = o.key;
    this.steamId = o.steamId;
    this.fetchFn = o.fetchFn ?? (fetch as unknown as FetchFn);
  }

  private async get(path: string, params: Record<string, string>): Promise<unknown> {
    const q = new URLSearchParams({ ...params, key: this.key }).toString();
    return JSON.parse(await safeGet(this.fetchFn, `https://api.steampowered.com/${path}?${q}`, HOSTS, 400_000));
  }

  /** Achievements for one game, at most every 5 minutes. A game without achievements, or a private profile, gives null. */
  async achievements(appId: number): Promise<Achievements | null> {
    const id = this.steamId();
    if (!id || !ID64.test(id) || !Number.isInteger(appId)) return null;
    const c = this.ach.get(appId);
    if (c && Date.now() - c.at < 5 * 60_000) return c.data;
    let data: Achievements | null = null;
    try { data = parseAchievements(await this.get('ISteamUserStats/GetPlayerAchievements/v1/', { appid: String(appId), steamid: id, l: 'english' })); this.lastError = ''; }
    catch (e) { this.lastError = (e as Error).message; }
    this.ach.set(appId, { at: Date.now(), data });
    return data;
  }

  /** Friends who are online now, and what they're playing, at most every minute. */
  async onlineFriends(): Promise<Friend[]> {
    const id = this.steamId();
    if (!id || !ID64.test(id)) return [];
    if (this.friends && Date.now() - this.friends.at < 60_000) return this.friends.data;
    let data: Friend[] = [];
    try {
      const list = (await this.get('ISteamUser/GetFriendList/v1/', { steamid: id, relationship: 'friend' })) as { friendslist?: { friends?: { steamid?: string }[] } };
      const ids = (list.friendslist?.friends ?? []).map((f) => f.steamid ?? '').filter((s) => ID64.test(s)).slice(0, 100);
      if (ids.length) data = parseFriends(await this.get('ISteamUser/GetPlayerSummaries/v2/', { steamids: ids.join(',') }));
      this.lastError = '';
    } catch (e) { this.lastError = (e as Error).message; }
    this.friends = { at: Date.now(), data };
    return data;
  }

  /** the last problem, for Settings ("HTTP 403" usually means a wrong key or a private profile) */
  problem(): string { return this.lastError; }
}
