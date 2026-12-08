import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AdbTunnel, parseDevices, resolveAdb, type Exec } from '../src/adb.ts';

/** A fake adb: phones with an authorization state and a set of tunnels. Records every call. */
function fakeAdb() {
  const calls: string[][] = [];
  const phones = new Map<string, { state: string; tunnels: Set<string>; app?: boolean }>();
  let failDevices = false;
  const exec: Exec = async (_file, args) => {
    calls.push(args);
    if (args[0] === 'version') return 'Android Debug Bridge version 1.0.41';
    if (args[0] === 'devices') {
      if (failDevices) throw new Error('adb server crashed\nmore detail');
      return 'List of devices attached\n' + [...phones].map(([s, p]) => `${s}\t${p.state}`).join('\n') + '\n\n';
    }
    if (args[0] === '-s') {
      const phone = phones.get(args[1]!);
      if (!phone) throw new Error('device not found');
      if (args[2] === 'reverse' && args[3] === '--list') return [...phone.tunnels].map((t) => `UsbFfs ${t} ${t}`).join('\n');
      if (args[2] === 'reverse') { phone.tunnels.add(args[3]!); return args[3]!.slice(4); }
      if (args[2] === 'shell' && args[3] === 'wm') return 'Physical size: 1080x2400\nOverride size: 720x1600\n';
      if (args[2] === 'shell' && args[3] === 'pm') return phone.app ? 'package:/data/app/~~x/app.phonedeck-1/base.apk\n' : '';
      if (args[2] === 'shell') return 'Starting: Intent {}';
    }
    throw new Error('unexpected adb call: ' + args.join(' '));
  };
  return { calls, phones, exec, setFail: (v: boolean) => { failDevices = v; } };
}

const make = (f: ReturnType<typeof fakeAdb>, extra: object = {}) => {
  const logs: string[] = [];
  const t = new AdbTunnel({ adb: 'adb', port: 8765, exec: f.exec, log: (m) => logs.push(m), sleep: async () => {}, fullscreen: false, ...extra });
  return { t, logs };
};
const opens = (f: ReturnType<typeof fakeAdb>) => f.calls.filter((c) => c.includes('shell') && c[3] !== 'pm' && c[3] !== 'dumpsys');
const reverses = (f: ReturnType<typeof fakeAdb>) => f.calls.filter((c) => c[2] === 'reverse' && c[3] !== '--list');

describe('parseDevices', () => {
  it('returns only authorized devices and ignores junk lines', () => {
    const out = 'List of devices attached\nAAA111\tdevice\nBBB222\tunauthorized\nCCC333\toffline\n* daemon started\nbad serial;rm\tdevice\n';
    assert.deepEqual(parseDevices(out), ['AAA111']);
  });
});

