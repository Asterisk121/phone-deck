import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { byCell, isArranged, moveTo, place, stepTo, type Item } from '../../panel/src/catalog.ts';

// the panel's placement rule, which the phone app repeats in NativeHome.pack
const cell = (items: Item[], w: string) => { const s = place(items).get(w)!; return [s.x, s.y]; };
const page: Item[] = [{ w: 'clock', cols: 4, rows: 2 }, { w: 'cpu', cols: 4, rows: 2 }, { w: 'disks' }, { w: 'sound' }];

describe('widget placement', () => {
  it('fills the first free cells from the top left when no cell is chosen', () => {
    assert.deepEqual(['clock', 'cpu', 'disks', 'sound'].map((w) => cell(page, w)), [[0, 0], [4, 0], [0, 2], [4, 2]]);
    assert.equal(isArranged(page), false);
  });
  it('moves one widget into a cell and leaves the others where they were', () => {
    const next = moveTo(page, 'cpu', 2, 4);
    assert.deepEqual(['clock', 'cpu', 'disks', 'sound'].map((w) => cell(next, w)), [[0, 0], [2, 4], [0, 2], [4, 2]]);
    assert.equal(isArranged(next), true);
  });
  it('swaps two widgets of one size', () => {
    const next = moveTo(page, 'sound', 0, 2);
    assert.deepEqual([cell(next, 'sound'), cell(next, 'disks')], [[0, 2], [4, 2]]);
  });
  it('refuses a drop that would push a bigger widget away, on a full page', () => {
    const full: Item[] = [...page, { w: 'memory', cols: 2, rows: 1 }];
    assert.equal(moveTo(full, 'memory', 0, 2), full);
  });
  it('steps over a neighbour with an arrow, and keeps inside the eight columns', () => {
    assert.deepEqual(cell(stepTo(page, 'disks', 1, 0), 'disks'), [4, 2]);
    assert.equal(stepTo(page, 'sound', 1, 0), page);
    assert.deepEqual(byCell(moveTo(page, 'disks', 7, 4)).map((i) => i.w), ['clock', 'cpu', 'sound', 'disks']);
  });
  it('places a saved page with no cells the way the phone always has', () => {
    const friend: Item[] = [{ w: 'clock', cols: 4, rows: 2 }, { w: 'cpu', cols: 2, rows: 1 }, { w: 'cores', cols: 2, rows: 1 }, { w: 'gpu', cols: 2, rows: 1 }, { w: 'disks' }, { w: 'sound' }, { w: 'memory', cols: 2, rows: 1 }];
    assert.deepEqual(friend.map((i) => cell(friend, i.w)), [[0, 0], [4, 0], [6, 0], [4, 1], [0, 2], [4, 2], [6, 1]]);
  });
  it('gives a hidden widget no cell', () => {
    const next = moveTo([...page, { w: 'memory', hidden: true, x: 0, y: 0 }], 'cpu', 4, 4);
    assert.equal(next.find((i) => i.w === 'memory')!.x, undefined);
  });
});
