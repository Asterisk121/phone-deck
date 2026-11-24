import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createAgent, type Agent } from '../src/server.ts';
import {
  aggregateTop, parseNetstatBytes, parseProcNetDev, parsePs, parseTasklistCsv, statOne, SystemSampler,
  parseNetshSubinterfaces, perSecond, type Stats,
} from '../src/sampler.ts';
import type { Exec } from '../src/exec.ts';

const NETSTAT_EN = `Interface Statistics

                           Received            Sent

Bytes                    1234567890       987654321
Unicast packets             1000000          900000
Errors                            0               0
`;
const NETSTAT_TR = `Arayuz Istatistikleri

                           Alinan           Gonderilen

Bayt                      5000                 7000
Tek yonlu paketler          10                  20
`;

describe('parsers', () => {
  it('reads netstat -e totals in English and in a translated Windows', () => {
    assert.deepEqual(parseNetstatBytes(NETSTAT_EN), { rx: 1234567890, tx: 987654321 });
    assert.deepEqual(parseNetstatBytes(NETSTAT_TR), { rx: 5000, tx: 7000 });
    assert.equal(parseNetstatBytes('garbage\nno numbers here'), null);
  });

  it('sums /proc/net/dev without the loopback interface', () => {
    const text = `Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
    lo: 999999    100    0    0    0     0          0         0   999999     100    0    0    0     0       0          0
  eth0: 1000    10    0    0    0     0          0         0     2000      20    0    0    0     0       0          0
 wlan0: 300     3    0    0    0     0          0         0      400       4    0    0    0     0       0          0
`;
    assert.deepEqual(parseProcNetDev(text), { rx: 1300, tx: 2400 });
    assert.equal(parseProcNetDev('only a header'), null);
  });

  it('parses tasklist CSV with locale thousands separators and skips malformed lines', () => {
    const text = [
      '"chrome.exe","1234","Console","1","123.456 K"',
      '"chrome.exe","1300","Console","1","200,000 K"',
      '"Code.exe","999","Console","1","1 234 567 KB"',
      'INFO: garbage line',
      '"broken","x"',
    ].join('\r\n');
    assert.deepEqual(parseTasklistCsv(text), [
      { name: 'chrome.exe', kb: 123456 },
      { name: 'chrome.exe', kb: 200000 },
      { name: 'Code.exe', kb: 1234567 },
    ]);
  });

  it('parses ps output and keeps only the command base name', () => {
    assert.deepEqual(parsePs('  /usr/bin/firefox  500000\nbash  4000\n\nnot a row\n'), [
      { name: 'firefox', kb: 500000 },
      { name: 'bash', kb: 4000 },
    ]);
  });
});

describe('aggregateTop', () => {
  it('sums by program, sorts, limits, and exposes only names and megabytes', () => {
    const rows = [
      { name: 'chrome.exe', kb: 1024 * 300 },
      { name: 'Chrome.exe', kb: 1024 * 200 },
      { name: 'code.exe', kb: 1024 * 400 },
      { name: 'a.exe', kb: 1 }, { name: 'b.exe', kb: 2 }, { name: 'c.exe', kb: 3 }, { name: 'd.exe', kb: 4 },
    ];
    const top = aggregateTop(rows, 3);
    assert.deepEqual(top.map((t) => t.name), ['chrome', 'code', 'd']);
    assert.equal(top[0]!.memMB, 500);
    assert.deepEqual(Object.keys(top[0]!).sort(), ['memMB', 'name']);
  });

  it('strips control characters and caps name length', () => {
    const top = aggregateTop([{ name: 'ev\u0000il\u001b[31m' + 'x'.repeat(100) + '.exe', kb: 2048 }]);
    assert.ok(top[0]!.name.length <= 32);
    assert.ok(!/[\u0000-\u001f]/.test(top[0]!.name));
  });
});

describe('statOne', () => {
  it('computes usage, free and total space', async () => {
    const s = await statOne('C:\\', async () => ({ blocks: 1000, bsize: 2 ** 20, bavail: 250 }));
    assert.deepEqual(s, { name: 'C:', usedPercent: 75, freeGB: 0.2, totalGB: 1 });
  });
  it('returns null for missing drives, empty drives and hung drives', async () => {
    assert.equal(await statOne('Z:\\', async () => { throw new Error('ENOENT'); }), null);
    assert.equal(await statOne('E:\\', async () => ({ blocks: 0, bsize: 4096, bavail: 0 })), null);
    assert.equal(await statOne('N:\\', () => new Promise(() => {}), 30), null); // never answers
  });
});