describe('AdbTunnel', () => {
  it('opens the panel full screen: ?fs=1, then one tap in the middle of the screen', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t } = make(f, { fullscreen: true });
    await t.tick();
    assert.deepEqual(opens(f), [
      ['-s', 'PH1', 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '--es', 'com.android.browser.application_id', 'phonebox', '-d', 'http://127.0.0.1:8765/?fs=1', 'com.android.chrome'],
      ['-s', 'PH1', 'shell', 'wm', 'size'],
      ['-s', 'PH1', 'shell', 'input', 'tap', '360', '800'], // the override size is the one in use
    ]);
    await t.tick();
    assert.equal(f.calls.filter((c) => c.includes('tap')).length, 1); // only once per connection
  });

  it('opens the Phone Deck app instead of the browser when it is installed, passing the one-time code', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set(), app: true });
    const { t } = make(f, { fullscreen: true, pairCode: () => 'CODE1234567890abcdef' });
    await t.tick();
    assert.deepEqual(opens(f), [['-s', 'PH1', 'shell', 'am', 'start', '-n', 'app.phonedeck/.MainActivity', '--es', 'pair', 'CODE1234567890abcdef']]);
    assert.equal(f.calls.filter((c) => c.includes('tap')).length, 0); // the app is full screen by itself
  });

  it('creates the tunnel and opens the panel when an authorized phone appears', async () => {
    const f = fakeAdb();
    const { t } = make(f);
    await t.tick();
    assert.equal(f.calls.length, 1); // only `devices`: nothing plugged in
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    await t.tick();
    assert.deepEqual(reverses(f), [['-s', 'PH1', 'reverse', 'tcp:8765', 'tcp:8765']]);
    assert.deepEqual(opens(f), [['-s', 'PH1', 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '--es', 'com.android.browser.application_id', 'phonebox', '-d', 'http://127.0.0.1:8765/', 'com.android.chrome']]);
  });

  it('ignores unauthorized and offline phones', async () => {
    const f = fakeAdb();
    f.phones.set('U1', { state: 'unauthorized', tunnels: new Set() });
    f.phones.set('O1', { state: 'offline', tunnels: new Set() });
    const { t } = make(f);
    await t.tick();
    assert.equal(reverses(f).length, 0);
    assert.equal(opens(f).length, 0);
  });

  it('does nothing more while the phone stays connected with its tunnel', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t } = make(f);
    await t.tick();
    await t.tick();
    await t.tick();
    assert.equal(reverses(f).length, 1);
    assert.equal(opens(f).length, 1);
  });

  it('recreates a lost tunnel without reopening the browser', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t } = make(f);
    await t.tick();
    f.phones.get('PH1')!.tunnels.clear(); // adb server restarted
    await t.tick();
    assert.equal(reverses(f).length, 2);
    assert.equal(opens(f).length, 1);
  });

  it('treats a replug as a new connection', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t, logs } = make(f);
    await t.tick();
    f.phones.delete('PH1');
    await t.tick();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    await t.tick();
    assert.equal(reverses(f).length, 2);
    assert.equal(opens(f).length, 2);
    assert.ok(logs.some((l) => l.includes('disconnected')));
  });

  it('only manages the configured serial', async () => {
    const f = fakeAdb();
    f.phones.set('MINE', { state: 'device', tunnels: new Set() });
    f.phones.set('OTHER', { state: 'device', tunnels: new Set() });
    const { t } = make(f, { serial: 'MINE' });
    await t.tick();
    assert.deepEqual(reverses(f).map((c) => c[1]), ['MINE']);
    assert.ok(f.calls.every((c) => !c.includes('OTHER')));
  });

  it('can skip opening the browser', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t } = make(f, { openOnConnect: false });
    await t.tick();
    assert.equal(reverses(f).length, 1);
    assert.equal(opens(f).length, 0);
  });

  it('survives adb failures and logs each distinct error once', async () => {
    const f = fakeAdb();
    f.setFail(true);
    const { t, logs } = make(f);
    await t.tick();
    await t.tick();
    await t.tick();
    assert.equal(logs.length, 1);
    assert.match(logs[0]!, /adb server crashed/);
    assert.ok(!logs[0]!.includes('more detail'));
    f.setFail(false);
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    await t.tick(); // recovers by itself
    assert.equal(reverses(f).length, 1);
  });

  it('only ever runs the allowed adb command shapes, for the agent port only', async () => {
    const f = fakeAdb();
    f.phones.set('PH1', { state: 'device', tunnels: new Set() });
    const { t } = make(f);
    await t.tick();
    f.phones.get('PH1')!.tunnels.clear();
    await t.tick();
    for (const c of f.calls) {
      const shape = c[0] === 'devices' ? 'devices'
        : c.slice(2, 4).join(' ') === 'reverse --list' ? 'list'
        : c[2] === 'reverse' && c[3] === 'tcp:8765' && c[4] === 'tcp:8765' && c.length === 5 ? 'reverse'
        : c.slice(2).join(' ') === 'shell am start -a android.intent.action.VIEW --es com.android.browser.application_id phonebox -d http://127.0.0.1:8765/ com.android.chrome' ? 'open'
        : c.slice(2).join(' ') === 'shell dumpsys window policy' ? 'locked?'
        : c.slice(2).join(' ') === 'shell pm path app.phonedeck' ? 'has-app'
        : 'FORBIDDEN';
      assert.notEqual(shape, 'FORBIDDEN', c.join(' '));
    }
  });

  it('rejects unsafe configuration', () => {
    const f = fakeAdb();
    assert.throws(() => new AdbTunnel({ adb: 'adb', port: 0, exec: f.exec }));
    assert.throws(() => new AdbTunnel({ adb: 'adb', port: 8765, serial: 'x; rm -rf /', exec: f.exec }));
    assert.throws(() => new AdbTunnel({ adb: 'adb', port: 8765, browser: 'chrome && calc', exec: f.exec }));
  });
});

describe('resolveAdb', () => {
  it('picks the first candidate that runs, or null', async () => {
    const exec: Exec = async (file) => { if (file !== 'good') throw new Error('nope'); return 'ok'; };
    assert.equal(await resolveAdb(['bad1', 'good', 'bad2'], exec), 'good');
    assert.equal(await resolveAdb(['bad1', 'bad2'], exec), null);
  });
});
