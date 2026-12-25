import { readFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { realExec, type Exec } from './exec.ts';
import { Pulse } from './pulse.ts';

// ---- data the panel can show (read-only) --------------------------------------------------
export interface GpuStat { name: string; loadPercent: number; tempC: number | null; memUsedMB: number; memTotalMB: number }
export interface BatteryStat { percent: number; charging: boolean }
export interface TopCpu { name: string; cpuPercent: number }
export interface PingStat { name: string; ms: number | null }
export interface ContainerStat { name: string; running: boolean; status: string }

/** Why there is no container list: Docker is installed but not running, or not installed at all. */
export type DockerDown = 'stopped' | 'missing';
/** Two readings of the programs' CPU time further apart than this say nothing about now. */
const CPU_STALE_MS = 60_000;

/** The PC's own Wi-Fi link (hidden on a wired desktop). */
export interface WifiStat { percent: number; ssid: string | null }

export interface LocalExtrasData {
  gpu: GpuStat[];
  wifi: WifiStat | null;
  battery: BatteryStat | null;
  topCpu: TopCpu[];
  ping: PingStat[];
  containers: ContainerStat[];
  dockerDown: DockerDown;
}

export interface ExtrasFeatures {
  gpu?: boolean;
  battery?: boolean;
  /** Wi-Fi signal of this PC (default on; hidden without a wireless adapter) */
  wifi?: boolean;
  /** show the network name next to the signal (default true) */
  wifiName?: boolean;
  /** top programs by CPU (names only); follows the "processes" switch */
  processes?: boolean;
}

// ---- parsers (pure) -------------------------------------------------------------------------
const clean = (s: string, n = 40) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
// whole numbers, rounded: newer NVIDIA drivers report some fields with decimals (a temperature of "62.21")
const num = (s: string): number | null => (/^\d+(\.\d+)?$/.test(s) ? Math.round(Number(s)) : null);

/** `nvidia-smi --query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total --format=csv,noheader,nounits` */
export function parseNvidiaSmi(text: string): GpuStat[] {
  const out: GpuStat[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(.*), (\d+(?:\.\d+)?|\[N\/A\]), (\d+(?:\.\d+)?|\[N\/A\]), (\d+(?:\.\d+)?|\[N\/A\]), (\d+(?:\.\d+)?|\[N\/A\])\s*$/.exec(line.trim());
    if (!m) continue;
    out.push({
      name: clean(m[1]!),
      loadPercent: num(m[2]!) ?? 0,
      tempC: num(m[3]!),
      memUsedMB: num(m[4]!) ?? 0,
      memTotalMB: num(m[5]!) ?? 0,
    });
    if (out.length >= 4) break;
  }
  return out;
}

/** Windows: "87|2" = charge percent | BatteryStatus (1 = discharging, 4/5 = low/critical). Empty = no battery. */
export function parseWindowsBattery(text: string): BatteryStat | null {
  const m = /^\s*(\d{1,3})\|(\d{1,2})\s*$/m.exec(text);
  if (!m) return null;
  const status = Number(m[2]);
  return { percent: Math.min(100, Number(m[1])), charging: ![1, 4, 5].includes(status) };
}

/** Linux: contents of capacity and status under /sys/class/power_supply/BAT*. */
export function parseSysBattery(capacity: string, status: string): BatteryStat | null {
  const p = /^\s*(\d{1,3})\s*$/.exec(capacity);
  if (!p) return null;
  return { percent: Math.min(100, Number(p[1])), charging: /^(charging|full)/i.test(status.trim()) };
}

/**
 * `netsh wlan show interfaces`: the first percentage is the signal quality, and the line that starts
 * with SSID (not BSSID, which is another device's hardware address and is never read) is the network name.
 * Works in any Windows language because it keys on the % sign and the word SSID.
 */
export function parseNetshWlan(text: string, showName = true): WifiStat | null {
  const sig = /(\d{1,3})\s*%/.exec(text);
  if (!sig) return null;
  const name = /^\s*SSID\s*:\s*(.+?)\s*$/m.exec(text);
  return { percent: Math.min(100, Number(sig[1])), ssid: showName && name ? clean(name[1]!, 32) : null };
}

/** Linux /proc/net/wireless: link quality is out of 70 on most drivers. */
export function parseProcWireless(text: string): WifiStat | null {
  for (const line of text.split('\n')) {
    const m = /^\s*\w+:\s+\d+\s+(\d+)\.?/.exec(line);
    if (m) return { percent: Math.min(100, Math.round((Number(m[1]) / 70) * 100)), ssid: null };
  }
  return null;
}

/** Lines of "name<TAB>cumulative CPU seconds" -> rows (Windows Get-Process output). */
export function parseCpuSeconds(text: string): { name: string; seconds: number }[] {
  const rows: { name: string; seconds: number }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.lastIndexOf('\t');
    if (i <= 0) continue;
    const raw = line.slice(i + 1).trim();
    if (!raw) continue; // protected processes report no CPU time
    const seconds = Number(raw.replace(',', '.'));
    const name = clean(line.slice(0, i), 32);
    if (name && Number.isFinite(seconds) && seconds >= 0) rows.push({ name, seconds });
  }
  return rows;
}

