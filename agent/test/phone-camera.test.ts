import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FrameReader, MAX_FRAME, PhoneCameraHub } from '../src/camera.ts';
import { createAgent } from '../src/server.ts';

const jpeg = (n: number, tag = 1): Buffer => Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(n - 2, tag)]);
const framed = (j: Buffer): Buffer => { const h = Buffer.alloc(4); h.writeUInt32BE(j.length, 0); return Buffer.concat([h, j]); };

test('frames are cut out of any chunking, and anything else is refused', () => {
  const got: number[] = [];
  const r = new FrameReader((j) => got.push(j.length));
  const stream = Buffer.concat([framed(jpeg(10)), framed(jpeg(300)), framed(jpeg(7))]);
  for (let i = 0; i < stream.length; i += 3) assert.equal(r.push(stream.subarray(i, i + 3)), true);
  assert.deepEqual(got, [10, 300, 7]);
  const huge = Buffer.alloc(4); huge.writeUInt32BE(MAX_FRAME + 1, 0);
  assert.equal(new FrameReader(() => {}).push(huge), false);
  assert.equal(new FrameReader(() => {}).push(framed(Buffer.from('not a picture'))), false);
  const zero = new FrameReader(() => {});
  assert.equal(zero.push(Buffer.alloc(4)), false);
  assert.equal(zero.push(framed(jpeg(10))), false); // after a bad frame nothing more is taken
});

const pipeName = () => String.raw`\\.\pipe\PhoneDeckCameraTest${process.pid}${Date.now()}`;
const readFrame = (sock: ReturnType<typeof connect>): Promise<Buffer> => new Promise((done) => {
  let held = Buffer.alloc(0);
  const on = (c: Buffer) => {
    held = Buffer.concat([held, c]);
    if (held.length >= 4 && held.length >= 4 + held.readUInt32LE(0)) { sock.off('data', on); done(held.subarray(4, 4 + held.readUInt32LE(0))); }
  };
  sock.on('data', on);
});

test('the camera pipe gets the latest picture at once and every new one after', { skip: process.platform !== 'win32' }, async () => {
  const hub = new PhoneCameraHub(pipeName());
  assert.equal(await hub.listen(), true);
  try {
    hub.push(jpeg(50, 7));
    const sock = connect(hub.pipe);
    const first = await readFrame(sock);
    assert.deepEqual([first.length, first[2]], [50, 7]);
    hub.push(jpeg(80, 9));
    const next = await readFrame(sock);
    assert.deepEqual([next.length, next[2]], [80, 9]);
    sock.destroy();
  } finally { await hub.close(); }
});

test('the upload feeds the pipe, a second phone is refused, a bad stream is refused', { skip: process.platform !== 'win32' }, async () => {
  const hub = new PhoneCameraHub(pipeName());
  assert.equal(await hub.listen(), true);
  const agent = createAgent({ dataDir: mkdtempSync(join(tmpdir(), 'pd-cam-')), shortcuts: [], runner: async () => {}, port: 0, camera: hub });
  const base = `http://127.0.0.1:${await agent.listen()}`;
  const headers = { Authorization: `Bearer ${agent.credentials.create('device', 'phone').secret}` };
  try {
    assert.equal((await fetch(`${base}/api/camera/stream`, { method: 'POST', body: 'x' })).status, 401);
    const sock = connect(hub.pipe);
    let finish = () => {};
    const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(framed(jpeg(64, 5))); finish = () => c.close(); } });
    const first = fetch(`${base}/api/camera/stream`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
    const frame = await readFrame(sock);
    assert.deepEqual([frame.length, frame[2]], [64, 5]);
    assert.equal((await fetch(`${base}/api/camera/stream`, { method: 'POST', headers, body: 'xx' })).status, 409);
    finish();
    assert.equal((await first).status, 200);
    assert.equal(hub.busy, false);
    assert.equal((await fetch(`${base}/api/camera/stream`, { method: 'POST', headers, body: 'this is not frames' })).status, 400);
    sock.destroy();
  } finally { await agent.close(); await hub.close(); }
});

test('with the switch off the route says so', async () => {
  const agent = createAgent({ dataDir: mkdtempSync(join(tmpdir(), 'pd-cam-')), shortcuts: [], runner: async () => {}, port: 0 });
  const base = `http://127.0.0.1:${await agent.listen()}`;
  try {
    const headers = { Authorization: `Bearer ${agent.credentials.create('device', 'phone').secret}` };
    assert.equal((await fetch(`${base}/api/camera/stream`, { method: 'POST', headers, body: 'x' })).status, 404);
  } finally { await agent.close(); }
});
