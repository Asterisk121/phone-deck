import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { validateConfig } from '../src/config.ts';
import { shortcutLauncher, unquote } from '../src/launch.ts';

function fakeSpawn(fail?: Error) {
  const calls: { cmd: string; args: string[]; opts: Record<string, unknown>; unref: boolean }[] = [];
  const fn = ((cmd: string, args: string[], opts: Record<string, unknown>) => {
    const rec = { cmd, args, opts, unref: false };
    const child = Object.assign(new EventEmitter(), { unref() { rec.unref = true; } });
    calls.push(rec);
    setImmediate(() => (fail ? child.emit('error', fail) : child.emit('spawn')));
    return child;
  }) as never;
  return { fn, calls };
}

describe('shortcut launcher', () => {
  it('starts a program detached, shown, without a shell, and does not wait for it', async () => {
    const s = fakeSpawn();
    await shortcutLauncher({ spawnFn: s.fn, exists: () => true })('C:\\Program Files\\App\\app.exe', ['--x']);
    const c = s.calls[0]!;
    assert.equal(c.cmd, 'C:\\Program Files\\App\\app.exe');
    assert.deepEqual(c.args, ['--x']);
    assert.equal(c.opts.detached, true);
    assert.equal(c.opts.shell, false);
    assert.equal(c.opts.windowsHide, false);
    assert.equal(c.unref, true);
    assert.equal('timeout' in c.opts, false);
  });

  it('opens a .lnk through explorer.exe as a single argument', async () => {
    const s = fakeSpawn();
    await shortcutLauncher({ spawnFn: s.fn, exists: () => true, systemRoot: 'C:\\Windows' })('C:\\Users\\me\\Desktop\\WhatsApp.lnk', []);
    assert.equal(s.calls[0]!.cmd, 'C:\\Windows\\explorer.exe');
    assert.deepEqual(s.calls[0]!.args, ['C:\\Users\\me\\Desktop\\WhatsApp.lnk']);
  });

  it('strips quotes pasted around a path', async () => {
    const s = fakeSpawn();
    await shortcutLauncher({ spawnFn: s.fn, exists: () => true })('"D:\\Games\\Steam\\steam.exe"', []);
    assert.equal(s.calls[0]!.cmd, 'D:\\Games\\Steam\\steam.exe');
    assert.equal(unquote('  "C:\\a b\\c.exe" '), 'C:\\a b\\c.exe');
    assert.equal(unquote('C:\\a.exe'), 'C:\\a.exe');
  });

  it('fails clearly for a missing file, a failed start, or arguments on a .lnk', async () => {
    await assert.rejects(shortcutLauncher({ spawnFn: fakeSpawn().fn, exists: () => false })('C:\\nope.exe', []), /not found/);
    await assert.rejects(shortcutLauncher({ spawnFn: fakeSpawn(new Error('ENOENT')).fn, exists: () => true })('C:\\a.exe', []), /ENOENT/);
    await assert.rejects(shortcutLauncher({ spawnFn: fakeSpawn().fn, exists: () => true })('C:\\a.lnk', ['x']), /cannot take arguments/);
  });

  it('config stores the path without the quotes', () => {
    const r = validateConfig({ shortcuts: [{ id: 'steam', label: 'Steam', file: '"D:\\Games\\Steam\\steam.exe"', danger: 'safe' }] }, { mainPort: 8765 });
    assert.deepEqual(r.errors, []);
    assert.equal(r.config.shortcuts?.[0]?.file, 'D:\\Games\\Steam\\steam.exe');
  });
});
