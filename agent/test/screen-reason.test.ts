import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CameraHub, findFfmpeg, lastLine, NO_FFMPEG, realCamSpawner, type CamProc } from '../src/cameras.ts';

const screen = { id: 'screen', name: 'PC screen', url: '', args: ['-version'] };
const ended = (hub: CameraHub) => new Promise<string | undefined>((done) => hub.subscribe('screen', () => {}, done));

test('a screen with no ffmpeg says so, and is noted once for a report', async () => {
  const noted: string[] = [];
  const hub = new CameraHub({ items: [screen], ffmpeg: () => join(tmpdir(), 'no-such-ffmpeg.exe'), spawn: realCamSpawner, onNoPicture: (w) => noted.push(w) });
  assert.equal(await ended(hub), NO_FFMPEG);
  assert.deepEqual(noted, [NO_FFMPEG]);
});

test("ffmpeg's own words reach the screen, and never a camera", async () => {
  const dies = (): CamProc => ({ onData: () => {}, onExit: (cb) => { setImmediate(() => cb('Invalid argument')); }, kill: () => {} });
  assert.equal(await ended(new CameraHub({ items: [screen], spawn: dies, onNoPicture: () => {} })), 'Invalid argument');
  assert.equal(await ended(new CameraHub({ items: [screen], spawn: dies })), undefined);
});

test('memory addresses are dropped, so the same fault reports once', () => {
  assert.equal(lastLine('[vost#0:0 @ 0000022788656f80] Task failed\r\n[out @ 000002278816d480] Nothing written\n'), '[vost#0:0] Task failed | [out] Nothing written');
  assert.equal(lastLine(''), undefined);
});

test('ffmpeg is found where winget puts it, before PATH has caught up', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-ff-'));
  assert.equal(findFfmpeg(undefined, { PATH: '', LOCALAPPDATA: dir }), null);
  const bin = join(dir, 'Microsoft', 'WinGet', 'Packages', 'Gyan.FFmpeg_x', 'ffmpeg-9-full_build', 'bin');
  mkdirSync(bin, { recursive: true });
  const exe = join(bin, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  writeFileSync(exe, '');
  assert.equal(findFfmpeg(undefined, { PATH: '', LOCALAPPDATA: dir }), exe);
});
