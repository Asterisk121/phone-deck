import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Live video from cameras on your own network.
 *
 * The AGENT pulls each camera's RTSP stream with ffmpeg and hands the phone plain JPEG frames. The phone
 * never learns a camera address or password (they live only in config.json and in this process's
 * command line), and a camera is only started while somebody is watching: the last viewer leaving
 * stops ffmpeg. At most `maxStreams` cameras run at once.
 */

export interface CameraDef { id: string; name: string; url: string; /** fixed ffmpeg arguments instead of an RTSP address (the PC screen) */ args?: string[] }
export interface CameraInfo { id: string; name: string }

/** A running ffmpeg, reduced to what the hub needs (so tests can stand in for it). */
export interface CamProc {
  onData(cb: (chunk: Buffer) => void): void;
  /** `why` is the program's own last words, for a picture that never came */
  onExit(cb: (why?: string) => void): void;
  kill(): void;
}
export type CamSpawner = (file: string, args: string[]) => CamProc;

export const realCamSpawner: CamSpawner = (file, args) => {
  const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, shell: false });
  let exited = false;
  let said = '';
  let why: string | undefined;
  const exitCbs: ((why?: string) => void)[] = [];
  const done = (reason: string | undefined) => { if (exited) return; exited = true; why = reason; exitCbs.forEach((f) => f(why)); };
  child.stderr?.on('data', (d: Buffer) => { said = (said + d.toString()).slice(-1000); });
  // 'close', not 'exit', so everything ffmpeg wrote has been read
  child.on('close', () => done(lastLine(said)));
  child.on('error', (e: NodeJS.ErrnoException) => done(e.code === 'ENOENT' ? NO_FFMPEG : e.message));
  return {
    onData: (cb) => { child.stdout?.on('data', cb); },
    onExit: (cb) => { exitCbs.push(cb); if (exited) cb(why); },
    kill: () => { try { child.kill(); } catch { /* already gone */ } },
  };
};

export const NO_FFMPEG = 'ffmpeg is not installed on this PC. Install it in Phone Deck Settings, under Second screen';

/** The last thing ffmpeg complained about, without the memory addresses that differ on every run. */
export function lastLine(said: string): string | undefined {
  return said.split(/[\r\n]+/).map((l) => l.replace(/ @ (0x)?[0-9a-f]{8,}/gi, '').trim()).filter(Boolean).slice(-2).join(' | ').slice(0, 300) || undefined;
}

/**
 * Where ffmpeg is: the configured path, else on PATH, else where winget puts it (a running agent does not see a PATH
 * changed by an install until the next sign-in). Null when there is none.
 */
export function findFfmpeg(configured?: string, env: NodeJS.ProcessEnv = process.env): string | null {
  if (configured) return existsSync(configured) || !/[\\/]/.test(configured) ? configured : null;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const onPath = (env.PATH ?? env.Path ?? '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean).map((d) => join(d, exe));
  const found = onPath.find((f) => existsSync(f));
  if (found) return found;
  const winget = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Microsoft', 'WinGet') : '';
  if (!winget) return null;
  if (existsSync(join(winget, 'Links', exe))) return join(winget, 'Links', exe);
  try {
    for (const pkg of readdirSync(join(winget, 'Packages')).filter((n) => n.startsWith('Gyan.FFmpeg'))) {
      for (const build of readdirSync(join(winget, 'Packages', pkg))) {
        const f = join(winget, 'Packages', pkg, build, 'bin', exe);
        if (existsSync(f)) return f;
      }
    }
  } catch { /* no winget packages */ }
  return null;
}

/** Fixed arguments; the only variable part is the address taken from config.json. Small, low-rate frames keep a phone and Wi-Fi happy. */
export function ffmpegArgs(url: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    '-rtsp_transport', 'tcp', '-timeout', '10000000',
    '-i', url,
    '-an', '-vf', 'scale=640:-2', '-r', '6', '-q:v', '7',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ];
}

/**
 * The PC's own screen (Mirror): Desktop Duplication through ffmpeg's ddagrab, scaled for a phone. Every value is a number
 * this code chooses, so nothing from a phone reaches the command line. `monitor` is the DXGI output (0 = the first).
 */
export function screenArgs(monitor = 0, width = 1280, fps = 12, card = 0): string[] {
  const m = Math.max(0, Math.min(7, Math.trunc(monitor)));
  const w = Math.max(320, Math.min(2560, Math.trunc(width / 2) * 2));
  const f = Math.max(2, Math.min(30, Math.trunc(fps)));
  const c = Math.max(0, Math.min(7, Math.trunc(card)));
  const grab = `ddagrab=output_idx=${m}:framerate=${f},hwdownload,format=bgra,scale=${w}:-2`;
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin',
    // ddagrab takes the first graphics adapter unless it is handed another, which needs it as a filter graph
    ...(c ? ['-init_hw_device', `d3d11va=pd:${c}`, '-filter_hw_device', 'pd', '-filter_complex', grab] : ['-f', 'lavfi', '-i', grab]),
    '-an', '-q:v', '6',
    '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
  ];
}

const MAX_FRAME = 2_000_000;

