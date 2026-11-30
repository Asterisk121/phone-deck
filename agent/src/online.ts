import { upcomingEvents, type CalendarEvent } from './ics.ts';
import { ipInCidr } from './x509.ts';

/**
 * Optional internet feeds. Each one is OFF until it has a block in config.json. The AGENT fetches
 * them; the phone never contacts the internet. Everything leaves the PC through one gate (`safeGet`):
 * https only, a fixed host allowlist, no redirects, no credentials, a time limit and a size limit.
 * Only the values the owner configured are sent (coordinates, currency codes, coin ids, a calendar URL).
 */

// ---- configuration (from config.json only) ---------------------------------------------------
export interface FeedsConfig {
  /** Open-Meteo: current weather. Coordinates leave the PC; nothing else does. */
  weather?: { latitude: number; longitude: number; name?: string; units?: 'metric' | 'imperial'; airQuality?: boolean };
  /**
   * Prayer times from Aladhan. Uses the weather coordinates unless you give others.
   * method: Aladhan calculation method id (16 = Dubai, 4 = Umm Al-Qura, 2 = ISNA, 3 = MWL, 5 = Egypt ...).
   */
  prayer?: { latitude?: number; longitude?: number; method?: number; name?: string };
  /** ExchangeRate-API's open rates (about 160 currencies, including AED; updated daily, no key). */
  currency?: { base: string; symbols: string[] };
  /** CoinGecko prices (display only). */
  crypto?: { ids: string[]; vs?: string };
  /** Hacker News front page via Algolia (titles and points only). */
  news?: { count?: number };
  /** An https .ics link. The link is a secret: it stays in config.json and is never logged. */
  calendar?: { url: string; days?: number; maxEvents?: number };
  /**
   * The owner's own Steam Web API key, for achievements and friends on the game page. It's a secret: it stays in
   * config.json, is never logged, and is hidden in the Settings change list. Off unless a key is set.
   */
  steam?: { key: string };
}

// ---- data shown on the panel -----------------------------------------------------------------
export interface WeatherDay { date: string; text: string; high: number; low: number; sunrise: string | null; sunset: string | null; uv: number | null }
export interface WeatherData { name: string; temp: number; feels: number; humidity: number; wind: number; text: string; icon: string; high: number | null; low: number | null; units: 'metric' | 'imperial'; at: number; /** the coming week, today first; absent when the service sent no daily dates */ days?: WeatherDay[] }
export interface AirData { aqi: number; pm25: number | null; level: string; at: number }
export interface CurrencyData { base: string; date: string; rates: { symbol: string; rate: number }[]; at: number }
export interface CryptoData { vs: string; coins: { id: string; price: number; change24h: number | null }[]; at: number }
export interface NewsData { items: { title: string; points: number }[]; at: number }
export interface CalendarData { events: CalendarEvent[]; at: number }
export interface PrayerData {
  name: string;
  /** the place's own time zone: the times below are clock times there */
  tz: string;
  /** YYYY-MM-DD in that time zone; the panel hides the data if it is not today */
  date: string;
  times: { fajr: string; sunrise: string; dhuhr: string; asr: string; maghrib: string; isha: string };
  method: string;
  at: number;
}
export interface OnlineData { weather: WeatherData; air: AirData; prayer: PrayerData; currency: CurrencyData; crypto: CryptoData; news: NewsData; calendar: CalendarData }

// ---- the one gate every outbound request passes through ----------------------------------------
export type FetchFn = (url: string, init: { redirect: 'error'; signal: AbortSignal; headers: Record<string, string> }) => Promise<Response>;

export async function safeGet(fetchFn: FetchFn, rawUrl: string, allowedHosts: ReadonlySet<string>, maxBytes: number, timeoutMs = 8000): Promise<string> {
  let u: URL;
  try { u = new URL(rawUrl); } catch { throw new Error('blocked: not a valid URL'); }
  if (u.protocol !== 'https:' || u.username || u.password || !allowedHosts.has(u.hostname)) throw new Error('blocked: outbound request not allowed');
  try {
    const res = await fetchFn(u.href, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'phonebox-safe', Accept: '*/*' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (Number(res.headers.get('content-length') ?? 0) > maxBytes) throw new Error('response too large');
    const reader = res.body?.getReader();
    if (!reader) return '';
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); throw new Error('response too large'); }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (e) {
    const m = (e as Error)?.message ?? '';
    // never pass the library's message on: it can contain the URL (the calendar link is a secret)
    throw new Error(/^HTTP \d+$|^response too large$/.test(m) ? m : 'request failed');
  }
}

