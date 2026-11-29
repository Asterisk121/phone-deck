import { createPrivateKey, randomBytes, X509Certificate, type KeyObject } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { buildPkcs12 } from './pkcs12.ts';
import { createCertificate, ipInCidr, newKeyPair, toPem } from './x509.ts';

/**
 * Wi-Fi mode PKI. A private CA lives only in the agent's data folder. It issues
 *  - one server certificate for the PC's LAN addresses (renewed automatically), and
 *  - one client certificate per phone (the phone's identity; revoke = delete its record).
 * The CA is name-constrained to private address ranges, so even if its key leaked it could
 * not be used to impersonate real websites to a phone that trusts it.
 */

/** Everything the CA may ever sign for: private LAN, Tailscale (CGNAT) and loopback. */
export const PERMITTED_CIDRS = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '127.0.0.0/8'];
export const PERMITTED_DNS = ['localhost', 'local'];

const DAY = 86_400_000;

export interface DeviceRecord { id: string; name: string; fingerprint256: string; createdAt: string; notAfter: string }
export interface HostSet { ips: string[]; dns: string[] }

/** Private IPv4 addresses of this PC plus the names a phone could use. */
export function detectHosts(): HostSet {
  const ips = new Set<string>(['127.0.0.1']);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && PERMITTED_CIDRS.some((c) => ipInCidr(a.address, c))) ips.add(a.address);
    }
  }
  const dns = new Set<string>(['localhost']);
  const h = hostname().toLowerCase();
  if (/^[a-z0-9-]{1,63}$/.test(h)) dns.add(`${h}.local`);
  return { ips: [...ips].sort(), dns: [...dns].sort() };
}

function writeSecret(path: string, data: string | Buffer) {
  writeFileSync(path, data, { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch { /* best effort on Windows: keep the data folder under a user-only ACL */ }
}

/**
 * What a phone needs to wake this PC with Wake-on-LAN: the network card (MAC) of each private network the PC is on,
 * with its address and netmask so the phone can work out the broadcast address. Tailscale is left out: a sleeping PC
 * can't be woken through it.
 */
export function wakeTargets(): { name: string; mac: string; ip: string; netmask: string }[] {
  const out: { name: string; mac: string; ip: string; netmask: string }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal || !/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(a.mac) || a.mac === '00:00:00:00:00:00') continue;
      if (ipInCidr(a.address, '100.64.0.0/10')) continue;
      if (PERMITTED_CIDRS.some((c) => ipInCidr(a.address, c))) out.push({ name, mac: a.mac.toLowerCase(), ip: a.address, netmask: a.netmask });
    }
  }
  return out;
}

/** This PC's private and Tailscale addresses right now, with the adapter each is on (for the Settings page). */
export function lanAddresses(): { name: string; ip: string }[] {
  const out: { name: string; ip: string }[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family === 'IPv4' && !a.internal && PERMITTED_CIDRS.some((c) => ipInCidr(a.address, c))) out.push({ name, ip: a.address });
    }
  }
  return out;
}

export class WifiPki {
  readonly dir: string;
  private readonly now: () => Date;

