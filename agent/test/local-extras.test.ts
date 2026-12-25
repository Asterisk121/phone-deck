import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Exec } from '../src/exec.ts';
import {
  isPingHost, LocalExtras, parseContainers, parseCpuSeconds, parseNetshWlan, parseNvidiaSmi, parsePing, parseProcWireless,
  parsePsTimes, parseSysBattery, parseWindowsBattery, topCpuDelta,
} from '../src/local-extras.ts';

describe('local extras: parsers', () => {
  it('reads nvidia-smi CSV with decimal fields (newer drivers report a temperature of "62.21")', () => {
    assert.deepEqual(parseNvidiaSmi('NVIDIA GeForce RTX 4070 SUPER, 81, 62.21, 6136, 12282\r\n'), [
      { name: 'NVIDIA GeForce RTX 4070 SUPER', loadPercent: 81, tempC: 62, memUsedMB: 6136, memTotalMB: 12282 },
    ]);
  });

  it('reads nvidia-smi CSV, including N/A temperatures', () => {
    const text = 'NVIDIA GeForce RTX 4070, 12, 54, 1843, 12282\nNVIDIA Tesla T4, 0, [N/A], 0, 15360\nnot a gpu line\n';
    assert.deepEqual(parseNvidiaSmi(text), [
      { name: 'NVIDIA GeForce RTX 4070', loadPercent: 12, tempC: 54, memUsedMB: 1843, memTotalMB: 12282 },
      { name: 'NVIDIA Tesla T4', loadPercent: 0, tempC: null, memUsedMB: 0, memTotalMB: 15360 },
    ]);
  });

  it('reads battery state on Windows and Linux, and treats "no battery" as none', () => {
    assert.deepEqual(parseWindowsBattery('87|2\r\n'), { percent: 87, charging: true });
    assert.deepEqual(parseWindowsBattery('41|1'), { percent: 41, charging: false });
    assert.deepEqual(parseWindowsBattery('9|5'), { percent: 9, charging: false }); // critical = discharging
    assert.equal(parseWindowsBattery(''), null);
    assert.deepEqual(parseSysBattery('73\n', 'Charging\n'), { percent: 73, charging: true });
    assert.deepEqual(parseSysBattery('73', 'Discharging'), { percent: 73, charging: false });
    assert.equal(parseSysBattery('x', 'y'), null);
  });

  it('turns cumulative CPU seconds into a share of the machine, ignoring new and exited programs', () => {
    const before = parseCpuSeconds('chrome\t100\nchrome\t50\ncode\t10\nsvchost\t\n');
    assert.deepEqual(before, [{ name: 'chrome', seconds: 100 }, { name: 'chrome', seconds: 50 }, { name: 'code', seconds: 10 }]);
    const first = topCpuDelta(new Map(), before, 0, 8);
    assert.deepEqual(first.top, []); // nothing to compare with yet
    // 10 s later on an 8-core machine: chrome used 40 CPU-seconds, code 5, a new program appeared
    const now = [{ name: 'chrome.exe', seconds: 190 }, { name: 'code', seconds: 15 }, { name: 'fresh', seconds: 99 }];
    const second = topCpuDelta(first.totals, now, 10, 8);
    // chrome: 40 CPU-seconds / 10 s = 4 busy cores of 8 = 50 %;  code: 5 / 10 / 8 = 6.25 %
    assert.deepEqual(second.top, [{ name: 'chrome', cpuPercent: 50 }, { name: 'code', cpuPercent: 6.3 }]);
  });

  it('parses Linux ps times', () => {
    assert.deepEqual(parsePsTimes('  /usr/bin/firefox  300\nbash 2\n'), [{ name: 'firefox', seconds: 300 }, { name: 'bash', seconds: 2 }]);
  });

  it('reads ping times in any language and treats a missing time as no reply', () => {
    assert.equal(parsePing('Reply from 1.1.1.1: bytes=32 time=12ms TTL=57'), 12);
    assert.equal(parsePing('Reply from 1.1.1.1: bytes=32 time<1ms TTL=57'), 1);
    assert.equal(parsePing('Yanit 1.1.1.1: bayt=32 zaman=7ms TTL=57'), 7);
    assert.equal(parsePing('64 bytes from 1.1.1.1: icmp_seq=1 ttl=57 time=11.4 ms'), 11);
    assert.equal(parsePing('Request timed out.'), null);
    assert.equal(parsePing('Destination host unreachable.'), null);
  });

  it('only accepts plain host names and addresses for ping (no option injection)', () => {
    for (const ok of ['1.1.1.1', 'router.local', 'example.com', '192.168.1.1']) assert.ok(isPingHost(ok), ok);
    for (const bad of ['-n 5', '--help', 'a b', 'x;calc', '$(id)', '', '.hidden', 'a'.repeat(300)]) assert.ok(!isPingHost(bad), bad);
  });

  it('parses docker ps output and caps it', () => {
    const lines = Array.from({ length: 20 }, (_, i) => `web${i}\trunning\tUp ${i} hours`).join('\n');
    assert.equal(parseContainers(lines).length, 12);
    assert.deepEqual(parseContainers('db\texited\tExited (0) 2 days ago\n'), [{ name: 'db', running: false, status: 'Exited (0) 2 days ago' }]);
  });
});