describe('parseNetshSubinterfaces', () => {
  it('adds each interface once and skips loopback', () => {
    const text = [
      '',
      '   MTU  MediaSenseState   Bytes In  Bytes Out  Interface',
      '------  ---------------  ---------  ---------  -------------',
      '4294967295                1          0       2390  Loopback Pseudo-Interface 1',
      '  1500                1  69818329770 1296018939  Ethernet',
      '  1500                5        100        200  Wi-Fi 2',
    ].join('\r\n');
    assert.deepEqual(parseNetshSubinterfaces(text), { rx: 69818329870, tx: 1296019139 });
    assert.equal(parseNetshSubinterfaces('The following command was not found'), null);
  });
});

describe('perSecond', () => {
  it('handles a rollover, a reset and a bad interval', () => {
    assert.equal(perSecond(1000, 5000, 2), 2000);
    assert.equal(perSecond(2 ** 32 - 1000, 1000, 1), 2000); // one 32-bit rollover
    assert.equal(perSecond(1000, 100, 2), 0); // a reset: a rollover would mean ~2 GB/s
    assert.equal(perSecond(1000, 5000, 0), 0);
  });
});

describe('SystemSampler', () => {
  const metrics = () => ({ cpuPercent: 1, memUsedPercent: 2, uptimeSec: 3 });

  it('turns two byte counters into a per-second speed and never goes negative', async () => {
    let t = 0;
    let rx = 1_000;
    const exec: Exec = async () => `Interface Statistics\n\nBytes ${rx} 500\n`;
    const s = new SystemSampler({ platform: 'win32', exec, now: () => t, metrics, features: { disks: false, processes: false } });
    t = 1000; await s.sampleFast();
    assert.equal(s.latest().net, null); // needs two samples
    t = 3000; rx = 5_000; await s.sampleFast();
    assert.deepEqual(s.latest().net, { rxBps: 2000, txBps: 0 });
    t = 5000; rx = 100; await s.sampleFast(); // counter reset
    assert.equal(s.latest().net!.rxBps, 0);
  });

  it('counts a 32-bit netstat rollover as traffic, not as zero (a fast download wraps the counter every minute)', async () => {
    let t = 0;
    let rx = 2 ** 32 - 50_000_000; // 50 MB before the 4 GiB rollover
    const exec: Exec = async () => `Interface Statistics

Bytes ${rx} 500
`;
    const s = new SystemSampler({ platform: 'win32', exec, now: () => t, metrics, features: { disks: false, processes: false } });
    t = 1000; await s.sampleFast();
    t = 3000; rx = 130_000_000; await s.sampleFast(); // rolled over: 50 MB + 130 MB in 2 s
    assert.equal(s.latest().net!.rxBps, 90_000_000);
  });

  it('lists top programs from tasklist using the absolute system path', async () => {
    const seen: string[] = [];
    const exec: Exec = async (file) => { seen.push(file); return '"a.exe","1","Console","1","2,048 K"\r\n"b.exe","2","Console","1","4,096 K"\r\n'; };
    const s = new SystemSampler({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exec, metrics });
    await s.sampleProcesses();
    assert.deepEqual(s.latest().top, [{ name: 'b', memMB: 4 }, { name: 'a', memMB: 2 }]);
    assert.deepEqual(seen, ['C:\\Windows\\System32\\tasklist.exe']);
  });

  it('only runs fixed system tools, and nothing for disabled features', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => { calls.push([file, ...args]); return ''; };
    const env = { SystemRoot: 'C:\\Windows' };
    const off = new SystemSampler({ platform: 'win32', env, exec, metrics, features: { processes: false, network: false, disks: false } });
    await off.sampleFast(); await off.sampleProcesses(); await off.sampleDisks();
    assert.deepEqual(calls, []);
    assert.deepEqual(off.latest().top, []);
    assert.deepEqual(off.latest().disks, []);
    const on = new SystemSampler({ platform: 'win32', env, exec, metrics });
    await on.sampleFast(); await on.sampleProcesses();
    assert.deepEqual(calls, [
      ['C:\\Windows\\System32\\netsh.exe', 'interface', 'ipv4', 'show', 'subinterfaces'],
      ['C:\\Windows\\System32\\netsh.exe', 'interface', 'ipv6', 'show', 'subinterfaces'],
      ['C:\\Windows\\System32\\netstat.exe', '-e'], // netsh gave nothing here, so netstat is the fallback
      ['C:\\Windows\\System32\\tasklist.exe', '/fo', 'csv', '/nh'],
    ]);
  });

  it('reports only drives that answer and re-polls just those', async () => {
    const asked: string[] = [];
    const statfs = async (p: string) => {
      asked.push(p);
      if (p === 'C:\\') return { blocks: 100, bsize: 1024, bavail: 40 };
      throw new Error('no such drive');
    };
    const s = new SystemSampler({ platform: 'win32', statfs, metrics });
    await s.sampleDisks();
    assert.deepEqual(s.latest().disks.map((d) => d.name), ['C:']);
    assert.ok(asked.length > 20); // first pass probes the letters
    asked.length = 0;
    await s.sampleDisks();
    assert.deepEqual(asked, ['C:\\']); // later passes poll only what worked
  });

  it('keeps the last good value when a sampler fails and logs the error once', async () => {
    const logs: string[] = [];
    let fail = false;
    const exec: Exec = async () => { if (fail) throw new Error('tasklist blew up\nmore'); return '"a.exe","1","Console","1","1,024 K"'; };
    const s = new SystemSampler({ platform: 'win32', exec, metrics, log: (m) => logs.push(m) });
    await s.sampleProcesses();
    fail = true;
    await s.sampleProcesses(); await s.sampleProcesses();
    assert.deepEqual(s.latest().top, [{ name: 'a', memMB: 1 }]);
    assert.equal(logs.length, 1);
    assert.ok(!logs[0]!.includes('more'));
  });

  it('works on Linux through /proc and ps', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => { calls.push([file, ...args]); return 'bash 2048\nnode 10240\n'; };
    let net = 1000;
    const readText = async () => `h1\nh2\n eth0: ${net} 1 0 0 0 0 0 0 ${net} 1 0 0 0 0 0 0\n`;
    let t = 0;
    const s = new SystemSampler({ platform: 'linux', exec, readText, now: () => t, metrics });
    t = 1000; await s.sampleFast();
    t = 2000; net = 3000; await s.sampleFast();
    await s.sampleProcesses();
    assert.deepEqual(s.latest().net, { rxBps: 2000, txBps: 2000 });
    assert.deepEqual(s.latest().top.map((p) => p.name), ['node', 'bash']);
    assert.deepEqual(calls, [['/bin/ps', '-A', '-o', 'comm=', '-o', 'rss=']]);
  });
});