  constructor(dir: string, now: () => Date = () => new Date()) {
    this.dir = dir;
    this.now = now;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  private p = (f: string) => join(this.dir, f);

  hasCa(): boolean {
    return existsSync(this.p('ca.key')) && existsSync(this.p('ca.crt')) && existsSync(this.p('ca.json'));
  }

  /** Creates the CA once. Returns false if one already exists (it is never replaced silently). */
  initCa(): boolean {
    if (this.hasCa()) return false;
    const cn = `phonebox-safe CA ${randomBytes(3).toString('hex')}`;
    const kp = newKeyPair();
    const der = createCertificate({
      role: 'ca',
      commonName: cn,
      publicKey: kp.publicKey,
      issuerKey: kp.privateKey,
      notBefore: new Date(this.now().getTime() - 5 * 60_000),
      notAfter: new Date(this.now().getTime() + 5 * 365 * DAY),
      permittedCidrs: PERMITTED_CIDRS,
      permittedDns: PERMITTED_DNS,
    });
    writeSecret(this.p('ca.key'), kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string);
    writeFileSync(this.p('ca.crt'), toPem(der, 'CERTIFICATE'));
    writeFileSync(this.p('ca.json'), JSON.stringify({ commonName: cn }));
    return true;
  }

  private ca(): { commonName: string; key: KeyObject; publicKey: KeyObject; x509: X509Certificate; der: Buffer } {
    if (!this.hasCa()) throw new Error('no CA yet: run the "init" command first');
    const { commonName } = JSON.parse(readFileSync(this.p('ca.json'), 'utf8')) as { commonName: string };
    const x509 = new X509Certificate(readFileSync(this.p('ca.crt')));
    return {
      commonName,
      key: createPrivateKey(readFileSync(this.p('ca.key'))),
      publicKey: x509.publicKey,
      x509,
      der: x509.raw,
    };
  }

  /** PEM of the CA certificate: this is what gets installed on the phone. Contains no secrets. */
  caPem(): string { return readFileSync(this.p('ca.crt'), 'utf8'); }
  caFingerprint(): string { return this.ca().x509.fingerprint256; }
  caNotAfter(): string { return this.ca().x509.validTo; }

  /**
   * The server certificate for the given addresses and names. Reused while it still covers them,
   * is signed by the current CA, and has at least 30 days left; otherwise replaced (the phone keeps
   * trusting it, because it trusts the CA, not this certificate).
   */
  ensureServerCert(hosts: HostSet): { key: string; cert: string; renewed: boolean; x509: X509Certificate } {
    const ca = this.ca();
    const keyFile = this.p('server.key');
    const certFile = this.p('server.crt');
    if (existsSync(keyFile) && existsSync(certFile)) {
      try {
        const x = new X509Certificate(readFileSync(certFile));
        const san = x.subjectAltName ?? '';
        const covers = hosts.ips.every((ip) => san.includes(`IP Address:${ip}`)) && hosts.dns.every((d) => san.includes(`DNS:${d}`));
        const fresh = new Date(x.validTo).getTime() - this.now().getTime() > 30 * DAY;
        if (covers && fresh && x.verify(ca.publicKey)) {
          return { key: readFileSync(keyFile, 'utf8'), cert: readFileSync(certFile, 'utf8'), renewed: false, x509: x };
        }
      } catch { /* unreadable: replace it */ }
    }
    const kp = newKeyPair();
    const der = createCertificate({
      role: 'server',
      commonName: 'phonebox-safe agent',
      publicKey: kp.publicKey,
      issuer: { commonName: ca.commonName, publicKey: ca.publicKey },
      issuerKey: ca.key,
      notBefore: new Date(this.now().getTime() - 5 * 60_000),
      notAfter: new Date(this.now().getTime() + 365 * DAY),
      ips: hosts.ips,
      dns: hosts.dns,
    });
    const key = kp.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    const cert = toPem(der, 'CERTIFICATE');
    writeSecret(keyFile, key);
    writeFileSync(certFile, cert);
    return { key, cert, renewed: true, x509: new X509Certificate(der) };
  }

  // ---- enrolled devices ------------------------------------------------------------------

  listDevices(): DeviceRecord[] {
    const f = this.p('devices.json');
    return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as DeviceRecord[]) : [];
  }

  private saveDevices(list: DeviceRecord[]) {
    writeFileSync(this.p('devices.json'), JSON.stringify(list, null, 2), { mode: 0o600 });
  }

  /** The device behind a presented client certificate, if it is still enrolled and unexpired. */
  findByFingerprint(fingerprint256: string): DeviceRecord | null {
    const d = this.listDevices().find((x) => x.fingerprint256 === fingerprint256);
    if (!d) return null;
    return new Date(d.notAfter).getTime() > this.now().getTime() ? d : null;
  }

  /**
   * Issues a client certificate for a new phone and enrols it. The returned .p12 contains the
   * phone's private key: hand it over once, protect it with the one-time password, then delete it.
   */
  issueClient(name: string, opts: { days?: number } = {}): { device: DeviceRecord; p12: Buffer; password: string; caPem: string } {
    const ca = this.ca();
    const kp = newKeyPair();
    const id = randomBytes(6).toString('hex');
    const days = opts.days ?? 365;
    const notBefore = new Date(this.now().getTime() - 5 * 60_000);
    const notAfter = new Date(this.now().getTime() + days * DAY);
    const cn = `${name.replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 40) || 'phone'} (${id})`;
    const der = createCertificate({
      role: 'client',
      commonName: cn,
      publicKey: kp.publicKey,
      issuer: { commonName: ca.commonName, publicKey: ca.publicKey },
      issuerKey: ca.key,
      notBefore,
      notAfter,
    });
    // no look-alike characters, so it can be typed on a phone
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const bytes = randomBytes(14);
    const password = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
    const p12 = buildPkcs12({
      privateKeyPkcs8: kp.privateKey.export({ type: 'pkcs8', format: 'der' }) as Buffer,
      certificate: der,
      chain: [ca.der],
      password,
      friendlyName: `phonebox ${cn}`,
    });
    const device: DeviceRecord = {
      id,
      name: name.slice(0, 64),
      fingerprint256: new X509Certificate(der).fingerprint256,
      createdAt: this.now().toISOString(),
      notAfter: notAfter.toISOString(),
    };
    this.saveDevices([...this.listDevices(), device]);
    return { device, p12, password, caPem: this.caPem() };
  }

  revoke(id: string): boolean {
    const list = this.listDevices();
    const next = list.filter((d) => d.id !== id);
    if (next.length === list.length) return false;
    this.saveDevices(next);
    return true;
  }
}
