import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { createAgent, type Agent } from '../src/server.ts';

interface Res { status: number; body: any; headers: Record<string, any> }

function call(port: number, o: { method?: string; path: string; token?: string; headers?: Record<string, string>; body?: unknown; raw?: string }): Promise<Res> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}`, ...(o.headers ?? {}) };
    if (o.token) headers.Authorization = `Bearer ${o.token}`;
    const payload = o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
    if (payload !== undefined && !('Content-Type' in headers)) headers['Content-Type'] = 'application/json';
    const req = request({ host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path, headers }, (res) => {
      let data = '';
      res.on('data', (d) => (data += d));
      res.on('end', () => {
        let body: any = data;
        try { body = JSON.parse(data); } catch { /* keep text */ }
        resolve({ status: res.statusCode ?? 0, body, headers: res.headers });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

describe('phonebox-safe agent', () => {
  let agent: Agent;
  let port: number;
  let dir: string;
  let admin: string;
  const ran: string[] = [];

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pbsafe-'));
    agent = createAgent({
      dataDir: dir,
      allowedOrigins: ['http://localhost:5173'],
      maxAuthFailures: 1000, // lockout has its own test below
      runner: async (file, args) => { ran.push([file, ...args].join(' ')); },
      shortcuts: [
        { id: 'calc', label: 'Calculator', file: 'calc.exe', danger: 'safe', webhookSafe: true },
        { id: 'notes', label: 'Notes', file: 'notepad.exe', args: ['--fixed'], danger: 'safe' },
        { id: 'lock', label: 'Lock', file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'], danger: 'confirm' },
      ],
      rules: [
        { when: { key: 'build', equals: 'done' }, run: 'calc', cooldownMs: 0 },
        { when: { key: 'build', equals: 'failed' }, run: 'notes', cooldownMs: 0 }, // not webhookSafe
      ],
    });
    port = await agent.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
  });
  after(() => agent.close());

  it('refuses unauthenticated requests on every route, even over loopback', async () => {
    for (const [m, p] of [['GET', '/api/state'], ['GET', '/api/shortcuts'], ['POST', '/api/run'], ['POST', '/api/push'], ['POST', '/api/pair'], ['GET', '/api/audit'], ['GET', '/api/config']] as const) {
      const r = await call(port, { method: m, path: p, body: m === 'POST' ? {} : undefined });
      assert.equal(r.status, 401, `${m} ${p}`);
    }
    assert.deepEqual(ran, []);
  });

  it('ignores credentials in the query string', async () => {
    const r = await call(port, { path: `/api/state?token=${admin}` });
    assert.equal(r.status, 401);
  });

  it('rejects a foreign Host header (DNS rebinding)', async () => {
    const r = await call(port, { path: '/api/state', token: admin, headers: { Host: 'evil.example.com' } });
    assert.equal(r.status, 403);
    const r2 = await call(port, { path: '/api/state', token: admin, headers: { Host: '127.0.0.1:9' } });
    assert.equal(r2.status, 403);
  });

  it('rejects cross-site browser requests and unknown origins', async () => {
    const a = await call(port, { path: '/api/state', token: admin, headers: { Origin: 'https://evil.example' } });
    assert.equal(a.status, 403);
    const b = await call(port, { path: '/api/state', token: admin, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(b.status, 403);
  });

  it('allows only the configured dev origin and answers its preflight', async () => {
    const pre = await call(port, { method: 'OPTIONS', path: '/api/run', headers: { Origin: 'http://localhost:5173' } });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'http://localhost:5173');
    const bad = await call(port, { method: 'OPTIONS', path: '/api/run', headers: { Origin: 'https://evil.example' } });
    assert.equal(bad.status, 403);
  });

  it('serves state to the admin and a paired device; device cannot administer', async () => {
    const paired = await call(port, { method: 'POST', path: '/api/pair', token: admin, body: { name: 'old pixel' } });
    assert.equal(paired.status, 201);
    const dev = paired.body.secret as string;
    assert.equal((await call(port, { path: '/api/state', token: dev })).status, 200);
    assert.equal((await call(port, { path: '/api/audit', token: dev })).status, 403);
    assert.equal((await call(port, { method: 'POST', path: '/api/pair', token: dev, body: {} })).status, 403);
    // only a hash is stored on disk
    assert.ok(!readFileSync(join(dir, 'credentials.json'), 'utf8').includes(dev));
  });

  it('revoked device keys stop working immediately', async () => {
    const p = await call(port, { method: 'POST', path: '/api/pair', token: admin, body: { name: 'temp' } });
    assert.equal((await call(port, { path: '/api/state', token: p.body.secret })).status, 200);
    assert.equal((await call(port, { method: 'DELETE', path: `/api/credentials/${p.body.id}`, token: admin })).status, 200);
    assert.equal((await call(port, { path: '/api/state', token: p.body.secret })).status, 401);
  });

  it('webhook keys can push values but cannot read state or run shortcuts', async () => {
    const w = await call(port, { method: 'POST', path: '/api/webhooks', token: admin, body: { name: 'ci' } });
    const key = w.body.secret as string;
    assert.equal((await call(port, { method: 'POST', path: '/api/push', token: key, body: { key: 'ci', value: 'ok' } })).status, 200);
    assert.equal((await call(port, { path: '/api/state', token: key })).status, 403);
    assert.equal((await call(port, { method: 'POST', path: '/api/run', token: key, body: { id: 'calc' } })).status, 403);
  });

  it('webhook-driven rules only fire webhookSafe shortcuts', async () => {
    const w = await call(port, { method: 'POST', path: '/api/webhooks', token: admin, body: { name: 'rules' } });
    const key = w.body.secret as string;
    ran.length = 0;
    const ok = await call(port, { method: 'POST', path: '/api/push', token: key, body: { key: 'build', value: 'done' } });
    assert.deepEqual(ok.body.fired, ['calc']);
    const blocked = await call(port, { method: 'POST', path: '/api/push', token: key, body: { key: 'build', value: 'failed' } });
    assert.deepEqual(blocked.body.fired, []);
    assert.deepEqual(ran, ['calc.exe']);
    const log = await call(port, { path: '/api/audit', token: admin });
    assert.ok(log.body.entries.some((e: any) => e.action === 'rule.blocked'));
  });

  it('dangerous shortcuts need a single-use confirmation', async () => {
    ran.length = 0;
    const first = await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'lock' } });
    assert.equal(first.status, 202);
    assert.deepEqual(ran, []);
    const token = first.body.confirm as string;
    assert.equal((await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'lock', confirm: token } })).status, 200);
    assert.deepEqual(ran, ['rundll32.exe user32.dll,LockWorkStation']);
    // replay and wrong-shortcut confirmations fail
    assert.equal((await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'lock', confirm: token } })).status, 403);
    const again = await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'lock' } });
    assert.equal((await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'notes', confirm: again.body.confirm } })).status, 200); // safe shortcut ignores confirm
    assert.equal(ran.length, 2);
  });

  it('clients cannot inject arguments or commands', async () => {
    ran.length = 0;
    const r = await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'notes', args: ['--evil'], cmd: 'powershell -c calc' } });
    assert.equal(r.status, 200);
    assert.deepEqual(ran, ['notepad.exe --fixed']);
    assert.equal((await call(port, { method: 'POST', path: '/api/run', token: admin, body: { id: 'calc.exe & whoami' } })).status, 404);
  });

  it('exposes no endpoint that edits shortcuts, rules or config', async () => {
    for (const p of ['/api/config', '/api/shortcuts/add', '/api/rules']) {
      for (const m of ['POST', 'PUT']) {
        assert.equal((await call(port, { method: m, path: p, token: admin, body: {} })).status, 404, `${m} ${p}`);
      }
    }
  });

  it('rejects non-JSON content types and oversized bodies', async () => {
    const t = await call(port, { method: 'POST', path: '/api/push', token: admin, headers: { 'Content-Type': 'text/plain' }, raw: 'key=a&value=b' });
    assert.equal(t.status, 415);
    const big = await call(port, { method: 'POST', path: '/api/push', token: admin, raw: JSON.stringify({ key: 'a', value: 'x'.repeat(40_000) }) });
    assert.equal(big.status, 413);
  });

  it('audit log is hash-chained and detects tampering', async () => {
    assert.equal(AuditLog.verify(agent.auditPath).ok, true);
    const lines = readFileSync(agent.auditPath, 'utf8').split('\n').filter(Boolean);
    const tampered = lines.map((l, i) => (i === 1 ? l.replace('"action":', '"action":"x') : l));
    const copy = join(dir, 'audit-tampered.jsonl');
    writeFileSync(copy, tampered.join('\n') + '\n');
    const v = AuditLog.verify(copy);
    assert.equal(v.ok, false);
  });

  it('binds to loopback only', () => {
    const a = agent.server.address();
    assert.ok(a && typeof a === 'object' && a.address === '127.0.0.1');
  });
});

describe('static panel serving', () => {
  let agent: Agent;
  let port: number;
  let root: string;
  let adminKey: string;

  before(async () => {
    root = mkdtempSync(join(tmpdir(), 'pbsafe-static-'));
    mkdirSync(join(root, 'panel', 'assets'), { recursive: true });
    mkdirSync(join(root, 'data'), { recursive: true });
    writeFileSync(join(root, 'panel', 'index.html'), '<!doctype html><title>panel</title>');
    writeFileSync(join(root, 'panel', 'assets', 'app.js'), 'console.log(1)');
    writeFileSync(join(root, 'panel', 'assets', 'face.woff2'), 'wOF2');
    writeFileSync(join(root, 'panel', 'notes.txt'), 'not allowlisted');
    writeFileSync(join(root, 'panel', '.hidden.js'), 'hidden');
    writeFileSync(join(root, 'outside.js'), 'OUTSIDE-SECRET');
    writeFileSync(join(root, 'data', 'leak.js'), 'DATA-SECRET');
    agent = createAgent({
      dataDir: join(root, 'data'),
      panelDir: join(root, 'panel'),
      shortcuts: [],
      runner: async () => {},
      maxAuthFailures: 1000,
    });
    port = await agent.listen();
    adminKey = readFileSync(join(root, 'data', 'admin.key'), 'utf8').trim();
  });
  after(() => agent.close());

  it('serves the panel with a strict CSP and no secrets', async () => {
    const r = await call(port, { path: '/' });
    assert.equal(r.status, 200);
    assert.match(String(r.headers['content-type']), /text\/html/);
    assert.match(String(r.headers['content-security-policy']), /default-src 'none'/);
    assert.equal(r.headers['x-frame-options'], 'SAMEORIGIN');
    const a = await call(port, { path: '/assets/app.js' });
    assert.equal(a.status, 200);
    assert.match(String(a.headers['cache-control']), /immutable/);
  });

  it('serves self-hosted font files, and the CSP lets the page load fonts only from itself', async () => {
    const f = await call(port, { path: '/assets/face.woff2' });
    assert.equal(f.status, 200);
    assert.equal(f.headers['content-type'], 'font/woff2');
    assert.equal(f.headers['x-content-type-options'], 'nosniff');
    const csp = String((await call(port, { path: '/' })).headers['content-security-policy']);
    assert.match(csp, /font-src 'self'/);
    assert.doesNotMatch(csp, /font-src[^;]*(https?:|\*)/);
  });

  it('keeps every /api route authenticated while the panel is public', async () => {
    assert.equal((await call(port, { path: '/api/state' })).status, 401);
    assert.equal((await call(port, { path: '/api/audit' })).status, 401);
    assert.equal((await call(port, { method: 'POST', path: '/', body: {} })).status, 401);
    assert.equal((await call(port, { path: '/api/state', token: adminKey })).status, 200);
  });

  it('refuses path traversal and never reads outside the panel folder', async () => {
    for (const p of ['/..%2foutside.js', '/%2e%2e/outside.js', '/../outside.js', '/..%2fdata%2fleak.js', '/..%2fdata%2fadmin.key', '/assets/..%2f..%2foutside.js', '/%5c..%5coutside.js']) {
      const r = await call(port, { path: p });
      assert.ok([400, 404].includes(r.status), `${p} -> ${r.status}`);
      assert.ok(!JSON.stringify(r.body).includes('SECRET'), p);
      assert.ok(!JSON.stringify(r.body).includes(adminKey), p);
    }
  });

  it('serves only allowlisted file types and no dotfiles', async () => {
    assert.equal((await call(port, { path: '/notes.txt' })).status, 404);
    assert.equal((await call(port, { path: '/.hidden.js' })).status, 404);
    assert.equal((await call(port, { path: '/assets/' })).status, 404);
  });

  it('applies the Host guard to panel files too', async () => {
    const r = await call(port, { path: '/', headers: { Host: 'evil.example.com' } });
    assert.equal(r.status, 403);
  });

  it('opens from another app (cross-site navigation) but the API still refuses cross-site', async () => {
    // e.g. `adb shell am start -d http://127.0.0.1:8765/` or a link from a chat app
    const nav = await call(port, { path: '/', headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' } });
    assert.equal(nav.status, 200);
    const api = await call(port, { path: '/api/state', token: adminKey, headers: { 'Sec-Fetch-Site': 'cross-site' } });
    assert.equal(api.status, 403);
    const post = await call(port, { method: 'POST', path: '/api/push', token: adminKey, headers: { 'Sec-Fetch-Site': 'cross-site' }, body: { key: 'a', value: 'b' } });
    assert.equal(post.status, 403);
  });
});