// ---- parsers (pure, strict: unexpected shapes are dropped) ------------------------------------
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clip = (s: unknown, n: number) => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '');
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

const WMO: [number[], string, string][] = [
  [[0], 'Clear', '☀️'], [[1], 'Mostly clear', '🌤️'], [[2], 'Partly cloudy', '⛅'], [[3], 'Overcast', '☁️'],
  [[45, 48], 'Fog', '🌫️'], [[51, 53, 55, 56, 57], 'Drizzle', '🌦️'], [[61, 63, 65, 66, 67], 'Rain', '🌧️'],
  [[71, 73, 75, 77], 'Snow', '❄️'], [[80, 81, 82], 'Showers', '🌦️'], [[85, 86], 'Snow showers', '🌨️'], [[95, 96, 99], 'Thunderstorm', '⛈️'],
];
export function describeWeather(code: number): { text: string; icon: string } {
  const hit = WMO.find(([codes]) => codes.includes(code));
  return hit ? { text: hit[1], icon: hit[2] } : { text: 'Unknown', icon: '❔' };
}

export function parseWeather(json: unknown, name: string, units: 'metric' | 'imperial', at: number): WeatherData | null {
  const j = obj(json), c = obj(j.current), d = obj(j.daily);
  if (![c.temperature_2m, c.apparent_temperature, c.relative_humidity_2m, c.weather_code, c.wind_speed_10m].every(isNum)) return null;
  const first = (v: unknown) => (Array.isArray(v) && isNum(v[0]) ? Math.round(v[0]) : null);
  const w = describeWeather(c.weather_code as number);
  const at_ = (v: unknown, i: number) => (Array.isArray(v) ? v[i] : undefined);
  const clockOf = (v: unknown) => { const m = typeof v === 'string' ? /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(v) : null; return m ? m[1]! : null; };
  const days: WeatherDay[] = (Array.isArray(d.time) ? d.time.slice(0, 7) : []).flatMap((date: unknown, i: number) => {
    const hi = at_(d.temperature_2m_max, i), lo = at_(d.temperature_2m_min, i), code = at_(d.weather_code, i), uv = at_(d.uv_index_max, i);
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !isNum(hi) || !isNum(lo) || !isNum(code)) return [];
    return [{ date, text: describeWeather(code).text, high: Math.round(hi), low: Math.round(lo), sunrise: clockOf(at_(d.sunrise, i)), sunset: clockOf(at_(d.sunset, i)), uv: isNum(uv) ? Math.round(uv * 10) / 10 : null }];
  });
  return {
    ...(days.length ? { days } : {}),
    name: clip(name, 40), temp: Math.round(c.temperature_2m as number), feels: Math.round(c.apparent_temperature as number),
    humidity: Math.round(c.relative_humidity_2m as number), wind: Math.round(c.wind_speed_10m as number),
    text: w.text, icon: w.icon, high: first(d.temperature_2m_max), low: first(d.temperature_2m_min), units, at,
  };
}

export function aqiLevel(aqi: number): string {
  return aqi <= 20 ? 'Good' : aqi <= 40 ? 'Fair' : aqi <= 60 ? 'Moderate' : aqi <= 80 ? 'Poor' : aqi <= 100 ? 'Very poor' : 'Extremely poor';
}
export function parseAir(json: unknown, at: number): AirData | null {
  const c = obj(obj(json).current);
  if (!isNum(c.european_aqi)) return null;
  return { aqi: Math.round(c.european_aqi), pm25: isNum(c.pm2_5) ? Math.round(c.pm2_5 * 10) / 10 : null, level: aqiLevel(c.european_aqi), at };
}

