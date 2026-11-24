import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { AudioBridge, audioScript, type Launcher, type Proc } from '../src/audio.ts';
import { PcControls } from '../src/controls.ts';
import { DEVICE_RE, imageType, MediaHelper, mediaScript, PLAYER_RE } from '../src/media.ts';
import { CameraAccess, DeviceBatteries, parseBatteries, parseConsent } from '../src/devices.ts';
import { AuditLog } from '../src/audit.ts';
import { createAgent, type Agent } from '../src/server.ts';

// ---------------------------------------------------------------- a stand-in for the PowerShell helper
function fakeHelper(): { launch: Launcher; lines: string[]; killed: () => number; started: () => number; slow: { on: boolean } } {
  const lines: string[] = [];
  let killed = 0;
  let started = 0;
  const slow = { on: false };
  const launch: Launcher = () => {
    started++;
    let onLine: (l: string) => void = () => {};
    let onExit: () => void = () => {};
    const proc: Proc = {
      write: (l) => {
        lines.push(l);
        if (slow.on) return; // never answers
        const w = l.split(' ');
        const reply = w[0] === 'state' ? '{"volume":0.4,"muted":false,"micMuted":false,"sessions":[{"pid":4242,"name":"chrome","volume":1,"muted":false}]}'
          : w[0] === 'level' ? '[0.25,0.5]'
          : w[0] === 'svol' ? (w[1] === '4242' ? '{"ok":true}' : '{"ok":false}')
          : w[0] === 'bad' ? '{"error":"failed"}'
          : '{"ok":true}';
        setImmediate(() => onLine(reply));
      },
      onLine: (cb) => { onLine = cb; setImmediate(() => cb('{"ready":true}')); },
      onExit: (cb) => { onExit = cb; },
      kill: () => { killed++; onExit(); },
    };
    return proc;
  };
  return { launch, lines, killed: () => killed, started: () => started, slow };
}

describe('the sound helper program', () => {
  it('is fixed text, with no place for a client value', () => {
    const t = audioScript();
    assert.match(t, /Add-Type/);
    assert.match(t, /\$line = \[Console\]::In\.ReadLine\(\)/);
    assert.ok(!/Invoke-Expression|iex |Start-Process|DownloadString/i.test(t));
    assert.ok(Buffer.from(t, 'utf16le').toString('base64').length < 30_000); // fits on a command line
  });
});

describe('AudioBridge', () => {
  it('answers state and level, and sends only numbers it formatted', async () => {
    const h = fakeHelper();
    const b = new AudioBridge({ launch: h.launch, platform: 'win32' });
    const s = await b.state();
    assert.equal(s.volume, 0.4);
    assert.equal(s.sessions[0]!.name, 'chrome');
    assert.deepEqual(await b.level(), [0.25, 0.5]);
    await b.setVolume(0.5);
    await b.setMic(true);
    await b.setMuted(false);
    assert.deepEqual(h.lines, ['state', 'level', 'vol 0.500', 'mic 1', 'mute 0']);
    b.stop();
  });

  it('answers one request at a time, in order', async () => {
    const h = fakeHelper();
    const b = new AudioBridge({ launch: h.launch, platform: 'win32' });
    const [a, c] = await Promise.all([b.level(), b.state()]);
    assert.deepEqual(a, [0.25, 0.5]);
    assert.equal(c.volume, 0.4);
    assert.deepEqual(h.lines, ['level', 'state']);
    b.stop();
  });

  it('gives up on a stuck helper, stops it, and starts a fresh one next time', async () => {
    const h = fakeHelper();
    const b = new AudioBridge({ launch: h.launch, platform: 'win32', timeoutMs: 30 });
    h.slow.on = true;
    await assert.rejects(() => b.state(), /timeout/);
    assert.equal(h.killed(), 1);
    h.slow.on = false;
    assert.equal((await b.state()).volume, 0.4);
    assert.equal(h.started(), 2);
    b.stop();
  });

  it('turns an error reply into a rejection, and is unsupported off Windows', async () => {
    const h = fakeHelper();
    const b = new AudioBridge({ launch: h.launch, platform: 'win32' });
    await assert.rejects(() => b.request('bad'), /failed/);
    b.stop();
    const linux = new AudioBridge({ launch: h.launch, platform: 'linux' });
    assert.equal(linux.supported, false);
    await assert.rejects(() => linux.state(), /unsupported/);
  });

  it('stops itself after a quiet minute', async () => {
    const h = fakeHelper();
    const b = new AudioBridge({ launch: h.launch, platform: 'win32', idleMs: 20 });
    await b.level();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(h.killed(), 1);
  });
});

