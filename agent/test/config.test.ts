import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ConfigStore, describeChanges, validateConfig, type AppConfig } from '../src/config.ts';
import { SettingsSessions } from '../src/sessions.ts';

const ctx = { mainPort: 8765 };
const ok = (c: unknown) => validateConfig(c, ctx);
const errs = (c: unknown) => validateConfig(c, ctx).errors;
const has = (c: unknown, text: string) => assert.ok(errs(c).some((e) => e.includes(text)), `expected an error mentioning "${text}", got ${JSON.stringify(errs(c))}`);

const GOOD: AppConfig = {
  shortcuts: [
    { id: 'calc', label: 'Calculator', file: 'calc.exe', danger: 'safe', webhookSafe: true },
    { id: 'lock', label: 'Lock', file: 'rundll32.exe', args: ['user32.dll,LockWorkStation'], danger: 'confirm' },
  ],
  rules: [{ when: { key: 'build', equals: 'done' }, run: 'calc', cooldownMs: 5000 }],
  adb: { enabled: true, serial: null, openOnConnect: false, browser: 'com.android.chrome' },
  stats: { processes: true, ping: [{ name: 'Router', host: '192.168.1.1' }], docker: { enabled: false }, diskPaths: ['C:\\'] },
  wifi: { enabled: true, port: 8766, bind: '0.0.0.0' },
  controls: { media: true, kill: { enabled: true, allow: ['chrome', 'Code'] } },
  feeds: {
    weather: { latitude: 25.08, longitude: 55.31, name: 'Dubai', units: 'metric', airQuality: true },
    prayer: { method: 16 },
    currency: { base: 'USD', symbols: ['EUR', 'GBP'] },
    crypto: { ids: ['bitcoin'], vs: 'usd' },
    news: { count: 5 },
    calendar: { url: 'https://calendar.example.com/private/basic.ics', days: 7, maxEvents: 5 },
  },
};

