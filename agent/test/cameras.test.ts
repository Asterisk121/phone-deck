import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CameraHub, FrameSplitter, ffmpegArgs, type CamProc, type CamSpawner } from '../src/cameras.ts';
import { cameraUrlOk, describeChanges, validateConfig } from '../src/config.ts';
import { createAgent, type Agent } from '../src/server.ts';

const jpeg = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(n, 0x41), Buffer.from([0xff, 0xd9])]);

function fakeSpawner() {
  const procs: { file: string; args: string[]; push: (b: Buffer) => void; exit: () => void; killed: boolean }[] = [];
  const spawn: CamSpawner = (file, args) => {
    let data: (b: Buffer) => void = () => {};
    let exit: () => void = () => {};
    const rec = { file, args, push: (b: Buffer) => data(b), exit: () => exit(), killed: false };
    procs.push(rec);
    const proc: CamProc = { onData: (cb) => { data = cb; }, onExit: (cb) => { exit = cb; }, kill: () => { rec.killed = true; exit(); } };
    return proc;
  };
  return { spawn, procs };
}

describe('FrameSplitter', () => {
  it('cuts frames, even when they arrive in odd pieces', () => {
    const s = new FrameSplitter();
    const a = jpeg(10); const b = jpeg(20);
    const all = Buffer.concat([a, b]);
    const out: Buffer[] = [];
    for (let i = 0; i < all.length; i += 7) out.push(...s.push(all.subarray(i, i + 7)));
    assert.deepEqual(out.map((f) => f.length), [a.length, b.length]);
    assert.ok(out[0]!.equals(a) && out[1]!.equals(b));
  });
  it('drops junk and never grows without bound', () => {
    const s = new FrameSplitter();
    assert.deepEqual(s.push(Buffer.from('not a picture')), []);
    const big = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(2_500_000, 1)]);
    assert.deepEqual(s.push(big), []);
    assert.equal(s.push(jpeg(5)).length, 1);
  });
});

describe('CameraHub', () => {
  const items = [{ id: 'door', name: 'Front door', url: 'rtsp://user:secret@192.168.1.20/stream' }, { id: 'yard', name: 'Yard', url: 'rtsp://192.168.1.21/s' }, { id: 'hall', name: 'Hall', url: 'rtsp://192.168.1.22/s' }];

  it('lists names only', () => {
    const hub = new CameraHub({ items, spawn: fakeSpawner().spawn });
    assert.deepEqual(hub.list(), [{ id: 'door', name: 'Front door' }, { id: 'yard', name: 'Yard' }, { id: 'hall', name: 'Hall' }]);
    assert.ok(!JSON.stringify(hub.list()).includes('secret'));
  });

  it('starts ffmpeg with fixed arguments and shares one process between viewers', () => {
    const f = fakeSpawner();
    const hub = new CameraHub({ items, spawn: f.spawn, ffmpeg: 'ffmpeg' });
    const got: number[] = [];
    const a = hub.subscribe('door', (fr) => got.push(fr.length), () => {});
    const b = hub.subscribe('door', (fr) => got.push(fr.length), () => {});
    assert.ok(a.ok && b.ok);
    assert.equal(f.procs.length, 1);
    assert.deepEqual(f.procs[0]!.args, ffmpegArgs(items[0]!.url));
    assert.ok(f.procs[0]!.args.includes('-an')); // never audio
    f.procs[0]!.push(jpeg(9));
    assert.deepEqual(got, [13, 13]);
    // a late viewer gets the last picture at once
    hub.subscribe('door', (fr) => got.push(fr.length), () => {});
    assert.equal(got.length, 3);
    hub.close();
  });

  it('refuses unknown cameras and more than two at once', () => {
    const f = fakeSpawner();
    const hub = new CameraHub({ items, spawn: f.spawn });
    assert.deepEqual(hub.subscribe('ghost', () => {}, () => {}), { ok: false, reason: 'unknown' });
    assert.ok(hub.subscribe('door', () => {}, () => {}).ok);
    assert.ok(hub.subscribe('yard', () => {}, () => {}).ok);
    assert.deepEqual(hub.subscribe('hall', () => {}, () => {}), { ok: false, reason: 'busy' });
    hub.close();
  });

  it('stops ffmpeg when the last viewer leaves, and tells viewers when it dies', async () => {
    const f = fakeSpawner();
    const logs: string[] = [];
    const hub = new CameraHub({ items, spawn: f.spawn, idleMs: 20, log: (m) => logs.push(m) });
    const s = hub.subscribe('door', () => {}, () => {});
    assert.ok(s.ok);
    if (s.ok) s.unsubscribe();
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(f.procs[0]!.killed, true);
    assert.equal(hub.active, 0);

    let ended = 0;
    hub.subscribe('yard', () => {}, () => { ended++; });
    f.procs[1]!.exit();
    assert.equal(ended, 1);
    assert.equal(hub.active, 0);
    // the log says what happened but never the address or its password
    assert.ok(logs.length > 0);
    assert.ok(!logs.join('\n').includes('secret') && !logs.join('\n').includes('192.168'));
  });
});

