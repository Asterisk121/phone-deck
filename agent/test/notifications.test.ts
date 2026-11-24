import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Notifications } from '../src/notifications.ts';
import { HISTORY_POINTS, HISTORY_STEP_MS, SystemSampler } from '../src/sampler.ts';
import { createAgent, type Agent } from '../src/server.ts';

interface Res { status: number; body: any }
function call(port: number, o: { method?: string; path: string; token?: string; body?: unknown }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    if (payload !== undefined) headers['Content-Type'] = 'application/json';
    const req = request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path, headers }, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => { let body: any = data; try { body = JSON.parse(data); } catch { /* text */ } resolve({ status: res.statusCode ?? 0, body }); });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe('Notifications store', () => {
  it('keeps plain, capped text and the newest first', () => {
    let t = 1_000;
    const n = new Notifications(() => t, 3);
    for (const title of ['a', 'b', 'c', 'd']) { t += 10; assert.ok(n.add({ title, body: 'x\u0000y\n' + 'z'.repeat(500) }).ok); }
    const l = n.list();
    assert.deepEqual(l.map((x) => x.title), ['d', 'c', 'b']); // only the newest three are kept
    assert.ok(l[0]!.body.length <= 200);
    assert.ok(!/[\u0000-\u001f]/.test(l[0]!.body));
  });

  it('refuses a message with no title or an unknown level', () => {
    const n = new Notifications();
    assert.equal(n.add({ title: '   ' }).ok, false);
    assert.equal(n.add({ title: 'x', level: 'urgent' }).ok, false);
    assert.equal(n.add({ title: 5 }).ok, false);
    assert.ok(n.add({ title: 'ok', level: 'crit' }).ok);
  });

  it('rate-limits to thirty a minute, and forgets messages after a day', () => {
    let t = 0;
    const n = new Notifications(() => t);
    for (let i = 0; i < 30; i++) assert.ok(n.add({ title: `m${i}` }).ok);
    const r = n.add({ title: 'too many' });
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.reason, 'rate-limited');
    t = 60_001;
    assert.ok(n.add({ title: 'later' }).ok);
    t = 25 * 3_600_000;
    assert.deepEqual(n.list(), []);
  });

  it('dismisses one or clears all', () => {
    const n = new Notifications();
    const a = n.add({ title: 'a' });
    n.add({ title: 'b' });
    assert.equal(n.dismiss('nope'), false);
    assert.equal(n.dismiss(a.ok ? a.notice.id : ''), true);
    assert.equal(n.list().length, 1);
    assert.equal(n.clear(), 1);
  });
});

describe('notifications API', () => {
  let agent: Agent; let port: number; let admin: string; let webhook: string; let device: string;
  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbsafe-notify-'));
    agent = createAgent({ dataDir: dir, maxAuthFailures: 1000, runner: async () => {}, shortcuts: [] });
    port = await agent.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    webhook = agent.credentials.create('webhook', 'ci').secret;
    device = agent.credentials.create('device', 'phone').secret;
  });
  after(() => agent.close());

  it('a webhook key can post; the phone can read and dismiss but not post', async () => {
    const posted = await call(port, { method: 'POST', path: '/api/notify', token: webhook, body: { title: 'Build finished', body: 'main is green', level: 'info' } });
    assert.equal(posted.status, 201);
    assert.equal((await call(port, { method: 'POST', path: '/api/notify', token: device, body: { title: 'x' } })).status, 403);
    const state = await call(port, { path: '/api/state', token: device });
    assert.equal(state.status, 200);
    assert.equal(state.body.notifications[0].title, 'Build finished');
    assert.equal((await call(port, { method: 'POST', path: '/api/notify/dismiss', token: device, body: { id: posted.body.id } })).status, 200);
    assert.deepEqual((await call(port, { path: '/api/state', token: device })).body.notifications, []);
  });

  it('refuses unauthenticated use and a bad message', async () => {
    assert.equal((await call(port, { method: 'POST', path: '/api/notify', body: { title: 'x' } })).status, 401);
    assert.equal((await call(port, { method: 'POST', path: '/api/notify', token: admin, body: { body: 'no title' } })).status, 400);
    assert.equal((await call(port, { method: 'POST', path: '/api/notify/dismiss', token: device, body: { id: 'missing' } })).status, 404);
  });
});

describe('history for the trend charts', () => {
  it('records one point every five seconds, capped, and returns copies', async () => {
    let t = 1_000_000;
    let cpu = 10;
    const s = new SystemSampler({
      platform: 'linux', now: () => t, features: { disks: false, network: false, processes: false },
      metrics: () => ({ cpuPercent: cpu++, memUsedPercent: 50, uptimeSec: 1 }),
      readText: async () => '', log: () => {},
    });
    await s.sampleFast(); // first point
    t += 2_000; await s.sampleFast(); // too soon: no new point
    assert.equal(s.latest().history.cpu.length, 1);
    for (let i = 0; i < HISTORY_POINTS + 10; i++) { t += HISTORY_STEP_MS; await s.sampleFast(); }
    const h = s.latest().history;
    assert.equal(h.cpu.length, HISTORY_POINTS);
    assert.equal(h.stepSec, 5);
    assert.equal(h.mem[0], 50);
    h.cpu.push(999); // a caller cannot change the stored series
    assert.equal(s.latest().history.cpu.length, HISTORY_POINTS);
  });
});
