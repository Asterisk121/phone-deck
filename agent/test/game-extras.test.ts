import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GAME_KEYS, PcControls } from '../src/controls.ts';
import { Steam } from '../src/steam.ts';

test('game buttons press only the fixed chords, and only when turned on', async () => {
  const ran: string[][] = [];
  const exec = async (_f: string, args: string[]) => { ran.push(args); return ''; };
  const off = new PcControls({ config: {}, exec, platform: 'win32' } as never);
  assert.equal(await off.gameKey('screenshot'), 'disabled');
  const on = new PcControls({ config: { gameKeys: true }, exec, platform: 'win32' } as never);
  assert.equal(await on.gameKey('format-c'), 'bad-action');
  assert.equal(await on.gameKey('screenshot'), 'ok');
  assert.match(Buffer.from(ran.at(-1)!.at(-1)!, 'base64').toString('utf16le'), /\$k = @\(123\)/); // F12
  assert.equal(await on.gameKey('clip'), 'ok');
  assert.match(Buffer.from(ran.at(-1)!.at(-1)!, 'base64').toString('utf16le'), /\$k = @\(91,18,71\)/); // Win+Alt+G
  assert.ok(Object.values(GAME_KEYS).every((k) => k.keys.every((v) => Number.isInteger(v) && v > 0 && v < 256)));
});

function steamWithGame(running: string) {
  const root = mkdtempSync(join(tmpdir(), 'pd-steam2-'));
  mkdirSync(join(root, 'steamapps', 'common', 'ELDEN RING'), { recursive: true });
  writeFileSync(join(root, 'steamapps', 'appmanifest_1245620.acf'), '"AppState"\n{\n\t"appid"\t"1245620"\n\t"name"\t"ELDEN RING"\n\t"StateFlags"\t"4"\n\t"installdir"\t"ELDEN RING"\n\t"LastPlayed"\t"10"\n}\n');
  mkdirSync(join(root, 'userdata', '42', 'config'), { recursive: true });
  writeFileSync(join(root, 'userdata', '42', 'config', 'localconfig.vdf'), '"UserLocalConfigStore"\n{\n\t"Software"\n\t{\n\t\t"Valve"\n\t\t{\n\t\t\t"Steam"\n\t\t\t{\n\t\t\t\t"apps"\n\t\t\t\t{\n\t\t\t\t\t"1245620"\n\t\t\t\t\t{\n\t\t\t\t\t\t"Playtime"\t"24272"\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n}\n');
  return { root, steam: new Steam({ root, reg: async (_k, v) => (v === 'RunningAppID' ? running : null) }) };
}

test('playtime comes from Steam\'s own local settings', async () => {
  const { steam } = steamWithGame('1245620');
  assert.equal((await steam.state()).games[0]!.playtime, 24272);
  assert.equal((await steam.now())!.playtime, 24272);
});

test('quitting the game needs the single-use confirmation, and ends only the game\'s own folder', async () => {
  const { root, steam } = steamWithGame('1245620');
  const ended: string[] = [];
  const run = async (d: string) => { ended.push(d); };
  const first = await steam.quit(undefined, run);
  assert.equal(first.result, 'needs-confirm');
  assert.equal((await steam.quit('wrong', run)).result, 'bad-confirm');
  assert.equal((await steam.quit(first.confirm, run)).result, 'bad-confirm', 'a token works once');
  const again = await steam.quit(undefined, run);
  assert.equal((await steam.quit(again.confirm, run)).result, 'ok');
  assert.deepEqual(ended, [join(root, 'steamapps', 'common', 'ELDEN RING')]);
  assert.equal((await steamWithGame('0').steam.quit(undefined, run)).result, 'not-running');
});
