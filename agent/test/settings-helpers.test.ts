import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ConfigStore } from '../src/config.ts';
import { createAgent, type Agent } from '../src/server.ts';
import { SettingsSessions } from '../src/sessions.ts';
import { listApps } from '../src/settings-helpers.ts';
import { WifiPki } from '../src/wifi.ts';

describe('listApps', () => {
  it('lists Start menu and desktop programs once each, without uninstallers or help files', () => {
    const root = mkdtempSync(join(tmpdir(), 'pb-apps-'));
    const start = join(root, 'AppData', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    mkdirSync(join(start, 'Steam'), { recursive: true });
    writeFileSync(join(start, 'Steam', 'Steam.lnk'), 'x');
    writeFileSync(join(start, 'Steam', 'Uninstall Steam.lnk'), 'x');
    writeFileSync(join(start, 'Notes.txt'), 'x');
    const desk = join(root, 'Me', 'Desktop');
    mkdirSync(desk, { recursive: true });
    writeFileSync(join(desk, 'WhatsApp.lnk'), 'x');
    writeFileSync(join(desk, 'steam.lnk'), 'x');
    const apps = listApps({ APPDATA: join(root, 'AppData'), USERPROFILE: join(root, 'Me') });
    assert.deepEqual(apps.map((a) => a.name), ['Steam', 'WhatsApp']);
    assert.match(apps[0]!.path, /Steam\.lnk$/);
  });
});

describe('settings helper routes', () => {
  let agent: Agent;
  let port: number;
  let admin: string;
  let device: string;
  let token: string;
  let pki: WifiPki;
  const seen: string[] = [];
  const call = (method: string, path: string, tok: string | null, body?: unknown) =>
    fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let installs = 0;
  let allowed = false;
  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pb-helpers-'));
    pki = new WifiPki(join(dir, 'wifi'));
    const fetchFn = (async (url: string) => {
      seen.push(url);
      return new Response(JSON.stringify({ results: [{ name: 'Dubai', admin1: 'Dubai', country: 'United Arab Emirates', latitude: 25.07725, longitude: 55.30927 }, { name: 'bad' }] }), { status: 200 });
    }) as never;
    agent = createAgent({
      dataDir: dir, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000,
      settings: { store: new ConfigStore(dir, 0), sessions: new SettingsSessions(), supervised: false, restart: () => {}, pki, fetchFn, apps: () => [{ name: 'Chrome', path: 'C:\\x\\Chrome.lnk' }],
        installAdb: async () => { installs++; return { via: 'winget' as const }; },
        firewall: { state: async () => (allowed ? 'allowed' : 'missing'), allow: async () => { allowed = true; } } },
    });
    port = await agent.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    device = ((await (await call('POST', '/api/pair', admin, { name: 'phone' })).json()) as { secret: string }).secret;
    const code = ((await (await call('POST', '/api/settings/session', admin, {})).json()) as { code: string }).code;
    token = ((await (await call('POST', '/api/settings/exchange', null, { code })).json()) as { token: string }).token;
  });
  after(async () => { await agent.close(); });

  it('lists programs for the shortcut picker', async () => {
    const r = await call('GET', '/api/settings/apps', token);
    assert.equal(r.status, 200);
    assert.deepEqual(((await r.json()) as { apps: unknown[] }).apps, [{ name: 'Chrome', path: 'C:\\x\\Chrome.lnk' }]);
  });

  it('finds places by name and sends only the name', async () => {
    const r = await call('GET', '/api/settings/places?q=Dubai', token);
    assert.equal(r.status, 200);
    const { places } = (await r.json()) as { places: { name: string; latitude: number; longitude: number }[] };
    assert.deepEqual(places, [{ name: 'Dubai', region: 'Dubai', country: 'United Arab Emirates', latitude: 25.08, longitude: 55.31 }]);
    assert.equal(new URL(seen[0]!).hostname, 'geocoding-api.open-meteo.com');
    assert.equal(new URL(seen[0]!).searchParams.get('name'), 'Dubai');
  });

  it('sets up Wi-Fi and enrols a phone by button', async () => {
    assert.equal(((await (await call('GET', '/api/settings/wifi/devices', token)).json()) as { available: boolean }).available, false);
    assert.equal((await call('POST', '/api/settings/wifi/devices', token, { name: 'Kitchen phone' })).status, 409);
    const s = await call('POST', '/api/settings/wifi/setup', token, {});
    assert.equal(s.status, 200);
    assert.equal(((await s.json()) as { created: boolean }).created, true);
    const e = await call('POST', '/api/settings/wifi/devices', token, { name: 'Kitchen phone' });
    assert.equal(e.status, 201);
    const body = (await e.json()) as { device: { name: string }; password: string; files: { name: string; base64: string }[] };
    assert.equal(body.device.name, 'Kitchen phone');
    assert.ok(body.password.length >= 8);
    assert.deepEqual(body.files.map((f) => f.name.replace(/-[0-9a-f]{4}\.p12$/, '.p12')), ['phonebox-ca.crt', 'phonebox-kitchen-phone.p12']);
    assert.ok(Buffer.from(body.files[1]!.base64, 'base64').length > 100);
    assert.equal(pki.listDevices().length, 1);
    // a second setup keeps the same CA
    assert.equal(((await (await call('POST', '/api/settings/wifi/setup', token, {})).json()) as { created: boolean }).created, false);
  });

  it('makes a one-time QR pairing code for the app that only works once', async () => {
    const r = await call('POST', '/api/settings/pair-code', token, { name: 'Desk app' });
    assert.equal(r.status, 200);
    const { code, url } = (await r.json()) as { code: string; url: string };
    assert.equal(url, `http://127.0.0.1:${port}/`);
    assert.equal((await call('POST', '/api/pair/exchange', null, { code })).status, 200);
    assert.equal((await call('POST', '/api/pair/exchange', null, { code })).status, 401);
    assert.notEqual((await call('POST', '/api/settings/pair-code', device, {})).status, 200);
  });

  it('gives the app its own Wi-Fi certificate for a one-time code, once', async () => {
    const before = pki.listDevices().length;
    const r = await call('POST', '/api/settings/wifi/app-code', token, { name: 'Desk app' });
    assert.equal(r.status, 200);
    const { code } = (await r.json()) as { code: string };
    const c = await call('POST', '/api/wifi/claim', null, { code });
    assert.equal(c.status, 200);
    const got = (await c.json()) as { p12: string; password: string; ca: string; name: string };
    assert.ok(got.p12.length > 100 && got.password.length >= 8 && got.ca.includes('BEGIN CERTIFICATE'));
    assert.equal(got.name, 'Desk app');
    assert.equal(pki.listDevices().length, before + 1);
    assert.equal((await call('POST', '/api/wifi/claim', null, { code })).status, 401);
    assert.equal((await call('POST', '/api/wifi/claim', null, { code: 'nope' })).status, 401);
    assert.notEqual((await call('POST', '/api/settings/wifi/app-code', device, {})).status, 200);
  });

  it('keeps the PC wake address to itself until the owner turns waking on', async () => {
    assert.equal((await call('GET', '/api/wake', device)).status, 404);
    assert.equal((await call('GET', '/api/wake', null)).status, 401);
  });

  it('has no Steam games until the owner turns them on', async () => {
    assert.equal((await call('GET', '/api/steam', device)).status, 404);
    assert.equal((await call('POST', '/api/steam/launch', device, { id: 1245620 })).status, 404);
    assert.equal((await call('GET', '/api/steam', null)).status, 401);
  });

  it('gets adb and allows the Wi-Fi port by button', async () => {
    const r = await call('POST', '/api/settings/usb/install', token, {});
    assert.equal(r.status, 200);
    assert.equal(((await r.json()) as { via: string }).via, 'winget');
    assert.equal(installs, 1);
    assert.equal(((await (await call('GET', '/api/settings/wifi/firewall', token)).json()) as { state: string }).state, 'missing');
    const f = await call('POST', '/api/settings/wifi/firewall', token, {});
    assert.equal(((await f.json()) as { state: string }).state, 'allowed');
  });

  it('is closed to phones and to anyone not signed in', async () => {
    for (const path of ['/api/settings/apps', '/api/settings/places?q=x', '/api/settings/wifi/firewall']) {
      assert.notEqual((await call('GET', path, device)).status, 200);
      assert.notEqual((await call('GET', path, null)).status, 200);
    }
    assert.notEqual((await call('POST', '/api/settings/wifi/setup', device, {})).status, 200);
    for (const path of ['/api/settings/usb/install', '/api/settings/wifi/firewall']) {
      assert.notEqual((await call('POST', path, device, {})).status, 200);
      assert.notEqual((await call('POST', path, null, {})).status, 200);
    }
    assert.equal(installs, 1);
  });
});