describe('PcControls: sound', () => {
  const make = (audio = true) => {
    const h = fakeHelper();
    const c = new PcControls({ config: { audio }, listed: () => [], audio: new AudioBridge({ launch: h.launch, platform: 'win32' }), platform: 'win32' });
    return { c, h };
  };

  it('does nothing unless enabled', async () => {
    const { c } = make(false);
    assert.equal(c.info.audio, false);
    assert.equal((await c.audioState()).result, 'disabled');
    assert.equal(await c.audioSet({ volume: 0.5 }), 'disabled');
  });

  it('accepts a volume, a mute, a mic mute and a live app, and refuses everything else', async () => {
    const { c, h } = make();
    assert.equal(await c.audioSet({ volume: 0.25 }), 'ok');
    assert.equal(await c.audioSet({ muted: true }), 'ok');
    assert.equal(await c.audioSet({ micMuted: true }), 'ok');
    assert.equal(await c.audioSet({ session: { pid: 4242, volume: 0.5 } }), 'ok');
    for (const bad of [{ volume: 1.5 }, { volume: -0.1 }, { volume: NaN }, { volume: '0.5' }, { muted: 'yes' }, { micMuted: 1 }, {}, { volume: 0.5, muted: true }, { session: { pid: 99, volume: 0.5 } }, { session: { pid: '4242', volume: 0.5 } }, { session: { pid: 4242, volume: 2 } }, { session: null }]) {
      assert.equal(await c.audioSet(bad as Record<string, unknown>), 'bad-request', JSON.stringify(bad));
    }
    // only whole, checked numbers ever reached the helper
    for (const l of h.lines) assert.match(l, /^(state|vol \d\.\d{3}|mute [01]|mic [01]|svol 4242 \d\.\d{3})$/);
    c.close();
  });

  it('is rate-limited', async () => {
    const { c } = make();
    let limited = false;
    for (let i = 0; i < 100; i++) if ((await c.audioSet({ volume: 0.5 })) === 'rate-limited') limited = true;
    assert.ok(limited);
    c.close();
  });
});

