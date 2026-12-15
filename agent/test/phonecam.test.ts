import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CameraHolder, cameraPackage, cameraState, installCamera, installScript, removeCamera, windowsBuild } from '../src/phonecam.ts';

const app = (dll = 'camera file', sha?: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-pcam-'));
  mkdirSync(join(dir, 'camera'));
  writeFileSync(join(dir, 'camera', 'PhoneDeckCamera.dll'), dll);
  writeFileSync(join(dir, 'camera', 'PhoneDeckCameraHolder.exe'), 'exe');
  writeFileSync(join(dir, 'camera', 'camera.json'), JSON.stringify({ sha256: sha ?? createHash('sha256').update(dll).digest('hex') }));
  return dir;
};

test('the package is only found when its files and a well formed hash are there', () => {
  assert.ok(cameraPackage(app()));
  assert.equal(cameraPackage(mkdtempSync(join(tmpdir(), 'pd-pcam-'))), null);
  assert.equal(cameraPackage(app('x', 'not a hash')), null);
});

test('Windows builds are read from the version', () => {
  assert.equal(windowsBuild('10.0.22631'), 22631);
  assert.equal(windowsBuild('10.0.19045'), 19045);
});

test('the install script carries only fixed values and the pinned hash', () => {
  const s = installScript('C:\\x\\PhoneDeckCamera.dll', 'AB'.repeat(32));
  assert.match(s, /'(AB){32}'/);
  assert.match(s, /\+ '\{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3\}'/);
  assert.match(s, /Program Files|ProgramFiles/);
});

test('install: needs Windows 11, the files, an undamaged file; the Windows answers map to results', async () => {
  const seen: string[] = [];
  const run = (codes: number[]) => async (script: string) => { seen.push(script); return codes.shift() ?? 0; };
  assert.equal((await installCamera(app(), run([0]), 19045)).result, 'unsupported');
  assert.equal((await installCamera(mkdtempSync(join(tmpdir(), 'pd-pcam-')), run([0]), 22631)).result, 'missing');
  assert.equal((await installCamera(app('a', 'BB'.repeat(32)), run([0]), 22631)).result, 'damaged');
  assert.equal(seen.length, 0); // none of those reached Windows
  assert.equal((await installCamera(app(), run([0]), 22631)).result, 'ok');
  assert.equal((await installCamera(app(), run([2]), 22631)).result, 'declined');
  assert.equal((await installCamera(app(), run([3]), 22631)).result, 'damaged');
  assert.equal((await installCamera(app(), run([42]), 22631)).result, 'failed');
  assert.equal((await removeCamera(run([0]))).result, 'ok');
});

test('state: installed, and current only when the registered file is this build', async () => {
  const dir = app();
  const pack = cameraPackage(dir)!;
  const there = join(dir, `PhoneDeckCamera-${pack.sha256.slice(0, 12).toLowerCase()}.dll`);
  const old = join(dir, 'PhoneDeckCamera-000000000000.dll');
  writeFileSync(there, 'x'); writeFileSync(old, 'x');
  const holder = { running: true };
  assert.deepEqual(await cameraState(dir, holder, 22631, async () => there), { supported: true, packaged: true, installed: true, current: true, running: true });
  assert.deepEqual(await cameraState(dir, holder, 22631, async () => old), { supported: true, packaged: true, installed: true, current: false, running: true });
  assert.equal((await cameraState(dir, holder, 22631, async () => null)).installed, false);
  assert.equal((await cameraState(dir, holder, 19045, async () => there)).supported, false);
});

test('the holder runs the camera program, tries again when it ends, and stops by closing its input', async () => {
  const made: (EventEmitter & { stdin: { end: () => void; on: () => void }; stdout: EventEmitter; kill: () => void; ended: boolean })[] = [];
  const holder = new CameraHolder((() => {
    const c = Object.assign(new EventEmitter(), { stdin: { end: () => { c.ended = true; }, on: () => {} }, stdout: new EventEmitter(), kill: () => {}, ended: false });
    made.push(c);
    return c;
  }) as never, 10);
  holder.start('a.exe');
  assert.equal(made.length, 1);
  assert.equal(holder.running, false);
  made[0]!.stdout.emit('data', Buffer.from('running\r\n'));
  assert.equal(holder.running, true);
  holder.start('a.exe');
  assert.equal(made.length, 1); // already running
  made[0]!.emit('close');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(made.length, 2);
  holder.stop();
  assert.equal(made[1]!.ended, true);
  assert.equal(holder.running, false);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(made.length, 2);
});
