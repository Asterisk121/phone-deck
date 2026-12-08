import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { realExec, type Exec } from './exec.ts';
import type { UsbSight } from './usb-look.ts';

export { realExec };
export type { Exec };

export interface AdbOptions {
  /** Path or name of the adb executable. */
  adb: string;
  /** The agent's port. This is the ONLY port ever forwarded. */
  port: number;
  /** Only manage this device (adb serial). Default: every authorized device. */
  serial?: string | null;
  /** Open the panel in the phone's browser when a phone is plugged in. */
  openOnConnect?: boolean;
  /** A one-time pairing code for a phone, put in the address so an unpaired phone pairs itself. */
  pairCode?: (serial: string) => string | null;
  /** Android package of the browser to open (default Chrome). */
  browser?: string;
  /** Open the panel full screen (default true): it is opened with ?fs=1 and, once the page has had time to load, tapped once in the middle of the screen. */
  fullscreen?: boolean;
  /** How long to let the page load before that tap (ms). */
  settleMs?: number;
  sleep?: (ms: number) => Promise<void>;
  intervalMs?: number;
  /**
   * The Phone Deck app this PC carries. A plugged-in phone that already has the app, with an older version, gets this
   * one (adb install -r). Android itself refuses it unless it is signed with the same key as the app already there.
   * A phone without the app is never given one.
   */
  app?: { apk: string; code: number; name: string } | null;
  /** for installing, which takes longer than the other adb commands */
  slowExec?: Exec;
  /** What Windows sees on USB, asked only while adb lists no phone at all. */
  look?: () => Promise<UsbSight>;
  now?: () => number;
  exec?: Exec;
  log?: (message: string) => void;
}

const SERIAL_RE = /^[A-Za-z0-9._:-]{1,64}$/;
/** the Phone Deck Android app; when it is installed the panel opens there instead of in the browser */
const APP_ID = 'app.phonedeck';
const PACKAGE_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

/** Serials of devices that are connected AND authorized ("device"); skips unauthorized/offline. */
export function parseDevices(output: string): string[] {
  const serials: string[] = [];
  for (const line of output.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length >= 2 && parts[1] === 'device' && SERIAL_RE.test(parts[0]!)) serials.push(parts[0]!);
  }
  return serials;
}

/**
 * Phones adb can see but cannot use yet, for the Settings page: "unauthorized" (the phone has not tapped Allow),
 * "offline", or "no permissions" (a driver or USB-mode problem).
 */
export function parseWaiting(output: string): { serial: string; state: string }[] {
  const out: { serial: string; state: string }[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = /^(\S+)\s+(unauthorized|offline|no permissions|authorizing|connecting)\b/.exec(line.trim());
    if (m && SERIAL_RE.test(m[1]!)) out.push({ serial: m[1]!, state: m[2]! });
  }
  return out;
}

/**
 * Keeps `adb reverse tcp:PORT tcp:PORT` alive for plugged-in phones, so the phone can reach the
 * agent at http://127.0.0.1:PORT without any manual step. It only ever runs these adb commands:
 *   devices | -s SERIAL reverse --list | -s SERIAL reverse tcp:PORT tcp:PORT
 *   -s SERIAL shell am start -a android.intent.action.VIEW -d http://127.0.0.1:PORT/[?fs=1] BROWSER
 *   -s SERIAL shell dumpsys window policy   (is the phone locked? Phone Deck is opened once it is unlocked)
 *   -s SERIAL shell dumpsys package app.phonedeck   then   -s SERIAL install -r APK   (only to update the app the phone already has)
 *   kill-server, when Windows has had a phone ready for a while and adb still lists nothing (adb then starts afresh)
 * and, when it opens the panel full screen, once:
 *   -s SERIAL shell wm size   then   -s SERIAL shell input tap X Y   (the middle of the screen; the panel shows a full-screen gate there)
 */
