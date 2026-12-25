import { realExec, type Exec } from './exec.ts';
import { Pulse } from './pulse.ts';

/**
 * Two small Windows-only readers and one setting:
 *   - DeviceBatteries: the battery level Windows already knows for your connected Bluetooth devices
 *     (headphones, mouse, keyboard). Names and a percentage only.
 *   - CameraAccess: the per-user "let apps use the camera" privacy switch (the one in Windows Settings,
 *     Privacy and security, Camera). Turning it off stops apps from using any camera; it does not unplug it.
 * Everything runs fixed commands with fixed arguments, never a shell, never anything a client sent.
 */

export interface DeviceBattery { name: string; percent: number }

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);

/** The script's output is a JSON list (or one object when there is a single device, or nothing). */
export function parseBatteries(text: string): DeviceBattery[] {
  const t = text.trim();
  if (!t) return [];
  let v: unknown;
  try { v = JSON.parse(t); } catch { return []; }
  const list = Array.isArray(v) ? v : [v];
  const out: DeviceBattery[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object') continue;
    const name = clean(String((x as { name?: unknown }).name ?? ''));
    const pct = Number((x as { percent?: unknown }).percent);
    if (name && Number.isFinite(pct) && pct >= 0 && pct <= 100) out.push({ name, percent: Math.round(pct) });
  }
  return out.slice(0, 8);
}

// Windows keeps a Bluetooth device's battery level under this fixed property key.
const BATTERY_SCRIPT =
  "$r = @(); Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue | ForEach-Object { " +
  "$p = Get-PnpDeviceProperty -InstanceId $_.InstanceId -KeyName '{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2' -ErrorAction SilentlyContinue; " +
  "if ($p -and $null -ne $p.Data) { $r += [pscustomobject]@{ name = $_.FriendlyName; percent = [int]$p.Data } } }; " +
  'ConvertTo-Json -Compress -InputObject @($r)';

export interface DeviceBatteriesOptions { exec?: Exec; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; log?: (m: string) => void; everyMs?: number; pulse?: Pulse }

export class DeviceBatteries {
  private readonly exec: Exec;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;
  private readonly log: (m: string) => void;
  private readonly everyMs: number;
  private items: DeviceBattery[] = [];
  private readonly pulse: Pulse;
  private stopIt: (() => void) | undefined;
  private lastError = '';
  private fails = 0;

  constructor(o: DeviceBatteriesOptions = {}) {
    this.exec = o.exec ?? realExec;
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
    this.log = o.log ?? (() => {});
    this.everyMs = o.everyMs ?? 120_000;
    this.pulse = o.pulse ?? new Pulse();
  }

  latest(): { deviceBatteries: DeviceBattery[] } { return { deviceBatteries: this.items.map((d) => ({ ...d })) }; }

  async sample(): Promise<void> {
    if (this.platform !== 'win32') return;
    try {
      const root = this.env.SystemRoot ?? 'C:\\Windows';
      this.items = parseBatteries(await this.exec(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, ['-NoProfile', '-NonInteractive', '-Command', BATTERY_SCRIPT]));
      this.lastError = '';
      this.fails = 0;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).split('\n')[0]!.slice(0, 140);
      // one slow run that the next one fixes is not worth a log line
      if (++this.fails >= 2 && msg !== this.lastError) { this.lastError = msg; this.log(`devices: ${msg}`); }
    }
  }

  start(): void {
    this.stop();
    this.stopIt = this.pulse.every(this.everyMs, () => this.sample());
  }
  stop(): void { this.stopIt?.(); this.stopIt = undefined; }
}

// ---------------------------------------------------------------- camera access (the per-user privacy switch)
const WEBCAM_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\webcam';

/** `reg query ... /v Value` prints a line like "    Value    REG_SZ    Allow". */
export function parseConsent(text: string): 'allowed' | 'blocked' | null {
  const m = /Value\s+REG_SZ\s+(Allow|Deny)\s*$/im.exec(text);
  return m ? (m[1]!.toLowerCase() === 'allow' ? 'allowed' : 'blocked') : null;
}

export class CameraAccess {
  private readonly exec: Exec;
  private readonly platform: NodeJS.Platform;
  private readonly env: NodeJS.ProcessEnv;

  constructor(o: { exec?: Exec; platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv } = {}) {
    this.exec = o.exec ?? realExec;
    this.platform = o.platform ?? process.platform;
    this.env = o.env ?? process.env;
  }

  get supported(): boolean { return this.platform === 'win32'; }
  private reg = () => `${this.env.SystemRoot ?? 'C:\\Windows'}\\System32\\reg.exe`;

  async get(): Promise<'allowed' | 'blocked' | null> {
    if (!this.supported) return null;
    try { return parseConsent(await this.exec(this.reg(), ['query', WEBCAM_KEY, '/v', 'Value'])); } catch { return null; }
  }

  async set(allowed: boolean): Promise<void> {
    if (!this.supported) throw new Error('unsupported');
    await this.exec(this.reg(), ['add', WEBCAM_KEY, '/v', 'Value', '/t', 'REG_SZ', '/d', allowed ? 'Allow' : 'Deny', '/f']);
  }
}
