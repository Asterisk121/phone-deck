import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { adbCandidates } from '../src/adb.ts';
import { allowFirewall, firewallState, installAdb, localAdb, PLATFORM_TOOLS_URL, type LongExec } from '../src/setup-tools.ts';

const zipBytes = () => { const b = Buffer.alloc(2048); b.writeUInt32LE(0x04034b50, 0); return b; };
const fail = (stdout = '') => Object.assign(new Error('exit 1'), { stdout });
const decode = (args: string[]) => Buffer.from(args[args.indexOf('-EncodedCommand') + 1]!, 'base64').toString('utf16le');

describe('getting adb', () => {
  it('uses winget when it is there, and never downloads', async () => {
    const calls: string[][] = [];
    let fetched = false;
    const exec: LongExec = async (f, a) => { calls.push([f, ...a]); return ''; };
    const r = await installAdb('C:\\nowhere', { exec, fetchFn: (async () => { fetched = true; return new Response(''); }) as unknown as typeof fetch });
    assert.equal(r.via, 'winget');
    assert.equal(fetched, false);
    assert.deepEqual(calls[1]!.slice(0, 5), ['winget', 'install', '--id', 'Google.PlatformTools', '--exact']);
  });

  it('treats "already installed" from winget as done', async () => {
    const exec: LongExec = async (_f, a) => { if (a[0] === 'install') throw fail('Found an existing package already installed.'); return ''; };
    assert.equal((await installAdb('C:\\nowhere', { exec })).via, 'winget');
  });

  it('downloads Google\'s zip into the data folder when there is no winget', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pb-adb-'));
    try {
      let url = '';
      const exec: LongExec = async (f, a) => {
        if (f === 'winget') throw new Error('not found');
        assert.match(f, /tar\.exe$/);
        assert.deepEqual(a.slice(0, 1), ['-xf']);
        assert.ok(existsSync(a[1]!), 'the zip is on disk while it is unpacked');
        mkdirSync(join(dir, 'platform-tools'), { recursive: true });
        writeFileSync(localAdb(dir), 'x');
        return '';
      };
      const r = await installAdb(dir, { exec, fetchFn: (async (u: string) => { url = u; return new Response(zipBytes()); }) as unknown as typeof fetch, system32: 'C:\\Windows\\System32' });
      assert.equal(url, PLATFORM_TOOLS_URL);
      assert.equal(r.via, 'download');
      assert.equal(existsSync(join(dir, 'platform-tools.zip')), false, 'the zip is removed afterwards');
      assert.ok(adbCandidates({}, null, dir).includes(localAdb(dir)), 'the downloaded copy is found next time');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('refuses a download that is not a zip', async () => {
    const exec: LongExec = async (f) => { if (f === 'winget') throw new Error('no'); return ''; };
    await assert.rejects(installAdb('C:\\nowhere', { exec, fetchFn: (async () => new Response('<html>nope</html>'.repeat(100))) as unknown as typeof fetch }), /not the expected zip/);
    await assert.rejects(installAdb('C:\\nowhere', { exec, fetchFn: (async () => new Response('', { status: 404 })) as unknown as typeof fetch }), /failed \(404\)/);
  });
});

describe('Wi-Fi firewall rule', () => {
  it('reads the rule without admin rights', async () => {
    let script = '';
    const exec: LongExec = async (_f, a) => { script = decode(a); return 'allowed\r\n'; };
    const node = 'C:\\Apps\\node.exe';
    assert.equal(await firewallState(8766, node, { exec, system32: 'C:\\W' }), 'allowed');
    assert.match(script, /Get-NetFirewallRule -DisplayName 'Phone Deck Wi-Fi','PhoneBox Safe Wi-Fi'/);
    assert.match(script, /LocalPort -eq '8766'/);
    assert.ok(script.includes("-in @('Any', 'C:\\Apps\\node.exe')"), 'the rule must be for this Node');
    assert.equal(await firewallState(8766, node, { exec: async () => 'missing' }), 'missing');
    assert.equal(await firewallState(8766, node, { exec: async () => { throw new Error('x'); } }), 'unknown');
    assert.equal(await firewallState(8766, 'C:\\a\nb', { exec }), 'unknown');
    assert.equal(await firewallState(0, 'x', { exec }), 'unknown');
  });

  it('adds a private-only rule for this program, through the Windows admin prompt', async () => {
    let outer = '';
    const exec: LongExec = async (_f, a) => { outer = decode(a); return ''; };
    await allowFirewall(8766, "C:\\Program's\\node.exe", { exec, system32: 'C:\\W' });
    assert.match(outer, /-Verb RunAs/);
    const inner = Buffer.from(outer.match(/'-EncodedCommand','([A-Za-z0-9+/=]+)'/)![1]!, 'base64').toString('utf16le');
    assert.match(inner, /-LocalPort 8766 -Profile Private -Action Allow -Program 'C:\\Program''s\\node\.exe'/);
    assert.doesNotMatch(inner, /Profile (Public|Any)/);
  });

  it('says so when the admin prompt is declined', async () => {
    await assert.rejects(allowFirewall(8766, 'C:\\node.exe', { exec: async () => { throw fail('cancelled'); } }), /declined/);
    await assert.rejects(allowFirewall(70000, 'C:\\node.exe', { exec: async () => '' }), /bad port/);
  });
});

describe('update check', async () => {
  const { checkForUpdate, compareVersions } = await import('../src/updates.ts');
  it('orders versions, pre-releases before their release', () => {
    assert.equal(compareVersions('1.0.0', '1.0.0-beta.1'), 1);
    assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.10'), -1);
    assert.equal(compareVersions('v1.2.0', '1.1.9'), 1);
    assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
    assert.equal(compareVersions('1.0.0-beta', '1.0.0-beta.1'), -1);
  });
  it('asks GitHub only, and only when a release page is set', async () => {
    let asked = '';
    const fetchFn = (async (u: string) => { asked = u; return new Response(JSON.stringify([{ tag_name: 'v1.0.0', html_url: 'https://github.com/me/phone-deck/releases/tag/v1.0.0' }])); }) as never;
    // the order GitHub really answered with: beta.10 last, and a draft that must not count
    const listed = ['v1.0.0-beta.9', 'v1.0.0-beta.8', 'v1.0.0-beta.10'].map((tag_name) => ({ tag_name })).concat([{ tag_name: 'v2.0.0', draft: true } as never]);
    const real = await checkForUpdate('1.0.0-beta.9', 'me/phone-deck', (async () => new Response(JSON.stringify(listed))) as never);
    assert.equal(real.latest, '1.0.0-beta.10');
    assert.equal(real.newer, true);
    assert.deepEqual(await checkForUpdate('1.0.0-beta.1', '', fetchFn), { current: '1.0.0-beta.1', configured: false });
    assert.equal(asked, '');
    const r = await checkForUpdate('1.0.0-beta.1', 'me/phone-deck', fetchFn);
    assert.equal(new URL(asked).hostname, 'api.github.com');
    assert.deepEqual(r, { current: '1.0.0-beta.1', configured: true, latest: '1.0.0', newer: true, url: 'https://github.com/me/phone-deck/releases/tag/v1.0.0' });
    const odd = await checkForUpdate('1.0.0', 'me/phone-deck', (async () => new Response(JSON.stringify({ tag_name: '1.0.0', html_url: 'https://evil.example/x' }))) as never);
    assert.equal(odd.newer, false);
    assert.equal(odd.url, 'https://github.com/me/phone-deck/releases');
  });
});