describe('push-to-talk and panic mute', () => {
  /** A helper whose microphone and speakers really change, so the tests can check what state the PC ends up in. */
  const live = () => {
    const pc = { mic: true, muted: false };
    const lines: string[] = [];
    const launch: Launcher = () => {
      let onLine: (l: string) => void = () => {};
      const proc: Proc = {
        write: (l) => {
          lines.push(l);
          const [c, v] = l.split(' ');
          if (c === 'mic' || c === 'ptt') pc.mic = c === 'mic' ? v === '1' : v !== '1';
          if (c === 'mute') pc.muted = v === '1';
          setImmediate(() => onLine(c === 'state' ? JSON.stringify({ volume: 0.5, muted: pc.muted, micMuted: pc.mic, sessions: [] }) : '{"ok":true}'));
        },
        onLine: (cb) => { onLine = cb; setImmediate(() => cb('{"ready":true}')); },
        onExit: () => {},
        kill: () => {},
      };
      return proc;
    };
    return { pc, lines, c: new PcControls({ config: { audio: true }, listed: () => [], audio: new AudioBridge({ launch, platform: 'win32' }), platform: 'win32', pttLeaseMs: 40, pttMaxMs: 150 }) };
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('opens the microphone while held and closes it on release', async () => {
    const { c, pc } = live();
    assert.deepEqual(await c.ptt(true), { result: 'ok', active: true, changed: true });
    assert.equal(pc.mic, false);
    assert.equal((await c.ptt(false)).changed, true);
    assert.equal(pc.mic, true);
    c.close();
  });

  it('closes the microphone by itself when the phone stops renewing', async () => {
    const { c, pc } = live();
    await c.ptt(true);
    await wait(15); assert.equal((await c.ptt(true)).active, true);
    assert.equal(pc.mic, false);
    await wait(90);
    assert.equal(pc.mic, true);
    c.close();
  });

  it('ends a hold that runs past the limit, even if it keeps being renewed', async () => {
    const { c, pc } = live();
    await c.ptt(true);
    let last = true;
    for (let i = 0; i < 12 && last; i++) { await wait(20); last = !!(await c.ptt(true)).active; }
    assert.equal(last, false);
    assert.equal(pc.mic, true);
    c.close();
  });

  it('leaves a microphone that was already live alone', async () => {
    const { c, pc } = live();
    pc.mic = false;
    assert.equal((await c.ptt(true)).active, false);
    await c.ptt(false);
    assert.equal(pc.mic, false);
    c.close();
  });

  it('panic mutes everything, ends a hold, blocks a new one, and restores what was there', async () => {
    const { c, pc } = live();
    await c.ptt(true);
    assert.equal(await c.audioSet({ panic: true }), 'ok');
    assert.deepEqual(pc, { mic: true, muted: true });
    assert.equal((await c.ptt(true)).active, false);
    assert.equal(pc.mic, true);
    const s = await c.audioState();
    assert.ok(s.result === 'ok' && s.state.panicked);
    assert.equal(await c.audioSet({ panic: false }), 'ok');
    assert.equal(pc.muted, true); // a hold was open, so the earlier state is unknown: stays muted rather than guessing
    c.close();
  });

  it('panic restore puts back the earlier speakers and microphone', async () => {
    const { c, pc } = live();
    pc.mic = false;
    await c.audioSet({ panic: true });
    assert.deepEqual(pc, { mic: true, muted: true });
    await c.audioSet({ panic: false });
    assert.deepEqual(pc, { mic: false, muted: false });
    c.close();
  });

  it('a panic sent while a hold is starting still leaves the microphone closed', async () => {
    const { c, pc } = live();
    const start = c.ptt(true);
    const panic = c.audioSet({ panic: true });
    await Promise.all([start, panic]);
    await wait(60);
    assert.equal(pc.mic, true);
    assert.equal(pc.muted, true);
    c.close();
  });

  it('refuses anything but true or false', async () => {
    const { c } = live();
    for (const v of ['1', 1, null, undefined, {}]) assert.equal((await c.ptt(v)).result, 'bad-request');
    assert.equal(await c.audioSet({ panic: 'yes' }), 'bad-request');
    c.close();
  });
});

describe('now playing and sound devices', () => {
  const dev = '{0.0.0.00000000}.{11111111-2222-3333-4444-555555555555}';
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)]).toString('base64');
  const helper = (cover = png) => {
    const lines: string[] = [];
    const launch: Launcher = () => {
      let onLine: (l: string) => void = () => {};
      const proc: Proc = {
        write: (l) => {
          lines.push(l);
          const c = l.split(' ')[0];
          const reply = c === 'now' ? JSON.stringify({ players: [{ id: 'Spotify.exe', status: 'Playing' }, { id: 'bad id; rm', status: 'Paused' }], current: { id: 'Spotify.exe', status: 'Playing', title: 'ready', artist: 'A\u0007B', album: 'C', position: 10, duration: 200, at: 5, canSeek: true, canNext: true, canPrev: false, canToggle: true, hasCover: true } })
            : c === 'cover' ? JSON.stringify({ cover })
            : c === 'devs' ? JSON.stringify({ outputs: [{ id: dev, name: 'Headphones', isDefault: true }, { id: 'evil', name: 'x', isDefault: false }], inputs: [] })
            : '{"ok":true}';
          setImmediate(() => onLine(reply));
        },
        onLine: (cb) => { onLine = cb; setImmediate(() => cb('{"ready":true}')); },
        onExit: () => {},
        kill: () => {},
      };
      return proc;
    };
    return { lines, h: new MediaHelper({ launch, platform: 'win32' }) };
  };
  const controls = (config: Record<string, boolean>, h = helper()) => ({ h, c: new PcControls({ config, listed: () => [], mediaHelper: h.h, platform: 'win32' }) });

  it('is off unless turned on, separately', async () => {
    const { c } = controls({});
    assert.equal(c.info.nowPlaying, undefined);
    assert.equal((await c.nowPlaying()).result, 'disabled');
    assert.equal(await c.nowControl({ action: 'toggle' }), 'disabled');
    assert.equal((await c.soundDevices()).result, 'disabled');
    assert.equal(await c.setSoundDevice(dev), 'disabled');
    const only = controls({ nowPlaying: true });
    assert.equal((await only.c.nowPlaying()).result, 'ok');
    assert.equal((await only.c.soundDevices()).result, 'disabled');
    only.c.close();
  });

  it('a song called "ready" is an answer, and odd ids and characters are dropped', async () => {
    const { h } = helper();
    const n = await h.nowPlaying();
    assert.equal(n.track?.title, 'ready');
    assert.equal(n.track?.artist, 'A B');
    assert.equal(n.track?.playerName, 'Spotify');
    assert.deepEqual(n.players.map((p) => p.id), ['Spotify.exe']);
    h.stop();
  });

  it('accepts a fixed set of actions, and a seek only inside the track', async () => {
    const t = helper();
    const { c } = controls({ nowPlaying: true }, t);
    assert.equal(await c.nowControl({ action: 'toggle' }), 'ok');
    assert.equal(await c.nowControl({ action: 'seek', position: 42.26 }), 'ok');
    assert.equal(await c.nowControl({ action: 'seek', position: 500 }), 'failed');
    for (const bad of [{}, { action: 'stop' }, { action: 'seek' }, { action: 'seek', position: -1 }, { action: 'seek', position: '5' }, { action: 'next', position: 5 }, { action: 'next', player: 'Spotify.exe' }, { player: 5 }]) {
      assert.equal(await c.nowControl(bad as Record<string, unknown>), 'bad-request', JSON.stringify(bad));
    }
    assert.ok(t.lines.includes('act Spotify.exe seek 42.3'));
    for (const l of t.lines) assert.match(l, /^(now (-|Spotify\.exe)|act Spotify\.exe (toggle|seek \d+\.\d))$/);
    c.close();
  });

  it('only lets a listed player be chosen, with nothing else reaching the helper', async () => {
    const t = helper();
    const { c } = controls({ nowPlaying: true }, t);
    assert.equal(await c.nowControl({ player: 'Spotify.exe' }), 'ok');
    assert.equal(await c.nowControl({ player: 'Other.exe' }), 'bad-request');
    assert.equal(await c.nowControl({ player: 'x y; quit' }), 'bad-request');
    assert.ok(!t.lines.some((l) => l.includes('Other') || l.includes('quit')));
    c.close();
  });

  it('serves a cover only when it is a real image for the current track', async () => {
    const t = helper();
    const key = (await t.h.nowPlaying()).track!.coverKey!;
    assert.equal((await t.h.coverArt(key))?.type, 'image/png');
    assert.equal(await t.h.coverArt('AAAAAAAAAAAAAAAA'), null);
    t.h.stop();
    const svg = helper(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>').toString('base64'));
    const k2 = (await svg.h.nowPlaying()).track!.coverKey!;
    assert.equal(await svg.h.coverArt(k2), null);
    svg.h.stop();
    assert.equal(imageType(Buffer.from('<svg></svg>   ')), null);
  });

  it('switches only to a device the PC just listed', async () => {
    const t = helper();
    const { c } = controls({ audioDevices: true }, t);
    assert.equal(await c.setSoundDevice(dev), 'ok');
    assert.ok(t.lines.includes(`setdev ${dev}`));
    for (const bad of ['evil', `${dev} quit`, '{0.0.0.00000000}.{99999999-2222-3333-4444-555555555555}', 5, null]) assert.equal(await c.setSoundDevice(bad), 'bad-request', String(bad));
    assert.equal(t.lines.filter((l) => l.startsWith('setdev')).length, 1);
    c.close();
  });

  it('the helper program is fixed text that fits on a command line', () => {
    const s = mediaScript();
    assert.ok(!/Invoke-Expression|iex |Start-Process|DownloadString|Invoke-WebRequest/i.test(s));
    assert.ok(Buffer.from(s, 'utf16le').toString('base64').length < 30_000);
    assert.equal(PLAYER_RE.test('a b'), false);
    assert.equal(DEVICE_RE.test(`${dev}\nquit`), false);
  });
});

