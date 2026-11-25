import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  aqiLevel, calendarHostOk, dayAtLongitude, describeWeather, OnlineFeeds, parseAir, parseCrypto, parseCurrency, parseNews,
  parsePrayer, parseWeather, safeGet, type FetchFn,
} from '../src/online.ts';

const NOW = Date.UTC(2026, 10, 15, 12, 0, 0);
const hosts = (...h: string[]) => new Set(h);
const bodyOf = (text: string) => new Response(text, { status: 200 });

describe('safeGet (the only way anything leaves the PC)', () => {
  const ok: FetchFn = async () => bodyOf('{"a":1}');

  it('refuses plain http, unlisted hosts, credentials in the URL and bad URLs', async () => {
    await assert.rejects(safeGet(ok, 'http://api.example.com/x', hosts('api.example.com'), 1000), /blocked/);
    await assert.rejects(safeGet(ok, 'https://evil.example.org/x', hosts('api.example.com'), 1000), /blocked/);
    await assert.rejects(safeGet(ok, 'https://user:pw@api.example.com/x', hosts('api.example.com'), 1000), /blocked/);
    await assert.rejects(safeGet(ok, 'not a url', hosts('api.example.com'), 1000), /blocked/);
    await assert.rejects(safeGet(ok, 'https://127.0.0.1/x', hosts('api.example.com'), 1000), /blocked/);
  });

  it('refuses redirects, sets a timeout, sends no cookies and a generic user agent', async () => {
    let seen: Parameters<FetchFn>[1] | undefined;
    await safeGet(async (_u, init) => { seen = init; return bodyOf('x'); }, 'https://api.example.com/x', hosts('api.example.com'), 1000);
    assert.equal(seen!.redirect, 'error');
    assert.ok(seen!.signal instanceof AbortSignal);
    assert.equal(seen!.headers['User-Agent'], 'phonebox-safe');
    assert.ok(!Object.keys(seen!.headers).some((k) => /cookie|authorization/i.test(k)));
  });

  it('enforces a size limit while streaming and by Content-Length', async () => {
    const big: FetchFn = async () => bodyOf('x'.repeat(5000));
    await assert.rejects(safeGet(big, 'https://api.example.com/x', hosts('api.example.com'), 1000), /too large/);
    const declared: FetchFn = async () => new Response('hi', { headers: { 'content-length': '999999' } });
    await assert.rejects(safeGet(declared, 'https://api.example.com/x', hosts('api.example.com'), 1000), /too large/);
  });

  it('reports HTTP errors without leaking the URL (a calendar link is a secret)', async () => {
    const http503: FetchFn = async () => new Response('', { status: 503 });
    await assert.rejects(safeGet(http503, 'https://api.example.com/x', hosts('api.example.com'), 1000), /^Error: HTTP 503$/);
    const leaky: FetchFn = async (url) => { throw new Error(`connect failed for ${url}?token=SECRET123`); };
    await assert.rejects(
      safeGet(leaky, 'https://api.example.com/private/SECRET123.ics', hosts('api.example.com'), 1000),
      (e: Error) => e.message === 'request failed' && !e.message.includes('SECRET'),
    );
  });
});

