import assert from 'node:assert/strict';
import { test } from 'node:test';
import { installFfmpeg, WINGET_ARGS } from '../src/ffmpeg-install.ts';

const env = { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' };

test('installed means ffmpeg can be found, whatever winget answered', async () => {
  assert.equal((await installFfmpeg(async () => 0, () => true, env)).result, 'installed');
  assert.equal((await installFfmpeg(async () => 2316632107, () => true, env)).result, 'installed');
  assert.deepEqual(await installFfmpeg(async () => 5, () => false, env), { result: 'failed', code: 5 });
});

test('a Windows without winget, and a download still going', async () => {
  assert.equal((await installFfmpeg(async () => 'missing', () => false, env)).result, 'no-winget');
  assert.equal((await installFfmpeg(async () => 'timeout', () => false, env)).result, 'waiting');
});

test('a second press joins the install already running', async () => {
  let runs = 0;
  const slow = async () => { runs++; await new Promise((r) => setTimeout(r, 20)); return 0; };
  await Promise.all([installFfmpeg(slow, () => true, env), installFfmpeg(slow, () => true, env)]);
  assert.equal(runs, 1);
  assert.ok(WINGET_ARGS.includes('Gyan.FFmpeg'));
});
