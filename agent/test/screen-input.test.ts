import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanEvents, toLine } from '../src/screen-input.ts';

test('only well-formed touch events reach the helper, as plain numbers', () => {
  const ok = cleanEvents([
    { t: 'move', x: 0.5, y: 0.25 },
    { t: 'down', x: 0, y: 1, b: 'left' },
    { t: 'up', x: 0, y: 1, b: 'right' },
    { t: 'wheel', x: 0.5, y: 0.5, dy: 99999 },
    { t: 'move', x: 1.5, y: 0 }, // off the display
    { t: 'down', x: 0.1, y: 0.1, b: 'middle' }, // no such button
    { t: 'type', text: 'rm -rf' }, // keys are never accepted
    'junk', null,
  ]);
  assert.equal(ok.length, 4);
  assert.deepEqual(ok.map(toLine), ['m 0.50000 0.25000', 'd 0.00000 1.00000 l', 'u 0.00000 1.00000 r', 'w 0.50000 0.50000 1200']);
  assert.equal(cleanEvents('x').length, 0);
  assert.equal(cleanEvents(Array.from({ length: 200 }, () => ({ t: 'move', x: 0, y: 0 }))).length, 60);
});

test('touch control is off unless both switches are on, and turning it on needs confirming', async () => {
  const { validateConfig, describeChanges } = await import('../src/config.ts');
  assert.equal(validateConfig({ controls: { screenInput: true } }, { mainPort: 8765 }).config.controls?.screenInput, true);
  assert.ok(describeChanges({}, { controls: { screenInput: true } }).some((c) => c.danger));
  assert.equal(validateConfig({ controls: { screenMain: true } }, { mainPort: 8765 }).config.controls?.screenMain, true);
  assert.ok(describeChanges({}, { controls: { screenMain: true } }).some((c) => c.danger));
  const { PcControls: Controls } = await import('../src/controls.ts');
  const info = (cfg: object) => new Controls({ config: cfg } as never).info;
  assert.equal(info({ screenInput: true }).screenInput, undefined, 'touch alone, without the screen, does nothing');
  assert.equal(info({ screen: true, screenInput: true }).screenInput, true);
});