/** Linux `ps -A -o comm= -o times=` -> same shape. */
export function parsePsTimes(text: string): { name: string; seconds: number }[] {
  const rows: { name: string; seconds: number }[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(.+?)\s+(\d+)\s*$/.exec(line);
    if (m) rows.push({ name: clean(m[1]!.split('/').pop()!, 32), seconds: Number(m[2]) });
  }
  return rows;
}

/** CPU used per program since the previous sample, as a share of the whole machine. */
export function topCpuDelta(
  prev: Map<string, number>,
  rows: { name: string; seconds: number }[],
  elapsedSec: number,
  coreCount: number,
  n = 5,
): { top: TopCpu[]; totals: Map<string, number> } {
  const totals = new Map<string, number>();
  for (const r of rows) {
    const name = r.name.replace(/\.exe$/i, '');
    totals.set(name, (totals.get(name) ?? 0) + r.seconds);
  }
  const top: TopCpu[] = [];
  if (elapsedSec > 0 && coreCount > 0) {
    for (const [name, secs] of totals) {
      const before = prev.get(name);
      if (before === undefined) continue;
      const pct = Math.max(0, secs - before) / elapsedSec / coreCount * 100;
      if (pct >= 0.5) top.push({ name, cpuPercent: Math.round(pct * 10) / 10 });
    }
  }
  top.sort((a, b) => b.cpuPercent - a.cpuPercent);
  return { top: top.slice(0, n), totals };
}

/** Round-trip time from ping output in any language ("time=12ms", "zaman=12ms", "time<1ms"). */
export function parsePing(text: string): number | null {
  const m = /[=<]\s*(\d+(?:[.,]\d+)?)\s*ms/i.exec(text);
  return m ? Math.max(1, Math.round(Number(m[1]!.replace(',', '.')))) : null;
}

/** `docker ps --all --format "{{.Names}}\t{{.State}}\t{{.Status}}"` */
export function parseContainers(text: string): ContainerStat[] {
  const out: ContainerStat[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [name, state, status] = line.split('\t');
    if (!name || !state) continue;
    out.push({ name: clean(name, 32), running: state.trim() === 'running', status: clean(status ?? state, 40) });
    if (out.length >= 12) break;
  }
  return out;
}

const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$/;
export const isPingHost = (h: string) => HOST_RE.test(h);

// ---- sampler --------------------------------------------------------------------------------
export interface ExtrasOptions {
  exec?: Exec;
  readText?: (path: string) => Promise<string>;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  cores?: number;
  features?: ExtrasFeatures;
  /** hosts to ping, from config only (never from a client) */
  ping?: { name: string; host: string }[];
  /** container listing, from config only */
  docker?: { enabled?: boolean; command?: string };
  /** decides when to measure, shared by everything that does; rests while no phone looks */
  pulse?: Pulse;
  log?: (message: string) => void;
}

/**
 * Optional read-only extras. Everything is a fixed system tool with fixed arguments (never a shell,
 * never anything a client sent); hosts to ping and the docker command come only from config.json.
 */
export class LocalExtras {
  private readonly exec: Exec;
  private readonly readText: (path: string) => Promise<string>;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly cores: number;
  private readonly features: Required<ExtrasFeatures>;
  private readonly pingTargets: { name: string; host: string }[];
  private readonly docker: { enabled: boolean; command: string };
  private readonly log: (message: string) => void;

