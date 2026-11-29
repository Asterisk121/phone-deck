import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDevices, parseWaiting } from '../src/adb.ts';

test('phones adb sees but cannot use yet are reported with their state', () => {
  const out = [
    'List of devices attached',
    '3ec5bd52\tdevice',
    'R58N12ABCDE\tunauthorized',
    'emulator-5554\toffline',
    '0123456789ABCDEF\tno permissions (missing udev rules?); see [http://developer.android.com/tools/device.html]',
    '',
  ].join('\r\n');
  assert.deepEqual(parseDevices(out), ['3ec5bd52']);
  assert.deepEqual(parseWaiting(out), [
    { serial: 'R58N12ABCDE', state: 'unauthorized' },
    { serial: 'emulator-5554', state: 'offline' },
    { serial: '0123456789ABCDEF', state: 'no permissions' },
  ]);
});

test('no waiting phones when adb lists none', () => {
  assert.deepEqual(parseWaiting('List of devices attached\n\n'), []);
});
