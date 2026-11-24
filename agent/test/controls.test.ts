import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { PcControls, PROTECTED } from '../src/controls.ts';
import type { Exec } from '../src/exec.ts';
import { AuditLog } from '../src/audit.ts';
import { createAgent, type Agent } from '../src/server.ts';

const env = { SystemRoot: 'C:\\Windows' };
const listed = ['Notepad', 'chrome', 'Code', 'svchost', 'node', 'Some App.exe'];

function make(config: ConstructorParameters<typeof PcControls>[0]['config'], extra: Partial<ConstructorParameters<typeof PcControls>[0]> = {}) {
  const calls: string[][] = [];
  const exec: Exec = async (file, args) => { calls.push([file, ...args]); return ''; };
  let now = 1_000_000;
  const c = new PcControls({ config, listed: () => listed, exec, platform: 'win32', env, now: () => now, ...extra });
  return { c, calls, advance: (ms: number) => { now += ms; } };
}

describe('PcControls: media', () => {
  it('does nothing unless enabled', async () => {
    const { c, calls } = make({});
    assert.deepEqual(c.info, { media: false, kill: false, audio: false, cameraAccess: false, docker: false });
    assert.equal(await c.media('playpause', 1), 'disabled');
    assert.deepEqual(calls, []);
  });

  it('accepts only the six known actions (no prototype tricks, no free text)', async () => {
    const { c, calls } = make({ media: true });
    for (const bad of ['format c:', 'volup; calc', '', undefined, null, 5, {}, '__proto__', 'constructor', 'toString', 'PLAYPAUSE']) {
      assert.equal(await c.media(bad, 1), 'bad-action', String(bad));
    }
    assert.deepEqual(calls, []);
  });

  it('sends the right key code with a fixed script, and clamps the volume step count', async () => {
    const { c, calls } = make({ media: true });
    const want: Record<string, number> = { playpause: 179, next: 176, prev: 177, volup: 175, voldown: 174, mute: 173 };
    for (const [action, code] of Object.entries(want)) {
      assert.equal(await c.media(action, 1), 'ok');
      const [file, ...args] = calls.at(-1)!;
      assert.equal(file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
      assert.deepEqual(args.slice(0, 2), ['-NoProfile', '-NonInteractive']);
      assert.equal(args[2], '-Command');
      assert.match(args[3]!, /^\$w = New-Object -ComObject WScript\.Shell; 1\.\.\d+ \| ForEach-Object \{ \$w\.SendKeys\(\[char\]\d+\) \}$/);
      assert.ok(args[3]!.includes(`[char]${code}`), action);
    }
    await c.media('volup', 3);
    assert.ok(calls.at(-1)![4]!.includes('1..3 |'));
    await c.media('volup', 999);
    assert.ok(calls.at(-1)![4]!.includes('1..10 |'));
    await c.media('volup', 0);
    assert.ok(calls.at(-1)![4]!.includes('1..1 |'));
    await c.media('volup', 'rm -rf');
    assert.ok(calls.at(-1)![4]!.includes('1..1 |'));
    await c.media('next', 8); // steps only apply to volume
    assert.ok(calls.at(-1)![4]!.includes('1..1 |'));
  });

  it('is rate limited, reports failures, and is Windows-only for now', async () => {
    const { c, advance } = make({ media: true });
    for (let i = 0; i < 30; i++) assert.equal(await c.media('mute', 1), 'ok');
    assert.equal(await c.media('mute', 1), 'rate-limited');
    advance(11_000);
    assert.equal(await c.media('mute', 1), 'ok');
    const failing = make({ media: true }, { exec: async () => { throw new Error('boom'); } });
    assert.equal(await failing.c.media('mute', 1), 'failed');
    const linux = make({ media: true }, { platform: 'linux' });
    assert.equal(await linux.c.media('mute', 1), 'unsupported');
  });
});

describe('PcControls: ending programs', () => {
  it('does nothing unless enabled', async () => {
    const { c, calls } = make({ media: true });
    assert.equal((await c.kill('Notepad', 'close')).result, 'disabled');
    assert.deepEqual(calls, []);
  });

  it('rejects malformed requests and anything that could look like a command-line option', async () => {
    const { c, calls } = make({ kill: { enabled: true } });
    for (const name of [undefined, 5, '', '-F', '/IM', '..\\evil', 'a;b', 'a&b', 'x'.repeat(40), 'a\nb', '*', '"quoted"']) {
      assert.equal((await c.kill(name, 'close')).result, 'bad-request', String(name));
    }
    for (const mode of [undefined, 'FORCE', 'kill', 'close; calc', '', 5]) assert.equal((await c.kill('Notepad', mode)).result, 'bad-request', String(mode));
    assert.deepEqual(calls, []);
  });

  it('never ends protected programs, even when listed or explicitly allowed', async () => {
    const { c, calls } = make({ kill: { enabled: true, allow: ['svchost', 'node', 'explorer'] } });
    for (const name of ['svchost', 'SVCHOST.exe', 'node', 'explorer', 'System', 'lsass', 'powershell', 'cmd', 'wscript', 'MsMpEng', 'winlogon']) {
      assert.equal((await c.kill(name, 'force')).result, 'protected', name);
    }
    assert.ok(PROTECTED.has('node') && PROTECTED.has('wscript')); // the agent and its launcher
    assert.deepEqual(calls, []);
  });

  it('only ends programs currently shown in the Top lists', async () => {
    const { c } = make({ kill: { enabled: true } });
    assert.equal((await c.kill('calc', 'close')).result, 'not-listed');
    assert.equal((await c.kill('notepad', 'close')).result, 'needs-confirm'); // case-insensitive match
    assert.equal((await c.kill('Some App.exe', 'close')).result, 'needs-confirm'); // names with spaces and a .exe suffix
  });

  it('honours an allow list', async () => {
    const { c } = make({ kill: { enabled: true, allow: ['Notepad'] } });
    assert.equal((await c.kill('chrome', 'close')).result, 'not-allowed');
    assert.equal((await c.kill('notepad', 'close')).result, 'needs-confirm');
  });

  it('needs a single-use confirmation for the same program and mode, within a few seconds', async () => {
    const { c, calls, advance } = make({ kill: { enabled: true } });
    const first = await c.kill('notepad', 'close');
    assert.equal(first.result, 'needs-confirm');
    assert.deepEqual(calls, []); // step 1 ends nothing
    assert.equal((await c.kill('notepad', 'close', first.confirm)).result, 'ok');
    assert.deepEqual(calls, [['C:\\Windows\\System32\\taskkill.exe', '/IM', 'notepad.exe']]);
    assert.equal((await c.kill('notepad', 'close', first.confirm)).result, 'bad-confirm'); // replay

    const wrongName = await c.kill('chrome', 'close');
    assert.equal((await c.kill('code', 'close', wrongName.confirm)).result, 'bad-confirm');
    const wrongMode = await c.kill('chrome', 'close');
    assert.equal((await c.kill('chrome', 'force', wrongMode.confirm)).result, 'bad-confirm');
    const late = await c.kill('chrome', 'close');
    advance(6000);
    assert.equal((await c.kill('chrome', 'close', late.confirm)).result, 'bad-confirm');
    assert.equal((await c.kill('chrome', 'close', 'made-up-token')).result, 'bad-confirm');
    assert.equal(calls.length, 1);
  });

  it('"close" asks politely, "force" adds /F', async () => {
    const { c, calls } = make({ kill: { enabled: true } });
    const t = await c.kill('Code', 'force');
    assert.equal((await c.kill('Code', 'force', t.confirm)).result, 'ok');
    assert.deepEqual(calls[0], ['C:\\Windows\\System32\\taskkill.exe', '/IM', 'code.exe', '/F']);
  });

  it('allows at most six per minute and reports a failed kill', async () => {
    const { c, advance } = make({ kill: { enabled: true } });
    for (let i = 0; i < 6; i++) {
      const t = await c.kill('notepad', 'close');
      assert.equal((await c.kill('notepad', 'close', t.confirm)).result, 'ok');
    }
    const t = await c.kill('notepad', 'close');
    assert.equal((await c.kill('notepad', 'close', t.confirm)).result, 'rate-limited');
    advance(61_000);
    const t2 = await c.kill('notepad', 'close');
    assert.equal((await c.kill('notepad', 'close', t2.confirm)).result, 'ok');
    const failing = make({ kill: { enabled: true } }, { exec: async () => { throw new Error('ERROR: not found'); } });
    const f = await failing.c.kill('notepad', 'close');
    assert.equal((await failing.c.kill('notepad', 'close', f.confirm)).result, 'failed');
  });

  it('uses pkill with the listed name on Linux', async () => {
    const { c, calls } = make({ kill: { enabled: true } }, { platform: 'linux' });
    const t = await c.kill('Notepad', 'force');
    await c.kill('Notepad', 'force', t.confirm);
    assert.deepEqual(calls[0], ['/usr/bin/pkill', '-9', '-x', 'Notepad']);
  });
});

describe('/api/media and /api/kill over HTTP', () => {
  let agent: Agent;
  let off: Agent;
  let port: number;
  let offPort: number;
  let admin: string;
  let device: string;
  let webhook: string;
  const calls: string[][] = [];
  const auth = (t: string, extra: Record<string, string> = {}) => ({ Authorization: `Bearer ${t}`, 'Content-Type': 'application/json', ...extra });
  const post = (p: number, path: string, token: string, body: unknown, extra: Record<string, string> = {}) =>
    fetch(`http://127.0.0.1:${p}${path}`, { method: 'POST', headers: auth(token, extra), body: JSON.stringify(body) });

  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbc-'));
    const exec: Exec = async (f, a) => { calls.push([f, ...a]); return ''; };
    const controls = new PcControls({ config: { media: true, kill: { enabled: true } }, listed: () => ['notepad', 'svchost'], exec, platform: 'win32', env });
    agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {}, controls, maxAuthFailures: 1000 });
    port = await agent.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    device = ((await (await post(port, '/api/pair', admin, { name: 'phone' })).json()) as any).secret;
    webhook = ((await (await post(port, '/api/webhooks', admin, { name: 'hook' })).json()) as any).secret;
    const dir2 = mkdtempSync(join(tmpdir(), 'pbc-off-'));
    off = createAgent({ dataDir: dir2, shortcuts: [], runner: async () => {}, maxAuthFailures: 1000 }); // no controls at all
    offPort = await off.listen();
  });
  after(async () => { await agent.close(); await off.close(); });

  it('the endpoints do not exist when the feature is off', async () => {
    const adminKey = readFileSync(join(off.auditPath, '..', 'admin.key'), 'utf8').trim();
    assert.equal((await post(offPort, '/api/media', adminKey, { action: 'mute' })).status, 404);
    assert.equal((await post(offPort, '/api/kill', adminKey, { name: 'notepad', mode: 'close' })).status, 404);
  });

  it('requires a key, and webhook keys cannot use them', async () => {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/media`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
    assert.equal((await post(port, '/api/media', webhook, { action: 'mute' })).status, 403);
    assert.equal((await post(port, '/api/kill', webhook, { name: 'notepad', mode: 'close' })).status, 403);
  });

  it('refuses cross-site requests', async () => {
    assert.equal((await post(port, '/api/media', device, { action: 'mute' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.equal((await post(port, '/api/kill', device, { name: 'notepad', mode: 'close' }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  });

  it('a paired phone can use media keys; bad actions are rejected; use is audited', async () => {
    calls.length = 0;
    assert.equal((await post(port, '/api/media', device, { action: 'volup', steps: 2 })).status, 200);
    assert.equal(calls.length, 1);
    assert.equal((await post(port, '/api/media', device, { action: 'format c:' })).status, 400);
    assert.equal(calls.length, 1);
    assert.ok(AuditLog.tail(agent.auditPath, 50).some((e) => e.action === 'media' && e.detail === 'volup'));
  });

  it('ending a program takes two requests, and every outcome is audited', async () => {
    calls.length = 0;
    const first = await post(port, '/api/kill', device, { name: 'notepad', mode: 'close' });
    assert.equal(first.status, 202);
    const token = ((await first.json()) as any).confirm as string;
    assert.equal(calls.length, 0);
    assert.equal((await post(port, '/api/kill', device, { name: 'notepad', mode: 'close', confirm: token })).status, 200);
    assert.deepEqual(calls, [['C:\\Windows\\System32\\taskkill.exe', '/IM', 'notepad.exe']]);
    assert.equal((await post(port, '/api/kill', device, { name: 'notepad', mode: 'close', confirm: token })).status, 403); // replay
    assert.equal((await post(port, '/api/kill', device, { name: 'svchost', mode: 'force' })).status, 403); // protected
    assert.equal((await post(port, '/api/kill', device, { name: 'calc', mode: 'close' })).status, 404); // not listed
    assert.equal((await post(port, '/api/kill', device, { name: '-F', mode: 'close' })).status, 400);
    const actions = AuditLog.tail(agent.auditPath, 80).map((e) => e.action);
    assert.ok(actions.includes('process.kill'));
    assert.ok(actions.includes('process.kill.denied'));
    assert.equal(AuditLog.verify(agent.auditPath).ok, true);
  });
});
