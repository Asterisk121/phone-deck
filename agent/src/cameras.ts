import { spawn } from 'node:child_process';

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
  onExit(cb: () => void): void;
  kill(): void;
}
export type CamSpawner = (file: string, args: string[]) => CamProc;

export const realCamSpawner: CamSpawner = (file, args) => {
  const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, shell: false });
  let exited = false;
  const exitCbs: (() => void)[] = [];
  const done = () => { if (exited) return; exited = true; exitCbs.forEach((f) => f()); };
  child.on('exit', done);
  child.on('error', done); // e.g. ffmpeg is not installed
  return {
    onData: (cb) => { child.stdout?.on('data', cb); },
    onExit: (cb) => { exitCbs.push(cb); if (exited) cb(); },
    kill: () => { try { child.kill(); } catch { /* already gone */ } },
  };
};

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
  /** the ffmpeg program (default "ffmpeg") */
  ffmpeg?: string;
  spawn?: CamSpawner;
  maxStreams?: number;
  /** how long a camera keeps running with nobody watching (default 3 s) */
  idleMs?: number;
  log?: (m: string) => void;
}

export type Subscription = { ok: true; unsubscribe: () => void } | { ok: false; reason: 'unknown' | 'busy' };

interface Running {
  proc: CamProc;
  subs: Set<{ frame: (f: Buffer) => void; end: () => void }>;
  last: Buffer | null;
  idle: NodeJS.Timeout | undefined;
  gotFrame: boolean;
}

export class CameraHub {
  private readonly items: Map<string, CameraDef>;
  private readonly ffmpeg: string;
  private readonly spawnFn: CamSpawner;
  private readonly maxStreams: number;
  private readonly idleMs: number;
  private readonly log: (m: string) => void;
  private readonly running = new Map<string, Running>();

  constructor(o: CameraHubOptions) {
    this.items = new Map(o.items.map((c) => [c.id, c]));
    this.ffmpeg = o.ffmpeg ?? 'ffmpeg';
    this.spawnFn = o.spawn ?? realCamSpawner;
    this.maxStreams = o.maxStreams ?? 2;
    this.idleMs = o.idleMs ?? 3000;
    this.log = o.log ?? (() => {});
  }

  /** Names only: addresses and passwords never leave this object. */
  list(): CameraInfo[] { return [...this.items.values()].map((c) => ({ id: c.id, name: c.name })); }
  get size(): number { return this.items.size; }
  get active(): number { return this.running.size; }

  subscribe(id: string, frame: (f: Buffer) => void, end: () => void): Subscription {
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
    const proc = this.spawnFn(this.ffmpeg, def.args ?? ffmpegArgs(def.url));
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
    proc.onExit(() => {
      if (r.idle) clearTimeout(r.idle);
      if (this.running.get(def.id) === r) this.running.delete(def.id);
      // never log the address: it can hold a password
      this.log(`camera "${def.id}": stream ended${r.gotFrame ? '' : ' before the first picture (check the address, or that ffmpeg is installed)'}`);
      for (const s of r.subs) { try { s.end(); } catch { /* ignore */ } }
      r.subs.clear();
    });
    return r;
  }

  close(): void {
    for (const r of this.running.values()) { if (r.idle) clearTimeout(r.idle); r.proc.kill(); }
    this.running.clear();
  }
}
