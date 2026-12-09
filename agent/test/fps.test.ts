import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FrameStats, installPresentMon, PRESENTMON } from '../src/fps.ts';
import { allowFrameReading } from '../src/setup-tools.ts';

test('FPS, 1% low and frame time come from PresentMon\'s MsBetweenPresents column', () => {
  let t = 0;
  const s = new FrameStats(() => t);
  s.line('Application,ProcessID,SwapChainAddress,Runtime,SyncInterval,PresentFlags,Dropped,TimeInSeconds,MsInPresentAPI,MsBetweenPresents,AllowsTearing');
  for (let i = 0; i < 120; i++) { t += 1000 / 120; s.line(`game.exe,4242,0x1,DXGI,0,0,0,${t / 1000},0.1,${(1000 / 120).toFixed(3)},1`); }
  s.line(`game.exe,4242,0x1,DXGI,0,0,0,${t / 1000},0.1,50.000,1`); // one hitch
  const r = s.reading()!;
  assert.ok(r.fps >= 110 && r.fps <= 121, `fps ${r.fps}`);
  assert.ok(r.low1 < 40 && r.low1 < r.fps / 2, `1% low ${r.low1}`); // the hitch pulls the 1% low well down
  assert.ok(r.frameMs > 8 && r.frameMs < 9.5);
  s.line('garbage,line');
  assert.ok(s.reading());
});

test('the helper is kept only when it matches the pinned file', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-pm-'));
  const fake = async () => new Response(Buffer.from('not presentmon'));
  await assert.rejects(installPresentMon(dir, fake as typeof fetch), /did not match/);
  assert.match(PRESENTMON.url, /^https:\/\/github\.com\/GameTechDev\/PresentMon\/releases\/download\//);
  assert.equal(PRESENTMON.sha256.length, 64);
  assert.notEqual(createHash('sha256').update('not presentmon').digest('hex'), PRESENTMON.sha256);
});

test('allowing frame reading asks Windows for admin and only adds this account to the fixed group', async () => {
  const ran: string[][] = [];
  await allowFrameReading('PC\\tester', { exec: async (_f, a) => { ran.push(a); return ''; } });
  const outer = Buffer.from(ran[0]!.at(-1)!, 'base64').toString('utf16le');
  assert.match(outer, /-Verb RunAs/);
  const inner = Buffer.from(/'-EncodedCommand','([^']+)'/.exec(outer)![1]!, 'base64').toString('utf16le');
  assert.equal(inner, "Add-LocalGroupMember -SID 'S-1-5-32-559' -Member 'PC\\tester' -ErrorAction SilentlyContinue");
  await assert.rejects(allowFrameReading("x'; Remove-Item C:\\ -Recurse #"), /bad account/);
});
