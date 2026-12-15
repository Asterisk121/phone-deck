import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addResolution, bestMode, makeFitter, parseFit, type FitDeps, type Size } from '../src/display-fit.ts';
import type { Display } from '../src/displays.ts';

const size = (width: number, height: number) => ({ width, height });
const virtual: Display = { name: '\\\\.\\DISPLAY3', width: 1920, height: 1080, primary: false, virtual: true, output: 0, card: 1 };
const XML = '<vdd_settings><resolutions>\n        <resolution>\n            <width>1920</width>\n            <height>1080</height>\n        </resolution>\n    </resolutions></vdd_settings>';

function fake(modes: Size[]) {
  const did: string[] = [];
  let xml = XML;
  let looks = 0;
  const deps: FitDeps = {
    modes: async () => [...modes, ...[...xml.matchAll(/<width>(\d+)<\/width>\s*<height>(\d+)/g)].map((m) => size(Number(m[1]), Number(m[2])))],
    set: async (n, s) => { did.push(`set ${s.width}x${s.height} on ${n.slice(4)}`); return true; },
    reload: async () => { did.push('reload'); return true; },
    list: async () => (looks++ ? [{ ...virtual, name: '\\\\.\\DISPLAY9' }] : []),
    read: () => xml,
    write: (x) => { xml = x; did.push('write'); },
  };
  return { deps, did };
}

test('a phone size is only taken when it is a sensible landscape one', () => {
  assert.deepEqual(parseFit('2401x1081'), size(2400, 1080));
  for (const bad of [null, '', '1080x2400', '99x99', '9000x3000', '2400x1080;x', 'x']) assert.equal(parseFit(bad), null);
});

test('the nearest size of the same shape is chosen', () => {
  const modes = [size(1920, 1080), size(1600, 720), size(2400, 1080), size(3200, 1440)];
  assert.deepEqual(bestMode(modes, size(2340, 1080)), null);
  assert.deepEqual(bestMode(modes, size(2400, 1080)), size(2400, 1080));
  assert.deepEqual(bestMode(modes, size(2000, 900)), size(1600, 720));
});

test('a resolution is added once', () => {
  const more = addResolution(XML, size(2340, 1080))!;
  assert.match(more, /<width>2340<\/width>/);
  assert.equal(addResolution(more, size(2340, 1080)), null);
  assert.equal(addResolution('<nothing/>', size(2340, 1080)), null);
});

test('a missing shape is added, the driver reloaded and the display set under its new name', async () => {
  const { deps, did } = fake([]);
  assert.equal(await makeFitter(deps, undefined, 1)(virtual, size(2340, 1080)), true);
  assert.deepEqual(did, ['write', 'reload', 'set 2340x1080 on DISPLAY9']);
});

test('a real screen, or one already the right shape, is left alone', async () => {
  const { deps, did } = fake([]);
  const fit = makeFitter(deps);
  assert.equal(await fit({ ...virtual, virtual: false }, size(2340, 1080)), false);
  assert.equal(await fit(virtual, size(1600, 900)), false);
  assert.deepEqual(did, []);
});