export class AdbTunnel {
  private readonly adb: string;
  private readonly port: number;
  private readonly serial: string | null;
  private readonly openOnConnect: boolean;
  private readonly browser: string;
  private readonly fullscreen: boolean;
  private readonly settleMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly intervalMs: number;
  private readonly exec: Exec;
  private readonly log: (message: string) => void;
  private readonly seen = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private stopped = true;
  private lastError = '';
  private waiting: { serial: string; state: string }[] = [];
  private readonly look: (() => Promise<UsbSight>) | null;
  private readonly now: () => number;
  private readonly openTries = new Map<string, number>();
  private readonly app: { apk: string; code: number; name: string } | null;
  private readonly slowExec: Exec;
  private readonly checked = new Set<string>();
  private readonly locked = new Set<string>();
  private appNote = '';
  private sight: UsbSight = 'unknown';
  private emptySince = 0;
  private lookedAt = 0;
  private looks = 0;
  private readyLooks = 0;
  private restartedAt = -Infinity;
  private restarts = 0;

  /** Phones that are plugged in and tunnelled right now, and the last problem talking to adb (for the Settings page). */
  connected(): { phones: string[]; problem: string; waiting: { serial: string; state: string }[]; sight: UsbSight; app: string } {
    return { phones: [...this.seen], problem: this.lastError, waiting: [...this.waiting], sight: this.sight, app: this.appNote };
  }

  private readonly pairFor?: (serial: string) => string | null;

