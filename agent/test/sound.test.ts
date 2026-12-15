import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SoundHub, type SoundProc } from '../src/sound.ts';

function fake() {
  let data: (c: Buffer) => void = () => {}, exit: () => void = () => {};
  const made = { starts: 0, kills: 0, send: (c: number[]) => data(Buffer.from(c)), die: () => exit() };
  const spawn = (): SoundProc => {
    made.starts++;
    return { onData: (cb) => { data = cb; }, onExit: (cb) => { exit = cb; }, kill: () => { made.kills++; } };
  };
  return { made, hub: new SoundHub(spawn) };
}

test('phones share one capture and it stops with the last one', () => {
  const { made, hub } = fake();
  const a = hub.subscribe({ data: () => {}, end: () => {} });
  const b = hub.subscribe({ data: () => {}, end: () => {} });
  assert.equal(made.starts, 1);
  a();
  assert.equal(made.kills, 0);
  b();
  assert.equal(made.kills, 1);
  assert.equal(hub.active, false);
});

test('chunks are cut at whole samples', () => {
  const { made, hub } = fake();
  const got: number[][] = [];
  hub.subscribe({ data: (c) => got.push([...c]), end: () => {} });
  made.send([1, 2, 3, 4, 5]);
  made.send([6, 7]);
  made.send([8]);
  assert.deepEqual(got, [[1, 2, 3, 4], [5, 6, 7, 8]]);
});

test('a capture that stops by itself ends every phone, and the next one starts again', () => {
  const { made, hub } = fake();
  let ended = 0;
  hub.subscribe({ data: () => {}, end: () => ended++ });
  hub.subscribe({ data: () => {}, end: () => ended++ });
  made.die();
  assert.equal(ended, 2);
  assert.equal(hub.active, false);
  hub.subscribe({ data: () => {}, end: () => {} });
  assert.equal(made.starts, 2);
});
