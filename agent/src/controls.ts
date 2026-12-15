import { randomBytes } from 'node:crypto';
import { AudioBridge, type AudioState } from './audio.ts';
import type { CameraAccess } from './devices.ts';
import { MediaHelper, type NowAction, type NowPlaying, type SoundDevices } from './media.ts';
import { realExec, type Exec } from './exec.ts';

/**
 * The only parts of this project that ACT on the PC besides your own shortcuts: media/volume keys,
 * ending programs, containers, the camera privacy switch and (if you turn it on) power buttons. Both are OFF unless enabled in config.json, and both are deliberately narrow:
 *  - media: a fixed list of six actions, sent as the same keys a keyboard's media buttons send.
 *  - kill: only a program that is currently shown in the Top lists, never one on the protected list
 *    (system programs, the shell, security software, and the agent and its launcher), only after a
 *    single-use confirmation, and rate-limited. Clients send a name; the command line is built here.
 */

/** What the power widget can ask the PC to do. `cancel` (stop a pending shutdown or restart) is always available with it. */
export const POWER_ACTIONS = ['shutdown', 'restart', 'sleep', 'lock'] as const;
export type PowerAction = (typeof POWER_ACTIONS)[number];
/** Seconds Windows waits before shutting down or restarting, so a shutdown that was not meant can be cancelled from the phone or the PC. */
export const POWER_GRACE_SECONDS = 30;

export type MediaAction = 'playpause' | 'next' | 'prev' | 'volup' | 'voldown' | 'mute';

/** Windows virtual-key codes for the media keys (what a keyboard's media buttons send). */
const MEDIA_KEYS: Record<MediaAction, number> = { playpause: 179, next: 176, prev: 177, volup: 175, voldown: 174, mute: 173 };

export interface ControlsConfig {
  /** media and volume keys (default off) */
  media?: boolean;
  kill?: {
    /** allow ending programs from the Top lists (default off) */
    enabled?: boolean;
    /** if given, ONLY these names can be ended (case-insensitive) */
    allow?: string[];
  };
  /** master volume, microphone mute, per-app volume and the live loudness meter (default off) */
  audio?: boolean;
  /** what is playing (title, artist, cover), seeking and choosing the player (default off) */
  nowPlaying?: boolean;
  /** list the sound devices and switch the default output or microphone (default off) */
  audioDevices?: boolean;
  /** the per-user "apps may use the camera" privacy switch (default off) */
  cameraAccess?: boolean;
  /** Steam games: list the installed ones and start one from the phone (default off) */
  steam?: boolean;
  /** game shortcut buttons: screenshot, clip, overlay, Discord mute (fixed key chords, default off) */
  gameKeys?: boolean;
  /** Mirror: the phone may watch this PC's screen (live, only while someone is looking) */
  screen?: boolean;
  /** touch on the Screen page moves and clicks the mouse on the second display */
  screenInput?: boolean;
  /** with only one display (Duplicate, Second screen only, PC screen only) the Screen page shows that main screen (default off) */
  screenMain?: boolean;
  /** which display the phone shows, like \\.\DISPLAY2; unset picks the virtual one, else the second */
  screenDisplay?: string;
  /** the PC's sound on the phone */
  sound?: boolean;
  /** a phone as this PC's microphone */
  mic?: boolean;
  /** a phone's camera as a webcam on this PC (Windows 11, the Phone Deck Camera installed) */
  phoneCamera?: boolean;
  /** FPS on the game page, measured by Intel's PresentMon while a Steam game runs (default off) */
  fps?: boolean;
  /** power buttons for the PC (default off): which of shutdown, restart, sleep and lock the phone may use (default: all four once enabled) */
  power?: { enabled?: boolean; actions?: PowerAction[] };
  docker?: {
    /** allow start, stop and restart of containers shown in the list (default off) */
    enabled?: boolean;
    /** if given, ONLY these container names can be controlled */
    allow?: string[];
  };
}

