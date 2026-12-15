import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOBILE_DEVICES, openPhoneCameraSettings } from '../src/camera-link.ts';

test('opens only the Windows page for connected phones', async () => {
  let seen: string[] = [];
  assert.equal(await openPhoneCameraSettings(async (file, args) => { seen = [file, ...args]; return true; }, { SystemRoot: 'C:\\Windows' }), true);
  assert.deepEqual(seen, ['C:\\Windows\\explorer.exe', MOBILE_DEVICES]);
  assert.equal(await openPhoneCameraSettings(async () => false), false);
});