describe('camera access switch', () => {
  const run = (log: string[], query = '    Value    REG_SZ    Allow\r\n') => async (file: string, args: string[]) => { log.push([file, ...args].join(' ')); return args[0] === 'query' ? query : ''; };

  it('reads and writes the per-user setting with fixed arguments', async () => {
    const log: string[] = [];
    const ca = new CameraAccess({ exec: run(log), platform: 'win32', env: { SystemRoot: 'C:\\Windows' } });
    assert.equal(await ca.get(), 'allowed');
    await ca.set(false);
    await ca.set(true);
    assert.match(log[1]!, /reg\.exe add HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam \/v Value \/t REG_SZ \/d Deny \/f$/);
    assert.match(log[2]!, /\/d Allow \/f$/);
    assert.equal(parseConsent('    Value    REG_SZ    Deny'), 'blocked');
    assert.equal(parseConsent('nothing'), null);
  });

  it('blocking is one step; allowing again needs a fresh confirmation that works once', async () => {
    const log: string[] = [];
    let t = 0;
    const c = new PcControls({ config: { cameraAccess: true }, listed: () => [], now: () => t, platform: 'win32', cameraAccess: new CameraAccess({ exec: run(log), platform: 'win32' }) });
    assert.equal((await c.cameraAccessSet(false)).result, 'ok');
    assert.equal((await c.cameraAccessSet('yes')).result, 'bad-request');
    const first = await c.cameraAccessSet(true);
    assert.equal(first.result, 'needs-confirm');
    assert.equal(log.filter((l) => l.includes('/d Allow')).length, 0); // nothing changed yet
    assert.equal((await c.cameraAccessSet(true, 'forged')).result, 'bad-confirm');
    assert.equal((await c.cameraAccessSet(true, first.confirm)).result, 'ok'); // a forged try spends nothing
    assert.equal((await c.cameraAccessSet(true, first.confirm)).result, 'bad-confirm'); // single use
    const third = await c.cameraAccessSet(true);
    t += 6000;
    assert.equal((await c.cameraAccessSet(true, third.confirm)).result, 'bad-confirm'); // expired
  });

  it('is off unless enabled and unsupported off Windows', async () => {
    const off = new PcControls({ config: {}, listed: () => [] });
    assert.equal((await off.cameraAccessSet(false)).result, 'disabled');
    const linux = new PcControls({ config: { cameraAccess: true }, listed: () => [], platform: 'linux', cameraAccess: new CameraAccess({ platform: 'linux' }) });
    assert.equal((await linux.cameraAccessSet(false)).result, 'unsupported');
  });
});