describe('parsers', () => {
  it('reads Open-Meteo weather and describes the code', () => {
    const json = {
      current: { temperature_2m: 14.6, apparent_temperature: 12.2, relative_humidity_2m: 71, weather_code: 61, wind_speed_10m: 18.4 },
      daily: { temperature_2m_max: [16.9], temperature_2m_min: [9.1] },
    };
    assert.deepEqual(parseWeather(json, 'London', 'metric', NOW), {
      name: 'London', temp: 15, feels: 12, humidity: 71, wind: 18, text: 'Rain', icon: '🌧️', high: 17, low: 9, units: 'metric', at: NOW,
    });
    const week = parseWeather({ ...json, daily: { time: ['2026-11-23', 'bad'], temperature_2m_max: [16.9, 1], temperature_2m_min: [9.1, 0], weather_code: [61, 0], sunrise: ['2026-11-23T06:45', null], sunset: ['2026-11-23T17:36', null], uv_index_max: [3.26, 1] } }, 'London', 'metric', NOW);
    assert.deepEqual(week?.days, [{ date: '2026-11-23', text: 'Rain', high: 17, low: 9, sunrise: '06:45', sunset: '17:36', uv: 3.3 }]);
    assert.equal(parseWeather({ current: { temperature_2m: 'hot' } }, 'x', 'metric', NOW), null);
    assert.equal(parseWeather(null, 'x', 'metric', NOW), null);
    assert.equal(describeWeather(999).text, 'Unknown');
  });

  it('reads air quality and grades it', () => {
    assert.deepEqual(parseAir({ current: { european_aqi: 34, pm2_5: 8.26 } }, NOW), { aqi: 34, pm25: 8.3, level: 'Fair', at: NOW });
    assert.equal(parseAir({ current: {} }, NOW), null);
    assert.deepEqual([10, 30, 50, 70, 90, 150].map(aqiLevel), ['Good', 'Fair', 'Moderate', 'Poor', 'Very poor', 'Extremely poor']);
  });

  it('reads currency rates and drops symbols that were not returned', () => {
    const r = parseCurrency({ base: 'USD', date: '2026-11-13', rates: { EUR: 0.92, TRY: 34.5, JUNK: 'x' } }, 'USD', ['EUR', 'TRY', 'JUNK', 'GBP'], NOW)!;
    assert.deepEqual(r.rates, [{ symbol: 'EUR', rate: 0.92 }, { symbol: 'TRY', rate: 34.5 }]);
    assert.equal(parseCurrency({ rates: {} }, 'USD', ['EUR'], NOW), null);
  });

  it('reads ExchangeRate-API rates, including currencies the ECB does not publish', () => {
    const r = parseCurrency({ result: 'success', base_code: 'AED', time_last_update_unix: 1795478551, rates: { INR: 25.32, USD: 0.2723 } }, 'AED', ['INR'], NOW)!;
    assert.deepEqual(r.rates, [{ symbol: 'INR', rate: 25.32 }]);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(parseCurrency({ result: 'error', 'error-type': 'unsupported-code' }, 'XXX', ['INR'], NOW), null);
  });

  it('reads crypto prices with 24 h change and skips missing coins', () => {
    const json = { bitcoin: { usd: 65000.5, usd_24h_change: 2.345 }, ethereum: { usd: 3200 } };
    assert.deepEqual(parseCrypto(json, ['bitcoin', 'ethereum', 'nope'], 'usd', NOW)!.coins, [
      { id: 'bitcoin', price: 65000.5, change24h: 2.3 }, { id: 'ethereum', price: 3200, change24h: null },
    ]);
  });

  it('keeps only plain titles and points from news, with no links or markup beyond plain text', () => {
    const json = { hits: [
      { title: 'Show HN: a thing', points: 120, url: 'https://tracker.example/?u=1', author: 'someone' },
      { title: '   ', points: 5 },
      { title: 'Bell\u0007 char', points: 'many' },
    ] };
    const n = parseNews(json, 5, NOW)!;
    assert.deepEqual(n.items, [{ title: 'Show HN: a thing', points: 120 }, { title: 'Bell char', points: 0 }]);
    assert.ok(!JSON.stringify(n).includes('tracker.example'));
    assert.equal(parseNews({ hits: 'x' }, 5, NOW), null);
  });

  it('reads prayer times, tolerating zone suffixes, and rejects incomplete or odd responses', () => {
    const json = {
      data: {
        timings: { Fajr: '05:15', Sunrise: '06:35 (+04)', Dhuhr: '12:06', Asr: '15:10', Maghrib: '17:34', Isha: '18:51', Imsak: '05:05' },
        date: { gregorian: { date: '15-11-2026' } },
        meta: { timezone: 'Asia/Dubai', method: { name: 'Dubai (experimental)' } },
      },
    };
    assert.deepEqual(parsePrayer(json, 'Dubai', NOW), {
      name: 'Dubai', tz: 'Asia/Dubai', date: '2026-11-15', method: 'Dubai (experimental)', at: NOW,
      times: { fajr: '05:15', sunrise: '06:35', dhuhr: '12:06', asr: '15:10', maghrib: '17:34', isha: '18:51' },
    });
    const missing = structuredClone(json) as any; delete missing.data.timings.Asr;
    assert.equal(parsePrayer(missing, 'x', NOW), null);
    const badTz = structuredClone(json) as any; badTz.data.meta.timezone = '../../etc/passwd';
    assert.equal(parsePrayer(badTz, 'x', NOW), null);
    const badTime = structuredClone(json) as any; badTime.data.timings.Isha = '25:99';
    assert.equal(parsePrayer(badTime, 'x', NOW), null);
    assert.equal(parsePrayer({}, 'x', NOW), null);
  });

  it('names today at a longitude (so the dated URL can be requested directly)', () => {
    assert.equal(dayAtLongitude(Date.UTC(2026, 10, 15, 22, 30), 55.31), '16-11-2026'); // Dubai is already tomorrow
    assert.equal(dayAtLongitude(Date.UTC(2026, 10, 15, 12, 0), 55.31), '15-11-2026');
    assert.equal(dayAtLongitude(Date.UTC(2026, 10, 15, 2, 0), -74), '14-11-2026'); // New York is still yesterday
  });

  it('only accepts public https calendar hosts', () => {
    for (const ok of ['calendar.google.com', 'outlook.office365.com', '8.8.8.8']) assert.ok(calendarHostOk(ok), ok);
    for (const bad of ['localhost', 'a.localhost', '127.0.0.1', '192.168.1.5', '10.0.0.2', '169.254.169.254', '[::1]', '::1']) assert.ok(!calendarHostOk(bad), bad);
  });
});