describe('validateConfig', () => {
  it('accepts a complete, normal configuration unchanged', () => {
    const v = ok(GOOD);
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.warnings, []);
    assert.deepEqual(v.config, GOOD);
  });

  it('takes the shortcut button look (saving it once crashed the check)', () => {
    assert.deepEqual(errs({ display: { shortcutLook: 'icon' } }), []);
    assert.deepEqual(ok({ display: { shortcutLook: 'label' } }).config.display, { shortcutLook: 'label' });
    assert.equal(errs({ display: { shortcutLook: 'big' } }).length, 1);
  });

  it('accepts an empty configuration', () => {
    assert.deepEqual(ok({}).config, {});
    assert.deepEqual(errs({}), []);
  });

  it('rejects anything that is not an object, and unknown settings (typos are errors, not silently ignored)', () => {
    for (const bad of [null, [], 'x', 5]) assert.ok(errs(bad).length, String(bad));
    has({ evil: 1 }, 'evil');
    has({ stats: { gpuu: true } }, 'stats.gpuu');
    has({ feeds: { weather: { latitude: 1, longitude: 1, extra: 1 } } }, 'feeds.weather.extra');
    has({ controls: { kill: { enabled: true, mode: 'x' } } }, 'controls.kill.mode');
  });

  it('checks shortcuts strictly', () => {
    has({ shortcuts: [{ id: 'Bad Id', label: 'x', file: 'a.exe' }] }, 'shortcuts[0].id');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe' }, { id: 'a', label: 'y', file: 'b.exe' }] }, 'used twice');
    has({ shortcuts: [{ id: 'a', label: 'x' }] }, 'shortcuts[0].file');
    has({ shortcuts: [{ label: 'x', file: 'a.exe' }] }, 'shortcuts[0].id'); // a missing field is an error, never a silent drop
    has({ shortcuts: [{ id: 'a', file: 'a.exe' }] }, 'shortcuts[0].label');
    has({ stats: { ping: [{ host: '1.1.1.1' }] } }, 'stats.ping[0].name');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe\nb.exe' }] }, 'shortcuts[0].file');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe', args: Array(21).fill('x') }] }, 'shortcuts[0].args');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe', args: [5] }] }, 'shortcuts[0].args');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe', danger: 'maybe' }] }, 'shortcuts[0].danger');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe', danger: 'confirm', webhookSafe: true }] }, 'webhook');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe', cmd: 'calc' }] }, 'shortcuts[0].cmd');
    has({ shortcuts: Array.from({ length: 61 }, (_, i) => ({ id: `s${i}`, label: 'x', file: 'a.exe' })) }, 'at most 60');
    assert.equal(ok({ shortcuts: [{ id: 'a', label: 'x', file: 'a.exe' }] }).config.shortcuts![0]!.danger, 'safe'); // default
  });

  it('checks rules, and warns about a rule that can never fire', () => {
    has({ rules: [{ when: { key: 'k', equals: 'v' }, run: 'nope' }] }, 'there is no shortcut "nope"');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a' }], rules: [{ when: { key: 'bad key!', equals: 'v' }, run: 'a' }] }, 'rules[0].when.key');
    has({ shortcuts: [{ id: 'a', label: 'x', file: 'a' }], rules: [{ when: { key: 'k', equals: 'v' }, run: 'a', cooldownMs: -1 }] }, 'cooldownMs');
    const v = ok({ shortcuts: [{ id: 'a', label: 'x', file: 'a' }], rules: [{ when: { key: 'k', equals: 'v' }, run: 'a' }] });
    assert.deepEqual(v.errors, []);
    assert.ok(v.warnings[0]!.includes('never run'));
  });

  it('checks adb, stats, wifi and controls', () => {
    has({ adb: { serial: 'a b' } }, 'adb.serial');
    has({ adb: { browser: 'chrome; calc' } }, 'adb.browser');
    has({ stats: { ping: [{ name: 'x', host: '-n 5' }] } }, 'stats.ping[0].host');
    has({ stats: { ping: Array(7).fill({ name: 'x', host: '1.1.1.1' }) } }, 'at most 6');
    has({ stats: { docker: { command: 'docker\nrm' } } }, 'stats.docker.command');
    has({ stats: { diskPaths: Array(9).fill('C:\\') } }, 'stats.diskPaths');
    has({ wifi: { port: 80 } }, 'wifi.port');
    has({ wifi: { port: 8765 } }, 'differ from the main port');
    has({ wifi: { bind: '999.1.1.1' } }, 'wifi.bind');
    has({ wifi: { bind: 'localhost' } }, 'wifi.bind');
    has({ controls: { kill: { allow: ['..\\evil'] } } }, 'controls.kill.allow');
    has({ controls: { media: 'yes' } }, 'controls.media');
  });

  it('checks the internet feeds, including the calendar link', () => {
    has({ feeds: { weather: { latitude: 200, longitude: 0 } } }, 'latitude');
    has({ feeds: { weather: { latitude: 1 } } }, 'feeds.weather');
    has({ feeds: { weather: { latitude: 1, longitude: 1, units: 'kelvin' } } }, 'units');
    has({ feeds: { currency: { base: 'usd', symbols: ['EUR'] } } }, 'feeds.currency.base');
    has({ feeds: { currency: { base: 'USD', symbols: [] } } }, 'feeds.currency.symbols');
    has({ feeds: { crypto: { ids: ['Bit Coin'] } } }, 'feeds.crypto.ids');
    has({ feeds: { calendar: { url: 'http://calendar.example.com/x.ics' } } }, 'feeds.calendar.url');
    has({ feeds: { calendar: { url: 'https://localhost/x.ics' } } }, 'feeds.calendar.url');
    has({ feeds: { calendar: { url: 'https://192.168.1.5/x.ics' } } }, 'feeds.calendar.url');
    has({ feeds: { calendar: { url: 'https://user:pw@calendar.example.com/x.ics' } } }, 'feeds.calendar.url');
    has({ feeds: { calendar: { url: 'https://calendar.example.com/x.ics', days: 99 } } }, 'days');
    has({ feeds: { prayer: {} } }, 'feeds.prayer');
    assert.deepEqual(errs({ feeds: { weather: { latitude: 1, longitude: 1 }, prayer: {} } }), []); // borrows the weather location
  });

  it('keeps what is valid and drops what is not (so a typo never takes everything down)', () => {
    const v = ok({ shortcuts: [{ id: 'ok', label: 'Fine', file: 'a.exe' }, { id: 'BAD', label: 'x', file: 'b.exe' }], stats: { ping: [{ name: 'x', host: '$(id)' }] }, evil: true });
    assert.deepEqual(v.config.shortcuts!.map((s) => s.id), ['ok']);
    assert.ok(v.errors.length >= 3);
    assert.equal((v.config as Record<string, unknown>).evil, undefined);
  });
});

