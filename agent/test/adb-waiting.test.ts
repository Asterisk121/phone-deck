import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdbTunnel, parseDevices, parseWaiting } from '../src/adb.ts';
import { judgeUsb, type UsbSight } from '../src/usb-look.ts';

test('phones adb sees but cannot use yet are reported with their state', () => {
  const out = [
    'List of devices attached',
    '3ec5bd52\tdevice',
    'R58N12ABCDE\tunauthorized',
    'emulator-5554\toffline',
    '0123456789ABCDEF\tno permissions (missing udev rules?); see [http://developer.android.com/tools/device.html]',
    '',
  ].join('\r\n');
  assert.deepEqual(parseDevices(out), ['3ec5bd52']);
  assert.deepEqual(parseWaiting(out), [
    { serial: 'R58N12ABCDE', state: 'unauthorized' },
    { serial: 'emulator-5554', state: 'offline' },
    { serial: '0123456789ABCDEF', state: 'no permissions' },
  ]);
});

test('no waiting phones when adb lists none', () => {
  assert.deepEqual(parseWaiting('List of devices attached\n\n'), []);
});

test('what Windows sees is put in words: ready, no driver, debugging off, nothing', () => {
  const adb = ['USB\\MS_COMP_WINUSB', 'USB\\COMPAT_VID_2A70&Class_FF&SubClass_42&Prot_01'];
  assert.equal(judgeUsb([{ error: 0, ids: adb }]), 'ready');
  assert.equal(judgeUsb([{ error: 28, ids: ['USB\\Class_FF&SubClass_42&Prot_01'] }, { error: 0, ids: ['USB\\Class_06&SubClass_01&Prot_01'] }]), 'driver');
  assert.equal(judgeUsb([{ error: 0, ids: ['USB\\MS_COMP_MTP', 'USB\\Class_06&SubClass_01&Prot_01'] }]), 'no-debugging');
  assert.equal(judgeUsb([{ error: 0, ids: ['USB\\Class_FF&SubClass_42&Prot_03'] }, { error: 0, ids: ['USB\\Class_03'] }]), 'none', 'fastboot and a mouse');
});

/** A tunnel on a fake clock whose adb lists `list` phones and whose Windows sees `sight`. */
function stuck(sight: UsbSight) {
  const calls: string[] = [];
  const s = { list: '', t: 0, sight, looks: 0, failOpen: 0 };
  const tunnel = new AdbTunnel({
    adb: 'adb', port: 8765, now: () => s.t, fullscreen: false, sleep: async () => {}, look: async () => { s.looks++; return s.sight; },
    exec: async (_f, a) => {
      calls.push(a.join(' '));
      if (a[0] === 'kill-server') s.list = 'PH1\tdevice\n';
      if (a[0] === 'devices') return `List of devices attached\n${s.list}\n`;
      if (a.includes('--list')) return 'UsbFfs tcp:8765 tcp:8765';
      if (a.includes('am') && s.failOpen-- > 0) throw new Error('not yet');
      return '';
    },
  });
  const run = async (seconds: number) => { for (let i = 0; i < seconds; i += 3) { s.t += 3000; await tunnel.tick(); } };
  return { s, calls, tunnel, run };
}

test('a stuck adb is started again, but only when Windows has a phone ready', async () => {
  const a = stuck('ready');
  await a.run(6);
  assert.equal(a.s.looks, 0, 'nothing is asked in the first moments');
  await a.run(45);
  assert.equal(a.calls.filter((c) => c === 'kill-server').length, 1);
  assert.deepEqual(a.tunnel.connected().phones, ['PH1']);
  for (const sight of ['driver', 'no-debugging', 'none', 'unknown'] as const) {
    const b = stuck(sight);
    await b.run(600);
    assert.equal(b.calls.includes('kill-server'), false, sight);
    assert.equal(b.tunnel.connected().sight, sight);
    assert.ok(b.s.looks < 16, 'looking slows down');
  }
});

test('adb that stays stuck is restarted less and less often', async () => {
  const a = stuck('ready');
  const t = new AdbTunnel({ adb: 'adb', port: 8765, now: () => a.s.t, look: async () => 'ready', exec: async (_f, x) => { a.calls.push(x.join(' ')); return 'List of devices attached\n\n'; } });
  for (let i = 0; i < 1200; i++) { a.s.t += 3000; await t.tick(); } // an hour
  const n = a.calls.filter((c) => c === 'kill-server').length;
  assert.ok(n >= 4 && n <= 8, String(n));
});

