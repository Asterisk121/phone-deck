import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PcControls } from '../src/controls.ts';
import { buttonKeys, buttonsFor, OTHER_BASE, parseChord, PlayHistory, hasAntiCheat } from '../src/games.ts';
import { validateConfig, describeChanges } from '../src/config.ts';
import { Steam } from '../src/steam.ts';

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

test('quitting asks nicely unless it is a forced quit, with a single-use confirmation for that exact action', async () => {
  const { root, steam } = steamWithGame('1245620');
  const ended: unknown[] = [];
  const run = async (x: { path: string; exact: boolean }, mode: string) => { ended.push([x.path, x.exact, mode]); };
  const first = await steam.quit('close', undefined, run);
  assert.equal(first.result, 'needs-confirm');
  assert.equal((await steam.quit('force', first.confirm, run)).result, 'bad-confirm', 'a close token cannot force');
  assert.equal((await steam.quit('close', first.confirm, run)).result, 'bad-confirm', 'a token works once');
  const again = await steam.quit('close', undefined, run);
  assert.equal((await steam.quit('close', again.confirm, run)).result, 'ok');
  const force = await steam.quit('force', undefined, run);
  assert.equal((await steam.quit('force', force.confirm, run)).result, 'ok');
  const dir = join(root, 'steamapps', 'common', 'ELDEN RING');
  assert.deepEqual(ended, [[dir, false, 'close'], [dir, false, 'force']]);
  assert.equal((await steamWithGame('0').steam.quit('close', undefined, run)).result, 'not-running');
});

test('shortcuts: modifiers and one key, never the Windows key', () => {
  assert.deepEqual(parseChord('Ctrl+Shift+F9'), [0x11, 0x10, 0x78]);
  assert.deepEqual(parseChord('m'), [0x4d]);
  for (const bad of ['Win+R', 'Ctrl', 'Ctrl+Ctrl+A', 'A+B', '', 'Ctrl+', '1; calc', 'constructor', null]) assert.equal(parseChord(bad), null, String(bad));
});

test('buttons come from the owner\'s list, per game', () => {
  const cfg = { custom: [{ id: 'c-a', label: 'Map', keys: 'M' }], buttons: ['screenshot', 'c-a'], per: { '7': { buttons: ['c-a'] } } };
  assert.deepEqual(buttonsFor(cfg, 1).map((b) => b.label), ['Screenshot', 'Map']);
  assert.deepEqual(buttonsFor(cfg, 7).map((b) => b.id), ['c-a']);
  assert.deepEqual(buttonKeys(cfg, 'c-a'), [0x4d]);
  assert.equal(buttonKeys(cfg, 'toString'), null);
  assert.equal(buttonsFor({}, 1).length, 6);
});

test('keys are pressed only when on, and only checked against the game in front', async () => {
  const ran: string[] = [];
  const exec = async (_f: string, a: string[]) => { ran.push(Buffer.from(a.at(-1)!, 'base64').toString('utf16le')); return ''; };
  const target = { path: "C:\\Games\\it's; calc", exact: false };
  assert.equal(await new PcControls({ config: {}, exec, platform: 'win32' } as never).gameKey([0x7b], target), 'disabled');
  const on = new PcControls({ config: { gameKeys: true }, exec, platform: 'win32' } as never);
  assert.equal(await on.gameKey(null, target), 'bad-action');
  assert.equal(await on.gameKey([0x7b], target), 'ok');
  assert.match(ran[0]!, /GetForegroundWindow/);
  assert.match(ran[0]!, /\$k = @\(123\)/);
  assert.ok(!ran[0]!.includes('calc'), 'the path is never script text');
  const away = new PcControls({ config: { gameKeys: true }, platform: 'win32', exec: async () => { throw Object.assign(new Error('x'), { code: 3 }); } } as never);
  assert.equal(await away.gameKey([0x7b], target), 'not-in-front');
});

test('game settings are checked, and letting the phone do more is marked dangerous', () => {
  const ok = { per: { '1245620': { input: true } }, custom: [{ id: 'c-a', label: 'Map', keys: 'M' }], buttons: ['c-a'], alerts: { temp: 85 }, others: [{ id: OTHER_BASE + 1, name: 'COD', path: 'C:\\games\\cod\\cod.exe' }] };
  const v = validateConfig({ games: ok }, { mainPort: 8765 });
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.config.games, ok);
  const bad = [{ custom: [{ id: 'c-a', label: 'x', keys: 'Win+R' }] }, { buttons: ['nope'] }, { per: { x: {} } }, { alerts: { temp: 5 } },
    { others: [{ id: 5, name: 'x', path: 'C:\\a.exe' }] }, { others: [{ id: OTHER_BASE + 1, name: 'x', path: 'C:\\Windows\\System32\\cmd.exe' }] }, { others: [{ id: OTHER_BASE + 1, name: 'x', path: '\\\\server\\a.exe' }] }, { others: [{ id: OTHER_BASE + 1, name: 'x', path: 'C:\\a\\..\\Windows\\cmd.exe' }] }];
  for (const games of bad) assert.ok(validateConfig({ games }, { mainPort: 8765 }).errors.length > 0, JSON.stringify(games));
  const ch = describeChanges({}, { games: ok } as never);
  assert.ok(ch.filter((c) => c.danger).length >= 3);
  assert.deepEqual(validateConfig({ display: { game: { playing: ['sound', 'keys'], idle: ['history'] } } }, { mainPort: 8765 }).errors, []);
  assert.ok(validateConfig({ display: { game: { playing: ['history'] } } }, { mainPort: 8765 }).errors.length > 0);
});

