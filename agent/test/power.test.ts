import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeChanges, validateConfig } from '../src/config.ts';
import { PcControls, POWER_GRACE_SECONDS } from '../src/controls.ts';
import type { Exec } from '../src/exec.ts';

const env = { SystemRoot: 'C:\\Windows' };

function make(config: ConstructorParameters<typeof PcControls>[0]['config'], platform: NodeJS.Platform = 'win32') {
  const calls: string[][] = [];
  const exec: Exec = async (file, args) => { calls.push([file, ...args]); return ''; };
  let now = 1_000_000;
  const c = new PcControls({ config, listed: () => [], exec, platform, env, now: () => now });
  return { c, calls, advance: (ms: number) => { now += ms; } };
}

describe('PcControls: power', () => {
  it('does nothing unless switched on, and says so in info', async () => {
    const { c, calls } = make({});
    assert.equal(c.info.power, undefined);
    assert.equal((await c.power('shutdown')).result, 'disabled');
    assert.deepEqual(calls, []);
  });

  it('offers all four actions by default once enabled, or only the ones listed', () => {
    assert.deepEqual(make({ power: { enabled: true } }).c.info.power, ['shutdown', 'restart', 'sleep', 'lock']);
    assert.deepEqual(make({ power: { enabled: true, actions: ['lock', 'sleep'] } }).c.info.power, ['sleep', 'lock']);
  });

  it('accepts only the four known actions (and cancel), nothing free-form', async () => {
    const { c, calls } = make({ power: { enabled: true } });
    for (const bad of ['format c:', 'shutdown /s /t 0', '', undefined, null, 5, {}, '__proto__', 'SHUTDOWN']) {
      assert.equal((await c.power(bad)).result, 'bad-request', String(bad));
    }
    assert.deepEqual(calls, []);
  });

  it('refuses an action that was not switched on, but still allows cancel', async () => {
    const { c, calls } = make({ power: { enabled: true, actions: ['lock'] } });
    assert.equal((await c.power('shutdown')).result, 'not-allowed');
    assert.equal((await c.power('cancel')).result, 'ok');
    assert.deepEqual(calls, [['C:\\Windows\\System32\\shutdown.exe', '/a']]);
  });

  it('shutdown needs a single-use confirmation, then waits the grace period so it can be cancelled', async () => {
    const { c, calls } = make({ power: { enabled: true } });
    const first = await c.power('shutdown');
    assert.equal(first.result, 'needs-confirm');
    assert.deepEqual(calls, []);
    const done = await c.power('shutdown', first.confirm);
    assert.equal(done.result, 'ok');
    assert.equal(done.graceSeconds, POWER_GRACE_SECONDS);
    assert.deepEqual(calls, [['C:\\Windows\\System32\\shutdown.exe', '/s', '/t', String(POWER_GRACE_SECONDS), '/c', 'Shut down from Phone Deck']]);
    assert.equal((await c.power('shutdown', first.confirm)).result, 'bad-confirm'); // single use
  });

  it('a token for one action cannot be used for another, and expires', async () => {
    const { c, calls, advance } = make({ power: { enabled: true } });
    const t = await c.power('sleep');
    assert.equal((await c.power('restart', t.confirm)).result, 'bad-confirm');
    const t2 = await c.power('sleep');
    advance(6000);
    assert.equal((await c.power('sleep', t2.confirm)).result, 'bad-confirm');
    assert.deepEqual(calls, []);
  });

  it('restart, sleep and lock use fixed commands; lock needs no confirmation', async () => {
    const { c, calls } = make({ power: { enabled: true } });
    const r = await c.power('restart'); await c.power('restart', r.confirm);
    const s = await c.power('sleep'); await c.power('sleep', s.confirm);
    assert.equal((await c.power('lock')).result, 'ok');
    assert.deepEqual(calls, [
      ['C:\\Windows\\System32\\shutdown.exe', '/r', '/t', String(POWER_GRACE_SECONDS), '/c', 'Restart from Phone Deck'],
      ['C:\\Windows\\System32\\rundll32.exe', 'powrprof.dll,SetSuspendState', '0,1,0'],
      ['C:\\Windows\\System32\\rundll32.exe', 'user32.dll,LockWorkStation'],
    ]);
  });

  it('is rate limited, and only works on Windows', async () => {
    const { c } = make({ power: { enabled: true } });
    for (let i = 0; i < 4; i++) assert.equal((await c.power('lock')).result, 'ok');
    assert.equal((await c.power('lock')).result, 'rate-limited');
    assert.equal((await make({ power: { enabled: true } }, 'linux').c.power('lock')).result, 'unsupported');
  });
});

describe('config: controls.power', () => {
  it('is validated: a known action list, each once', () => {
    const v = validateConfig({ controls: { power: { enabled: true, actions: ['shutdown', 'lock'] } } }, { mainPort: 8765 });
    assert.deepEqual(v.errors, []);
    assert.deepEqual(v.config.controls!.power, { enabled: true, actions: ['shutdown', 'lock'] });
    for (const bad of [['reboot'], ['lock', 'lock'], 'lock', ['shutdown', 'restart', 'sleep', 'lock', 'lock'], [5]]) {
      assert.ok(validateConfig({ controls: { power: { actions: bad } } }, { mainPort: 8765 }).errors.length > 0, JSON.stringify(bad));
    }
    assert.ok(validateConfig({ controls: { power: { enabled: true, extra: 1 } } }, { mainPort: 8765 }).errors.length > 0);
  });

  it('turning it on, or adding an action, is a dangerous change; turning it off is not', () => {
    const off = validateConfig({}, { mainPort: 8765 }).config;
    const on = validateConfig({ controls: { power: { enabled: true } } }, { mainPort: 8765 }).config;
    assert.ok(describeChanges(off, on).some((c) => c.text.startsWith('power.enabled') && c.danger));
    assert.ok(describeChanges(on, off).every((c) => !c.danger));
    const lock = validateConfig({ controls: { power: { enabled: true, actions: ['lock'] } } }, { mainPort: 8765 }).config;
    const more = validateConfig({ controls: { power: { enabled: true, actions: ['lock', 'shutdown'] } } }, { mainPort: 8765 }).config;
    assert.ok(describeChanges(lock, more).some((c) => c.text.startsWith('power.actions') && c.danger));
  });
});