test('opening on the phone is tried three times, then left alone', async () => {
  const a = stuck('none');
  a.s.list = 'PH1\tdevice\n'; a.s.failOpen = 1;
  await a.run(30);
  assert.equal(a.calls.filter((c) => c.includes('am start')).length, 2);
  const b = stuck('none');
  b.s.list = 'PH1\tdevice\n'; b.s.failOpen = 99;
  await b.run(60);
  assert.equal(b.calls.filter((c) => c.includes('am start')).length, 3);
});

/** A phone with (or without) the app at some version, and what installing on it does. */
function phoneWithApp(code: number | null, install: string | Error = 'Performing Streamed Install\nSuccess\n') {
  const calls: string[] = [];
  const exec = async (_f: string, a: string[]) => {
    calls.push(a.join(' '));
    if (a[0] === 'devices') return 'List of devices attached\nPH1\tdevice\n';
    if (a.includes('--list')) return 'UsbFfs tcp:8765 tcp:8765';
    if (a.includes('dumpsys')) return code === null ? 'Unable to find package: app.phonedeck\n' : `Packages:\n  Package [app.phonedeck]\n    versionCode=${code} minSdk=26 targetSdk=36\n`;
    if (a.includes('pm')) return code === null ? '' : 'package:/data/app/x/base.apk\n';
    if (a[2] === 'install') { if (install instanceof Error) throw install; return install; }
    return '';
  };
  const t = new AdbTunnel({ adb: 'adb', port: 8765, exec, fullscreen: false, sleep: async () => {}, app: { apk: 'C:\\pd\\app\\PhoneDeck.apk', code: 3, name: '1.0.0-beta.3' } });
  return { calls, t, installs: () => calls.filter((c) => c.includes(' install ')) };
}

test('a phone with an older Phone Deck app gets the one this PC carries, once per plug-in, before it is opened', async () => {
  const a = phoneWithApp(1);
  await a.t.tick(); await a.t.tick();
  assert.deepEqual(a.installs(), ['-s PH1 install -r C:\\pd\\app\\PhoneDeck.apk']);
  assert.ok(a.calls.findIndex((c) => c.includes(' install ')) < a.calls.findIndex((c) => c.includes('am start')));
  for (const code of [3, 4, null]) {
    const b = phoneWithApp(code);
    await b.t.tick();
    assert.deepEqual(b.installs(), [], `versionCode ${code}`);
  }
});

test('an app signed with another key is left alone and the Settings page is told why', async () => {
  const err = Object.assign(new Error('Command failed'), { stderr: 'adb: failed to install C:\\pd\\app\\PhoneDeck.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package app.phonedeck signatures do not match newer version; ignoring!]' });
  const a = phoneWithApp(1, err);
  await a.t.tick();
  assert.equal(a.t.connected().app, 'other-signature');
  assert.deepEqual(a.t.connected().phones, ['PH1'], 'the tunnel still works');
  assert.equal(a.calls.filter((c) => c.includes('uninstall')).length, 0, 'nothing is ever uninstalled');
});

test('a locked phone is opened (with a fresh pairing code) only once it is unlocked', async () => {
  let locked = true;
  const calls: string[] = [];
  let codes = 0;
  const t = new AdbTunnel({
    adb: 'adb', port: 8765, fullscreen: false, sleep: async () => {}, pairCode: () => `code${++codes}`.padEnd(20, 'x'),
    exec: async (_f, a) => {
      calls.push(a.join(' '));
      if (a[0] === 'devices') return 'List of devices attached\nPH1\tdevice\n';
      if (a.includes('--list')) return 'UsbFfs tcp:8765 tcp:8765';
      // as a OnePlus Nord reports it: showingAndNotOccluded stays true after unlocking, so only showing= counts
      if (a.includes('policy')) return `KeyguardServiceDelegate\n      showing=${locked}\n      showingAndNotOccluded=true\n`;
      if (a.includes('pm')) return 'package:/data/app/x/base.apk\n';
      return '';
    },
  });
  await t.tick(); await t.tick();
  assert.equal(calls.filter((c) => c.includes('am start')).length, 0, 'not opened behind the lock screen');
  assert.deepEqual(t.connected().phones, ['PH1'], 'the tunnel is up meanwhile');
  locked = false;
  await t.tick(); await t.tick();
  const opens = calls.filter((c) => c.includes('am start'));
  assert.equal(opens.length, 1);
  assert.match(opens[0]!, /--es pair code1/);
});