test('a session carries on after a restart, and ends after the game does', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'pd-hist-'));
  let t = new Date(2026, 10, 30, 20, 0).getTime();
  const now = () => t;
  const g = { id: 1, name: 'A' };
  const h = new PlayHistory({ dataDir, now });
  const start = h.see(g);
  for (let i = 0; i < 20; i++) { t += 90_000; h.see(g); }
  const h2 = new PlayHistory({ dataDir, now });
  t += 60_000;
  assert.equal(h2.see(g), start, 'same session after a restart');
  t += 20_000; h2.see(null);
  t += 20_000; assert.equal(h2.see(g), start, 'one missed look does not end it');
  t += 120_000; h2.see(null);
  const s = h2.summary();
  assert.equal(s.recent.length, 1);
  assert.ok(s.days.at(-1)!.minutes >= 30 && s.days.length === 14);
  assert.equal(s.week[0]!.name, 'A');
  t += 60_000; assert.notEqual(h2.see(g), start, 'a later start is a new session');
  h2.clear();
  assert.equal(new PlayHistory({ dataDir, now, keep: false }).summary().recent.length, 0);
});

test('games from outside Steam are listed, recognised, started and quit by their own program only', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-other-'));
  const exe = join(dir, 'cod.exe');
  writeFileSync(exe, '');
  const id = OTHER_BASE + 1;
  const steam = new Steam({ reg: async () => null, others: [{ id, name: 'COD', path: exe }], running: async () => new Set(['cod.exe']) });
  assert.equal((await steam.now())?.name, 'COD');
  const started: string[] = [];
  assert.equal(await steam.launch(id, async () => {}, async (x) => { started.push(x); }), 'ok');
  assert.deepEqual(started, [exe]);
  assert.deepEqual(steam.target(id), { path: exe, exact: true });
});

test('anti-cheat is spotted in a game folder', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pd-ac-'));
  mkdirSync(join(dir, 'Game', 'EasyAntiCheat'), { recursive: true });
  assert.equal(hasAntiCheat(1, dir), true);
  assert.equal(hasAntiCheat(1, mkdtempSync(join(tmpdir(), 'pd-ac2-'))), false);
  assert.equal(hasAntiCheat(2767030, undefined), true);
});

test('a running value Steam left behind is not believed when none of the game\'s programs run', async () => {
  const { root } = steamWithGame('1245620');
  const dir = join(root, 'steamapps', 'common', 'ELDEN RING', 'Game');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'eldenring.exe'), '');
  writeFileSync(join(dir, 'crashpad_handler.exe'), '');
  const steam = (names: string[]) => new Steam({ root, reg: async (_k, v) => (v === 'RunningAppID' ? '1245620' : null), running: async () => new Set(names) });
  assert.equal(await steam(['explorer.exe', 'crashpad_handler.exe']).now(), null);
  assert.equal((await steam(['eldenring.exe']).now())?.id, 1245620);
  assert.equal((await steam([]).now())?.id, 1245620, 'if programs cannot be listed, Steam is believed');
});

test('a game Steam marks as running is seen even when RunningAppID stays 0, but only with its program there', async () => {
  const { root } = steamWithGame('0');
  const dir = join(root, 'steamapps', 'common', 'ELDEN RING', 'Game');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'eldenring.exe'), '');
  const steam = (names: string[], apps = [1245620], id = '0') => new Steam({ root, reg: async (_k, v) => (v === 'RunningAppID' ? id : null), running: async () => new Set(names), apps: async () => apps });
  assert.equal((await steam(['eldenring.exe']).now())?.id, 1245620);
  assert.equal(await steam(['explorer.exe']).now(), null);
  assert.equal(await steam(['eldenring.exe'], []).now(), null);
  assert.equal(await steam(['eldenring.exe'], [999]).now(), null, 'not a game in the library');
});

test('reads which games Steam marks as running', async () => {
  const { parseRunningApps } = await import('../src/steam.ts');
  const out = '\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\10\r\n    Running    REG_DWORD    0x0\r\n\r\nHKEY_CURRENT_USER\\Software\\Valve\\Steam\\Apps\\1282100\r\n    Running    REG_DWORD    0x1\r\n\r\nEnd of search: 2 match(es) found.\r\n';
  assert.deepEqual(parseRunningApps(out), [1282100]);
  assert.deepEqual(parseRunningApps(''), []);
});

test('scanning a folder finds one likely game per folder and skips helpers and Steam itself', async () => {
  const { scanFolder } = await import('../src/game-scan.ts');
  if (process.platform !== 'win32') return;
  const root = mkdtempSync(join(tmpdir(), 'pd-scan-'));
  const put = (p: string, size: number) => { mkdirSync(join(root, p, '..'), { recursive: true }); writeFileSync(join(root, p), Buffer.alloc(size)); };
  put('steam.exe', 10); put('My Game/bin/MyGame.exe', 100); put('My Game/UnityCrashHandler64.exe', 9e6); put('Other/x64/shipping.exe', 4e6);
  put('steamapps/common/X/x.exe', 5e6); put('Docs/readme.txt', 10); put('Redist/vcredist.exe', 9e6);
  assert.deepEqual(scanFolder(root).map((g) => [g.name, g.path.slice(root.length)]), [['My Game', '\\My Game\\bin\\MyGame.exe'], ['Other', '\\Other\\x64\\shipping.exe']]);
  assert.deepEqual(scanFolder(join(root, 'Other', 'x64')).map((g) => g.name), ['x64'], 'a folder that is one game');
  for (const bad of ['\\\\server\\x', 'relative', 5]) assert.throws(() => scanFolder(bad));
});
