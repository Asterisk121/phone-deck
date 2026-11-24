import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as httpsServer, request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { after, before, describe, it } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { createAgent, type Agent } from '../src/server.ts';
import { PERMITTED_CIDRS, WifiPki } from '../src/wifi.ts';
import { createCertificate, ipInCidr, newKeyPair, toPem } from '../src/x509.ts';

const tmp = (p: string) => mkdtempSync(join(tmpdir(), p));

interface LanOpts { path: string; method?: string; pfx?: Buffer; password?: string; ca?: string; host?: string; headers?: Record<string, string>; body?: unknown }
function lan(port: number, o: LanOpts): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    const req = httpsRequest({
      host: '127.0.0.1', port, method: o.method ?? 'GET', path: o.path,
      // TLS checks "localhost" (in the certificate) so that a spoofed Host HEADER reaches the server
      servername: 'localhost',
      ca: o.ca, pfx: o.pfx, passphrase: o.password,
      headers: { Host: o.host ?? `127.0.0.1:${port}`, ...(payload ? { 'Content-Type': 'application/json' } : {}), ...(o.headers ?? {}) },
    }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let body: any = d;
        try { body = JSON.parse(d); } catch { /* text */ }
        resolve({ status: res.statusCode ?? 0, body });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('certificates', () => {
  it('builds a name-constrained CA and certificates that chain correctly', () => {
    const pki = new WifiPki(join(tmp('pbw-'), 'wifi'));
    assert.equal(pki.initCa(), true);
    assert.equal(pki.initCa(), false); // never replaced silently
    const ca = new X509Certificate(pki.caPem());
    assert.equal(ca.ca, true);
    assert.equal(ca.verify(ca.publicKey), true);

    const { x509: server } = pki.ensureServerCert({ ips: ['192.168.1.20', '127.0.0.1'], dns: ['localhost', 'pc.local'] });
    assert.equal(server.checkIssued(ca), true);
    assert.equal(server.verify(ca.publicKey), true);
    assert.equal(server.ca, false);
    assert.ok(server.subjectAltName!.includes('IP Address:192.168.1.20'));
    assert.ok(server.subjectAltName!.includes('DNS:pc.local'));
    assert.deepEqual(server.keyUsage, ['1.3.6.1.5.5.7.3.1']); // serverAuth

    const { p12, password, device } = pki.issueClient('my phone');
    assert.ok(p12.length > 500);
    assert.match(password, /^[A-Za-z2-9]{14}$/);
    assert.equal(pki.findByFingerprint(device.fingerprint256)?.id, device.id);
  });

  it('the CA can only vouch for private address ranges (OpenSSL enforces the name constraint)', async () => {
    const pki = new WifiPki(join(tmp('pbw-'), 'wifi'));
    pki.initCa();
    // A certificate for a PUBLIC address, signed by our CA, must be rejected by a client that trusts the CA.
    const ca = new X509Certificate(pki.caPem());
    const kp = newKeyPair();
    const caKey = (await import('node:crypto')).createPrivateKey(readFileSync(join(pki.dir, 'ca.key')));
    const caCn = JSON.parse(readFileSync(join(pki.dir, 'ca.json'), 'utf8')).commonName as string;
    const bad = createCertificate({
      role: 'server', commonName: 'evil', publicKey: kp.publicKey, ips: ['8.8.8.8'], dns: ['localhost'],
      issuer: { commonName: caCn, publicKey: ca.publicKey }, issuerKey: caKey,
      notBefore: new Date(Date.now() - 60_000), notAfter: new Date(Date.now() + 86_400_000),
    });
    const srv = httpsServer({ key: kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string, cert: toPem(bad, 'CERTIFICATE') }, (_q, r) => r.end('hi'));
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const port = (srv.address() as any).port as number;
    try {
      await assert.rejects(
        new Promise((res, rej) => {
          const q = httpsRequest({ host: '127.0.0.1', port, ca: pki.caPem(), checkServerIdentity: () => undefined }, res);
          q.on('error', rej);
          q.end();
        }),
        /permitted subtree|verify|constraint/i,
      );
    } finally {
      srv.close();
    }
  });

  it('keeps the server certificate while it still covers the addresses, and renews it when needed', () => {
    let now = new Date('2026-01-01T00:00:00Z');
    const pki = new WifiPki(join(tmp('pbw-'), 'wifi'), () => now);
    pki.initCa();
    const hosts = { ips: ['127.0.0.1', '192.168.1.5'], dns: ['localhost'] };
    const first = pki.ensureServerCert(hosts);
    assert.equal(first.renewed, true);
    const same = pki.ensureServerCert(hosts);
    assert.equal(same.renewed, false);
    assert.equal(same.cert, first.cert);
    const moved = pki.ensureServerCert({ ips: ['127.0.0.1', '192.168.1.99'], dns: ['localhost'] }); // DHCP gave a new address
    assert.equal(moved.renewed, true);
    assert.ok(moved.x509.subjectAltName!.includes('192.168.1.99'));
    assert.equal(moved.x509.verify(new X509Certificate(pki.caPem()).publicKey), true); // same CA, so the phone needs nothing new
    now = new Date('2026-12-10T00:00:00Z'); // < 30 days left
    assert.equal(pki.ensureServerCert({ ips: ['127.0.0.1', '192.168.1.99'], dns: ['localhost'] }).renewed, true);
  });

  it('ipInCidr and the permitted list cover only private ranges', () => {
    const inside = ['192.168.1.20', '10.1.2.3', '172.20.0.5', '100.100.1.1', '127.0.0.1'];
    const outside = ['8.8.8.8', '172.32.0.1', '100.128.0.1', '11.0.0.1', '192.169.0.1'];
    for (const ip of inside) assert.ok(PERMITTED_CIDRS.some((c) => ipInCidr(ip, c)), ip);
    for (const ip of outside) assert.ok(!PERMITTED_CIDRS.some((c) => ipInCidr(ip, c)), ip);
  });

  it('the .p12 loads in OpenSSL only with its password', () => {
    const pki = new WifiPki(join(tmp('pbw-'), 'wifi'));
    pki.initCa();
    const { p12, password } = pki.issueClient('phone');
    assert.doesNotThrow(() => createSecureContext({ pfx: p12, passphrase: password }));
    assert.throws(() => createSecureContext({ pfx: p12, passphrase: 'not-the-password' }), /mac verify|password/i);
    const tampered = Buffer.from(p12);
    tampered[tampered.length - 30]! ^= 0xff; // damage the file
    assert.throws(() => createSecureContext({ pfx: tampered, passphrase: password }));
  });
});

describe('Wi-Fi listener (mutual TLS)', () => {
  let agent: Agent;
  let port: number;
  let dir: string;
  let pki: WifiPki;
  let ca: string;
  let admin: string;
  let phone: { p12: Buffer; password: string; id: string };
  const ran: string[] = [];

  before(async () => {
    dir = tmp('pbw-lan-');
    mkdirSync(join(dir, 'panel'));
    writeFileSync(join(dir, 'panel', 'index.html'), '<!doctype html><title>panel</title>');
    pki = new WifiPki(join(dir, 'wifi'));
    pki.initCa();
    ca = pki.caPem();
    agent = createAgent({
      dataDir: dir,
      panelDir: join(dir, 'panel'),
      shortcuts: [{ id: 'calc', label: 'Calculator', file: 'calc.exe', danger: 'safe' }],
      runner: async (f) => { ran.push(f); },
      wifi: { pki, hosts: { ips: ['127.0.0.1'], dns: ['localhost'] }, port: 0, bind: '127.0.0.1' },
      maxAuthFailures: 1000,
    });
    await agent.listen();
    port = await agent.listenWifi();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    const issued = pki.issueClient('my phone');
    phone = { p12: issued.p12, password: issued.password, id: issued.device.id };
  });
  after(() => agent.close());

  it('lets an enrolled phone in with no key to paste: state, shortcuts and the panel', async () => {
    const me = { ca, pfx: phone.p12, password: phone.password };
    const state = await lan(port, { ...me, path: '/api/state' });
    assert.equal(state.status, 200);
    assert.ok(state.body.metrics);
    assert.equal((await lan(port, { ...me, path: '/api/shortcuts' })).body.shortcuts.length, 1);
    const page = await lan(port, { ...me, path: '/' });
    assert.equal(page.status, 200);
    ran.length = 0;
    assert.equal((await lan(port, { ...me, method: 'POST', path: '/api/run', body: { id: 'calc' } })).status, 200);
    assert.deepEqual(ran, ['calc.exe']);
    const entries = AuditLog.tail(agent.auditPath, 20);
    assert.ok(entries.some((e) => e.action === 'run' && e.actor === `wifi-${phone.id}`));
  });

  it('refuses a connection with no client certificate', async () => {
    await assert.rejects(lan(port, { ca, path: '/api/state' }));
    await assert.rejects(lan(port, { ca, path: '/' })); // not even the panel files
  });

  it('refuses a certificate from a different CA', async () => {
    const other = new WifiPki(join(tmp('pbw-other-'), 'wifi'));
    other.initCa();
    const stranger = other.issueClient('stranger');
    await assert.rejects(lan(port, { ca, pfx: stranger.p12, password: stranger.password, path: '/api/state' }));
  });

  it('refuses an expired certificate', async () => {
    const old = pki.issueClient('expired phone', { days: -1 });
    await assert.rejects(lan(port, { ca, pfx: old.p12, password: old.password, path: '/api/state' }));
  });

  it('a revoked phone is refused at once, and the refusal is audited', async () => {
    const temp = pki.issueClient('temp phone');
    const me = { ca, pfx: temp.p12, password: temp.password };
    assert.equal((await lan(port, { ...me, path: '/api/state' })).status, 200);
    assert.equal(pki.revoke(temp.device.id), true);
    const r = await lan(port, { ...me, path: '/api/state' });
    assert.equal(r.status, 403);
    assert.equal(r.body.error, 'device not enrolled');
    assert.ok(AuditLog.tail(agent.auditPath, 50).some((e) => e.action === 'wifi.denied'));
  });

  it('Wi-Fi phones only ever get the device role: no admin, pairing or webhooks', async () => {
    const me = { ca, pfx: phone.p12, password: phone.password };
    assert.equal((await lan(port, { ...me, path: '/api/audit' })).status, 403);
    assert.equal((await lan(port, { ...me, path: '/api/credentials' })).status, 403);
    assert.equal((await lan(port, { ...me, method: 'POST', path: '/api/pair', body: { name: 'x' } })).status, 403);
    assert.equal((await lan(port, { ...me, method: 'POST', path: '/api/push', body: { key: 'a', value: 'b' } })).status, 403);
    // the admin key does not elevate a Wi-Fi connection: it is simply ignored
    const withAdmin = await lan(port, { ...me, path: '/api/audit', headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(withAdmin.status, 403);
    // and an unenrolled certificate cannot be rescued by sending the admin key
    const temp = pki.issueClient('no longer enrolled');
    pki.revoke(temp.device.id);
    const r = await lan(port, { ca, pfx: temp.p12, password: temp.password, path: '/api/audit', headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(r.status, 403);
  });

  it('checks the Host header against this PC’s own addresses', async () => {
    const me = { ca, pfx: phone.p12, password: phone.password };
    assert.equal((await lan(port, { ...me, path: '/api/state', host: `localhost:${port}` })).status, 200);
    assert.equal((await lan(port, { ...me, path: '/api/state', host: `evil.example.com:${port}` })).status, 403);
    assert.equal((await lan(port, { ...me, path: '/api/state', host: '127.0.0.1:1' })).status, 403);
  });

  it('refuses cross-site API requests over Wi-Fi too', async () => {
    const me = { ca, pfx: phone.p12, password: phone.password };
    assert.equal((await lan(port, { ...me, path: '/api/state', headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await lan(port, { ...me, path: '/api/state', headers: { Origin: 'https://evil.example' } })).status, 403);
  });

  it('listens only where it was told to', () => {
    const a = agent.wifiServer!.address() as { address: string };
    assert.equal(a.address, '127.0.0.1');
  });
});
