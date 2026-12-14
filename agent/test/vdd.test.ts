import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { installDriver, installScript, VDD_SHA256, zipPath } from '../src/vdd.ts';

const root = join(import.meta.dirname, '..', '..');

test('the bundled driver is the one that was checked', () => {
  assert.equal(createHash('sha256').update(readFileSync(zipPath(root))).digest('hex'), VDD_SHA256);
});

test('each way the install can end is told apart', async () => {
  for (const [code, said] of [[0, 'installed'], [2, 'cancelled'], [3, 'damaged'], [4, 'unsigned'], [400005, 'failed'], [8, 'failed'], [-1, 'waiting']] as const) {
    assert.deepEqual(await installDriver(root, async () => ({ code, out: '' })), { result: said, code });
  }
  assert.equal((await installDriver(join(root, 'nowhere'), async () => { throw new Error('must not run'); })).result, 'damaged');
});

test('a path with a quote in it stays inside its quotes, and the command fits on a command line', () => {
  const script = installScript("C:\\Users\\O'Brien\\driver.zip");
  assert.match(script, /ReadAllBytes\('C:\\Users\\O''Brien\\driver\.zip'\)/);
  assert.ok(Buffer.from(script, 'utf16le').toString('base64').length < 20_000);
});
