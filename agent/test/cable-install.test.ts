import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CABLE_SIGNER, CABLE_URL, cableScript, installCable } from '../src/cable-install.ts';

test('each way it can end is told apart', async () => {
  for (const [code, result] of [[0, 'opened'], [3, 'download'], [4, 'untrusted'], [5, 'declined']] as const)
    assert.equal((await installCable(async () => code)).result, result);
  assert.deepEqual(await installCable(async () => 1), { result: 'failed', code: 1 });
});

test('a second press joins the one already running', async () => {
  let runs = 0;
  const slow = async () => { runs++; await new Promise((r) => setTimeout(r, 20)); return 0; };
  await Promise.all([installCable(slow), installCable(slow)]);
  assert.equal(runs, 1);
});

test('the installer runs only after its signature is checked, and only from the maker', () => {
  const script = cableScript();
  assert.ok(new URL(CABLE_URL).hostname.endsWith('.vb-audio.com'));
  assert.ok(script.includes(CABLE_SIGNER));
  assert.ok(script.indexOf('Get-AuthenticodeSignature') < script.indexOf('-Verb RunAs'));
  assert.ok(!cableScript(false).includes('RunAs'));
});