describe('describeChanges', () => {
  const base: AppConfig = { shortcuts: [{ id: 'a', label: 'A', file: 'a.exe', danger: 'safe' }] };

  it('reports nothing when nothing changed', () => {
    assert.deepEqual(describeChanges(GOOD, structuredClone(GOOD)), []);
  });

  it('treats new or altered commands, rules and "may be run by webhooks" as dangerous', () => {
    const add = describeChanges(base, { shortcuts: [...base.shortcuts!, { id: 'b', label: 'B', file: 'powershell.exe', args: ['-c', 'x'], danger: 'safe' }] });
    assert.ok(add.some((c) => c.danger && c.text.includes('powershell.exe -c x')));
    const edit = describeChanges(base, { shortcuts: [{ id: 'a', label: 'A', file: 'evil.exe', danger: 'safe' }] });
    assert.ok(edit.some((c) => c.danger && c.text.includes('evil.exe')));
    const unconfirm = describeChanges({ shortcuts: [{ id: 'a', label: 'A', file: 'a', danger: 'confirm' }] }, { shortcuts: [{ id: 'a', label: 'A', file: 'a', danger: 'safe' }] });
    assert.ok(unconfirm.some((c) => c.danger));
    const hook = describeChanges(base, { shortcuts: [{ ...base.shortcuts![0]!, webhookSafe: true }] });
    assert.ok(hook.some((c) => c.danger));
    const rule = describeChanges(base, { ...base, rules: [{ when: { key: 'k', equals: 'v' }, run: 'a' }] });
    assert.ok(rule.some((c) => c.area === 'Rules' && c.danger));
  });

  it('removing things, renaming and ordinary toggles are not dangerous', () => {
    assert.ok(describeChanges(base, { shortcuts: [] }).every((c) => !c.danger));
    assert.ok(describeChanges(base, { shortcuts: [{ ...base.shortcuts![0]!, label: 'Renamed' }] }).every((c) => !c.danger));
    assert.ok(describeChanges({ stats: { gpu: true } }, { stats: { gpu: false } }).every((c) => !c.danger));
    assert.ok(describeChanges({}, { feeds: { news: { count: 3 } } }).every((c) => !c.danger));
  });

  it('flags enabling media, killing and Wi-Fi, or widening the kill list, but not turning them off or narrowing', () => {
    const on = describeChanges({}, { controls: { media: true, kill: { enabled: true } }, wifi: { enabled: true } });
    assert.ok(on.filter((c) => c.danger).length >= 3);
    const off = describeChanges({ controls: { media: true, kill: { enabled: true } } }, { controls: { media: false, kill: { enabled: false } } });
    assert.ok(off.every((c) => !c.danger));
    const widen = describeChanges({ controls: { kill: { allow: ['chrome'] } } }, { controls: { kill: { allow: ['chrome', 'Code'] } } });
    assert.ok(widen.some((c) => c.danger));
    const narrow = describeChanges({ controls: { kill: { allow: ['chrome', 'Code'] } } }, { controls: { kill: { allow: ['chrome'] } } });
    assert.ok(narrow.every((c) => !c.danger));
    assert.ok(describeChanges({ wifi: { bind: '192.168.1.5' } }, { wifi: { bind: '0.0.0.0' } }).some((c) => c.danger));
  });

  it('never prints the calendar link', () => {
    const c = describeChanges({ feeds: { calendar: { url: 'https://a.example.com/SECRET-ONE.ics' } } }, { feeds: { calendar: { url: 'https://a.example.com/SECRET-TWO.ics' } } });
    assert.equal(c.length, 1);
    assert.ok(!JSON.stringify(c).includes('SECRET'));
  });
});

