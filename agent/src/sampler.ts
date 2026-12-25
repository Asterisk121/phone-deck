import { statfs as statfsCb } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { realExec, type Exec } from './exec.ts';
import { snapshot, type Metrics } from './metrics.ts';
import { Pulse } from './pulse.ts';

// ---- data the panel can show (read-only; no PIDs, paths or command lines) ----
export interface DiskStat { name: string; usedPercent: number; freeGB: number; totalGB: number }
export interface NetStat { rxBps: number; txBps: number }
export interface TopProc { name: string; memMB: number }
/** The last few minutes of CPU, memory and network, one point every `stepSec` seconds, for the trend charts. */
export interface History { stepSec: number; cpu: number[]; mem: number[]; rx: number[]; tx: number[] }
export interface Stats { metrics: Metrics; disks: DiskStat[]; net: NetStat | null; top: TopProc[]; history: History }

export interface Features { disks?: boolean; network?: boolean; processes?: boolean }

// ---------------------------------------------------------------- parsers (pure)

const WRAP32 = 2 ** 32;
/** Fastest believable link (10 Gbit/s, in bytes per second): anything above it is a counter reset, not traffic. */
const MAX_BPS = 1.25e9;
/**
 * Bytes per second between two readings of a byte counter. `netstat -e` on Windows reports 32-bit totals, which roll
 * over every 4 GiB (under a minute at gigabit speed); a smaller second reading that a single rollover explains at a
 * believable speed is counted as one. Anything else (an adapter restarting, say) reads as 0, never negative.
 */
export function perSecond(prev: number, cur: number, dt: number): number {
  if (!(dt > 0)) return 0;
  let delta = cur - prev;
  if (delta < 0 && prev < WRAP32 && cur < WRAP32) delta += WRAP32;
  const bps = delta / dt;
  return bps >= 0 && bps <= MAX_BPS ? Math.round(bps) : 0;
}

/** `netstat -e` on Windows: the first row of "label  received  sent" numbers is the byte totals. Locale-proof. */
export function parseNetstatBytes(text: string): { rx: number; tx: number } | null {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[^\d\s][^\d]*?\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (m) return { rx: Number(m[1]), tx: Number(m[2]) };
  }
  return null;
}

/**
 * `netsh interface ipv4|ipv6 show subinterfaces` on Windows: one row per interface ("MTU  MediaSenseState  BytesIn
 * BytesOut  Name") with 64-bit totals for that protocol. Each interface appears once, unlike `netstat -e`. The
 * loopback row (MTU 4294967295) is skipped. Locale-proof: only the numeric rows are read.
 */
export function parseNetshSubinterfaces(text: string): { rx: number; tx: number } | null {
  let rx = 0;
  let tx = 0;
  let any = false;
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\S/.exec(line);
    if (!m) continue;
    any = true;
    if (m[1] === '4294967295') continue; // loopback
    rx += Number(m[3]);
    tx += Number(m[4]);
  }
  return any ? { rx, tx } : null;
}

/** /proc/net/dev on Linux: sum received/sent bytes over all interfaces except loopback. */
export function parseProcNetDev(text: string): { rx: number; tx: number } | null {
  let rx = 0;
  let tx = 0;
  let any = false;
  for (const line of text.split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const iface = line.slice(0, i).trim();
    if (!iface || iface === 'lo') continue;
    const f = line.slice(i + 1).trim().split(/\s+/);
    if (f.length < 9) continue;
    rx += Number(f[0]);
    tx += Number(f[8]);
    any = true;
  }
  return any ? { rx, tx } : null;
}

/** `tasklist /fo csv /nh` -> image name and memory in KB. Digits-only parsing survives locale separators. */
export function parseTasklistCsv(text: string): { name: string; kb: number }[] {
  const rows: { name: string; kb: number }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^"([^"]*)","\d+","[^"]*","\d+","([^"]*)"$/.exec(line.trim());
    if (!m) continue;
    const kb = Number(m[2]!.replace(/\D/g, ''));
    if (Number.isFinite(kb)) rows.push({ name: m[1]!, kb });
  }
  return rows;
}

/** `ps -A -o comm= -o rss=` (Linux/macOS) -> command base name and memory in KB. */
export function parsePs(text: string): { name: string; kb: number }[] {
  const rows: { name: string; kb: number }[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(.+?)\s+(\d+)\s*$/.exec(line);
    if (!m) continue;
    rows.push({ name: m[1]!.split('/').pop()!, kb: Number(m[2]) });
  }
  return rows;
}

/** One chart point every 5 seconds, 72 points: six minutes. */
export const HISTORY_STEP_MS = 5_000;
export const HISTORY_POINTS = 72;

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 32);