describe('container controls', () => {
  const make = (config: { enabled?: boolean; allow?: string[] }, log: string[], fail = false) => {
    let t = 0;
    const c = new PcControls({
      config: { docker: config }, listed: () => [], now: () => t, containers: () => ['web', 'db', 'cache'],
      exec: async (f, a) => { log.push([f, ...a].join(' ')); if (fail) throw new Error('boom'); return ''; },
    });
    return { c, tick: (ms: number) => { t += ms; } };
  };

  it('does nothing unless enabled', async () => {
    const log: string[] = [];
    const { c } = make({}, log);
    assert.equal(c.info.docker, false);
    assert.equal((await c.docker('web', 'stop')).result, 'disabled');
    assert.deepEqual(log, []);
  });

  it('needs the name to be listed, a real action, and a single-use confirmation', async () => {
    const log: string[] = [];
    const { c } = make({ enabled: true }, log);
    assert.equal((await c.docker('web; rm -rf /', 'stop')).result, 'bad-request');
    assert.equal((await c.docker('--help', 'stop')).result, 'bad-request');
    assert.equal((await c.docker('web', 'rm')).result, 'bad-request');
    assert.equal((await c.docker('ghost', 'stop')).result, 'not-listed');
    const first = await c.docker('web', 'stop');
    assert.equal(first.result, 'needs-confirm');
    assert.equal((await c.docker('web', 'restart', first.confirm)).result, 'bad-confirm'); // a token is for one name and one action
    const second = await c.docker('web', 'stop');
    assert.equal((await c.docker('web', 'stop', second.confirm)).result, 'ok');
    assert.deepEqual(log, ['docker stop web']);
    assert.equal((await c.docker('web', 'stop', second.confirm)).result, 'bad-confirm');
  });

  it('honours an allow list, reports a failure, and is rate-limited', async () => {
    const log: string[] = [];
    const { c } = make({ enabled: true, allow: ['DB'] }, log);
    assert.equal((await c.docker('web', 'stop')).result, 'not-allowed');
    const ok = await c.docker('db', 'start');
    assert.equal((await c.docker('db', 'start', ok.confirm)).result, 'ok');
    const failing = make({ enabled: true }, [], true);
    const f = await failing.c.docker('web', 'stop');
    assert.equal((await failing.c.docker('web', 'stop', f.confirm)).result, 'failed');
    const log2: string[] = [];
    const lim = make({ enabled: true }, log2);
    let limited = false;
    for (let i = 0; i < 8; i++) { const a = await lim.c.docker('web', 'restart'); if ((await lim.c.docker('web', 'restart', a.confirm)).result === 'rate-limited') limited = true; }
    assert.ok(limited);
  });
});