describe('shared display choices', () => {
  it('a phone can set the clock style and world clocks, and every phone gets them back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pb-display-'));
    const store = new ConfigStore(dir, 0);
    const agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000, settings: { store, sessions: new SettingsSessions(), supervised: false, restart: () => {} } });
    const port = await agent.listen();
    const admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    const call = (method: string, path: string, tok: string, body?: unknown) => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const phone = ((await (await call('POST', '/api/pair', admin, { name: 'phone' })).json()) as { secret: string }).secret;
    assert.equal((await call('POST', '/api/display', phone, { display: { clockFace: 'analog', worldClocks: ['Europe/London', 'Asia/Tokyo'] } })).status, 200);
    assert.equal((await call('POST', '/api/display', phone, { display: { clock24: false } })).status, 200);
    const st = (await (await call('GET', '/api/state', phone)).json()) as { display: unknown };
    assert.deepEqual(st.display, { clockFace: 'analog', worldClocks: ['Europe/London', 'Asia/Tokyo'], clock24: false });
    assert.deepEqual(store.load().config.display, { clockFace: 'analog', worldClocks: ['Europe/London', 'Asia/Tokyo'], clock24: false });
    assert.equal((await call('POST', '/api/display', phone, { display: { worldClocks: ['Asia/Kolkata@Chennai'] } })).status, 200);
    for (const bad of [{ worldClocks: ['Mars/Olympus@Chennai'] }, { clockFace: 'sundial' }, { worldClocks: ['Mars/Olympus'] }, { worldClocks: Array(7).fill('UTC') }, { shortcuts: [] }]) {
      assert.equal((await call('POST', '/api/display', phone, { display: bad })).status, 400, JSON.stringify(bad));
    }
    await agent.close();
  });
});

describe('pairing a phone over USB with a one-time code', () => {
  it('swaps a fresh code once for a working device key, and refuses reuse or a wrong code', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pb-pair-'));
    const agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000 });
    const port = await agent.listen();
    const post = (body: unknown) => fetch(`http://127.0.0.1:${port}/api/pair/exchange`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const code = agent.pairCode('Phone test');
    const r = await post({ code });
    assert.equal(r.status, 200);
    const { secret } = (await r.json()) as { secret: string };
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { Authorization: `Bearer ${secret}` } })).status, 200);
    assert.equal((await post({ code })).status, 401, 'a code works once');
    assert.equal((await post({ code: 'not-a-real-code-at-all' })).status, 401);
    await agent.close();
  });
});