/** Never endable, even if listed or allowed. Includes everything that would break the session or this agent. */
export const PROTECTED = new Set([
  'system', 'system idle process', 'secure system', 'registry', 'memory compression', 'idle',
  'smss', 'csrss', 'wininit', 'winlogon', 'services', 'lsass', 'lsaiso', 'svchost', 'dwm', 'fontdrvhost', 'sihost',
  'explorer', 'taskhostw', 'ctfmon', 'runtimebroker', 'searchhost', 'startmenuexperiencehost', 'shellexperiencehost',
  'textinputhost', 'applicationframehost', 'wudfhost', 'spoolsv', 'audiodg', 'dllhost', 'conhost', 'wmiprvse',
  'msmpeng', 'nissrv', 'securityhealthservice', 'securityhealthsystray', 'smartscreen',
  // this agent and what launches it
  'node', 'cmd', 'wscript', 'cscript', 'powershell', 'pwsh', 'windowsterminal',
]);

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,31}$/;

export type GameKeyResult = 'ok' | 'disabled' | 'bad-action' | 'rate-limited' | 'unsupported' | 'not-in-front' | 'failed';
export type MediaResult = 'ok' | 'disabled' | 'bad-action' | 'rate-limited' | 'unsupported' | 'failed';
export type DockerResult = 'ok' | 'disabled' | 'bad-request' | 'not-listed' | 'not-allowed' | 'needs-confirm' | 'bad-confirm' | 'rate-limited' | 'failed';
export type AudioResult = 'ok' | 'disabled' | 'bad-request' | 'unsupported' | 'failed' | 'rate-limited';
export type NowResult = 'ok' | 'disabled' | 'bad-request' | 'unsupported' | 'failed' | 'rate-limited';
export type PowerResult = 'ok' | 'disabled' | 'bad-request' | 'not-allowed' | 'unsupported' | 'needs-confirm' | 'bad-confirm' | 'rate-limited' | 'failed';
export type CameraAccessResult = 'ok' | 'disabled' | 'bad-request' | 'unsupported' | 'needs-confirm' | 'bad-confirm' | 'failed';
export type KillResult =
  | 'ok' | 'disabled' | 'bad-request' | 'not-listed' | 'not-allowed' | 'protected'
  | 'needs-confirm' | 'bad-confirm' | 'rate-limited' | 'unsupported' | 'failed';

export interface ControlsOptions {
  config: ControlsConfig;
  /** names currently shown in the Top lists: the only programs that can be ended */
  listed: () => string[];
  exec?: Exec;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  confirmMs?: number;
  /** sound helper (volume, microphone, loudness); a real one is created when audio is enabled and none is given */
  audio?: AudioBridge;
  /** now-playing and sound-device helper; a real one is created when either is enabled and none is given */
  mediaHelper?: MediaHelper;
  /** how long a push-to-talk hold lasts without a renewal from the phone */
  pttLeaseMs?: number;
  /** the longest single push-to-talk hold */
  pttMaxMs?: number;
  cameraAccess?: CameraAccess;
  /** names of the containers currently listed: the only ones that can be controlled */
  containers?: () => string[];
  /** the docker program (default "docker") */
  dockerCommand?: string;
}

