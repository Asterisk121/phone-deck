import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ShortcutIcons } from '../src/icons.ts';

// a real 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pb-icons-'));
  const exe = join(dir, 'app.exe');
  const lnk = join(dir, 'Thing.lnk');
  writeFileSync(exe, 'x');
  writeFileSync(lnk, 'x');
  return { dir: join(dir, 'icons'), exe, lnk };
}

describe('shortcut icons', () => {
  it('reads missing icons once, caches them, and serves data URLs by id', async () => {
    const s = setup();
    let reads = 0;
    const read = async (paths: string[]) => { reads++; return paths.map(() => PNG); };
    const defs = [{ id: 'a', label: 'A', file: `"${s.exe}"`, danger: 'safe' as const }, { id: 'b', label: 'B', file: s.lnk, danger: 'safe' as const }];
    const icons = new ShortcutIcons({ dir: s.dir, read, platform: 'win32' });
    await icons.load(defs);
    assert.equal(icons.get('a'), `data:image/png;base64,${PNG}`);
    assert.ok(icons.get('b'));
    assert.equal(readdirSync(s.dir).length, 2);
    const again = new ShortcutIcons({ dir: s.dir, read, platform: 'win32' });
    await again.load(defs);
    assert.equal(reads, 1, 'second start uses the cache');
    assert.ok(again.get('a'));
  });

  it('ignores anything that is not a PNG, skips missing files, and does nothing off Windows', async () => {
    const s = setup();
    const seen: string[][] = [];
    const icons = new ShortcutIcons({ dir: s.dir, read: async (p) => { seen.push(p); return ['ERR nope', '<svg>']; }, platform: 'win32' });
    await icons.load([
      { id: 'a', label: 'A', file: s.exe, danger: 'safe' },
      { id: 'b', label: 'B', file: s.lnk, danger: 'safe' },
      { id: 'gone', label: 'Gone', file: 'C:\\does\\not\\exist.exe', danger: 'safe' },
    ]);
    assert.equal(icons.get('a'), undefined);
    assert.equal(icons.get('b'), undefined);
    assert.equal(seen[0]!.length, 2, 'a missing file is never read');
    assert.equal(icons.isPending, false);
    const linux = new ShortcutIcons({ dir: s.dir, read: async () => { throw new Error('should not run'); }, platform: 'linux' });
    await linux.load([{ id: 'a', label: 'A', file: s.exe, danger: 'safe' }]);
    assert.equal(linux.get('a'), undefined);
  });

  it('survives a reader that fails', async () => {
    const s = setup();
    const logs: string[] = [];
    const icons = new ShortcutIcons({ dir: s.dir, read: async () => { throw new Error('boom'); }, platform: 'win32', log: (m) => logs.push(m) });
    await icons.load([{ id: 'a', label: 'A', file: s.exe, danger: 'safe' }]);
    assert.equal(icons.get('a'), undefined);
    assert.match(logs.join(' '), /boom/);
  });
});
