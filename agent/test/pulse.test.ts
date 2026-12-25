import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { explain, realExec } from '../src/exec.ts';
import { Pulse } from '../src/pulse.ts';
import { SystemSampler } from '../src/sampler.ts';

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Pulse', () => {
  it('rests while nobody asks, and catches up at once when somebody does', async () => {
    let t = 0;
    let runs = 0;
    let free = 0;
    const p = new Pulse({ now: () => t, restAfterMs: 1000 });
    const stop = [p.every(5, async () => { runs++; }), p.every(5, async () => { free++; }, true)];
    await nap(40);
    assert.ok(runs > 1);
    t = 5000;
    await nap(20);
    const at = runs;
    const freeAt = free;
    await nap(40);
    assert.equal(runs, at);
    assert.ok(free > freeAt); // the free readings go on
    p.asked();
    assert.equal(runs, at + 1); // straight away, not at the next turn
    await nap(30);
    assert.ok(runs > at + 1);
    for (const s of stop) s();
    const end = runs;
    await nap(20);
    assert.equal(runs, end);
  });

  it('never starts a reading that is still running, and goes on after one that failed', async () => {
    let running = 0;
    let most = 0;
    let runs = 0;
    const p = new Pulse();
    const stop = p.every(3, async () => { runs++; most = Math.max(most, ++running); await nap(15); running--; throw new Error('no'); });
    await nap(120);
    stop();
    assert.equal(most, 1);
    assert.ok(runs > 1);
  });
});

describe('after a rest', () => {
  it('fills the network chart with the average of the rest', async () => {
    let t = 0;
    let rx = 0;
    const s = new SystemSampler({
      platform: 'linux', now: () => t, features: { disks: false, processes: false },
      metrics: () => ({ cpuPercent: 1, memUsedPercent: 1, uptimeSec: 1 }) as never,
      readText: async () => ` eth0: ${rx} 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0`,
    });
    await s.sampleFast();
    const record = (s as unknown as { recordHistory: () => void }).recordHistory.bind(s);
    for (let i = 0; i < 10; i++) { t += 5000; record(); }
    t += 5000; rx = 55_000; // 1000 bytes a second over 55 s
    await s.sampleFast();
    const h = s.latest().history.rx;
    assert.deepEqual(h.slice(1), Array(h.length - 1).fill(1000));
  });
});

describe('why a program failed', () => {
  it('names running out of time, the exit code and a missing program, and keeps the original text', () => {
    const why = (o: object) => (explain('C:\\Windows\\System32\\tasklist.exe', 10_000, Object.assign(new Error('Command failed'), o)) as Error).message.split('\n');
    assert.deepEqual(why({ killed: true, code: null }), ['tasklist.exe took longer than 10 s and was stopped', 'Command failed']);
    assert.equal(why({ code: 1, stderr: 'daemon is not running\r\nmore' })[0], 'tasklist.exe failed with code 1: daemon is not running');
    assert.equal(why({ code: 'ENOENT' })[0], 'tasklist.exe is not on this PC');
  });

  it('applies to programs that are really run', async () => {
    await assert.rejects(realExec(process.execPath, ['-e', 'process.exit(3)']), /failed with code 3/);
    await assert.rejects(realExec('no-such-program-here', []), /is not on this PC/);
  });
});