const CONTAINER_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export class PcControls {
  private readonly mediaOn: boolean;
  private readonly killOn: boolean;
  private readonly allow: Set<string> | null;
  private readonly listed: () => string[];
  private readonly exec: Exec;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => number;
  private readonly confirmMs: number;
  private readonly challenges = new Map<string, { name: string; mode: string; exp: number }>();
  private mediaTimes: number[] = [];
  private killTimes: number[] = [];
  private audioTimes: number[] = [];
  private dockerTimes: number[] = [];
  private readonly audioOn: boolean;
  private readonly cameraOn: boolean;
  private readonly screenOn: boolean;
  private readonly soundOn: boolean;
  private readonly micOn: boolean;
  private readonly phoneCameraOn: boolean;
  private readonly screenInputOn: boolean;
  private readonly dockerOn: boolean;
  private readonly steamOn: boolean;
  private readonly gameKeysOn: boolean;
  private gameKeyTimes: number[] = [];
  private readonly powerActions: Set<PowerAction> | null;
  private powerTimes: number[] = [];
  private readonly dockerAllow: Set<string> | null;
  private readonly audioBridge: AudioBridge | null;
  private readonly camera: CameraAccess | null;
  private readonly containers: () => string[];
  private readonly dockerCommand: string;
  private readonly nowOn: boolean;
  private readonly devicesOn: boolean;
  private readonly mediaHelper: MediaHelper | null;
  private nowTimes: number[] = [];
  private deviceTimes: number[] = [];
  private readonly pttLeaseMs: number;
  private readonly pttMaxMs: number;
  /** set while push-to-talk holds the microphone open */
  private pttHold: { started: number; timer: NodeJS.Timeout } | null = null;
  private pttQueue: Promise<unknown> = Promise.resolve();
  /** what panic mute replaced, so it can be put back */
  private panicPrior: { muted: boolean; micMuted: boolean } | null = null;

  constructor(o: ControlsOptions) {
    this.mediaOn = o.config.media === true;
    this.killOn = o.config.kill?.enabled === true;
    this.allow = o.config.kill?.allow?.length ? new Set(o.config.kill.allow.map((n) => n.toLowerCase())) : null;
    this.listed = o.listed;
    this.exec = o.exec ?? realExec;
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.now = o.now ?? Date.now;
    this.confirmMs = o.confirmMs ?? 5000;
    this.audioOn = o.config.audio === true;
    this.cameraOn = o.config.cameraAccess === true && !!o.cameraAccess;
    this.screenOn = o.config.screen === true;
    this.soundOn = o.config.sound === true;
    this.micOn = o.config.mic === true;
    this.phoneCameraOn = o.config.phoneCamera === true;
    this.screenInputOn = this.screenOn && o.config.screenInput === true;
    this.dockerOn = o.config.docker?.enabled === true;
    this.steamOn = o.config.steam === true;
    this.gameKeysOn = o.config.gameKeys === true;
    this.powerActions = o.config.power?.enabled === true ? new Set(o.config.power.actions?.length ? o.config.power.actions : POWER_ACTIONS) : null;
    this.dockerAllow = o.config.docker?.allow?.length ? new Set(o.config.docker.allow.map((n) => n.toLowerCase())) : null;
    this.audioBridge = this.audioOn ? (o.audio ?? new AudioBridge({ platform: this.platform })) : null;
    this.camera = this.cameraOn ? o.cameraAccess! : null;
    this.containers = o.containers ?? (() => []);
    this.dockerCommand = o.dockerCommand ?? 'docker';
    this.nowOn = o.config.nowPlaying === true;
    this.devicesOn = o.config.audioDevices === true;
    this.mediaHelper = this.nowOn || this.devicesOn ? (o.mediaHelper ?? new MediaHelper({ platform: this.platform })) : null;
    this.pttLeaseMs = o.pttLeaseMs ?? 2500;
    this.pttMaxMs = o.pttMaxMs ?? 300_000;
  }

  /** What the panel may offer. */
  get info(): { media: boolean; kill: boolean; audio: boolean; cameraAccess: boolean; docker: boolean; power?: PowerAction[]; nowPlaying?: boolean; audioDevices?: boolean; steam?: boolean; gameKeys?: boolean; screen?: boolean; screenInput?: boolean; sound?: boolean; mic?: boolean; phoneCamera?: boolean } {
    return { media: this.mediaOn, kill: this.killOn, audio: this.audioOn, cameraAccess: this.cameraOn, docker: this.dockerOn, ...(this.powerActions ? { power: POWER_ACTIONS.filter((a) => this.powerActions!.has(a)) } : {}), ...(this.nowOn ? { nowPlaying: true } : {}), ...(this.devicesOn ? { audioDevices: true } : {}), ...(this.steamOn ? { steam: true } : {}), ...(this.gameKeysOn ? { gameKeys: true } : {}), ...(this.screenOn ? { screen: true } : {}), ...(this.screenInputOn ? { screenInput: true } : {}), ...(this.soundOn ? { sound: true } : {}), ...(this.micOn ? { mic: true } : {}), ...(this.phoneCameraOn ? { phoneCamera: true } : {}) };
  }

  /** Stops the helpers (on shutdown). Closing the sound helper's input makes it re-mute a microphone held open by push-to-talk. */
  close(): void {
    if (this.pttHold) { clearTimeout(this.pttHold.timer); this.pttHold = null; void this.audioBridge?.ptt(false).catch(() => {}).finally(() => this.audioBridge?.stop()); }
    else this.audioBridge?.stop();
    this.mediaHelper?.stop();
  }

  // ---------------------------------------------------------------- sound
  async audioState(): Promise<{ result: 'ok'; state: AudioState & { panicked: boolean } } | { result: 'disabled' | 'unsupported' | 'failed' }> {
    if (!this.audioBridge) return { result: 'disabled' };
    if (!this.audioBridge.supported) return { result: 'unsupported' };
    try {
      const state = await this.audioBridge.state();
      // someone turned the sound back on by hand: panic mute is over
      if (this.panicPrior && (state.muted === false || state.micMuted === false)) this.panicPrior = null;
      return { result: 'ok', state: { ...state, panicked: !!this.panicPrior } };
    } catch { return { result: 'failed' }; }
  }

  async audioLevel(): Promise<{ result: 'ok'; level: [number, number] } | { result: 'disabled' | 'unsupported' | 'failed' }> {
    if (!this.audioBridge) return { result: 'disabled' };
    if (!this.audioBridge.supported) return { result: 'unsupported' };
    try { return { result: 'ok', level: await this.audioBridge.level() }; } catch { return { result: 'failed' }; }
  }

  /** Any of: volume (0 to 1), muted, micMuted, panic (true mutes speakers and microphone, false puts them back), session {pid, volume}. Every number is checked before it reaches the helper. */
  async audioSet(body: Record<string, unknown>): Promise<AudioResult> {
    if (!this.audioBridge) return 'disabled';
    if (!this.audioBridge.supported) return 'unsupported';
    const unit = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;
    const keys = ['volume', 'muted', 'micMuted', 'panic', 'session'].filter((k) => body[k] !== undefined);
    if (keys.length !== 1) return 'bad-request';
    if (!this.within(this.audioTimes, 10_000, 80)) return 'rate-limited';
    try {
      if (body.volume !== undefined) { if (!unit(body.volume)) return 'bad-request'; await this.audioBridge.setVolume(body.volume as number); }
      else if (body.muted !== undefined) { if (typeof body.muted !== 'boolean') return 'bad-request'; await this.audioBridge.setMuted(body.muted); }
      else if (body.micMuted !== undefined) { if (typeof body.micMuted !== 'boolean') return 'bad-request'; await this.audioBridge.setMic(body.micMuted); }
      else if (body.panic !== undefined) { if (typeof body.panic !== 'boolean') return 'bad-request'; const act = this.pttQueue.then(() => (body.panic ? this.panicOn() : this.panicOff())); this.pttQueue = act.catch(() => {}); await act; } // in line with push-to-talk, so a hold that is just starting cannot reopen the microphone after this
      else {
        const s = body.session as { pid?: unknown; volume?: unknown } | null;
        if (!s || typeof s !== 'object' || !Number.isInteger(s.pid) || (s.pid as number) <= 0 || !unit(s.volume)) return 'bad-request';
        // only an app that is making sound right now can be set, so a pid is never taken on trust
        const live = (await this.audioBridge.state()).sessions;
        if (!live.some((x) => x.pid === s.pid)) return 'bad-request';
        const r = await this.audioBridge.setSession(s.pid as number, s.volume as number);
        if (!r?.ok) return 'failed';
      }
      return 'ok';
    } catch { return 'failed'; }
  }

  /** Mutes first and asks questions after: if the old state cannot be read, "restore" simply leaves everything muted. */
  private async panicOn(): Promise<void> {
    const b = this.audioBridge!;
    const before = this.pttHold ? null : await b.state().catch(() => null);
    await this.pttEnd(false);
    await b.setMuted(true);
    await b.setMic(true);
    if (!this.panicPrior) this.panicPrior = { muted: before?.muted ?? true, micMuted: before?.micMuted ?? true };
  }

  private async panicOff(): Promise<void> {
    const p = this.panicPrior;
    if (!p) return;
    this.panicPrior = null;
    await this.audioBridge!.setMuted(p.muted);
    await this.audioBridge!.setMic(p.micMuted);
  }

  // ---------------------------------------------------------------- push-to-talk
  /**
   * Opens a muted microphone for as long as the phone keeps renewing the hold. If the renewals stop (the phone locked,
   * lost its connection, or the finger went somewhere else) the microphone closes by itself within a few seconds.
   * `active` is false when there was nothing to do because the microphone is already live.
   */
  ptt(on: unknown): Promise<{ result: AudioResult; active?: boolean; changed?: boolean }> {
    const run = async (): Promise<{ result: AudioResult; active?: boolean; changed?: boolean }> => {
      if (!this.audioBridge) return { result: 'disabled' };
      if (!this.audioBridge.supported) return { result: 'unsupported' };
      if (typeof on !== 'boolean') return { result: 'bad-request' };
      if (!on) {
        const was = !!this.pttHold;
        try { await this.pttEnd(true); } catch { return { result: 'failed' }; }
        return { result: 'ok', active: false, changed: was };
      }
      if (this.pttHold) {
        if (this.now() - this.pttHold.started >= this.pttMaxMs) { await this.pttEnd(true).catch(() => {}); return { result: 'ok', active: false, changed: true }; }
        this.pttArm(this.pttHold.started);
        this.audioBridge.keep();
        return { result: 'ok', active: true, changed: false };
      }
      if (this.panicPrior) return { result: 'ok', active: false, changed: false }; // panic mute wins until it is lifted
      if (!this.within(this.audioTimes, 10_000, 80)) return { result: 'rate-limited' };
      try {
        const s = await this.audioBridge.state();
        if (s.micMuted !== true) return { result: 'ok', active: false, changed: false };
        await this.audioBridge.ptt(true);
      } catch { return { result: 'failed' }; }
      this.pttArm(this.now());
      return { result: 'ok', active: true, changed: true };
    };
    const next = this.pttQueue.then(run, run);
    this.pttQueue = next.catch(() => {});
    return next;
  }

  private pttArm(started: number): void {
    if (this.pttHold) clearTimeout(this.pttHold.timer);
    const timer = setTimeout(() => { this.pttQueue = this.pttQueue.then(() => this.pttEnd(true)).catch(() => {}); }, this.pttLeaseMs);
    timer.unref?.();
    this.pttHold = { started, timer };
  }

  /** Closes the hold. `mute` false is for a caller that mutes the microphone itself straight after. */
  private async pttEnd(mute: boolean): Promise<void> {
    const h = this.pttHold;
    if (!h) return;
    clearTimeout(h.timer);
    this.pttHold = null;
    if (mute) await this.audioBridge!.ptt(false);
    else await this.audioBridge!.ptt(false).catch(() => {});
  }

  // ---------------------------------------------------------------- what is playing, and sound devices
  async nowPlaying(): Promise<{ result: 'ok'; now: NowPlaying } | { result: 'disabled' | 'unsupported' | 'failed' }> {
    if (!this.nowOn || !this.mediaHelper) return { result: 'disabled' };
    if (!this.mediaHelper.supported) return { result: 'unsupported' };
    try { return { result: 'ok', now: await this.mediaHelper.nowPlaying() }; } catch { return { result: 'failed' }; }
  }

  async nowCover(key: unknown): Promise<{ result: 'ok'; cover: { type: string; data: string } | null } | { result: 'disabled' | 'unsupported' | 'failed' | 'bad-request' }> {
    if (!this.nowOn || !this.mediaHelper) return { result: 'disabled' };
    if (!this.mediaHelper.supported) return { result: 'unsupported' };
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16}$/.test(key)) return { result: 'bad-request' };
    try { return { result: 'ok', cover: await this.mediaHelper.coverArt(key) }; } catch { return { result: 'failed' }; }
  }

  /** One of: action toggle, next, prev; action seek with a position in seconds; or player (an id, or null for automatic). */
  async nowControl(body: Record<string, unknown>): Promise<NowResult> {
    if (!this.nowOn || !this.mediaHelper) return 'disabled';
    if (!this.mediaHelper.supported) return 'unsupported';
    const hasPlayer = body.player !== undefined, hasAction = body.action !== undefined;
    if (hasPlayer === hasAction) return 'bad-request';
    if (hasPlayer && body.player !== null && typeof body.player !== 'string') return 'bad-request';
    if (hasAction) {
      if (body.action !== 'toggle' && body.action !== 'next' && body.action !== 'prev' && body.action !== 'seek') return 'bad-request';
      if (body.action === 'seek' ? typeof body.position !== 'number' || !Number.isFinite(body.position) || body.position < 0 : body.position !== undefined) return 'bad-request';
    }
    if (!this.within(this.nowTimes, 10_000, 30)) return 'rate-limited';
    try {
      if (hasPlayer) return (await this.mediaHelper.choose(body.player as string | null)) ? 'ok' : 'bad-request';
      return (await this.mediaHelper.act(body.action as NowAction, body.position as number | undefined)) ? 'ok' : 'failed';
    } catch { return 'failed'; }
  }

  async soundDevices(): Promise<{ result: 'ok'; devices: SoundDevices } | { result: 'disabled' | 'unsupported' | 'failed' }> {
    if (!this.devicesOn || !this.mediaHelper) return { result: 'disabled' };
    if (!this.mediaHelper.supported) return { result: 'unsupported' };
    try { return { result: 'ok', devices: await this.mediaHelper.devices() }; } catch { return { result: 'failed' }; }
  }

  async setSoundDevice(id: unknown): Promise<NowResult> {
    if (!this.devicesOn || !this.mediaHelper) return 'disabled';
    if (!this.mediaHelper.supported) return 'unsupported';
    if (typeof id !== 'string') return 'bad-request';
    if (!this.within(this.deviceTimes, 10_000, 6)) return 'rate-limited';
    try { return (await this.mediaHelper.setDevice(id)) ? 'ok' : 'bad-request'; } catch { return 'failed'; }
  }

  // ---------------------------------------------------------------- camera privacy switch
  async cameraAccessState(): Promise<'allowed' | 'blocked' | null | 'disabled'> {
    if (!this.camera) return 'disabled';
    return this.camera.get();
  }

  /** Blocking the camera is one step. Allowing it again needs the same single-use confirmation as the other risky actions. */
  async cameraAccessSet(allowed: unknown, confirm?: unknown): Promise<{ result: CameraAccessResult; confirm?: string }> {
    if (!this.camera) return { result: 'disabled' };
    if (typeof allowed !== 'boolean') return { result: 'bad-request' };
    if (!this.camera.supported) return { result: 'unsupported' };
    if (allowed) {
      if (typeof confirm !== 'string') {
        const token = randomBytes(16).toString('base64url');
        this.challenges.set(token, { name: 'camera', mode: 'allow', exp: this.now() + this.confirmMs });
        return { result: 'needs-confirm', confirm: token };
      }
      const c = this.challenges.get(confirm);
      this.challenges.delete(confirm);
      if (!c || c.name !== 'camera' || c.mode !== 'allow' || this.now() > c.exp) return { result: 'bad-confirm' };
    }
    try { await this.camera.set(allowed); return { result: 'ok' }; } catch { return { result: 'failed' }; }
  }

  // ---------------------------------------------------------------- containers
  /** Same two steps as ending a program: a check and a token, then the action after the hold. */
  async docker(name: unknown, action: unknown, confirm?: unknown): Promise<{ result: DockerResult; confirm?: string }> {
    if (!this.dockerOn) return { result: 'disabled' };
    if (typeof name !== 'string' || !CONTAINER_RE.test(name) || (action !== 'start' && action !== 'stop' && action !== 'restart')) return { result: 'bad-request' };
    if (!this.containers().includes(name)) return { result: 'not-listed' };
    if (this.dockerAllow && !this.dockerAllow.has(name.toLowerCase())) return { result: 'not-allowed' };
    if (typeof confirm !== 'string') {
      const token = randomBytes(16).toString('base64url');
      this.challenges.set(token, { name, mode: `docker-${action}`, exp: this.now() + this.confirmMs });
      return { result: 'needs-confirm', confirm: token };
    }
    const c = this.challenges.get(confirm);
    this.challenges.delete(confirm);
    if (!c || c.name !== name || c.mode !== `docker-${action}` || this.now() > c.exp) return { result: 'bad-confirm' };
    if (!this.within(this.dockerTimes, 60_000, 6)) return { result: 'rate-limited' };
    try {
      await this.exec(this.dockerCommand, [action, name]);
      return { result: 'ok' };
    } catch {
      return { result: 'failed' };
    }
  }


  // ---------------------------------------------------------------- power
  /**
   * Shut down, restart, sleep or lock the PC, or cancel a shutdown or restart that is counting down.
   * Only the four fixed actions that were switched on can be asked for. Shutdown, restart and sleep need the same single-use
   * confirmation as the other risky actions (the panel asks for a hold), and a shutdown or restart waits POWER_GRACE_SECONDS first so it
   * can be cancelled. Nothing from the client reaches the command line: every program and argument is fixed here.
   */
  async power(action: unknown, confirm?: unknown): Promise<{ result: PowerResult; confirm?: string; graceSeconds?: number }> {
    if (!this.powerActions) return { result: 'disabled' };
    if (action !== 'cancel' && (typeof action !== 'string' || !(POWER_ACTIONS as readonly string[]).includes(action))) return { result: 'bad-request' };
    if (action !== 'cancel' && !this.powerActions.has(action as PowerAction)) return { result: 'not-allowed' };
    if (this.platform !== 'win32') return { result: 'unsupported' };
    const needsConfirm = action === 'shutdown' || action === 'restart' || action === 'sleep';
    if (needsConfirm) {
      if (typeof confirm !== 'string') {
        const token = randomBytes(16).toString('base64url');
        this.challenges.set(token, { name: 'power', mode: action as string, exp: this.now() + this.confirmMs });
        return { result: 'needs-confirm', confirm: token };
      }
      const c = this.challenges.get(confirm);
      this.challenges.delete(confirm); // single use, whatever happens next
      if (!c || c.name !== 'power' || c.mode !== action || this.now() > c.exp) return { result: 'bad-confirm' };
    }
    if (!this.within(this.powerTimes, 60_000, 4)) return { result: 'rate-limited' };
    const sys = this.sys32();
    try {
      if (action === 'shutdown') await this.exec(`${sys}\\shutdown.exe`, ['/s', '/t', String(POWER_GRACE_SECONDS), '/c', 'Shut down from Phone Deck']);
      else if (action === 'restart') await this.exec(`${sys}\\shutdown.exe`, ['/r', '/t', String(POWER_GRACE_SECONDS), '/c', 'Restart from Phone Deck']);
      else if (action === 'cancel') await this.exec(`${sys}\\shutdown.exe`, ['/a']);
      else if (action === 'sleep') await this.exec(`${sys}\\rundll32.exe`, ['powrprof.dll,SetSuspendState', '0,1,0']);
      else await this.exec(`${sys}\\rundll32.exe`, ['user32.dll,LockWorkStation']);
      return { result: 'ok', ...(action === 'shutdown' || action === 'restart' ? { graceSeconds: POWER_GRACE_SECONDS } : {}) };
    } catch {
      return { result: 'failed' };
    }
  }

  private sys32 = () => `${this.env.SystemRoot ?? 'C:\\Windows'}\\System32`;

  private within(times: number[], windowMs: number, max: number): boolean {
    const t = this.now();
    while (times.length && t - times[0]! > windowMs) times.shift();
    if (times.length >= max) return false;
    times.push(t);
    return true;
  }

  /**
   * Presses a key shortcut the owner set on the PC, and only while the game itself is the window in front: otherwise
   * nothing is pressed. `keys` are numbers from games.ts; the game's path goes into the script as base64.
   */
  async gameKey(keys: number[] | null, target: { path: string; exact: boolean }): Promise<GameKeyResult> {
    if (!this.gameKeysOn) return 'disabled';
    if (!keys?.length || keys.length > 4 || !keys.every((k) => Number.isInteger(k) && k > 0 && k < 256)) return 'bad-action';
    if (this.platform !== 'win32') return 'unsupported';
    if (!this.within(this.gameKeyTimes, 10_000, 10)) return 'rate-limited';
    const script = [
      'Add-Type -Namespace PD -Name K -MemberDefinition \'[DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);\'',
      `$d = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(target.path, 'utf8').toString('base64')}'))`,
      `$x = $${target.exact}`,
      "if (-not $x) { $d = $d.TrimEnd('\\') + '\\' }",
      '[uint32]$f = 0; [void][PD.K]::GetWindowThreadProcessId([PD.K]::GetForegroundWindow(), [ref]$f)',
      '$q = (Get-CimInstance Win32_Process -Filter "ProcessId=$f").ExecutablePath',
      'if (-not $q) { exit 3 }',
      'if ($x) { if ($q -ine $d) { exit 3 } } elseif (-not $q.StartsWith($d, [StringComparison]::OrdinalIgnoreCase)) { exit 3 }',
      `$k = @(${keys.join(',')})`,
      'foreach ($v in $k) { [PD.K]::keybd_event($v, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 20 }',
      '[array]::Reverse($k)',
      'foreach ($v in $k) { [PD.K]::keybd_event($v, 0, 2, [UIntPtr]::Zero) }',
    ].join('; ');
    try {
      await this.exec(`${this.sys32()}\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
      return 'ok';
    } catch (e) {
      return (e as { code?: unknown }).code === 3 ? 'not-in-front' : 'failed';
    }
  }

  async media(action: unknown, steps: unknown): Promise<MediaResult> {
    if (!this.mediaOn) return 'disabled';
    if (typeof action !== 'string' || !Object.hasOwn(MEDIA_KEYS, action)) return 'bad-action';
    if (this.platform !== 'win32') return 'unsupported';
    const volume = action === 'volup' || action === 'voldown';
    const n = volume && Number.isInteger(steps) ? Math.min(10, Math.max(1, steps as number)) : 1;
    if (!this.within(this.mediaTimes, 10_000, 30)) return 'rate-limited';
    // The key code and count are integers chosen here; nothing from the client is put in the script.
    const code = MEDIA_KEYS[action as MediaAction];
    const script = `$w = New-Object -ComObject WScript.Shell; 1..${n} | ForEach-Object { $w.SendKeys([char]${code}) }`;
    try {
      await this.exec(`${this.sys32()}\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', script]);
      return 'ok';
    } catch {
      return 'failed';
    }
  }

  /**
   * Step 1 (no `confirm`): checks every rule and returns a single-use token valid for a few seconds.
   * Step 2 (same name and mode plus the token): ends the program. A "close" asks the program to quit
   * (it can refuse or ask to save); a "force" ends it immediately.
   */
  async kill(name: unknown, mode: unknown, confirm?: unknown): Promise<{ result: KillResult; confirm?: string }> {
    if (!this.killOn) return { result: 'disabled' };
    if (typeof name !== 'string' || !NAME_RE.test(name) || (mode !== 'close' && mode !== 'force')) return { result: 'bad-request' };
    const lower = name.toLowerCase().replace(/\.exe$/, '');
    if (PROTECTED.has(lower)) return { result: 'protected' };
    if (!this.listed().some((n) => n.toLowerCase().replace(/\.exe$/, '') === lower)) return { result: 'not-listed' };
    if (this.allow && !this.allow.has(lower)) return { result: 'not-allowed' };

    if (typeof confirm !== 'string') {
      const token = randomBytes(16).toString('base64url');
      this.challenges.set(token, { name: lower, mode, exp: this.now() + this.confirmMs });
      return { result: 'needs-confirm', confirm: token };
    }
    const c = this.challenges.get(confirm);
    this.challenges.delete(confirm); // single use, whatever happens next
    if (!c || c.name !== lower || c.mode !== mode || this.now() > c.exp) return { result: 'bad-confirm' };
    if (!this.within(this.killTimes, 60_000, 6)) return { result: 'rate-limited' };
    if (this.platform !== 'win32' && this.platform !== 'linux' && this.platform !== 'darwin') return { result: 'unsupported' };

    try {
      if (this.platform === 'win32') {
        await this.exec(`${this.sys32()}\\taskkill.exe`, ['/IM', `${lower}.exe`, ...(mode === 'force' ? ['/F'] : [])]);
      } else {
        // Linux/macOS process names are case-sensitive, so use the name as it was listed
        await this.exec('/usr/bin/pkill', [...(mode === 'force' ? ['-9'] : []), '-x', name.replace(/\.exe$/i, '')]);
      }
      return { result: 'ok' };
    } catch {
      return { result: 'failed' };
    }
  }
}
