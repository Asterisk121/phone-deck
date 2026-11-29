import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wakeTargets } from '../src/wifi.ts';
import { validateConfig } from '../src/config.ts';

test('wake targets are private networks with a real network card address', () => {
  for (const t of wakeTargets()) {
    assert.match(t.mac, /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/);
    assert.notEqual(t.mac, '00:00:00:00:00:00');
    assert.match(t.ip, /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/);
  }
});

test('"let phones wake this PC" is a plain on/off setting', () => {
  assert.equal(validateConfig({ wifi: { wake: true } }, { mainPort: 8765 }).config.wifi?.wake, true);
  assert.ok(validateConfig({ wifi: { wake: 'yes' } }, { mainPort: 8765 }).errors.length > 0);
});