describe('Wi-Fi signal', () => {
  const EN = `
There is 1 interface on the system:

    Name                   : Wi-Fi
    State                  : connected
    SSID                   : Home Network 5G
    BSSID                  : aa:bb:cc:dd:ee:ff
    Network type           : Infrastructure
    Receive rate (Mbps)    : 866.7
    Signal                 : 87%
    Profile                : Home Network 5G
`;
  const TR = `    Ad                     : Wi-Fi\n    SSID                   : Evim\n    BSSID                  : 11:22:33:44:55:66\n    Alma hizi (Mbps)       : 300\n    Sinyal                 : 64%\n`;

  it('reads the signal and network name in English and in a translated Windows, never the BSSID', () => {
    assert.deepEqual(parseNetshWlan(EN), { percent: 87, ssid: 'Home Network 5G' });
    assert.deepEqual(parseNetshWlan(TR), { percent: 64, ssid: 'Evim' });
    assert.ok(!JSON.stringify(parseNetshWlan(EN)).includes('aa:bb'));
  });

  it('can hide the network name, and treats "no wireless interface" as nothing', () => {
    assert.deepEqual(parseNetshWlan(EN, false), { percent: 87, ssid: null });
    assert.equal(parseNetshWlan('There is no wireless interface on the system.'), null);
    assert.equal(parseNetshWlan(''), null);
  });

  it('reads Linux link quality', () => {
    const text = 'Inter-| sta-|   Quality\n face | tus | link level noise\n wlan0: 0000   35.  -75.  -256        0\n';
    assert.deepEqual(parseProcWireless(text), { percent: 50, ssid: null });
    assert.equal(parseProcWireless('Inter-|\n face |\n'), null);
  });

  it('LocalExtras reports it with the absolute netsh path and stays silent without an adapter', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (f, a) => { calls.push([f, ...a]); return EN; };
    const x = new LocalExtras({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exec });
    await x.sampleWifi();
    assert.deepEqual(x.latest().wifi, { percent: 87, ssid: 'Home Network 5G' });
    assert.deepEqual(calls[0], ['C:\\Windows\\System32\\netsh.exe', 'wlan', 'show', 'interfaces']);
    const logs: string[] = [];
    const none = new LocalExtras({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exec: async () => { throw new Error('no wlan service'); }, log: (m) => logs.push(m) });
    await none.sampleWifi();
    assert.deepEqual(logs, []);
    assert.equal(none.latest().wifi, undefined);
    const off = new LocalExtras({ platform: 'win32', env: { SystemRoot: 'C:\\Windows' }, exec, features: { wifi: false } });
    calls.length = 0;
    await off.sampleWifi();
    assert.deepEqual(calls, []);
  });
});

