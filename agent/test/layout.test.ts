import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ConfigStore, describeChanges, validateConfig } from '../src/config.ts';
import { SettingsSessions } from '../src/sessions.ts';
import { createAgent, type Agent } from '../src/server.ts';

const ctx = { mainPort: 8765 };

describe('layout in config.json', () => {
  it('accepts pages, sizes, hidden and small options', () => {
    const v = validateConfig({ layout: { pages: { home: [{ w: 'clock', size: 'l' }, { w: 'weather', opts: { units: 'metric', rows: 3, compact: true }, hidden: true }], devices: [{ w: 'cam-door' }] } } }, ctx);
    assert.deepEqual(v.errors, []);
    assert.equal(v.config.layout!.pages.home!.length, 2);
    assert.equal(v.config.layout!.pages.home![1]!.hidden, true);
  });
  it('accepts the own pages, their order and names, and refuses too many', () => {
    const v = validateConfig({ layout: { v: 2, pages: { home: [{ w: 'clock' }], p2: [{ w: 'cpu' }], work: [] }, order: ['work', 'home', 'ghost', 'work'], names: { home: 'Desk', ghost: 'x' } } }, ctx);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.config.layout!.order, ['work', 'home']);
    assert.deepEqual(v.config.layout!.names, { home: 'Desk' });
    const many = Object.fromEntries(new Array(9).fill(0).map((_, i) => [`p${i}`, []]));
    assert.ok(validateConfig({ layout: { pages: many } }, ctx).errors.length > 0);
    assert.ok(validateConfig({ layout: { pages: { a: [] }, names: { a: 'x'.repeat(21) } } }, ctx).errors.length > 0);
  });
  it('keeps a chosen cell, and refuses half of one or one off the grid', () => {
    const v = validateConfig({ layout: { v: 2, pages: { home: [{ w: 'cpu', x: 6, y: 2 }] } } }, ctx);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.config.layout!.pages.home![0], { w: 'cpu', x: 6, y: 2 });
    for (const bad of [{ w: 'cpu', x: 1 }, { w: 'cpu', y: 1 }, { w: 'cpu', x: 8, y: 0 }, { w: 'cpu', x: 0, y: -1 }]) assert.ok(validateConfig({ layout: { v: 2, pages: { home: [bad] } } }, ctx).errors.length > 0, JSON.stringify(bad));
  });
  it('accepts the narrow size', () => {
    assert.deepEqual(validateConfig({ layout: { pages: { home: [{ w: 'cpu', size: 'n' }] } } }, ctx).errors, []);
    assert.deepEqual(validateConfig({ layout: { pages: { home: [{ w: 'cpu', size: 'f' }, { w: 'memory', size: 'x' }] } } }, ctx).errors, []);
  });
  it('accepts the finer grid: version 2, tiny, up to 8 by 6', () => {
    assert.deepEqual(validateConfig({ layout: { v: 2, pages: { home: [{ w: 'cpu', size: 't' }, { w: 'memory', cols: 8, rows: 6 }] } } }, ctx).errors, []);
    assert.equal(validateConfig({ layout: { v: 2, pages: {} } }, ctx).config.layout!.v, 2);
    assert.ok(validateConfig({ layout: { v: 3, pages: {} } }, ctx).errors.length > 0);
    assert.ok(validateConfig({ layout: { pages: { home: [{ w: 'cpu', cols: 9 }] } } }, ctx).errors.length > 0);
  });
  it('accepts free sizes and refuses silly ones', () => {
    assert.deepEqual(validateConfig({ layout: { pages: { home: [{ w: 'cpu', cols: 3, rows: 2 }] } } }, ctx).errors, []);
    for (const bad of [{ cols: 0 }, { cols: 9 }, { rows: 7 }, { cols: 1.5 }, { rows: '2' }]) assert.ok(validateConfig({ layout: { pages: { home: [{ w: 'cpu', ...bad }] } } }, ctx).errors.length > 0, JSON.stringify(bad));
  });
  it('refuses unknown pages, sizes, duplicate widgets, odd names and wild options', () => {
    const bad = (layout: unknown) => validateConfig({ layout }, ctx).errors.length > 0;
    assert.ok(bad({ pages: { 'Bad Name': [] } }));
    assert.ok(bad({ pages: { home: [{ w: 'clock', size: 'huge' }] } }));
    assert.ok(bad({ pages: { home: [{ w: 'Clock!' }] } }));
    assert.ok(bad({ pages: { home: [{ w: 'a' }], info: [{ w: 'a' }] } })); // placed twice
    assert.ok(bad({ pages: { home: [{ w: 'a', opts: { x: { y: 1 } } }] } }));
    assert.ok(bad({ pages: { home: [{ w: 'a', opts: { x: 'a'.repeat(41) } }] } }));
    assert.ok(bad({ pages: { home: new Array(101).fill(0).map((_, i) => ({ w: `w${i}` })) } }));
    assert.ok(bad({ pages: { home: [{ w: 'a', extra: 1 }] } }));
    assert.ok(bad('x'));
  });
  it('is described as a harmless change', () => {
    const v = validateConfig({ layout: { pages: { home: [{ w: 'clock' }, { w: 'weather' }] } } }, ctx);
    const ch = describeChanges({}, v.config);
    assert.ok(ch.some((c) => c.area === 'Layout' && !c.danger));
  });
});

