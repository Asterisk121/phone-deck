import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MicHub, type MicProc } from '../src/mic.ts';
import { createAgent } from '../src/server.ts';

test('one phone at a time; the helper is kept briefly for the next request', async () => {
  const made: { sent: number; ended: boolean; die: () => void }[] = [];
  const hub = new MicHub((): MicProc => {
    let exit = () => {};
    const p = { sent: 0, ended: false, die: () => exit() };
    made.push(p);
    return { write: (c) => { p.sent += c.length; }, onExit: (cb) => { exit = cb; }, end: () => { p.ended = true; } };
  }, async () => true, 30);
  let gone = 0;
  const first = hub.open(() => gone++)!;
  assert.equal(hub.open(() => {}), null);
  first.write(Buffer.alloc(4));
  first.close();
  first.write(Buffer.alloc(4));
  const again = hub.open(() => gone++)!;
  assert.deepEqual([made.length, made[0]!.sent, made[0]!.ended], [1, 4, false]);
  again.close();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(made[0]!.ended, true);
  assert.ok(hub.open(() => gone++));
  made[0]!.die(); // the old helper ending late changes nothing
  assert.equal(hub.busy, true);
  made[1]!.die();
  assert.deepEqual([hub.busy, gone], [false, 1]);
});

test('the upload reaches the microphone, and a second phone is refused', async () => {
  let heard = 0, ended = false;
  const hub = new MicHub((): MicProc => ({ write: (c) => { heard += c.length; }, onExit: () => {}, end: () => { ended = true; } }), async () => true);
  const agent = createAgent({ dataDir: mkdtempSync(join(tmpdir(), 'pd-mic-')), shortcuts: [], runner: async () => {}, port: 0, mic: hub });
  const base = `http://127.0.0.1:${await agent.listen()}`;
  const headers = { Authorization: `Bearer ${agent.credentials.create('device', 'phone').secret}` };
  try {
    assert.equal((await fetch(`${base}/api/mic/stream`, { method: 'POST', body: 'x' })).status, 401);
    let finish = () => {};
    const talking = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(1920)); finish = () => c.close(); } });
    const first = fetch(`${base}/api/mic/stream`, { method: 'POST', headers, body: talking, duplex: 'half' } as RequestInit);
    for (let i = 0; i < 100 && !heard; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(heard, 1920);
    assert.equal((await fetch(`${base}/api/mic/stream`, { method: 'POST', headers, body: 'xx' })).status, 409);
    finish();
    assert.equal((await first).status, 200);
    assert.equal(hub.busy, false);
    assert.equal(ended, false); // kept for the next request
  } finally { await agent.close(); }
});