/** DD-MM-YYYY for "today" at a longitude (15 degrees per hour); good enough to name the day to ask for. */
export function dayAtLongitude(nowMs: number, longitude: number): string {
  const d = new Date(nowMs + Math.round(longitude / 15) * 3_600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}`;
}

const HHMM_RE = /^(\d{2}):(\d{2})/; // Aladhan sometimes appends a zone, e.g. "05:12 (+04)"
const TZ_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/;

export function parsePrayer(json: unknown, name: string, at: number): PrayerData | null {
  const d = obj(obj(json).data), t = obj(d.timings), meta = obj(d.meta);
  const time = (v: unknown) => { const m = typeof v === 'string' ? HHMM_RE.exec(v) : null; return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]}:${m[2]}` : null; };
  const times = { fajr: time(t.Fajr), sunrise: time(t.Sunrise), dhuhr: time(t.Dhuhr), asr: time(t.Asr), maghrib: time(t.Maghrib), isha: time(t.Isha) };
  const date = /^(\d{2})-(\d{2})-(\d{4})$/.exec(String(obj(obj(d.date).gregorian).date ?? ''));
  const tz = typeof meta.timezone === 'string' && TZ_RE.test(meta.timezone) ? meta.timezone : null;
  if (Object.values(times).some((v) => v === null) || !date || !tz) return null;
  return { name: clip(name, 40), tz, date: `${date[3]}-${date[2]}-${date[1]}`, times: times as PrayerData['times'], method: clip(obj(meta.method).name, 60), at };
}

export function parseCurrency(json: unknown, base: string, symbols: string[], at: number): CurrencyData | null {
  const j = obj(json), r = obj(j.rates);
  if (j.result !== undefined && j.result !== 'success') return null;
  const rates = symbols.filter((s) => isNum(r[s])).map((s) => ({ symbol: s, rate: r[s] as number }));
  // ExchangeRate-API gives the update time in seconds; keep just the day, like the other feeds
  const date = isNum(j.time_last_update_unix) ? new Date((j.time_last_update_unix as number) * 1000).toISOString().slice(0, 10) : clip(j.date, 10);
  return rates.length ? { base, date, rates, at } : null;
}

export function parseCrypto(json: unknown, ids: string[], vs: string, at: number): CryptoData | null {
  const j = obj(json);
  const coins = ids.flatMap((id) => {
    const c = obj(j[id]);
    return isNum(c[vs]) ? [{ id, price: c[vs] as number, change24h: isNum(c[`${vs}_24h_change`]) ? Math.round((c[`${vs}_24h_change`] as number) * 10) / 10 : null }] : [];
  });
  return coins.length ? { vs, coins, at } : null;
}

export function parseNews(json: unknown, count: number, at: number): NewsData | null {
  const hits = obj(json).hits;
  if (!Array.isArray(hits)) return null;
  const items = hits.flatMap((h) => {
    const o = obj(h);
    const title = clip(o.title, 90);
    return title ? [{ title, points: isNum(o.points) ? Math.round(o.points) : 0 }] : [];
  }).slice(0, count);
  return items.length ? { items, at } : null;
}

// ---- validation of the owner's configuration --------------------------------------------------
const CODE_RE = /^[A-Z]{3}$/;
const COIN_RE = /^[a-z0-9-]{1,40}$/;
const VS_RE = /^[a-z]{3,5}$/;

export function calendarHostOk(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost') || host.includes(':')) return false; // no localhost / IPv6 literals
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    return !['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8', '169.254.0.0/16', '100.64.0.0/10', '0.0.0.0/8'].some((c) => ipInCidr(host, c));
  }
  return true;
}

// ---- the scheduler ------------------------------------------------------------------------------
type FeedName = keyof OnlineData;
interface Feed { name: FeedName; everyMs: number; run: () => Promise<void> }

export interface FeedsOptions {
  fetch?: FetchFn;
  now?: () => number;
  log?: (message: string) => void;
}