describe('device batteries', () => {
  it('reads a list, a single object, or nothing, and keeps only sane values', () => {
    assert.deepEqual(parseBatteries('[{"name":"Headset","percent":80},{"name":"Mouse","percent":23}]'), [{ name: 'Headset', percent: 80 }, { name: 'Mouse', percent: 23 }]);
    assert.deepEqual(parseBatteries('{"name":"Keyboard","percent":55}'), [{ name: 'Keyboard', percent: 55 }]);
    assert.deepEqual(parseBatteries('[]'), []);
    assert.deepEqual(parseBatteries('garbage'), []);
    assert.deepEqual(parseBatteries('[{"name":"x","percent":250},{"name":"","percent":5},{"percent":1}]'), []);
    assert.equal(parseBatteries('[{"name":"A\\u0000B","percent":10}]')[0]!.name, 'AB');
  });

  it('samples with a fixed command and keeps its last good answer when it fails', async () => {
    const calls: string[] = [];
    let ok = true;
    const d = new DeviceBatteries({ platform: 'win32', exec: async (f, a) => { calls.push([f, ...a.slice(0, 2)].join(' ')); if (!ok) throw new Error('nope'); return '[{"name":"Headset","percent":80}]'; }, log: () => {} });
    await d.sample();
    ok = false;
    await d.sample();
    assert.deepEqual(d.latest().deviceBatteries, [{ name: 'Headset', percent: 80 }]);
    assert.match(calls[0]!, /powershell\.exe -NoProfile -NonInteractive/);
    const lin = new DeviceBatteries({ platform: 'linux', exec: async () => { throw new Error('should not run'); } });
    await lin.sample();
    assert.deepEqual(lin.latest().deviceBatteries, []);
  });
});