describe('OnlineFeeds', () => {
  const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200 });
  const weatherBody = { current: { temperature_2m: 20, apparent_temperature: 19, relative_humidity_2m: 50, weather_code: 0, wind_speed_10m: 5 }, daily: { temperature_2m_max: [22], temperature_2m_min: [11] } };
  const ics = 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Dentist\r\nDTSTART:20261116T090000Z\r\nDTEND:20261116T100000Z\r\nEND:VEVENT\r\nEND:VCALENDAR';

  function fake() {
    const urls: string[] = [];
    let fail = false;
    const fetchFn: FetchFn = async (url) => {
      urls.push(url);
      if (fail) return new Response('', { status: 500 });
      const u = new URL(url);
      switch (u.hostname) {
        case 'api.open-meteo.com': return json(weatherBody);
        case 'air-quality-api.open-meteo.com': return json({ current: { european_aqi: 25, pm2_5: 6 } });
        case 'open.er-api.com': return json({ result: 'success', base_code: 'USD', time_last_update_unix: 1795478551, rates: { EUR: 0.9, AED: 3.67 } });
        case 'api.coingecko.com': return json({ bitcoin: { usd: 1000, usd_24h_change: 1 } });
        case 'hn.algolia.com': return json({ hits: [{ title: 'Hello', points: 3 }] });
        case 'cal.example.com': return new Response(ics, { status: 200 });
        default: throw new Error('unexpected host ' + u.hostname);
      }
    };
    return { urls, fetchFn, setFail: (v: boolean) => { fail = v; } };
  }

  it('does nothing at all unless a feed is configured', async () => {
    const f = fake();
    const feeds = new OnlineFeeds({}, { fetch: f.fetchFn, now: () => NOW });
    assert.deepEqual(feeds.active(), []);
    feeds.start();
    await new Promise((r) => setTimeout(r, 20));
    feeds.stop();
    assert.deepEqual(f.urls, []);
    assert.deepEqual(feeds.latest(), {});
  });

  it('fetches each configured feed from its fixed host, sending only what was configured', async () => {
    const f = fake();
    const feeds = new OnlineFeeds({
      weather: { latitude: 51.5, longitude: -0.12, name: 'London', airQuality: true },
      currency: { base: 'USD', symbols: ['EUR'] },
      crypto: { ids: ['bitcoin'] },
      news: { count: 3 },
      calendar: { url: 'https://cal.example.com/secret-token/basic.ics' },
    }, { fetch: f.fetchFn, now: () => NOW });
    assert.deepEqual(feeds.active(), ['weather', 'air', 'currency', 'crypto', 'news', 'calendar']);
    for (const n of feeds.active()) await feeds.refresh(n as any);
    const got = feeds.latest();
    assert.equal(got.weather!.temp, 20);
    assert.equal(got.air!.level, 'Fair'); // European AQI 25 is in the 21-40 band
    assert.deepEqual(got.currency!.rates, [{ symbol: 'EUR', rate: 0.9 }]);
    assert.equal(got.crypto!.coins[0]!.price, 1000);
    assert.equal(got.news!.items[0]!.title, 'Hello');
    assert.equal(got.calendar!.events[0]!.title, 'Dentist');
    const weatherUrl = new URL(f.urls[0]!);
    assert.equal(weatherUrl.searchParams.get('latitude'), '51.5');
    assert.equal(weatherUrl.searchParams.get('longitude'), '-0.12');
    assert.ok(f.urls.every((u) => u.startsWith('https://')));
    assert.deepEqual([...new Set(f.urls.map((u) => new URL(u).hostname))].sort(), [
      'air-quality-api.open-meteo.com', 'api.coingecko.com', 'api.open-meteo.com', 'cal.example.com', 'hn.algolia.com', 'open.er-api.com',
    ]);
  });

  it('asks for prayer times by the dated URL (no redirect), borrowing the weather coordinates', async () => {
    const urls: string[] = [];
    const fetchFn: FetchFn = async (url, init) => {
      urls.push(url);
      assert.equal(init.redirect, 'error'); // the service redirects undated URLs; we never follow redirects
      return json({ data: { timings: { Fajr: '05:00', Sunrise: '06:00', Dhuhr: '12:00', Asr: '15:00', Maghrib: '18:00', Isha: '19:00' }, date: { gregorian: { date: '15-11-2026' } }, meta: { timezone: 'Asia/Dubai', method: { name: 'x' } } } });
    };
    const feeds = new OnlineFeeds({ weather: { latitude: 25.08, longitude: 55.31, name: 'Dubai' }, prayer: { method: 16 } }, { fetch: fetchFn, now: () => NOW });
    assert.deepEqual(feeds.active(), ['weather', 'prayer']);
    await feeds.refresh('prayer');
    const u = new URL(urls[0]!);
    assert.equal(u.hostname, 'api.aladhan.com');
    assert.equal(u.pathname, '/v1/timings/15-11-2026');
    assert.equal(u.searchParams.get('latitude'), '25.08');
    assert.equal(u.searchParams.get('method'), '16');
    assert.equal(feeds.latest().prayer!.name, 'Dubai');
    const lonely = new OnlineFeeds({ prayer: {} }, { log: () => {} });
    assert.deepEqual(lonely.active(), []); // no coordinates anywhere: off, not guessed
  });

  it('turns off invalid configuration instead of guessing', () => {
    const logs: string[] = [];
    const feeds = new OnlineFeeds({
      weather: { latitude: 200, longitude: 0 },
      currency: { base: 'usd', symbols: ['EUR'] },
      crypto: { ids: ['Bit Coin!'] },
      calendar: { url: 'http://cal.example.com/x.ics' },
    }, { log: (m) => logs.push(m) });
    assert.deepEqual(feeds.active(), []);
    assert.equal(logs.length, 4);
    const local = new OnlineFeeds({ calendar: { url: 'https://192.168.1.10/cal.ics' } }, { log: (m) => logs.push(m) });
    assert.deepEqual(local.active(), []);
    const loop = new OnlineFeeds({ calendar: { url: 'https://localhost/cal.ics' } }, { log: (m) => logs.push(m) });
    assert.deepEqual(loop.active(), []);
  });

  it('hides data that has not refreshed for four intervals instead of showing it stale', async () => {
    const f = fake();
    let now = NOW;
    const feeds = new OnlineFeeds({ weather: { latitude: 1, longitude: 1 } }, { fetch: f.fetchFn, now: () => now });
    await feeds.refresh('weather');
    assert.ok(feeds.latest().weather);
    now = NOW + 3 * 15 * 60_000;
    assert.ok(feeds.latest().weather);
    now = NOW + 4 * 15 * 60_000 + 1;
    assert.equal(feeds.latest().weather, undefined);
  });

  it('keeps the last good value on failure, logs once, and never logs the calendar link', async () => {
    const f = fake();
    const logs: string[] = [];
    const url = 'https://cal.example.com/SUPER-SECRET-TOKEN/basic.ics';
    const feeds = new OnlineFeeds({ calendar: { url }, weather: { latitude: 1, longitude: 1 } }, { fetch: f.fetchFn, now: () => NOW, log: (m) => logs.push(m) });
    await feeds.refresh('calendar');
    f.setFail(true);
    await feeds.refresh('calendar'); await feeds.refresh('calendar');
    assert.equal(feeds.latest().calendar!.events[0]!.title, 'Dentist');
    assert.equal(logs.filter((l) => l.includes('calendar')).length, 1);
    assert.ok(!logs.join('\n').includes('SUPER-SECRET'));
    // a response of the wrong shape is rejected rather than shown
    const odd = new OnlineFeeds({ weather: { latitude: 1, longitude: 1 } }, { fetch: async () => json({ unexpected: true }), now: () => NOW, log: (m) => logs.push(m) });
    await odd.refresh('weather');
    assert.equal(odd.latest().weather, undefined);
  });
});