describe('camera settings', () => {
  it('accepts only private, loopback and link-local streams', () => {
    for (const ok of ['rtsp://192.168.0.9/s', 'rtsps://10.1.2.3:322/x', 'rtsp://172.16.0.1/x', 'rtsp://169.254.1.1/x', 'rtsp://127.0.0.1/x', 'rtsp://cam.local/x', 'rtsp://u:p@192.168.1.5/x']) assert.equal(cameraUrlOk(ok), true, ok);
    for (const bad of ['rtsp://8.8.8.8/x', 'rtsp://example.com/x', 'http://192.168.1.5/x', 'file:///c:/x', 'rtsp://172.32.0.1/x', 'rtsp://192.168.1.999/x', 'rtsp://192.168.1.5/x\n-i /etc', 'nonsense']) assert.equal(cameraUrlOk(bad), false, bad);
  });

  it('validates the list and keeps the address out of the change summary', () => {
    const v = validateConfig({ controls: { audio: true, cameraAccess: true, docker: { enabled: true, allow: ['web'] } }, stats: { deviceBatteries: true }, cameras: { path: 'C:\\tools\\ffmpeg.exe', items: [{ id: 'door', name: 'Door', url: 'rtsp://u:pw@192.168.1.4/s' }, { id: 'door', name: 'Dup', url: 'rtsp://192.168.1.5/s' }, { id: 'pub', name: 'Public', url: 'rtsp://8.8.8.8/s' }] } }, { mainPort: 8765 });
    assert.equal(v.config.cameras!.items!.length, 1);
    assert.ok(v.errors.some((e) => e.includes('"door" is used twice')));
    assert.ok(v.errors.some((e) => e.includes('cameras.items[2].url')));
    assert.equal(v.config.controls!.audio, true);
    assert.deepEqual(v.config.controls!.docker, { enabled: true, allow: ['web'] });
    assert.equal(validateConfig({ cameras: { items: new Array(5).fill({ id: 'a', name: 'a', url: 'rtsp://192.168.1.1/' }) } }, { mainPort: 8765 }).errors.length > 0, true);
    assert.ok(validateConfig({ controls: { docker: { allow: ['a; b'] } } }, { mainPort: 8765 }).errors.length > 0);

    const ch = describeChanges({}, v.config);
    const text = ch.map((c) => c.text).join('\n');
    assert.ok(!text.includes('pw') && !text.includes('192.168'));
    for (const area of ['Cameras']) assert.ok(ch.some((c) => c.area === area && c.danger));
    assert.ok(ch.some((c) => c.text.startsWith('audio') && c.danger));
    assert.ok(ch.some((c) => c.text.startsWith('cameraAccess') && c.danger));
    assert.ok(ch.some((c) => c.text.startsWith('docker.enabled') && c.danger));
    // turning things off is never flagged (dropping an allow list is: it would allow every container)
    const off = describeChanges(v.config, {});
    assert.ok(off.filter((c) => c.area !== 'Cameras' && !c.text.startsWith('docker.allow')).every((c) => !c.danger));
  });
});