interface Res { status: number; body: any }
function call(port: number, o: { method?: string; path: string; token?: string; body?: unknown }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const req = request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path, headers }, (res) => {
      let d = ''; res.on('data', (c) => (d += c));
      res.on('end', () => { let body: any = d; try { body = JSON.parse(d); } catch { /* text */ } resolve({ status: res.statusCode ?? 0, body }); });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe('/api/layout', () => {
  let agent: Agent; let port: number; let dir: string; let device: string; let webhook: string; let store: ConfigStore;
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pbsafe-layout-'));
    store = new ConfigStore(dir, 0);
    store.save({ controls: { media: true } });
    agent = createAgent({ dataDir: dir, maxAuthFailures: 1000, runner: async () => {}, shortcuts: [], settings: { store, sessions: new SettingsSessions({}), supervised: false, restart: () => {} } });
    port = await agent.listen();
    device = agent.credentials.create('device', 'phone').secret;
    webhook = agent.credentials.create('webhook', 'ci').secret;
  });
  after(() => agent.close());

  it('lets a phone save a layout, shows it in the state, and touches nothing else', async () => {
    const layout = { pages: { home: [{ w: 'clock', size: 'l' }, { w: 'weather' }] } };
    assert.equal((await call(port, { path: '/api/layout', token: webhook })).status, 403);
    const r = await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout } });
    assert.equal(r.status, 200);
    const saved = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
    assert.deepEqual(saved.controls, { media: true });
    assert.equal(saved.layout.pages.home[0].w, 'clock');
    assert.deepEqual((await call(port, { path: '/api/state', token: device })).body.layout, saved.layout);
    // the first save of an arranging session keeps the version before it
    assert.equal(readdirSync(join(dir, 'config-backups')).length, 1);
  });

  it('backs up once per arranging session, again on a reset, and never for an unchanged save', async () => {
    const n = () => readdirSync(join(dir, 'config-backups')).length;
    const before = n();
    const tiles = (k: number) => ({ pages: { home: Array.from({ length: k }, (_, i) => ({ w: ['clock', 'weather', 'cpu', 'memory', 'gpu', 'network'][i]! })) } });
    // more quick edits in the same session: no new backups, however many saves
    for (const k of [3, 4, 5, 6]) assert.equal((await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: tiles(k) } })).status, 200);
    assert.equal(n(), before, 'edits in one session are not each backed up');
    // saving the same layout again changes nothing
    await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: tiles(6) } });
    assert.equal(n(), before);
    // a reset straight after is always backed up, so those edits can be brought back from History
    await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: { pages: {} } } });
    assert.equal(n(), before + 1, 'a reset is backed up');
    const latest = store.backups()[0]!;
    assert.equal(store.readBackup(latest.name)!.config.layout!.pages.home!.length, 6, 'the backup holds the layout before the reset');
    // leave the layout the next tests expect
    await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: { pages: { home: [{ w: 'clock', size: 'l' }, { w: 'weather' }] } } } });
  });

  it('refuses bad layouts and keeps the old one', async () => {
    const r = await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: { pages: { home: [{ w: 'Bad Name' }] } } } });
    assert.equal(r.status, 400);
    const cur = await call(port, { path: '/api/layout', token: device });
    assert.equal(cur.body.layout.pages.home[0].w, 'clock');
  });

  it('cannot be used to change anything but the layout', async () => {
    const r = await call(port, { method: 'POST', path: '/api/layout', token: device, body: { layout: { pages: {} }, controls: { kill: { enabled: true } } } });
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).controls.kill, undefined);
  });
});