  private gpu: GpuStat[] = [];
  private wifi: WifiStat | null = null;
  private battery: BatteryStat | null = null;
  private topCpu: TopCpu[] = [];
  private ping: PingStat[] = [];
  private containers: ContainerStat[] = [];
  private gpuTool: string | null | undefined; // undefined = not looked for yet, null = none found
  private cpuPrev: { totals: Map<string, number>; t: number } | null = null;
  private readonly lastError = new Map<string, string>();
  private readonly failStreak = new Map<string, number>();
  private stops: (() => void)[] = [];
  private dockerDown: DockerDown | null = null;
  private readonly pulse: Pulse;

  constructor(o: ExtrasOptions = {}) {
    this.exec = o.exec ?? realExec;
    this.readText = o.readText ?? ((p) => readFile(p, 'utf8'));
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.now = o.now ?? Date.now;
    this.cores = o.cores ?? Math.max(1, cpus().length);
    this.features = {
      gpu: o.features?.gpu ?? true, battery: o.features?.battery ?? true, processes: o.features?.processes ?? true,
      wifi: o.features?.wifi ?? true, wifiName: o.features?.wifiName ?? true,
    };
    this.pingTargets = (o.ping ?? []).filter((p) => isPingHost(p.host)).slice(0, 6).map((p) => ({ name: clean(p.name || p.host, 24), host: p.host }));
    this.docker = { enabled: o.docker?.enabled === true, command: o.docker?.command ?? 'docker' };
    this.log = o.log ?? (() => {});
    this.pulse = o.pulse ?? new Pulse();
  }

  latest(): Partial<LocalExtrasData> {
    const out: Partial<LocalExtrasData> = {};
    if (this.gpu.length) out.gpu = this.gpu;
    if (this.wifi) out.wifi = this.wifi;
    if (this.battery) out.battery = this.battery;
    if (this.topCpu.length) out.topCpu = this.topCpu;
    if (this.ping.length) out.ping = this.ping;
    if (this.docker.enabled) out.containers = this.containers;
    if (this.docker.enabled && this.dockerDown) out.dockerDown = this.dockerDown;
    return out;
  }

  private sys32 = () => `${this.env.SystemRoot ?? 'C:\\Windows'}\\System32`;

  async sampleGpu(): Promise<void> {
    if (!this.features.gpu || this.gpuTool === null) return;
    await this.guard('gpu', async () => {
      if (this.gpuTool === undefined) {
        const candidates = this.platform === 'win32'
          ? [`${this.sys32()}\\nvidia-smi.exe`, `${this.env.ProgramFiles ?? 'C:\\Program Files'}\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe`]
          : ['/usr/bin/nvidia-smi'];
        this.gpuTool = null;
        for (const c of candidates) {
          try { await this.exec(c, ['-L']); this.gpuTool = c; break; } catch { /* not here */ }
        }
        if (this.gpuTool === null) return; // no NVIDIA tool: GPU widget stays hidden
      }
      const text = await this.exec(this.gpuTool, [
        '--query-gpu=name,utilization.gpu,temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits',
      ]);
      this.gpu = parseNvidiaSmi(text);
    });
  }

  async sampleBattery(): Promise<void> {
    if (!this.features.battery) return;
    await this.guard('battery', async () => {
      if (this.platform === 'win32') {
        const ps = `${this.sys32()}\\WindowsPowerShell\\v1.0\\powershell.exe`;
        const cmd = 'Get-CimInstance Win32_Battery | Select-Object -First 1 | ForEach-Object { "$($_.EstimatedChargeRemaining)|$($_.BatteryStatus)" }';
        this.battery = parseWindowsBattery(await this.exec(ps, ['-NoProfile', '-NonInteractive', '-Command', cmd]));
      } else if (this.platform === 'linux') {
        this.battery = parseSysBattery(
          await this.readText('/sys/class/power_supply/BAT0/capacity'),
          await this.readText('/sys/class/power_supply/BAT0/status'),
        );
      }
    }, true);
  }

  async sampleWifi(): Promise<void> {
    if (!this.features.wifi) return;
    await this.guard('wifi', async () => {
      if (this.platform === 'win32') {
        this.wifi = parseNetshWlan(await this.exec(`${this.sys32()}\\netsh.exe`, ['wlan', 'show', 'interfaces']), this.features.wifiName);
      } else if (this.platform === 'linux') {
        this.wifi = parseProcWireless(await this.readText('/proc/net/wireless'));
      }
    }, true);
  }