export class OnlineFeeds {
  private readonly cfg: FeedsConfig;
  private readonly fetchFn: FetchFn;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly data: Partial<OnlineData> = {};
  private readonly feeds: Feed[] = [];
  private readonly lastError = new Map<string, string>();
  private timers: NodeJS.Timeout[] = [];
  private stopped = true;

  constructor(cfg: FeedsConfig, o: FeedsOptions = {}) {
    this.cfg = cfg;
    this.fetchFn = o.fetch ?? ((url, init) => fetch(url, init));
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
    this.build();
  }

  /** Which feeds are active (for the startup log). */
  active(): string[] { return this.feeds.map((f) => f.name); }

  private bad(what: string) { this.log(`feeds: ${what} is not valid, so it is turned off`); }

  private build() {
    const c = this.cfg;
    const MIN = 60_000;
    const hosts = (...h: string[]) => new Set(h);

    const w = c.weather;
    if (w) {
      if (!isNum(w.latitude) || !isNum(w.longitude) || Math.abs(w.latitude) > 90 || Math.abs(w.longitude) > 180) this.bad('weather (latitude/longitude)');
      else {
        const units = w.units === 'imperial' ? 'imperial' : 'metric';
        const q = (extra: Record<string, string>) => new URLSearchParams({ latitude: String(w.latitude), longitude: String(w.longitude), timezone: 'auto', ...extra }).toString();
        this.feeds.push({
          name: 'weather', everyMs: 15 * MIN,
          run: async () => {
            const url = `https://api.open-meteo.com/v1/forecast?${q({
              current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
              daily: 'temperature_2m_max,temperature_2m_min,weather_code,sunrise,sunset,uv_index_max', forecast_days: '7',
              temperature_unit: units === 'imperial' ? 'fahrenheit' : 'celsius', wind_speed_unit: units === 'imperial' ? 'mph' : 'kmh',
            })}`;
            const r = parseWeather(JSON.parse(await safeGet(this.fetchFn, url, hosts('api.open-meteo.com'), 64 * 1024)), w.name ?? '', units, this.now());
            if (!r) throw new Error('unexpected response');
            this.data.weather = r;
          },
        });
        if (w.airQuality) {
          this.feeds.push({
            name: 'air', everyMs: 30 * MIN,
            run: async () => {
              const url = `https://air-quality-api.open-meteo.com/v1/air-quality?${q({ current: 'european_aqi,pm2_5' })}`;
              const r = parseAir(JSON.parse(await safeGet(this.fetchFn, url, hosts('air-quality-api.open-meteo.com'), 64 * 1024)), this.now());
              if (!r) throw new Error('unexpected response');
              this.data.air = r;
            },
          });
        }
      }
    }

    const pr = c.prayer;
    if (pr) {
      const lat = pr.latitude ?? c.weather?.latitude;
      const lon = pr.longitude ?? c.weather?.longitude;
      const method = pr.method ?? 16;
      if (!isNum(lat) || !isNum(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !Number.isInteger(method) || method < 0 || method > 99) {
        this.bad('prayer (needs coordinates, or a weather block to borrow them from, and a method number)');
      } else {
        this.feeds.push({
          name: 'prayer', everyMs: 2 * 60 * MIN,
          run: async () => {
            // The undated URL redirects to today's, and redirects are refused by design, so ask for today directly.
            const url = `https://api.aladhan.com/v1/timings/${dayAtLongitude(this.now(), lon)}?${new URLSearchParams({ latitude: String(lat), longitude: String(lon), method: String(method) })}`;
            const r = parsePrayer(JSON.parse(await safeGet(this.fetchFn, url, hosts('api.aladhan.com'), 64 * 1024)), pr.name ?? c.weather?.name ?? '', this.now());
            if (!r) throw new Error('unexpected response');
            this.data.prayer = r;
          },
        });
      }
    }

    const cur = c.currency;
    if (cur) {
      const symbols = (cur.symbols ?? []).filter((s) => CODE_RE.test(s)).slice(0, 8);
      if (!CODE_RE.test(cur.base ?? '') || !symbols.length) this.bad('currency (base and symbols must be 3-letter codes like USD)');
      else {
        this.feeds.push({
          name: 'currency', everyMs: 3 * 60 * MIN,
          run: async () => {
            const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(cur.base)}`;
            const r = parseCurrency(JSON.parse(await safeGet(this.fetchFn, url, hosts('open.er-api.com'), 64 * 1024)), cur.base, symbols, this.now());
            if (!r) throw new Error('unexpected response');
            this.data.currency = r;
          },
        });
      }
    }

    const cr = c.crypto;
    if (cr) {
      const ids = (cr.ids ?? []).filter((i) => COIN_RE.test(i)).slice(0, 10);
      const vs = cr.vs ?? 'usd';
      if (!ids.length || !VS_RE.test(vs)) this.bad('crypto (ids like "bitcoin", vs like "usd")');
      else {
        this.feeds.push({
          name: 'crypto', everyMs: 5 * MIN,
          run: async () => {
            const url = `https://api.coingecko.com/api/v3/simple/price?${new URLSearchParams({ ids: ids.join(','), vs_currencies: vs, include_24hr_change: 'true' })}`;
            const r = parseCrypto(JSON.parse(await safeGet(this.fetchFn, url, hosts('api.coingecko.com'), 64 * 1024)), ids, vs, this.now());
            if (!r) throw new Error('unexpected response');
            this.data.crypto = r;
          },
        });
      }
    }

    if (c.news) {
      const count = Math.min(8, Math.max(1, Math.floor(c.news.count ?? 5)));
      this.feeds.push({
        name: 'news', everyMs: 15 * MIN,
        run: async () => {
          const url = `https://hn.algolia.com/api/v1/search?${new URLSearchParams({ tags: 'front_page', hitsPerPage: String(count) })}`;
          const r = parseNews(JSON.parse(await safeGet(this.fetchFn, url, hosts('hn.algolia.com'), 256 * 1024)), count, this.now());
          if (!r) throw new Error('unexpected response');
          this.data.news = r;
        },
      });
    }

    const cal = c.calendar;
    if (cal) {
      let host = '';
      try { const u = new URL(cal.url); host = u.protocol === 'https:' && !u.username && !u.password ? u.hostname : ''; } catch { /* invalid */ }
      if (!host || !calendarHostOk(host)) this.bad('calendar (needs an https link to a public host)');
      else {
        const days = Math.min(30, Math.max(1, Math.floor(cal.days ?? 7)));
        const max = Math.min(8, Math.max(1, Math.floor(cal.maxEvents ?? 5)));
        this.feeds.push({
          name: 'calendar', everyMs: 10 * MIN,
          run: async () => {
            const text = await safeGet(this.fetchFn, cal.url, hosts(host), 2 * 1024 * 1024, 15_000);
            this.data.calendar = { events: upcomingEvents(text, this.now(), days, max), at: this.now() };
          },
        });
      }
    }
  }