  constructor(o: AdbOptions) {
    this.pairFor = o.pairCode;
    if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) throw new Error('adb: bad port');
    if (o.serial && !SERIAL_RE.test(o.serial)) throw new Error('adb: bad serial');
    if (o.browser && !PACKAGE_RE.test(o.browser)) throw new Error('adb: bad browser package');
    this.adb = o.adb;
    this.port = o.port;
    this.serial = o.serial ?? null;
    this.openOnConnect = o.openOnConnect ?? true;
    this.browser = o.browser ?? 'com.android.chrome';
    this.fullscreen = o.fullscreen ?? true;
    this.settleMs = o.settleMs ?? 3500;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.intervalMs = o.intervalMs ?? 3000;
    this.exec = o.exec ?? realExec;
    this.look = o.look ?? null;
    this.app = o.app ?? null;
    this.slowExec = o.slowExec ?? this.exec;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
  }

  /** One pass: find phones, make sure each has the tunnel, open the panel on new connections. */
  async tick(): Promise<void> {
    let devices: string[];
    try {
      const out = await this.exec(this.adb, ['devices']);
      devices = parseDevices(out);
      this.waiting = parseWaiting(out);
    } catch (e) {
      this.fail(e);
      await this.whenEmpty(); // a server that answers nothing can be the stuck one too
      return;
    }
    if (devices.length || this.waiting.length) { this.emptySince = 0; this.looks = this.readyLooks = this.restarts = 0; this.sight = 'unknown'; }
    else await this.whenEmpty();
    let failed = false;
    if (this.serial) devices = devices.filter((d) => d === this.serial);

    for (const s of [...this.seen]) {
      if (!devices.includes(s)) this.gone(s);
    }
    for (const s of [...this.openTries.keys()]) if (!devices.includes(s)) this.openTries.delete(s);
    for (const s of [...this.checked]) if (!devices.includes(s)) this.checked.delete(s);
    for (const s of [...this.locked]) if (!devices.includes(s)) this.locked.delete(s);

    const p = String(this.port);
    const present = new RegExp(`\\btcp:${p}\\s+tcp:${p}\\b`);
    for (const s of devices) {
      try {
        const list = await this.exec(this.adb, ['-s', s, 'reverse', '--list']);
        if (!present.test(list)) {
          await this.exec(this.adb, ['-s', s, 'reverse', `tcp:${p}`, `tcp:${p}`]);
          this.log(`adb: tunnel up for phone ${s} (127.0.0.1:${p})`);
        }
        if (!this.checked.has(s)) { this.checked.add(s); await this.update(s); }
        // a locked phone can't show Phone Deck, and the pairing code would run out behind the lock screen:
        // wait, and open it (with a fresh code) once the phone is unlocked
        const waited = this.locked.has(s);
        if (this.openOnConnect && (!this.seen.has(s) || waited)) {
          if (await this.isLocked(s)) {
            this.seen.add(s);
            if (!waited) { this.locked.add(s); this.log(`adb: phone ${s} is locked; Phone Deck opens when it is unlocked`); }
            continue;
          }
          this.locked.delete(s);
        }
        // opening can fail for a moment right after plugging in, so it gets three tries
        const tries = this.openTries.get(s) ?? 0;
        if (!this.seen.has(s) || waited || (tries > 0 && tries < 3)) {
          this.seen.add(s);
          if (this.openOnConnect) {
            this.openTries.set(s, tries + 1);
            const pair = this.pairFor?.(s) ?? null;
            if (await this.hasApp(s)) {
              // the Phone Deck app is full screen by itself; it takes the one-time code as an extra and pairs over this tunnel
              await this.exec(this.adb, ['-s', s, 'shell', 'am', 'start', '-n', `${APP_ID}/.MainActivity`, ...(pair ? ['--es', 'pair', pair] : [])]);
              this.openTries.delete(s);
              this.log(`adb: opened the Phone Deck app on phone ${s}`);
              continue;
            }
            await this.exec(this.adb, [
              '-s', s, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
              // the same application id every time makes Chrome reuse the panel's tab instead of opening a new one per connection
              '--es', 'com.android.browser.application_id', 'phonebox',
              '-d', `http://127.0.0.1:${p}/${this.fullscreen ? '?fs=1' : ''}${pair ? `#pair=${pair}` : ''}`, this.browser,
            ]);
            this.openTries.delete(s);
            this.log(`adb: opened the panel on phone ${s}`);
            if (this.fullscreen) await this.enterFullscreen(s);
          }
        }
      } catch (e) {
        failed = true;
        this.fail(e);
      }
    }
    if (!failed) this.lastError = '';
  }

  private gone(s: string): void {
    this.seen.delete(s);
    this.log(`adb: phone ${s} disconnected`);
  }

  /**
   * adb lists no phone. Windows is asked what it sees, so the Settings page can say what is wrong; and when Windows has a
   * phone ready on two looks in a row, adb is the one that is stuck, so its server is started again (less and less often).
   */
  private async whenEmpty(): Promise<void> {
    if (!this.look) return;
    const t = this.now();
    if (!this.emptySince) this.emptySince = t;
    if (t - this.emptySince < 9_000) return;
    if (this.lookedAt && t - this.lookedAt < (this.looks < 6 || this.sight === 'ready' ? 10_000 : 120_000)) return;
    this.lookedAt = t;
    this.looks++;
    this.sight = await this.look().catch(() => 'unknown' as const);
    this.readyLooks = this.sight === 'ready' ? this.readyLooks + 1 : 0;
    // a fresh start can fail at once while the phone lets go of the old connection, so the first few tries come quickly
    const pause = this.restarts < 3 ? 20_000 : Math.min(30, 2 ** (this.restarts - 1)) * 60_000;
    if (this.readyLooks < (this.restarts ? 1 : 2) || t - this.restartedAt < pause) return;
    this.restartedAt = t;
    this.restarts++;
    this.readyLooks = 0;
    this.log('adb: Windows sees a phone that adb does not list; starting adb again');
    try { await this.exec(this.adb, ['kill-server']); } catch (e) { this.fail(e); }
  }

  /** Once per plug-in: if the phone has an older Phone Deck app than the one this PC carries, put this one on it. */
  private async update(serial: string): Promise<void> {
    if (!this.app) return;
    let info: string;
    try { info = await this.exec(this.adb, ['-s', serial, 'shell', 'dumpsys', 'package', APP_ID]); } catch { return; }
    const code = Number(/versionCode=(\d+)/.exec(info)?.[1] ?? 0);
    if (!code || code >= this.app.code) return; // not installed, or already this version or newer
    this.log(`adb: updating the Phone Deck app on phone ${serial} to ${this.app.name}`);
    try {
      const out = await this.slowExec(this.adb, ['-s', serial, 'install', '-r', this.app.apk]);
      if (!/Success/.test(out)) throw new Error(out.trim().split('\n').pop() || 'no answer');
      this.appNote = '';
      this.log(`adb: phone ${serial} now has Phone Deck ${this.app.name}`);
    } catch (e) {
      const msg = String((e as { stderr?: string }).stderr || (e as Error).message || e);
      this.appNote = /UPDATE_INCOMPATIBLE|signatures do not match/i.test(msg) ? 'other-signature' : 'failed';
      this.log(`adb: could not update the app on phone ${serial}: ${msg.split('\n')[0]!.slice(0, 160)}`);
    }
  }

  /**
   * Is the phone on its lock screen? Android's window policy lists the keyguard as showing=true. (Its showingAndNotOccluded
   * line can stay true after unlocking on some phones, OnePlus for one, so it is not used.) When unsure, it is taken as unlocked.
   */
  private async isLocked(serial: string): Promise<boolean> {
    try { return /^\s*showing=true\s*$/m.test(await this.exec(this.adb, ['-s', serial, 'shell', 'dumpsys', 'window', 'policy'])); } catch { return false; }
  }

  /** Is the Phone Deck Android app installed on this phone? (`pm path` prints package:… only when it is.) */
  private async hasApp(serial: string): Promise<boolean> {
    try { return /^package:/m.test(await this.exec(this.adb, ['-s', serial, 'shell', 'pm', 'path', APP_ID])); } catch { return false; }
  }

  /** Browsers only go full screen on a touch, so give the page time to load and touch the middle of the screen once. The panel's full-screen gate is what is there. */
  private async enterFullscreen(serial: string): Promise<void> {
    try {
      await this.sleep(this.settleMs);
      const out = await this.exec(this.adb, ['-s', serial, 'shell', 'wm', 'size']);
      const sizes = [...out.matchAll(/(\d{3,5})x(\d{3,5})/g)];
      const last = sizes[sizes.length - 1]; // an "Override size" line, when there is one, comes last
      if (!last) return;
      const x = Math.round(Number(last[1]) / 2);
      const y = Math.round(Number(last[2]) / 2);
      await this.exec(this.adb, ['-s', serial, 'shell', 'input', 'tap', String(x), String(y)]);
      this.log(`adb: asked phone ${serial} to go full screen`);
    } catch (e) {
      this.fail(e);
    }
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    const loop = async () => {
      await this.tick();
      if (this.stopped) return;
      this.timer = setTimeout(loop, this.intervalMs);
      this.timer.unref(); // never keeps the process alive on its own
    };
    void loop();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  /** Log each distinct error once, not every poll. */
  private fail(e: unknown): void {
    const msg = String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 200);
    if (msg !== this.lastError) {
      this.lastError = msg;
      this.log(`adb: ${msg}`);
    }
  }
}

