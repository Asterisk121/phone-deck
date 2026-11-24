import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';

/**
 * A minimal X.509 v3 certificate writer (ECDSA P-256 / SHA-256), because Node can parse
 * certificates but cannot create them. Output is checked by running real TLS handshakes
 * through OpenSSL in the tests. Only what this project needs is supported.
 */

// ------------------------------------------------------------------ DER primitives
const concat = (...b: Buffer[]) => Buffer.concat(b);

function derLength(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  for (let x = n; x > 0; x = Math.floor(x / 256)) bytes.unshift(x & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export const tlv = (tag: number, ...content: Buffer[]): Buffer => {
  const c = concat(...content);
  return concat(Buffer.from([tag]), derLength(c.length), c);
};
export const seq = (...c: Buffer[]) => tlv(0x30, ...c);
export const set = (...c: Buffer[]) => tlv(0x31, ...c);
export const octets = (b: Buffer) => tlv(0x04, b);
export const nul = () => Buffer.from([0x05, 0x00]);
export const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0x00]));
export const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, 'utf8'));
export const bitString = (b: Buffer, unusedBits = 0) => tlv(0x03, Buffer.from([unusedBits]), b);
export const bmpString = (s: string) => tlv(0x1e, Buffer.from(s, 'utf16le').swap16());

/** Non-negative INTEGER. */
export function int(v: number | bigint | Buffer): Buffer {
  let b: Buffer;
  if (Buffer.isBuffer(v)) b = v;
  else {
    let hex = BigInt(v).toString(16);
    if (hex.length % 2) hex = '0' + hex;
    b = Buffer.from(hex, 'hex');
  }
  let i = 0;
  while (i < b.length - 1 && b[i] === 0) i++;
  b = b.subarray(i);
  if (b.length === 0) b = Buffer.from([0]);
  if (b[0]! & 0x80) b = concat(Buffer.from([0]), b);
  return tlv(0x02, b);
}

