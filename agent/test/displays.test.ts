import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDisplays, pickDisplay, type Display } from '../src/displays.ts';

const d = (n: number, extra: Partial<Display> = {}): Display => ({ name: `\\\\.\\DISPLAY${n}`, width: 1920, height: 1080, primary: false, virtual: false, output: n - 1, card: 0, ...extra });
const main = d(1, { primary: true }), real = d(2), made = d(3, { virtual: true });

test('a virtual display is preferred over a real second screen', () => {
  assert.equal(pickDisplay([main, real, made], undefined, false), made);
  assert.equal(pickDisplay([main, real], undefined, false), real);
});

test('the chosen display wins; a choice that is gone or is the main screen falls back', () => {
  assert.equal(pickDisplay([main, real, made], real.name, false), real);
  assert.equal(pickDisplay([main, real, made], '\\\\.\\DISPLAY9', false), made);
  assert.equal(pickDisplay([main, real], main.name, false), real);
});

test('the main screen only when allowed and alone', () => {
  assert.equal(pickDisplay([main], undefined, false), null);
  assert.equal(pickDisplay([main], undefined, true), main);
  assert.equal(pickDisplay([main, d(2, { output: -1 })], undefined, true), null);
});

test('only well-formed displays are read', () => {
  const read = parseDisplays(JSON.stringify([{ name: '\\\\.\\DISPLAY2', width: 2400, height: 1080, primary: false, adapter: 'Virtual Display Driver', card: 1, output: 0 }, { name: "x'; calc", width: 1920, height: 1080 }]));
  assert.deepEqual(read, [{ name: '\\\\.\\DISPLAY2', width: 2400, height: 1080, primary: false, virtual: true, output: 0, card: 1 }]);
  assert.deepEqual(parseDisplays('nonsense'), []);
});
