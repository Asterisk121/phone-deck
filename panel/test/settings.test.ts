import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeId, setIn, splitAddresses, tidy } from '../src/settings/settingsModel.ts';

const home = { name: 'Wi-Fi', url: 'https://192.168.1.5:8766/' };
const cable = { name: 'Ethernet', url: 'https://10.0.0.2:8766/' };
const virtual = { name: 'vEthernet (WSL)', url: 'https://172.24.0.1:8766/' };
const vpn = { name: 'Work VPN', url: 'https://10.8.0.2:8766/' };

test('Wi-Fi setup lists ordinary adapters first, keeping labels and addresses in order', () => {
  const input = [virtual, home, vpn, cable];
  assert.deepEqual(splitAddresses(input), { home: [home, cable], other: [virtual, vpn] });
  assert.deepEqual(input, [virtual, home, vpn, cable]);
});

test('Wi-Fi setup keeps the codes accessible when all adapters look virtual', () => {
  assert.deepEqual(splitAddresses([vpn, virtual]), { home: [vpn, virtual], other: [] });
  assert.deepEqual(splitAddresses([]), { home: [], other: [] });
});

test('changing a draft leaves the saved settings and sibling options untouched', () => {
  const saved = { wifi: { enabled: true, port: 8766 } };
  const draft = setIn(saved, 'wifi.enabled', undefined);
  assert.deepEqual(draft, { wifi: { port: 8766 } });
  assert.equal(saved.wifi.enabled, true);
  assert.deepEqual(setIn(draft, 'display.wallpaper', 'drift').display, { wallpaper: 'drift' });
});

test('clearing optional fields keeps explicit false and zero values', () => {
  assert.deepEqual(tidy({ list: [], label: '', missing: undefined, gain: 0, enabled: false }), { gain: 0, enabled: false });
});

test('shortcut ids avoid collisions and have a fallback for non-Latin names', () => {
  assert.equal(makeId('Google Chrome', ['google-chrome', 'google-chrome-2']), 'google-chrome-3');
  assert.equal(makeId('音楽', []), 'shortcut');
});
