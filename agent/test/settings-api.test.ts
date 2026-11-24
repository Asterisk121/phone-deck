import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { ConfigStore } from '../src/config.ts';
import { createAgent, type Agent } from '../src/server.ts';
import { SettingsSessions } from '../src/sessions.ts';
import { WifiPki } from '../src/wifi.ts';

describe('settings API', () => {
  let agent: Agent;
  let bare: Agent;
  let port: number;
  let barePort: number;
  let dir: string;
  let store: ConfigStore;
  let admin: string;
  let device: string;
  let webhook: string;
  let pki: WifiPki;
  let restarts = 0;
  let supervised = false;

  const call = (p: number, method: string, path: string, token: string | null, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${p}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  const json = async (r: Response) => (await r.json()) as any;

  /** The real flow: admin key -> one-time code -> session token. */
  async function signIn(): Promise<string> {
    const code = (await json(await call(port, 'POST', '/api/settings/session', admin, {}))).code as string;
    const r = await call(port, 'POST', '/api/settings/exchange', null, { code });
    assert.equal(r.status, 200);
    return (await json(r)).token as string;
  }

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pbset-'));
    store = new ConfigStore(dir, 0);
    pki = new WifiPki(join(dir, 'wifi'));
    pki.initCa();
    agent = createAgent({
      dataDir: dir, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000,
      settings: { store, sessions: new SettingsSessions(), supervised: false, restart: () => { restarts++; }, pki },
    });
    port = await agent.listen();
    // a second agent whose supervisor WILL restart it
    const dir2 = mkdtempSync(join(tmpdir(), 'pbset-sup-'));
    bare = createAgent({
      dataDir: dir2, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000,
      settings: { store: new ConfigStore(dir2, 0), sessions: new SettingsSessions(), supervised: true, restart: () => { restarts++; } },
    });
    barePort = await bare.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    device = (await json(await call(port, 'POST', '/api/pair', admin, { name: 'phone' }))).secret;
    webhook = (await json(await call(port, 'POST', '/api/webhooks', admin, { name: 'hook' }))).secret;
  });
  after(async () => { await agent.close(); await bare.close(); });

  it('does not exist unless the agent was given settings', async () => {
    const dir3 = mkdtempSync(join(tmpdir(), 'pbset-none-'));
    const none = createAgent({ dataDir: dir3, shortcuts: [], runner: async () => {} });
    const p = await none.listen();
    const key = readFileSync(join(dir3, 'admin.key'), 'utf8').trim();
    assert.equal((await call(p, 'GET', '/api/settings', key)).status, 404);
    await none.close();
  });

  it('is closed to everyone but an admin: no key, a phone key or a webhook key', async () => {
    for (const [method, path] of [['GET', '/api/settings'], ['POST', '/api/settings/save'], ['POST', '/api/settings/validate'], ['POST', '/api/settings/session'], ['GET', '/api/settings/backups']] as const) {
      assert.equal((await call(port, method, path, null, method === 'POST' ? {} : undefined)).status, 401, `${method} ${path} (no key)`);
      assert.equal((await call(port, method, path, device, method === 'POST' ? {} : undefined)).status, 403, `${method} ${path} (phone)`);
      assert.equal((await call(port, method, path, webhook, method === 'POST' ? {} : undefined)).status, 403, `${method} ${path} (webhook)`);
    }
  });

  it('signs in with a one-time code that works once, and bad codes count against the lockout', async () => {
    const code = (await json(await call(port, 'POST', '/api/settings/session', admin, {}))).code as string;
    const first = await call(port, 'POST', '/api/settings/exchange', null, { code });
    assert.equal(first.status, 200);
    const token = (await json(first)).token as string;
    assert.equal((await call(port, 'POST', '/api/settings/exchange', null, { code })).status, 401); // replay
    assert.equal((await call(port, 'POST', '/api/settings/exchange', null, { code: 'guess' })).status, 401);
    assert.equal((await call(port, 'POST', '/api/settings/exchange', null, {})).status, 401);
    assert.equal((await call(port, 'GET', '/api/settings', token)).status, 200);
    assert.ok(AuditLog.tail(agent.auditPath, 50).some((e) => e.action === 'settings.exchange.fail'));
    // the code is in a URL fragment, so it never appears in an audit line
    assert.ok(!JSON.stringify(AuditLog.tail(agent.auditPath, 100)).includes(code));

    const strict = createAgent({ dataDir: mkdtempSync(join(tmpdir(), 'pbset-lock-')), shortcuts: [], runner: async () => {}, settings: { store: new ConfigStore(dir, 0), sessions: new SettingsSessions(), supervised: false, restart: () => {} } });
    const sp = await strict.listen();
    for (let i = 0; i < 8; i++) await call(sp, 'POST', '/api/settings/exchange', null, { code: `bad${i}` });
    assert.equal((await call(sp, 'POST', '/api/settings/exchange', null, { code: 'again' })).status, 429);
    await strict.close();
  });

  it('a settings session is admin on this PC, but refuses cross-site requests', async () => {
    const token = await signIn();
    assert.equal((await call(port, 'GET', '/api/credentials', token)).status, 200);
    assert.equal((await call(port, 'GET', '/api/settings', token, undefined, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await call(port, 'POST', '/api/settings/save', token, { config: {} }, { Origin: 'https://evil.example' })).status, 403);
  });

  it('reports problems without writing anything, and refuses to save an invalid configuration', async () => {
    const token = await signIn();
    const bad = { shortcuts: [{ id: 'BAD', label: 'x', file: 'a.exe' }], stats: { ping: [{ name: 'x', host: '-n 5' }] } };
    const v = await json(await call(port, 'POST', '/api/settings/validate', token, { config: bad }));
    assert.ok(v.errors.length >= 2);
    const save = await call(port, 'POST', '/api/settings/save', token, { config: bad, confirmDangerous: true });
    assert.equal(save.status, 400);
    assert.deepEqual(store.load().config, {}); // nothing was written
  });

  it('saves ordinary changes directly, backs up what it replaced, and audits without secrets', async () => {
    const token = await signIn();
    const r1 = await call(port, 'POST', '/api/settings/save', token, { config: { feeds: { news: { count: 4 } } } });
    assert.equal(r1.status, 200);
    assert.equal(store.load().config.feeds!.news!.count, 4);
    const r2 = await json(await call(port, 'POST', '/api/settings/save', token, { config: { feeds: { news: { count: 5 }, calendar: { url: 'https://calendar.example.com/TOP-SECRET-TOKEN/basic.ics' } } } }));
    assert.equal(r2.ok, true);
    assert.ok(r2.backup);
    assert.equal((await json(await call(port, 'GET', '/api/settings', token))).backups.length >= 1, true);
    const audit = JSON.stringify(AuditLog.tail(agent.auditPath, 100));
    assert.ok(audit.includes('config.changed'));
    assert.ok(!audit.includes('TOP-SECRET-TOKEN'));
    const same = await json(await call(port, 'POST', '/api/settings/save', token, { config: store.load().config }));
    assert.equal(same.unchanged, true);
  });

  it('needs an explicit confirmation for dangerous changes and shows exactly what they are', async () => {
    const token = await signIn();
    const cfg = { feeds: { news: { count: 5 } }, shortcuts: [{ id: 'run-it', label: 'Run it', file: 'powershell.exe', args: ['-c', 'hello'], danger: 'safe' }], controls: { kill: { enabled: true } } };
    const first = await call(port, 'POST', '/api/settings/save', token, { config: cfg });
    assert.equal(first.status, 409);
    const body = await json(first);
    assert.equal(body.needsConfirm, true);
    assert.ok(body.changes.some((c: any) => c.danger && c.text.includes('powershell.exe -c hello')));
    assert.ok(body.changes.some((c: any) => c.danger && c.area === 'Controls'));
    assert.equal(store.load().config.shortcuts, undefined); // not written yet
    const second = await call(port, 'POST', '/api/settings/save', token, { config: cfg, confirmDangerous: true });
    assert.equal(second.status, 200);
    assert.equal(store.load().config.shortcuts![0]!.id, 'run-it');
  });

  it('refuses a rule that points at a shortcut that does not exist', async () => {
    const token = await signIn();
    const r = await call(port, 'POST', '/api/settings/save', token, { config: { rules: [{ when: { key: 'a', equals: 'b' }, run: 'ghost' }] }, confirmDangerous: true });
    assert.equal(r.status, 400);
  });

  it('restarts only when a supervisor will bring the agent back', async () => {
    restarts = 0;
    const token = await signIn();
    const a = await json(await call(port, 'POST', '/api/settings/save', token, { config: { feeds: { news: { count: 3 } } }, restart: true }));
    assert.equal(a.restarting, false);
    assert.equal(a.supervised, false);
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(restarts, 0);

    const code = (await json(await call(barePort, 'POST', '/api/settings/session', readFileSync(join((bare as any).auditPath, '..', 'admin.key'), 'utf8').trim(), {}))).code;
    const tok = (await json(await call(barePort, 'POST', '/api/settings/exchange', null, { code }))).token;
    const b = await json(await call(barePort, 'POST', '/api/settings/save', tok, { config: { feeds: { news: { count: 2 } } }, restart: true }));
    assert.equal(b.restarting, true);
    assert.equal(restarts, 0); // the response goes out first
    await new Promise((r) => setTimeout(r, 700));
    assert.equal(restarts, 1);
  });

  it('restores a backup (with the same review rules) and rejects anything that is not a backup', async () => {
    const token = await signIn();
    await call(port, 'POST', '/api/settings/save', token, { config: { feeds: { news: { count: 1 } } } });
    await call(port, 'POST', '/api/settings/save', token, { config: { feeds: { news: { count: 2 } } } });
    const newest = (await json(await call(port, 'GET', '/api/settings', token))).backups[0].name as string;
    const preview = await json(await call(port, 'POST', '/api/settings/restore', token, { name: newest, dryRun: true }));
    assert.equal(preview.dryRun, true); // a restore can be reviewed first...
    assert.equal(store.load().config.feeds!.news!.count, 2); // ...and a preview writes nothing
    const r = await call(port, 'POST', '/api/settings/restore', token, { name: newest });
    assert.equal(r.status, 200);
    assert.equal(store.load().config.feeds!.news!.count, 1);
    for (const name of ['../admin.key', '..\\admin.key', 'config.json', 'nope']) {
      assert.equal((await call(port, 'POST', '/api/settings/restore', token, { name })).status, 404, name);
    }
  });

  it('gives the signed-in page the phone addresses, and nobody else', async () => {
    assert.equal((await call(port, 'GET', '/api/settings/addresses', null)).status, 401);
    assert.equal((await call(port, 'GET', '/api/settings/addresses', device)).status, 403);
    const a = await json(await call(port, 'GET', '/api/settings/addresses', await signIn()));
    assert.equal(a.usb.url, `http://127.0.0.1:${port}/`);
    assert.equal(a.wifi.on, false); // this test agent has no Wi-Fi listener
    assert.deepEqual(a.wifi.addresses, []);
    assert.equal(typeof a.wifi.enrolled, 'number');
  });

  it('lists and revokes enrolled Wi-Fi phones without exposing certificate details', async () => {
    const token = await signIn();
    const issued = pki.issueClient('test phone');
    const list = await json(await call(port, 'GET', '/api/settings/wifi/devices', token));
    assert.equal(list.available, true);
    const dev = list.devices.find((d: any) => d.id === issued.device.id);
    assert.ok(dev);
    assert.deepEqual(Object.keys(dev).sort(), ['createdAt', 'id', 'name', 'notAfter']);
    assert.equal((await call(port, 'DELETE', `/api/settings/wifi/devices/${issued.device.id}`, token)).status, 200);
    assert.equal(pki.findByFingerprint(issued.device.fingerprint256), null);
    assert.equal((await call(port, 'DELETE', '/api/settings/wifi/devices/nope', token)).status, 404);
  });
});