// ---------------------------------------------------------------- the HTTP routes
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

describe('device control routes', () => {
  let agent: Agent; let port: number; let dir: string; let admin: string; let device: string; let webhook: string;
  const ran: string[] = [];
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pbsafe-devctl-'));
    const h = fakeHelper();
    const controls = new PcControls({
      config: { audio: true, cameraAccess: true, docker: { enabled: true } }, listed: () => [], platform: 'win32',
      audio: new AudioBridge({ launch: h.launch, platform: 'win32' }),
      cameraAccess: new CameraAccess({ platform: 'win32', exec: async (f, a) => { ran.push([f, ...a].join(' ')); return a[0] === 'query' ? '    Value    REG_SZ    Allow' : ''; } }),
      containers: () => ['web'],
      exec: async (f, a) => { ran.push([f, ...a].join(' ')); return ''; },
    });
    agent = createAgent({ dataDir: dir, controls, maxAuthFailures: 1000, runner: async () => {}, shortcuts: [] });
    port = await agent.listen();
    admin = readFileSync(join(dir, 'admin.key'), 'utf8').trim();
    device = agent.credentials.create('device', 'phone').secret;
    webhook = agent.credentials.create('webhook', 'ci').secret;
  });
  after(() => agent.close());

  it('sound: the phone can read and set, a webhook key cannot, and bad input is refused', async () => {
    assert.equal((await call(port, { path: '/api/audio' })).status, 401);
    assert.equal((await call(port, { path: '/api/audio', token: webhook })).status, 403);
    const s = await call(port, { path: '/api/audio', token: device });
    assert.equal(s.status, 200);
    assert.equal(s.body.volume, 0.4);
    assert.deepEqual((await call(port, { path: '/api/audio/level', token: device })).body, { level: [0.25, 0.5] });
    assert.equal((await call(port, { method: 'POST', path: '/api/audio', token: device, body: { volume: 0.6 } })).status, 200);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio', token: device, body: { volume: 9 } })).status, 400);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio', token: webhook, body: { volume: 0.6 } })).status, 403);
  });

  it('camera access: allowing needs the hold, and every change is in the audit log', async () => {
    assert.equal((await call(port, { path: '/api/camera-access', token: device })).body.access, 'allowed');
    assert.equal((await call(port, { method: 'POST', path: '/api/camera-access', token: device, body: { allowed: false } })).status, 200);
    const first = await call(port, { method: 'POST', path: '/api/camera-access', token: device, body: { allowed: true } });
    assert.equal(first.status, 202);
    assert.equal((await call(port, { method: 'POST', path: '/api/camera-access', token: device, body: { allowed: true, confirm: 'forged' } })).status, 403);
    assert.equal((await call(port, { method: 'POST', path: '/api/camera-access', token: device, body: { allowed: true, confirm: first.body.confirm } })).status, 200);
    assert.equal((await call(port, { method: 'POST', path: '/api/camera-access', token: device, body: { allowed: true, confirm: first.body.confirm } })).status, 403); // single use
    const log = AuditLog.tail(agent.auditPath, 50).map((e) => `${e.action}`);
    assert.ok(log.includes('camera.access'));
    assert.ok(log.includes('camera.access.denied'));
  });

  it('containers: two steps, only listed names, and the exact command', async () => {
    assert.equal((await call(port, { method: 'POST', path: '/api/docker', token: device, body: { name: 'ghost', action: 'stop' } })).status, 404);
    assert.equal((await call(port, { method: 'POST', path: '/api/docker', token: device, body: { name: 'web; calc', action: 'stop' } })).status, 400);
    const first = await call(port, { method: 'POST', path: '/api/docker', token: device, body: { name: 'web', action: 'stop' } });
    assert.equal(first.status, 202);
    assert.equal((await call(port, { method: 'POST', path: '/api/docker', token: device, body: { name: 'web', action: 'stop', confirm: first.body.confirm } })).status, 200);
    assert.ok(ran.includes('docker stop web'));
    assert.ok(!ran.some((r) => /rm|calc/.test(r)));
  });
});

