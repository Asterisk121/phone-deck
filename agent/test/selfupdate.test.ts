import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { selfUpdate, type Fetch } from '../src/selfupdate.ts';
import { RELEASE_KEY } from '../src/release-key.ts';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048, publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
const exe = Buffer.from('installer bytes');

/** A pretend release page, with one thing optionally wrong. */
function page(tag: string, broken: { sig?: boolean; sum?: boolean; missing?: boolean; redirect?: string } = {}) {
  const v = tag.slice(1), base = `https://github.com/o/r/releases/download/${tag}/`;
  const sums = Buffer.from(`${createHash('sha256').update(exe).digest('hex')}  PhoneDeck-Setup-${v}.exe\n`);
  const files: Record<string, Buffer> = { 'SHA256SUMS.txt': sums, 'SHA256SUMS.txt.sig': sign('sha256', broken.sig ? Buffer.from('other') : sums, privateKey), [`PhoneDeck-Setup-${v}.exe`]: broken.sum ? Buffer.from('swapped') : exe };
  if (broken.missing) delete files['SHA256SUMS.txt.sig'];
  const fetchFn: Fetch = async (url) => {
    if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify([{ tag_name: tag, assets: Object.keys(files).map((n) => ({ name: n, browser_download_url: base + n })) }]));
    if (broken.redirect) return new Response(null, { status: 302, headers: { location: broken.redirect } });
    return new Response(new Uint8Array(files[url.slice(base.length)]!));
  };
  return fetchFn;
}

async function update(tag: string, broken: Parameters<typeof page>[1] = {}, dir = mkdtempSync(join(tmpdir(), 'pd-up-')), once = false) {
  const ran: Buffer[] = [];
  try {
    const result = await selfUpdate({ current: '1.0.0', repo: 'o/r', dir, key: publicKey, once, fetchFn: page(tag, broken), run: (f) => void ran.push(readFileSync(f)) });
    return { result, ran };
  } finally { if (!once) rmSync(dir, { recursive: true, force: true }); }
}

describe('self update', () => {
  it('runs a newer installer whose signed checksum matches', async () => {
    const { result, ran } = await update('v1.1.0');
    assert.deepEqual(result, { status: 'installing', version: '1.1.0' });
    assert.deepEqual(ran, [exe]);
  });
  it('leaves the same or an older version alone', async () => {
    assert.equal((await update('v1.0.0')).result.status, 'current');
    assert.equal((await update('v0.9.0')).result.status, 'current');
  });
  it('refuses a wrong signature, a swapped file, a missing signature and a strange host', async () => {
    await assert.rejects(update('v1.1.0', { sig: true }), /not signed with the release key/);
    await assert.rejects(update('v1.1.0', { sum: true }), /does not match its checksum/);
    await assert.rejects(update('v1.1.0', { missing: true }), /has no SHA256SUMS\.txt\.sig/);
    await assert.rejects(update('v1.1.0', { redirect: 'https://evil.example/x' }), /not a release host/);
  });
  it('tries a version by itself only once, and a failed check does not count', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pd-up-'));
    try {
      await assert.rejects(update('v1.1.0', { sum: true }, dir, true));
      assert.equal((await update('v1.1.0', {}, dir, true)).ran.length, 1);
      assert.equal((await update('v1.1.0', {}, dir, true)).ran.length, 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it('ships either no release key or one that can be read', () => {
    if (RELEASE_KEY) assert.equal(createPublicKey(RELEASE_KEY).asymmetricKeyType, 'rsa');
  });
});