/** Sum memory per program name and keep the biggest few. Only names and megabytes leave this function. */
export function aggregateTop(rows: { name: string; kb: number }[], n = 5): TopProc[] {
  const by = new Map<string, { name: string; kb: number }>();
  for (const r of rows) {
    const name = clean(r.name.replace(/\.exe$/i, ''));
    if (!name) continue;
    const key = name.toLowerCase();
    const cur = by.get(key);
    if (cur) cur.kb += r.kb;
    else by.set(key, { name, kb: r.kb });
  }
  return [...by.values()]
    .sort((a, b) => b.kb - a.kb)
    .slice(0, n)
    .map((p) => ({ name: p.name, memMB: Math.round(p.kb / 1024) }));
}

// ---------------------------------------------------------------- disks

type StatFs = (path: string) => Promise<{ blocks: number | bigint; bsize: number | bigint; bavail: number | bigint }>;
const realStatfs = promisify(statfsCb) as unknown as StatFs;

const round1 = (n: number) => Math.round(n * 10) / 10;

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => { t = setTimeout(() => reject(new Error('timeout')), ms); }),
    ]);
  } finally {
    if (t) clearTimeout(t);
  }
}

export async function statOne(path: string, statfs: StatFs, timeoutMs = 1500): Promise<DiskStat | null> {
  try {
    const s = await withTimeout(statfs(path), timeoutMs);
    const total = Number(s.blocks) * Number(s.bsize);
    const free = Number(s.bavail) * Number(s.bsize);
    if (!(total > 0)) return null;
    return {
      name: path.replace(/[\\/]+$/, '') || '/',
      usedPercent: Math.round((1 - free / total) * 100),
      freeGB: round1(free / 2 ** 30),
      totalGB: round1(total / 2 ** 30),
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- sampler

export interface SamplerOptions {
  exec?: Exec;
  statfs?: StatFs;
  readText?: (path: string) => Promise<string>;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  metrics?: () => Metrics;
  features?: Features;
  topCount?: number;
  /** Paths to report instead of auto-detecting drives. */
  disks?: string[];
  /** decides when to measure, shared by everything that does; rests while no phone looks */
  pulse?: Pulse;
  log?: (message: string) => void;
}

/**
 * Samples the machine in the background and caches the result, so any number of panels polling
 * costs the same. Everything here is read-only: it runs only fixed system tools (tasklist, netstat,
 * ps) with fixed arguments, never a shell and never anything a client sent.
 */
export class SystemSampler {
  private readonly exec: Exec;
  private readonly statfs: StatFs;
  private readonly readText: (path: string) => Promise<string>;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly metricsFn: () => Metrics;
  private readonly features: Required<Features>;
  private readonly topCount: number;
  private readonly diskPaths: string[] | null;
  private readonly log: (message: string) => void;
  private readonly pulse: Pulse;

  private metrics: Metrics | null = null;
  private disks: DiskStat[] = [];
  private net: NetStat | null = null;
  private top: TopProc[] = [];
  private prevNet: { rx: number; tx: number; t: number } | null = null;
  private readonly hist: History = { stepSec: HISTORY_STEP_MS / 1000, cpu: [], mem: [], rx: [], tx: [] };
  private lastHist = 0;
  /** chart points taken since the network was last read; filled in by the next reading */
  private netGap = 0;
  private workingDisks: string[] | null = null;
  private diskRounds = 0;
  private readonly inflight = new Set<string>();
  private readonly lastError = new Map<string, string>();
  private readonly failStreak = new Map<string, number>();
  private stops: (() => void)[] = [];

  constructor(o: SamplerOptions = {}) {
    this.exec = o.exec ?? realExec;
    this.statfs = o.statfs ?? realStatfs;
    this.readText = o.readText ?? ((p) => readFile(p, 'utf8'));
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.now = o.now ?? Date.now;
    this.metricsFn = o.metrics ?? snapshot;
    this.features = { disks: o.features?.disks ?? true, network: o.features?.network ?? true, processes: o.features?.processes ?? true };
    this.topCount = o.topCount ?? 5;
    this.diskPaths = o.disks ?? null;
    this.log = o.log ?? (() => {});
    this.pulse = o.pulse ?? new Pulse();
  }

  latest(): Stats {
    return { metrics: this.metrics ?? this.metricsFn(), disks: this.disks, net: this.net, top: this.top, history: { ...this.hist, cpu: [...this.hist.cpu], mem: [...this.hist.mem], rx: [...this.hist.rx], tx: [...this.hist.tx] } };
  }

  /** CPU/memory and network speed (cheap, every couple of seconds). */
  async sampleFast(): Promise<void> {
    this.metrics = this.metricsFn();
    if (this.features.network) await this.sampleNetwork();
    this.recordHistory();
  }

  private recordHistory(): void {
    const t = this.now();
    if (this.lastHist && t - this.lastHist < HISTORY_STEP_MS - 500) return;
    this.lastHist = t;
    const push = (a: number[], v: number) => { a.push(v); if (a.length > HISTORY_POINTS) a.shift(); };
    push(this.hist.cpu, this.metrics?.cpuPercent ?? 0);
    push(this.hist.mem, this.metrics?.memUsedPercent ?? 0);
    push(this.hist.rx, this.net?.rxBps ?? 0);
    push(this.hist.tx, this.net?.txBps ?? 0);
    this.netGap++;
  }

  private async sampleNetwork(): Promise<void> {
    await this.guard('network', async () => {
      const cur = await this.readNetBytes();
      const t = this.now();
      if (cur && this.prevNet) {
        const dt = (t - this.prevNet.t) / 1000;
        if (dt > 0) {
          this.net = { rxBps: perSecond(this.prevNet.rx, cur.rx, dt), txBps: perSecond(this.prevNet.tx, cur.tx, dt) };
          // after a rest this is the average over the whole rest, which is what the chart shows for it
          if (this.netGap > 2) {
            const n = Math.min(this.netGap, this.hist.rx.length);
            this.hist.rx.fill(this.net.rxBps, this.hist.rx.length - n);
            this.hist.tx.fill(this.net.txBps, this.hist.tx.length - n);
          }
        }
      }
      if (cur) { this.prevNet = { ...cur, t }; this.netGap = 0; }
    });
  }

  /** Top programs by memory (names and megabytes only). */
  async sampleProcesses(): Promise<void> {
    if (!this.features.processes) return;
    await this.guard('processes', async () => {
      let rows: { name: string; kb: number }[];
      if (this.platform === 'win32') {
        const root = this.env.SystemRoot ?? 'C:\\Windows';
        rows = parseTasklistCsv(await this.exec(`${root}\\System32\\tasklist.exe`, ['/fo', 'csv', '/nh']));
      } else {
        rows = parsePs(await this.exec('/bin/ps', ['-A', '-o', 'comm=', '-o', 'rss=']));
      }
      this.top = aggregateTop(rows, this.topCount);
    });
  }

  /** Disk usage. Drives that answer are re-polled; the full drive list is re-scanned now and then. */
  async sampleDisks(): Promise<void> {
    if (!this.features.disks) return;
    await this.guard('disks', async () => {
      const round = this.diskRounds++;
      const rescan = !this.workingDisks || round % 10 === 0; // full drive scan every 10th pass
      const candidates = rescan ? this.candidateDisks() : this.workingDisks!;
      const results = await Promise.all(candidates.map(async (p) => {
        if (this.inflight.has(p)) return null; // a previous probe is still stuck (dead network drive)
        this.inflight.add(p);
        try { return await statOne(p, this.statfs); } finally { this.inflight.delete(p); }
      }));
      const ok = results.filter((r): r is DiskStat => r !== null);
      this.disks = ok;
      this.workingDisks = candidates.filter((_, i) => results[i] !== null);
    });
  }

  start(): void {
    this.stop();
    this.stops = [
      // the processor and memory are read inside this program, so the charts go on while the rest is resting
      this.pulse.every(2_000, async () => { this.metrics = this.metricsFn(); this.recordHistory(); }, true),
      this.pulse.every(2_000, async () => { if (this.features.network) await this.sampleNetwork(); }),
      this.pulse.every(5_000, () => this.sampleProcesses()),
      this.pulse.every(30_000, () => this.sampleDisks()),
    ];
  }

  stop(): void {
    for (const s of this.stops) s();
    this.stops = [];
  }

  private candidateDisks(): string[] {
    if (this.diskPaths) return this.diskPaths;
    if (this.platform === 'win32') return 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((l) => `${l}:\\`);
    return ['/'];
  }

  private async readNetBytes(): Promise<{ rx: number; tx: number } | null> {
    if (this.platform === 'win32') {
      const root = this.env.SystemRoot ?? 'C:\\Windows';
      // IPv4 and IPv6 each count their own traffic, so the two are added. netstat -e is only the fallback: it also adds
      // every filter driver stacked on an adapter, which counted a download about four times over on a real PC.
      const netsh = async (ip: string) => parseNetshSubinterfaces(await this.exec(`${root}\\System32\\netsh.exe`, ['interface', ip, 'show', 'subinterfaces']).catch(() => ''));
      const v4 = await netsh('ipv4');
      const v6 = await netsh('ipv6');
      if (v4 || v6) return { rx: (v4?.rx ?? 0) + (v6?.rx ?? 0), tx: (v4?.tx ?? 0) + (v6?.tx ?? 0) };
      return parseNetstatBytes(await this.exec(`${root}\\System32\\netstat.exe`, ['-e']));
    }
    if (this.platform === 'linux') return parseProcNetDev(await this.readText('/proc/net/dev'));
    return null; // macOS: not supported yet
  }

  /** A failing sampler keeps its last good value and logs each distinct error once. */
  private async guard(name: string, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
      this.lastError.delete(name);
      this.failStreak.delete(name);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 160);
      const streak = (this.failStreak.get(name) ?? 0) + 1;
      this.failStreak.set(name, streak);
      if (streak < 2) return; // one slow run that the next one fixes is not worth a log line
      if (this.lastError.get(name) !== msg) {
        this.lastError.set(name, msg);
        this.log(`stats: ${name}: ${msg}`);
      }
    }
  }
}