/** Cuts a byte stream of back-to-back JPEGs into single frames (start FFD8, end FFD9). */
export class FrameSplitter {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): Buffer[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames: Buffer[] = [];
    for (;;) {
      const start = this.buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (start < 0) { this.buf = Buffer.alloc(0); break; }
      const end = this.buf.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
      if (end < 0) {
        this.buf = this.buf.subarray(start);
        if (this.buf.length > MAX_FRAME) this.buf = Buffer.alloc(0); // junk, not a picture
        break;
      }
      frames.push(this.buf.subarray(start, end + 2));
      this.buf = this.buf.subarray(end + 2);
    }
    return frames;
  }
}

export interface CameraHubOptions {
  items: CameraDef[];
  /** the ffmpeg program (default "ffmpeg"), or asked each time a picture starts */
  ffmpeg?: string | (() => string);
  /** told why a stream gave no picture at all. Never for cameras: ffmpeg's words can repeat an address with its password */
  onNoPicture?: (why: string) => void;
  spawn?: CamSpawner;
  maxStreams?: number;
  /** how long a camera keeps running with nobody watching (default 3 s) */
  idleMs?: number;
  log?: (m: string) => void;
}

export type Subscription = { ok: true; unsubscribe: () => void } | { ok: false; reason: 'unknown' | 'busy' };

interface Running {
  proc: CamProc;
  subs: Set<{ frame: (f: Buffer) => void; end: (why?: string) => void }>;
  last: Buffer | null;
  idle: NodeJS.Timeout | undefined;
  gotFrame: boolean;
}

export class CameraHub {
  private readonly items: Map<string, CameraDef>;
  private readonly ffmpeg: () => string;
  private readonly onNoPicture: ((why: string) => void) | undefined;
  private readonly spawnFn: CamSpawner;
  private readonly maxStreams: number;
  private readonly idleMs: number;
  private readonly log: (m: string) => void;
  private readonly running = new Map<string, Running>();

  constructor(o: CameraHubOptions) {
    this.items = new Map(o.items.map((c) => [c.id, c]));
    const f = o.ffmpeg ?? 'ffmpeg';
    this.ffmpeg = typeof f === 'function' ? f : () => f;
    this.onNoPicture = o.onNoPicture;
    this.spawnFn = o.spawn ?? realCamSpawner;
    this.maxStreams = o.maxStreams ?? 2;
    this.idleMs = o.idleMs ?? 3000;
    this.log = o.log ?? (() => {});
  }

  /** Names only: addresses and passwords never leave this object. */
  list(): CameraInfo[] { return [...this.items.values()].map((c) => ({ id: c.id, name: c.name })); }
  get size(): number { return this.items.size; }
  get active(): number { return this.running.size; }

  subscribe(id: string, frame: (f: Buffer) => void, end: (why?: string) => void): Subscription {
    const def = this.items.get(id);
    if (!def) return { ok: false, reason: 'unknown' };
    let r = this.running.get(id);
    if (!r) {
      if (this.running.size >= this.maxStreams) return { ok: false, reason: 'busy' };
      r = this.start(def);
    }
    if (r.idle) { clearTimeout(r.idle); r.idle = undefined; }
    const sub = { frame, end };
    r.subs.add(sub);
    if (r.last) frame(r.last);
    const run = r;
    return {
      ok: true,
      unsubscribe: () => {
        run.subs.delete(sub);
        if (run.subs.size === 0 && !run.idle) {
          run.idle = setTimeout(() => { if (run.subs.size === 0) { run.proc.kill(); this.running.delete(id); } }, this.idleMs);
          run.idle.unref();
        }
      },
    };
  }

  private start(def: CameraDef): Running {
    const proc = this.spawnFn(this.ffmpeg(), def.args ?? ffmpegArgs(def.url));
    const r: Running = { proc, subs: new Set(), last: null, idle: undefined, gotFrame: false };
    const splitter = new FrameSplitter();
    this.running.set(def.id, r);
    proc.onData((chunk) => {
      for (const f of splitter.push(chunk)) {
        r.last = f;
        r.gotFrame = true;
        for (const s of r.subs) { try { s.frame(f); } catch { /* a dead viewer must not stop the others */ } }
      }
    });
    proc.onExit((said) => {
      if (r.idle) clearTimeout(r.idle);
      if (this.running.get(def.id) === r) this.running.delete(def.id);
      // never log the address: it can hold a password
      this.log(`camera "${def.id}": stream ended${r.gotFrame ? '' : ' before the first picture (check the address, or that ffmpeg is installed)'}`);
      // only the screen says why (see onNoPicture); a camera's words stay here
      const why = !r.gotFrame && this.onNoPicture ? (said ?? 'ffmpeg stopped without a picture') : undefined;
      if (why) this.onNoPicture!(why);
      for (const s of r.subs) { try { s.end(why); } catch { /* ignore */ } }
      r.subs.clear();
    });
    return r;
  }

  close(): void {
    for (const r of this.running.values()) { if (r.idle) clearTimeout(r.idle); r.proc.kill(); }
    this.running.clear();
  }
}