/** Where adb might live, most specific first. */
export function adbCandidates(env: NodeJS.ProcessEnv, configured?: string | null, dataDir?: string): string[] {
  const out: string[] = [];
  if (configured) out.push(configured);
  if (env.PHONEBOX_ADB) out.push(env.PHONEBOX_ADB);
  out.push('adb'); // resolved through PATH
  const exe = process.platform === 'win32' ? 'adb.exe' : 'adb';
  // the copy the Settings page downloaded from Google, when winget was not available
  if (dataDir && existsSync(join(dataDir, 'platform-tools', exe))) out.push(join(dataDir, 'platform-tools', exe));
  if (env.LOCALAPPDATA) {
    const pkgs = join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    try {
      for (const d of readdirSync(pkgs)) {
        if (!d.startsWith('Google.PlatformTools')) continue;
        const p = join(pkgs, d, 'platform-tools', exe);
        if (existsSync(p)) out.push(p);
      }
    } catch { /* no winget packages folder */ }
  }
  for (const sdk of [env.ANDROID_HOME, env.ANDROID_SDK_ROOT]) {
    if (sdk) out.push(join(sdk, 'platform-tools', exe));
  }
  return out;
}

/** First candidate that actually runs `adb version`, or null. */
export async function resolveAdb(candidates: string[], exec: Exec = realExec): Promise<string | null> {
  for (const c of candidates) {
    try {
      await exec(c, ['version']);
      return c;
    } catch { /* try the next one */ }
  }
  return null;
}