describe('failure lockout', () => {
  it('locks out after repeated bad credentials, even for a valid key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbsafe-lock-'));
    const agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {} });
    const port = await agent.listen();
    const admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    try {
      for (let i = 0; i < 8; i++) await call(port, { path: '/api/state', token: `${i}`.repeat(30) });
      assert.equal((await call(port, { path: '/api/state', token: admin })).status, 429);
    } finally {
      await agent.close();
    }
  });
  it('does not lock out for one old key sent again and again, or for requests with no key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbsafe-stale-'));
    const agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {} });
    const port = await agent.listen();
    const admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    try {
      for (let i = 0; i < 20; i++) {
        assert.equal((await call(port, { path: '/api/state', token: 'x'.repeat(30) })).status, 401);
        assert.equal((await call(port, { path: '/api/state' })).status, 401);
      }
      assert.equal((await call(port, { path: '/api/state', token: admin })).status, 200);
    } finally {
      await agent.close();
    }
  });
});

describe('restart while the old agent still holds the port', () => {
  it('waits for the port to be free instead of crashing', async () => {
    const { createServer } = await import('node:net');
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const port = (blocker.address() as { port: number }).port;
    const dir = mkdtempSync(join(tmpdir(), 'pb-port-'));
    const agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {}, port, listenRetries: 20, listenRetryMs: 50 });
    const started = agent.listen();
    setTimeout(() => blocker.close(), 200);
    assert.equal(await started, port);
    await agent.close();
  });

  it('still fails when the port never frees up', async () => {
    const { createServer } = await import('node:net');
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, '127.0.0.1', () => r()));
    const port = (blocker.address() as { port: number }).port;
    const agent = createAgent({ dataDir: mkdtempSync(join(tmpdir(), 'pb-port-')), shortcuts: [], runner: async () => {}, port, listenRetries: 3, listenRetryMs: 20 });
    await assert.rejects(agent.listen(), /EADDRINUSE/);
    blocker.close();
  });
});