describe('LocalExtras', () => {
  const env = { SystemRoot: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' };

  it('stays silent and stops looking when there is no NVIDIA tool or no battery', async () => {
    const calls: string[][] = [];
    const logs: string[] = [];
    const exec: Exec = async (file, args) => { calls.push([file, ...args]); throw new Error('not found'); };
    const x = new LocalExtras({ platform: 'win32', env, exec, log: (m) => logs.push(m) });
    await x.sampleGpu();
    const afterFirst = calls.length;
    await x.sampleGpu(); await x.sampleGpu();
    assert.equal(calls.length, afterFirst); // gave up: no repeated probing
    await x.sampleBattery();
    assert.deepEqual(logs, []);
    assert.deepEqual(x.latest(), {});
  });

  it('reports the GPU and battery when present, using absolute system paths', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => {
      calls.push([file, ...args]);
      if (file.endsWith('nvidia-smi.exe')) return args[0] === '-L' ? 'GPU 0: RTX' : 'RTX 4070, 30, 50, 1000, 12000';
      return '64|2';
    };
    const x = new LocalExtras({ platform: 'win32', env, exec });
    await x.sampleGpu(); await x.sampleBattery();
    assert.equal(x.latest().gpu![0]!.loadPercent, 30);
    assert.deepEqual(x.latest().battery, { percent: 64, charging: true });
    assert.ok(calls.every((c) => c[0]!.startsWith('C:\\Windows\\System32\\')));
    assert.ok(calls.some((c) => c[0]!.endsWith('powershell.exe') && c.includes('-NoProfile')));
  });

  it('computes top programs by CPU from two samples', async () => {
    let t = 0;
    let secs = 100;
    const exec: Exec = async () => `chrome\t${secs}\nidle\t1`;
    const x = new LocalExtras({ platform: 'win32', env, exec, now: () => t, cores: 4 });
    t = 1000; await x.sampleTopCpu();
    assert.equal(x.latest().topCpu, undefined);
    t = 11_000; secs = 120; await x.sampleTopCpu(); // 20 CPU-seconds in 10 s on 4 cores = 50 %
    assert.deepEqual(x.latest().topCpu, [{ name: 'chrome', cpuPercent: 50 }]);
  });

  it('can switch the process list off entirely', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (f, a) => { calls.push([f, ...a]); return ''; };
    const x = new LocalExtras({ platform: 'win32', env, exec, features: { processes: false } });
    await x.sampleTopCpu();
    assert.deepEqual(calls, []);
  });

  it('pings only configured, valid hosts with fixed arguments, and shows no reply as null', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (file, args) => {
      calls.push([file, ...args]);
      if (args.includes('10.255.255.1')) throw new Error('exit 1');
      return 'Reply from x: bytes=32 time=9ms TTL=57';
    };
    const x = new LocalExtras({
      platform: 'win32', env, exec,
      ping: [{ name: 'Router', host: '192.168.1.1' }, { name: 'Dead', host: '10.255.255.1' }, { name: 'Evil', host: '-n 100000' }],
    });
    await x.samplePing();
    assert.deepEqual(x.latest().ping, [{ name: 'Router', ms: 9 }, { name: 'Dead', ms: null }]);
    assert.deepEqual(calls[0], ['C:\\Windows\\System32\\PING.EXE', '-n', '1', '-w', '1500', '192.168.1.1']);
    assert.equal(calls.length, 2); // the invalid host was never passed to ping
  });

  it('lists containers only when enabled in config', async () => {
    const calls: string[][] = [];
    const exec: Exec = async (f, a) => { calls.push([f, ...a]); return 'db\trunning\tUp 3 hours\n'; };
    const off = new LocalExtras({ platform: 'win32', env, exec });
    await off.sampleContainers();
    assert.equal(calls.length, 0);
    assert.equal(off.latest().containers, undefined);
    const on = new LocalExtras({ platform: 'win32', env, exec, docker: { enabled: true } });
    await on.sampleContainers();
    assert.deepEqual(on.latest().containers, [{ name: 'db', running: true, status: 'Up 3 hours' }]);
    assert.deepEqual(calls[0], ['docker', 'ps', '--all', '--format', '{{.Names}}\t{{.State}}\t{{.Status}}']);
  });

  it('says when Docker is not running or not installed, and keeps the list when it is only slow', async () => {
    let fail: object | null = null;
    const exec: Exec = async () => { if (fail) throw Object.assign(new Error('no'), fail); return 'db\trunning\tUp 3 hours\n'; };
    const x = new LocalExtras({ platform: 'win32', env, exec, docker: { enabled: true } });
    await x.sampleContainers();
    assert.equal(x.latest().dockerDown, undefined);
    fail = { killed: true };
    await x.sampleContainers();
    assert.equal(x.latest().containers!.length, 1);
    assert.equal(x.latest().dockerDown, undefined);
    fail = { code: 1 };
    await x.sampleContainers();
    assert.deepEqual([x.latest().containers, x.latest().dockerDown], [[], 'stopped']);
    fail = { code: 'ENOENT' };
    await x.sampleContainers();
    assert.equal(x.latest().dockerDown, 'missing');
    fail = null;
    await x.sampleContainers();
    assert.deepEqual([x.latest().containers!.length, x.latest().dockerDown], [1, undefined]);
  });

  it('does not judge what is busy from a reading made before a rest', async () => {
    let t = 1000;
    let secs = 100;
    const x = new LocalExtras({ platform: 'win32', env, exec: async () => `chrome\t${secs}`, now: () => t, cores: 1 });
    await x.sampleTopCpu();
    t += 600_000; secs = 400; await x.sampleTopCpu();
    assert.equal(x.latest().topCpu, undefined);
    t += 10_000; secs = 405; await x.sampleTopCpu();
    assert.deepEqual(x.latest().topCpu, [{ name: 'chrome', cpuPercent: 50 }]);
  });
});