  async sampleTopCpu(): Promise<void> {
    if (!this.features.processes) return;
    await this.guard('topcpu', async () => {
      let rows: { name: string; seconds: number }[];
      if (this.platform === 'win32') {
        const ps = `${this.sys32()}\\WindowsPowerShell\\v1.0\\powershell.exe`;
        const cmd = 'Get-Process | ForEach-Object { $_.ProcessName + [char]9 + $_.CPU }';
        rows = parseCpuSeconds(await this.exec(ps, ['-NoProfile', '-NonInteractive', '-Command', cmd]));
      } else if (this.platform === 'linux') {
        rows = parsePsTimes(await this.exec('/bin/ps', ['-A', '-o', 'comm=', '-o', 'times=']));
      } else {
        return;
      }
      const t = this.now();
      // after a rest the last reading is too old to say what is busy now
      if (this.cpuPrev && t - this.cpuPrev.t > CPU_STALE_MS) this.cpuPrev = null;
      const r = topCpuDelta(this.cpuPrev?.totals ?? new Map(), rows, this.cpuPrev ? (t - this.cpuPrev.t) / 1000 : 0, this.cores);
      if (this.cpuPrev) this.topCpu = r.top;
      this.cpuPrev = { totals: r.totals, t };
    });
  }

  async samplePing(): Promise<void> {
    if (!this.pingTargets.length) return;
    this.ping = await Promise.all(this.pingTargets.map(async (p) => {
      try {
        const out = this.platform === 'win32'
          ? await this.exec(`${this.sys32()}\\PING.EXE`, ['-n', '1', '-w', '1500', p.host])
          : await this.exec('/bin/ping', ['-c', '1', '-W', '2', p.host]);
        return { name: p.name, ms: parsePing(out) };
      } catch {
        return { name: p.name, ms: null }; // no reply (ping exits non-zero)
      }
    }));
  }

  async sampleContainers(): Promise<void> {
    if (!this.docker.enabled) return;
    await this.guard('docker', async () => {
      try {
        const text = await this.exec(this.docker.command, ['ps', '--all', '--format', '{{.Names}}\t{{.State}}\t{{.Status}}']);
        this.containers = parseContainers(text);
        this.dockerDown = null;
      } catch (e) {
        // a slow answer says nothing about Docker; any other failure means there is no list to show
        if ((e as { killed?: boolean }).killed !== true) {
          this.containers = [];
          this.dockerDown = (e as { code?: unknown }).code === 'ENOENT' ? 'missing' : 'stopped';
        }
        throw e;
      }
    });
  }

  start(): void {
    this.stop();
    this.stops = [
      this.pulse.every(5_000, () => this.sampleGpu()),
      this.pulse.every(30_000, () => this.sampleBattery()),
      this.pulse.every(15_000, () => this.sampleWifi()),
      this.pulse.every(10_000, async () => {
        // what is busy takes two readings; at the start and after a rest the second one follows soon
        const first = !this.cpuPrev || this.now() - this.cpuPrev.t > CPU_STALE_MS;
        await this.sampleTopCpu();
        if (!first || !this.cpuPrev) return;
        await new Promise<void>((done) => { setTimeout(done, 2_000).unref(); });
        await this.sampleTopCpu();
      }),
      this.pulse.every(10_000, () => this.samplePing()),
      this.pulse.every(15_000, () => this.sampleContainers()),
    ];
  }

  stop(): void {
    for (const s of this.stops) s();
    this.stops = [];
  }

  /** A failing sampler keeps its last value and logs each distinct error once. `quiet` = never log (e.g. no battery). */
  private async guard(name: string, fn: () => Promise<void>, quiet = false): Promise<void> {
    try {
      await fn();
      this.lastError.delete(name);
      this.failStreak.delete(name);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 160);
      const streak = (this.failStreak.get(name) ?? 0) + 1;
      this.failStreak.set(name, streak);
      if (streak < 2) return; // one slow run that the next one fixes is not worth a log line
      if (!quiet && this.lastError.get(name) !== msg) {
        this.lastError.set(name, msg);
        this.log(`stats: ${name}: ${msg}`);
      }
    }
  }
}