describe('/api/state widgets', () => {
  let agent: Agent;
  let port: number;
  let admin: string;
  const stats: Stats = {
    metrics: { cpuPercent: 7, memUsedPercent: 8, uptimeSec: 9 },
    disks: [{ name: 'C:', usedPercent: 50, freeGB: 100, totalGB: 200 }],
    net: { rxBps: 1, txBps: 2 },
    top: [{ name: 'node', memMB: 123 }],
  };
  before(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pbsafe-stats-'));
    agent = createAgent({ dataDir: dir, shortcuts: [], runner: async () => {}, stats: () => stats });
    port = await agent.listen();
    admin = (await import('node:fs')).readFileSync(join(dir, 'admin.key'), 'utf8').trim();
  });
  after(() => agent.close());

  it('serves the widgets to an authenticated client only', async () => {
    const anon = await fetch(`http://127.0.0.1:${port}/api/state`);
    assert.equal(anon.status, 401);
    const ok = await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { Authorization: `Bearer ${admin}` } });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as any;
    assert.deepEqual(body.metrics, stats.metrics);
    assert.deepEqual(body.disks, stats.disks);
    assert.deepEqual(body.net, stats.net);
    assert.deepEqual(body.top, stats.top);
  });

  it('webhook keys cannot read the widgets', async () => {
    const w = await fetch(`http://127.0.0.1:${port}/api/webhooks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'ci' }),
    });
    const key = ((await w.json()) as any).secret as string;
    const r = await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { Authorization: `Bearer ${key}` } });
    assert.equal(r.status, 403);
  });
});