  /** Fresh data only: anything not refreshed for four intervals (e.g. while offline) is hidden, not shown stale. */
  latest(): Partial<OnlineData> {
    const out: Partial<OnlineData> = {};
    for (const f of this.feeds) {
      const d = this.data[f.name];
      if (d && this.now() - d.at <= f.everyMs * 4) (out as Record<string, unknown>)[f.name] = d;
    }
    return out;
  }

  /** Runs one feed now (used by the scheduler and by tests). Never throws. */
  async refresh(name: FeedName): Promise<void> {
    const f = this.feeds.find((x) => x.name === name);
    if (!f) return;
    try {
      await f.run();
      this.lastError.delete(name);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 120);
      if (this.lastError.get(name) !== msg) {
        this.lastError.set(name, msg);
        this.log(`feeds: ${name}: ${msg}`);
      }
    }
  }

  start(): void {
    this.stop();
    this.stopped = false;
    for (const f of this.feeds) {
      const loop = async () => {
        await this.refresh(f.name);
        if (this.stopped) return;
        // retry sooner after a failure, without hammering the service
        const t = setTimeout(loop, this.lastError.has(f.name) ? Math.min(f.everyMs, 2 * 60_000) : f.everyMs);
        t.unref();
        this.timers.push(t);
      };
      void loop();
    }
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}