export function oid(dotted: string): Buffer {
  const p = dotted.split('.').map(Number);
  const out: number[] = [40 * p[0]! + p[1]!];
  for (const n of p.slice(2)) {
    const chunk: number[] = [n & 0x7f];
    for (let x = Math.floor(n / 128); x > 0; x = Math.floor(x / 128)) chunk.unshift((x & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

function derTime(d: Date): Buffer {
  const iso = d.toISOString(); // 2026-11-15T10:00:00.000Z
  const yyyy = iso.slice(0, 4);
  const rest = iso.slice(5, 7) + iso.slice(8, 10) + iso.slice(11, 13) + iso.slice(14, 16) + iso.slice(17, 19) + 'Z';
  return Number(yyyy) < 2050
    ? tlv(0x17, Buffer.from(yyyy.slice(2) + rest, 'ascii')) // UTCTime
    : tlv(0x18, Buffer.from(yyyy + rest, 'ascii')); // GeneralizedTime
}

export function ipv4Bytes(ip: string): Buffer {
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) throw new Error(`not an IPv4 address: ${ip}`);
  return Buffer.from(p);
}

/** "192.168.0.0/16" -> network address + mask (8 bytes), as used in name constraints. */
function cidrBytes(cidr: string): Buffer {
  const [ip, bits] = cidr.split('/');
  const n = Number(bits);
  const mask = Buffer.alloc(4);
  for (let i = 0; i < 4; i++) mask[i] = n >= (i + 1) * 8 ? 0xff : n <= i * 8 ? 0 : (0xff << (8 - (n - i * 8))) & 0xff;
  return concat(ipv4Bytes(ip!), mask);
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const b = cidrBytes(cidr);
  const a = ipv4Bytes(ip);
  for (let i = 0; i < 4; i++) if ((a[i]! & b[4 + i]!) !== (b[i]! & b[4 + i]!)) return false;
  return true;
}

export function toPem(der: Buffer, label: string): string {
  const b64 = der.toString('base64').match(/.{1,64}/g)!.join('\n');
  return `-----BEGIN ${label}-----\n${b64}\n-----END ${label}-----\n`;
}

// ------------------------------------------------------------------ certificates
const OID = {
  cn: '2.5.4.3',
  org: '2.5.4.10',
  ecdsaSha256: '1.2.840.10045.4.3.2',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  san: '2.5.29.17',
  nameConstraints: '2.5.29.30',
  ski: '2.5.29.14',
  aki: '2.5.29.35',
  serverAuth: '1.3.6.1.5.5.7.3.1',
  clientAuth: '1.3.6.1.5.5.7.3.2',
};

export const ORG = 'phonebox-safe';

export const distinguishedName = (cn: string) =>
  seq(set(seq(oid(OID.org), utf8(ORG))), set(seq(oid(OID.cn), utf8(cn))));

const ext = (id: string, value: Buffer, critical = false) =>
  seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));

/** KeyUsage named bits: 0 digitalSignature ... 5 keyCertSign, 6 cRLSign. */
function keyUsageExt(bits: number[]): Buffer {
  const byte = bits.reduce((acc, b) => acc | (0x80 >> b), 0);
  const unused = 7 - Math.max(...bits);
  return ext(OID.keyUsage, bitString(Buffer.from([byte]), unused), true);
}

export const subjectKeyId = (publicKey: KeyObject): Buffer =>
  createHash('sha1').update(publicKey.export({ type: 'spki', format: 'der' })).digest();

export type CertRole = 'ca' | 'server' | 'client';

export interface CertSpec {
  role: CertRole;
  commonName: string;
  publicKey: KeyObject;
  notBefore: Date;
  notAfter: Date;
  /** server certificates: addresses and names the certificate is valid for */
  ips?: string[];
  dns?: string[];
  /** CA only: it may only ever issue certificates inside these ranges / names */
  permittedCidrs?: string[];
  permittedDns?: string[];
  /** Issuer. Omit for a self-signed CA. */
  issuer?: { commonName: string; publicKey: KeyObject };
  issuerKey: KeyObject;
}

export function newKeyPair() {
  return generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
}

export function createCertificate(s: CertSpec): Buffer {
  const issuer = s.issuer ?? { commonName: s.commonName, publicKey: s.publicKey };
  const exts: Buffer[] = [];

  if (s.role === 'ca') {
    exts.push(ext(OID.basicConstraints, seq(bool(true), int(0)), true)); // CA, may not issue further CAs
    exts.push(keyUsageExt([5, 6]));
    const subtrees: Buffer[] = [];
    for (const c of s.permittedCidrs ?? []) subtrees.push(seq(tlv(0x87, cidrBytes(c))));
    for (const d of s.permittedDns ?? []) subtrees.push(seq(tlv(0x82, Buffer.from(d, 'ascii'))));
    if (subtrees.length) exts.push(ext(OID.nameConstraints, seq(tlv(0xa0, ...subtrees)), true));
  } else {
    exts.push(ext(OID.basicConstraints, seq(), true)); // not a CA
    exts.push(keyUsageExt([0])); // digitalSignature
    exts.push(ext(OID.extKeyUsage, seq(oid(s.role === 'server' ? OID.serverAuth : OID.clientAuth))));
  }
  if (s.role === 'server') {
    const names = [
      ...(s.dns ?? []).map((d) => tlv(0x82, Buffer.from(d, 'ascii'))),
      ...(s.ips ?? []).map((ip) => tlv(0x87, ipv4Bytes(ip))),
    ];
    if (!names.length) throw new Error('a server certificate needs at least one name or address');
    exts.push(ext(OID.san, seq(...names)));
  }
  exts.push(ext(OID.ski, octets(subjectKeyId(s.publicKey))));
  exts.push(ext(OID.aki, seq(tlv(0x80, subjectKeyId(issuer.publicKey)))));

  const sigAlg = seq(oid(OID.ecdsaSha256));
  const serial = randomBytes(16);
  serial[0]! &= 0x7f; // positive
  serial[0]! |= 0x40; // never short/zero
  const tbs = seq(
    tlv(0xa0, int(2)), // version: v3
    int(serial),
    sigAlg,
    distinguishedName(issuer.commonName),
    seq(derTime(s.notBefore), derTime(s.notAfter)),
    distinguishedName(s.commonName),
    s.publicKey.export({ type: 'spki', format: 'der' }),
    tlv(0xa3, seq(...exts)),
  );
  const signature = sign('sha256', tbs, { key: s.issuerKey, dsaEncoding: 'der' });
  return seq(tbs, sigAlg, bitString(signature));
}