describe('now playing, device and push-to-talk routes', () => {
  const dev = '{0.0.0.00000000}.{11111111-2222-3333-4444-555555555555}';
  const mediaLaunch: Launcher = () => {
    let onLine: (l: string) => void = () => {};
    const proc: Proc = {
      write: (l) => {
        const c = l.split(' ')[0];
        const reply = c === 'now' ? JSON.stringify({ players: [{ id: 'Spotify.exe', status: 'Playing' }], current: { id: 'Spotify.exe', status: 'Playing', title: 'Song', artist: 'Band', album: '', position: 5, duration: 100, at: 1, canSeek: true, canNext: true, canPrev: true, canToggle: true, hasCover: false } })
          : c === 'devs' ? JSON.stringify({ outputs: [{ id: dev, name: 'Headphones', isDefault: true }], inputs: [] })
          : '{"ok":true}';
        setImmediate(() => onLine(reply));
      },
      onLine: (cb) => { onLine = cb; setImmediate(() => cb('{"ready":true}')); },
      onExit: () => {},
      kill: () => {},
    };
    return proc;
  };
  const start = async (config: Record<string, boolean>) => {
    const dir = mkdtempSync(join(tmpdir(), 'pbsafe-now-'));
    const controls = new PcControls({ config, listed: () => [], platform: 'win32', audio: new AudioBridge({ launch: fakeHelper().launch, platform: 'win32' }), mediaHelper: new MediaHelper({ launch: mediaLaunch, platform: 'win32' }) });
    const agent = createAgent({ dataDir: dir, controls, maxAuthFailures: 1000, runner: async () => {}, shortcuts: [] });
    const port = await agent.listen();
    return { agent, port, device: agent.credentials.create('device', 'phone').secret, webhook: agent.credentials.create('webhook', 'ci').secret };
  };

  it('are not there unless turned on', async () => {
    const { agent, port, device } = await start({});
    for (const path of ['/api/media/now', '/api/media/cover?k=AAAAAAAAAAAAAAAA', '/api/audio/devices']) assert.equal((await call(port, { path, token: device })).status, 404, path);
    assert.equal((await call(port, { method: 'POST', path: '/api/media/control', token: device, body: { action: 'toggle' } })).status, 404);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/devices', token: device, body: { id: dev } })).status, 404);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/ptt', token: device, body: { on: true } })).status, 404);
    agent.close();
  });

  it('need a phone key, refuse a webhook key, and check what they are sent', async () => {
    const { agent, port, device, webhook } = await start({ nowPlaying: true, audioDevices: true, audio: true });
    for (const path of ['/api/media/now', '/api/audio/devices']) {
      assert.equal((await call(port, { path })).status, 401, path);
      assert.equal((await call(port, { path, token: webhook })).status, 403, path);
    }
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/ptt', token: webhook, body: { on: true } })).status, 403);
    assert.equal((await call(port, { method: 'POST', path: '/api/media/control', token: webhook, body: { action: 'toggle' } })).status, 403);
    const n = await call(port, { path: '/api/media/now', token: device });
    assert.equal(n.body.track.title, 'Song');
    assert.equal(typeof n.body.track.serverNow, 'number');
    assert.equal((await call(port, { method: 'POST', path: '/api/media/control', token: device, body: { action: 'seek', position: 20 } })).status, 200);
    assert.equal((await call(port, { method: 'POST', path: '/api/media/control', token: device, body: { action: 'format' } })).status, 400);
    assert.equal((await call(port, { path: '/api/media/cover?k=../../x', token: device })).status, 400);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/devices', token: device, body: { id: dev } })).status, 200);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/devices', token: device, body: { id: 'x' } })).status, 400);
    assert.equal((await call(port, { method: 'POST', path: '/api/audio/ptt', token: device, body: { on: 'yes' } })).status, 400);
    agent.close();
  });
});
