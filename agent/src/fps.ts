import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Frames per second for the game page, measured by Intel's PresentMon (MIT licence), a small command-line tool that
 * reads frame timing from Windows' own event tracing. Nothing is sent anywhere.
 * - Off until the owner turns on "Show FPS" (controls.fps).
 * - PresentMon runs only while a Steam game runs, and only watches that game's process.
 * - Windows lets it read frame timing only for administrators or members of the built-in "Performance Log Users"
 *   group; Settings offers a one-time button that asks Windows (with its own prompt) to add this account.
 */
export const PRESENTMON = {
  version: '2.6.0',
  file: 'PresentMon-2.6.0-x64.exe',
  url: 'https://github.com/GameTechDev/PresentMon/releases/download/v2.6.0/PresentMon-2.6.0-x64.exe',
  // the exact Intel-signed file checked on 30 Nov 2026; a download that doesn't match is thrown away
  sha256: 'b2a706bc6ad475749e3b7e3409263aa1e6906d45bdcf993f6dbc0f660188f1af',
  size: 980_320,
} as const;
/** Windows' built-in "Performance Log Users" group (the same SID on every language of Windows) */
export const PERF_LOG_USERS_SID = 'S-1-5-32-559';

export type FpsStatus = 'off' | 'blocked' | 'missing' | 'no-permission' | 'waiting' | 'live';
export interface FpsReading { status: FpsStatus; fps?: number; low1?: number; frameMs?: number }

export function presentMonPath(dataDir: string): string | null {
  const dir = join(dataDir, 'presentmon');
  const f = join(dir, PRESENTMON.file);
  return existsSync(f) ? f : null;
}

/** Downloads the pinned PresentMon into the data folder, checking its SHA-256 before keeping it. */
export async function installPresentMon(dataDir: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const res = await fetchFn(PRESENTMON.url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`the download failed (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 5_000_000) throw new Error('the download was not the expected file');
  const hash = createHash('sha256').update(buf).digest('hex');
  if (hash !== PRESENTMON.sha256) throw new Error('the downloaded file did not match the expected one, so it was not kept');
  const dir = join(dataDir, 'presentmon');
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `${PRESENTMON.file}.part`);
  writeFileSync(tmp, buf);
  renameSync(tmp, join(dir, PRESENTMON.file));
  for (const f of readdirSync(dir)) if (f !== PRESENTMON.file && /^PresentMon-.*\.exe$/.test(f)) rmSync(join(dir, f), { force: true });
  return join(dir, PRESENTMON.file);
}

/** Is this Windows account allowed to read frame timing (an administrator, or in Performance Log Users)? */
export function canReadFrames(): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve(false);
    execFile('whoami.exe', ['/groups'], { windowsHide: true, timeout: 5000 }, (err, out) => resolve(!err && (out.includes(PERF_LOG_USERS_SID) || /S-1-16-12288/.test(out))));
  });
}

/**
 * The FPS numbers from PresentMon's CSV: frames in the last second, the 1% low over the last ten seconds, and the
 * average frame time. Fed one CSV line at a time.
 */
export class FrameStats {
  private col = -1;
  private times: { at: number; ms: number }[] = [];
  private readonly now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }

  line(text: string) {
    const cells = text.split(',');
    if (this.col < 0) { this.col = cells.findIndex((c) => c.trim() === 'MsBetweenPresents'); return; }
    const ms = Number(cells[this.col]);
    if (!Number.isFinite(ms) || ms <= 0 || ms > 5000) return;
    const t = this.now();
    this.times.push({ at: t, ms });
    while (this.times.length && t - this.times[0]!.at > 10_000) this.times.shift();
  }

  reading(): { fps: number; low1: number; frameMs: number } | null {
    const t = this.now();
    const recent = this.times.filter((x) => t - x.at <= 1000);
    if (recent.length < 2) return null;
    const avg = recent.reduce((a, x) => a + x.ms, 0) / recent.length;
    const all = [...this.times].map((x) => x.ms).sort((a, b) => b - a);
    const worst = all.slice(0, Math.max(1, Math.ceil(all.length / 100)));
    const low = worst.reduce((a, x) => a + x, 0) / worst.length;
    return { fps: Math.round(1000 / avg), low1: Math.round(1000 / low), frameMs: Math.round(avg * 10) / 10 };
  }
}

type Spawn = (file: string, args: string[]) => ChildProcess;

/** Runs PresentMon for one game process at a time, and stops it when the game stops. */
export class FpsReader {
  private child: ChildProcess | null = null;
  private pid = 0;
  private stats = new FrameStats();
  private denied = false;
  private buf = '';

  private readonly o: { dataDir: string; spawnFn?: Spawn; findPid: () => Promise<number | null>; allowed?: () => Promise<boolean> };
  constructor(o: { dataDir: string; spawnFn?: Spawn; findPid: () => Promise<number | null>; allowed?: () => Promise<boolean> }) { this.o = o; }

  private lastLook = 0;
  /** Called with each state update: keeps PresentMon on the running game's process, or stopped. */
  async reading(gameRunning: boolean, allowedHere = true): Promise<FpsReading> {
    if (gameRunning && !allowedHere) { this.stop(); return { status: 'blocked' }; }
    const exe = presentMonPath(this.o.dataDir);
    if (!exe) { this.stop(); return { status: 'missing' }; }
    if (!gameRunning) { this.stop(); this.denied = false; return { status: 'waiting' }; }
    if (this.denied) return { status: 'no-permission' };
    if (!this.child && Date.now() - this.lastLook > 5000) {
      this.lastLook = Date.now();
      if (this.o.allowed && !(await this.o.allowed())) { this.denied = true; return { status: 'no-permission' }; }
      const pid = await this.o.findPid();
      if (pid) this.start(exe, pid);
    }
    const r = this.stats.reading();
    return r ? { status: 'live', ...r } : { status: 'waiting' };
  }

  private start(exe: string, pid: number) {
    this.pid = pid;
    this.stats = new FrameStats();
    this.buf = '';
    const args = ['--process_id', String(pid), '--output_stdout', '--no_console_stats', '--v1_metrics', '--stop_existing_session', '--session_name', 'PhoneDeckFps', '--terminate_on_proc_exit'];
    const child = (this.o.spawnFn ?? ((f, a) => spawn(f, a, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })))(exe, args);
    this.child = child;
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (d: string) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) { this.stats.line(this.buf.slice(0, i).trim()); this.buf = this.buf.slice(i + 1); }
      if (this.buf.length > 10_000) this.buf = '';
    });
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (d: string) => { if (/access denied/i.test(d)) this.denied = true; });
    child.on('exit', () => { if (this.child === child) this.child = null; });
    child.on('error', () => { if (this.child === child) this.child = null; });
  }

  stop() {
    if (this.child) { try { this.child.kill(); } catch { /* gone */ } }
    this.child = null;
    this.pid = 0;
  }
}
