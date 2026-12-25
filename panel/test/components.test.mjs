import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

// Transform the same TSX as the production app, without opening a port or contacting a PC.
let vite;
before(async () => {
  vite = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
});
after(async () => { await vite?.close(); });

test('first launch exposes the connection cards without claiming an enrolled phone', async () => {
  const { Connect } = await vite.ssrLoadModule('/src/settings/Connections.tsx');
  const html = renderToStaticMarkup(createElement(Connect, { d: {}, set: assert.fail, notify: assert.fail, ask: assert.fail }));
  for (const id of ['usb', 'wifi', 'phones']) assert.ok(html.includes('data-card="' + id + '"'));
  assert.match(html, /Set up Wi-Fi/);
  assert.match(html, /No phones yet/);
  assert.doesNotMatch(html, /Show a Wi-Fi code/);
});

test('speaker sharing follows the stored switch and defaults to off', async () => {
  const { SoundCard } = await vite.ssrLoadModule('/src/settings/PhoneFeatures.tsx');
  const render = d => renderToStaticMarkup(createElement(SoundCard, { d, set: assert.fail }));
  assert.doesNotMatch(render({}), / checked=/);
  assert.match(render({ controls: { sound: true } }), / checked=/);
});

test('both camera cards are reachable from the Webcam tab', async () => {
  const { placeOf } = await vite.ssrLoadModule('/src/settings/Navigation.tsx');
  for (const id of ['camera', 'phonecam']) assert.deepEqual(placeOf(id), { tab: 'phone', sub: 'camera' });
});