describe('ConfigStore', () => {
  const make = () => { const dir = mkdtempSync(join(tmpdir(), 'pbcfg-')); return { dir, store: new ConfigStore(dir, 8765) }; };

  it('reads a missing file as empty, and a broken file as an error without crashing', () => {
    const { dir, store } = make();
    assert.deepEqual(store.load(), { config: {}, errors: [], warnings: [], existed: false });
    writeFileSync(join(dir, 'config.json'), '{ not json');
    const l = store.load();
    assert.deepEqual(l.config, {});
    assert.match(l.errors[0]!, /not valid JSON/);
    assert.equal(l.existed, true);
  });

  it('writes atomically, keeps a backup of what it replaced, and keeps only the last ten', () => {
    const { dir, store } = make();
    for (let i = 0; i < 13; i++) store.save({ news: undefined, feeds: { news: { count: (i % 8) + 1 } } } as AppConfig);
    assert.ok(!existsSync(join(dir, 'config.json.tmp')));
    assert.equal(store.load().config.feeds!.news!.count, 13 % 8 || 8);
    assert.equal(store.backups().length, 10);
    const names = readdirSync(join(dir, 'config-backups'));
    assert.ok(names.every((n) => /^config-\d{8}-\d{6}-\d{3}\.json$/.test(n)));
    const sorted = store.backups().map((b) => b.name);
    assert.deepEqual(sorted, [...sorted].sort().reverse()); // newest first, always
  });

  it('restores only real backups (no path tricks) and validates them', () => {
    const { dir, store } = make();
    store.save({ feeds: { news: { count: 2 } } });
    store.save({ feeds: { news: { count: 3 } } });
    const b = store.backups()[0]!;
    assert.equal(store.readBackup(b.name)!.config.feeds!.news!.count, 2);
    for (const evil of ['../config.json', '..\\admin.key', 'config-x.json', '', 'admin.key']) assert.equal(store.readBackup(evil), null, evil);
    writeFileSync(join(dir, 'config-backups', 'config-20200101-000000-000.json'), '{"evil": true}');
    assert.ok(store.readBackup('config-20200101-000000-000.json')!.errors.length > 0);
    assert.equal(JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8')).feeds.news.count, 3);
  });
});

describe('SettingsSessions', () => {
  it('codes work once, only briefly, and tokens expire when idle', () => {
    let now = 1_000_000;
    const s = new SettingsSessions({ now: () => now, codeMs: 60_000, idleMs: 30 * 60_000, maxMs: 8 * 3_600_000 });
    const { code } = s.issueCode();
    const token = s.exchange(code)!;
    assert.ok(token);
    assert.equal(s.exchange(code), null); // single use
    assert.equal(s.authenticate(token), true);
    const late = s.issueCode().code;
    now += 61_000;
    assert.equal(s.exchange(late), null); // expired
    assert.equal(s.authenticate('not-a-token'), false);
    assert.equal(s.exchange(undefined), null);
    assert.equal(s.exchange('x'.repeat(500)), null);

    for (let i = 0; i < 10; i++) { now += 20 * 60_000; assert.equal(s.authenticate(token), true); } // activity keeps it alive...
    now += 31 * 60_000;
    assert.equal(s.authenticate(token), false); // ...idleness ends it
  });

  it('a session cannot outlive the maximum, even if it is always in use', () => {
    let now = 0;
    const s = new SettingsSessions({ now: () => now, idleMs: 30 * 60_000, maxMs: 2 * 3_600_000 });
    const token = s.exchange(s.issueCode().code)!;
    for (let t = 0; t < 2 * 3_600_000; t += 10 * 60_000) { now = t; assert.equal(s.authenticate(token), true); }
    now = 2 * 3_600_000 + 1;
    assert.equal(s.authenticate(token), false);
  });

  it('a deliberate restart hands live sessions over for 60 seconds, as hashes, once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbhand-'));
    const file = join(dir, 'handoff.json');
    let now = 5_000_000;
    const a = new SettingsSessions({ now: () => now, handoffFile: file });
    const token = a.exchange(a.issueCode().code)!;
    a.saveHandoff();
    assert.ok(!readFileSync(file, 'utf8').includes(token)); // never the token itself
    now += 10_000;
    const b = new SettingsSessions({ now: () => now, handoffFile: file }); // the new process
    assert.equal(b.authenticate(token), true);
    assert.ok(!existsSync(file)); // read once, then gone
    const c = new SettingsSessions({ now: () => now, handoffFile: file });
    assert.equal(c.authenticate(token), false);

    // too late: the hand-off has expired
    const d = new SettingsSessions({ now: () => now, handoffFile: file });
    const t2 = d.exchange(d.issueCode().code)!;
    d.saveHandoff();
    now += 61_000;
    assert.equal(new SettingsSessions({ now: () => now, handoffFile: file }).authenticate(t2), false);
    // garbage in the file is ignored, not trusted
    writeFileSync(file, JSON.stringify({ expires: now + 60_000, sessions: [{ h: 'not-a-hash', created: 1 }] }));
    assert.equal(new SettingsSessions({ now: () => now, handoffFile: file }).authenticate('not-a-hash'), false);
  });

  it('revokeAll ends everything', () => {
    const s = new SettingsSessions();
    const token = s.exchange(s.issueCode().code)!;
    const pending = s.issueCode().code;
    s.revokeAll();
    assert.equal(s.authenticate(token), false);
    assert.equal(s.exchange(pending), null);
  });
});

it('the Glass wallpaper is one of the named ones', async () => {
  const { validateDisplay } = await import('../src/config.ts');
  const run = (v: unknown) => { const errs: string[] = []; const p = { err: (at: string, m: string) => errs.push(`${at} ${m}`), warn: () => {} }; return { out: validateDisplay({ wallpaper: v }, p as never), errs }; };
  assert.equal(run('ocean').out?.wallpaper, 'ocean');
  assert.equal(run('neon').errs.length, 1);
  assert.equal(run('url(x)').out?.wallpaper, undefined);
});