// ---------------------------------------------------------------- the stream route
function open(port: number, path: string, token?: string): Promise<{ status: number; type: string; first: Promise<Buffer>; close: () => void }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: `127.0.0.1:${port}` };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
      const first = new Promise<Buffer>((r) => res.once('data', (d: Buffer) => r(d)));
      resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type']), first, close: () => req.destroy() });
      if ((res.statusCode ?? 0) >= 400) res.resume();
    });
    req.on('error', () => {});
    req.on('error', reject);
    req.end();
  });
}

describe('camera stream route', () => {
  let agent: Agent; let port: number; let device: string; let webhook: string; let dir: string;
  const f = fakeSpawner();
  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'pbsafe-cam-'));
    const cameras = new CameraHub({ items: [{ id: 'door', name: 'Door', url: 'rtsp://u:topsecret@192.168.1.4/s' }], spawn: f.spawn });
    agent = createAgent({ dataDir: dir, cameras, maxAuthFailures: 1000, runner: async () => {}, shortcuts: [] });
    port = await agent.listen();
    device = agent.credentials.create('device', 'phone').secret;
    webhook = agent.credentials.create('webhook', 'ci').secret;
    readFileSync(join(dir, 'admin.key'));
  });
  after(() => agent.close());

  it('needs a device or admin key', async () => {
    assert.equal((await open(port, '/api/camera/door/stream')).status, 401);
    assert.equal((await open(port, '/api/camera/door/stream', webhook)).status, 403);
    assert.equal((await open(port, '/api/camera/ghost/stream', device)).status, 404);
  });

  it('streams frames as multipart JPEGs, never shows the address, and stops when the phone leaves', async () => {
    const r = await open(port, '/api/camera/door/stream', device);
    assert.equal(r.status, 200);
    assert.match(r.type, /^multipart\/x-mixed-replace; boundary=/);
    await new Promise((x) => setTimeout(x, 20));
    f.procs[0]!.push(jpeg(30));
    const chunk = await r.first;
    assert.match(chunk.toString('latin1'), /^--pbframe\r\nContent-Type: image\/jpeg\r\nContent-Length: 34/);
    r.close();
    // the camera list in the state carries names only
    const st = await new Promise<string>((res) => {
      request({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: `127.0.0.1:${port}`, Authorization: `Bearer ${device}` } }, (resp) => { let d = ''; resp.on('data', (c) => (d += c)); resp.on('end', () => res(d)); }).end();
    });
    assert.deepEqual(JSON.parse(st).cameras, [{ id: 'door', name: 'Door' }]);
    assert.ok(!st.includes('topsecret'));
  });
});

describe('the PC screen (Mirror)', () => {
  it('builds fixed ffmpeg arguments from numbers only, kept in range', async () => {
    const { screenArgs } = await import('../src/cameras.ts');
    const a = screenArgs(0);
    assert.ok(a.includes('ddagrab=output_idx=0:framerate=12,hwdownload,format=bgra,scale=1280:-2'));
    assert.deepEqual(a.slice(-5), ['-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1']);
    assert.ok(screenArgs(99, 99999, 999).includes('ddagrab=output_idx=7:framerate=30,hwdownload,format=bgra,scale=2560:-2'));
    assert.ok(screenArgs(-3, 10, 0).includes('ddagrab=output_idx=0:framerate=2,hwdownload,format=bgra,scale=320:-2'));
    // a display on another graphics card: the card is handed to ddagrab, output numbers count within that card
    const other = screenArgs(0, 1280, 30, 1).join(' ');
    assert.match(other, /-init_hw_device d3d11va=pd:1 -filter_hw_device pd -filter_complex ddagrab=output_idx=0:/);
    assert.ok(!screenArgs(0).includes('-init_hw_device'));
  });
  it('is off unless turned on in the config, and turning it on needs confirming', async () => {
    assert.equal(validateConfig({ controls: { screen: true } }, { mainPort: 8765 }).config.controls?.screen, true);
    assert.equal(validateConfig({ controls: { screen: 'yes' } }, { mainPort: 8765 }).errors.length, 1);
    assert.ok(describeChanges({}, { controls: { screen: true } }).some((c) => c.danger));
  });
});
