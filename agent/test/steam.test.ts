import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseVdf, Steam } from '../src/steam.ts';

function fakeSteam(): string {
  const root = mkdtempSync(join(tmpdir(), 'pd-steam-'));
  const apps = join(root, 'steamapps');
  mkdirSync(apps);
  const lib2 = mkdtempSync(join(tmpdir(), 'pd-steamlib-'));
  mkdirSync(join(lib2, 'steamapps'));
  writeFileSync(join(apps, 'libraryfolders.vdf'), `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"${root.replace(/\\/g, '\\\\')}"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"${lib2.replace(/\\/g, '\\\\')}"\n\t}\n}\n`);
  const app = (dir: string, id: number, name: string, last: number, extra = '') =>
    writeFileSync(join(dir, 'steamapps', `appmanifest_${id}.acf`), `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"name"\t\t"${name}"\n\t"StateFlags"\t\t"4"\n\t"LastPlayed"\t\t"${last}"\n${extra}}\n`);
  app(root, 1245620, 'ELDEN RING', 300);
  app(root, 228980, 'Steamworks Common Redistributables', 999);
  app(lib2, 1172470, 'Apex Legends', 500, '\t"BytesToDownload"\t\t"200"\n\t"BytesDownloaded"\t\t"50"\n');
  mkdirSync(join(root, 'appcache', 'librarycache', '1245620'), { recursive: true });
  writeFileSync(join(root, 'appcache', 'librarycache', '1245620', 'library_600x900.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  return root;
}

test('reads Steam text files', () => {
  assert.deepEqual(parseVdf('"a" { "b" "1" "c" { "d" "x\\\\y" } }'), { a: { b: '1', c: { d: 'x\\y' } } });
});

test('lists games from every library, newest first, without Steam tools, and the running one', async () => {
  const root = fakeSteam();
  const steam = new Steam({ root, reg: async (_k, v) => (v === 'RunningAppID' ? '1245620' : null) });
  const s = await steam.state();
  assert.equal(s.found, true);
  assert.equal(s.running, 1245620);
  assert.deepEqual(s.games.map((g) => g.name), ['Apex Legends', 'ELDEN RING']);
  assert.equal(s.games[0]!.download, 0.25);
  assert.match((await steam.cover('1245620'))!, /^data:image\/jpeg;base64,/);
  assert.equal(await steam.cover('../x'), null);
});

test('launches only installed games from this library, through steam://', async () => {
  const steam = new Steam({ root: fakeSteam(), reg: async () => null });
  const opened: string[] = [];
  const run = async (u: string) => { opened.push(u); };
  assert.equal(await steam.launch(1245620, run), 'ok');
  assert.equal(await steam.launch(42, run), 'not-found');
  assert.equal(await steam.launch('1; calc', run), 'bad-request');
  assert.deepEqual(opened, ['steam://rungameid/1245620']);
});

test('no Steam on the PC', async () => {
  const s = await new Steam({ reg: async () => null }).state();
  assert.deepEqual(s, { found: false, running: null, games: [] });
});

test('reports the running game for game mode, by name', async () => {
  let running = '1245620';
  const steam = new Steam({ root: fakeSteam(), reg: async (_k, v) => (v === 'RunningAppID' ? running : null) });
  const before = Date.now();
  const g = await steam.now();
  assert.equal(g?.id, 1245620);
  assert.equal(g?.name, 'ELDEN RING');
  assert.equal(g?.lastPlayed, 300);
  assert.ok(g!.since >= before && g!.since <= Date.now());
  assert.equal((await steam.now())?.since, g!.since, 'the session start stays the same while the game runs');
  assert.match((await steam.art('1245620', 'cover'))!, /^data:image\/jpeg;base64,/);
  assert.equal(await steam.art('1245620', 'secrets'), null);
  running = '0';
  assert.deepEqual(await new Steam({ root: fakeSteam(), reg: async (_k, v) => (v === 'RunningAppID' ? running : null) }).now(), null);
});
