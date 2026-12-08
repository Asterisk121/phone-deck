import { execFile } from 'node:child_process';
import { join } from 'node:path';

/**
 * What Windows itself sees on the USB ports, for when adb lists no phone. Only looks; changes nothing.
 * - ready: a phone's debugging interface is there with a working driver (so adb should list it, and is stuck if it doesn't)
 * - driver: the debugging interface is there, but Windows has no working driver for it
 * - no-debugging: a phone is there (files or camera), but USB debugging is off
 * - none: nothing that looks like a phone: not plugged in, or a cable that only charges
 */
export type UsbSight = 'ready' | 'driver' | 'no-debugging' | 'none' | 'unknown';

export function judgeUsb(devices: { error: number; ids: string[] }[]): UsbSight {
  const adb = devices.filter((d) => d.ids.some((i) => /Class_FF&SubClass_42&Prot_01/i.test(i)));
  if (adb.some((d) => d.error === 0)) return 'ready';
  if (adb.length) return 'driver';
  // MTP and PTP, the two ways a phone offers its files
  if (devices.some((d) => d.ids.some((i) => /Class_06&SubClass_01|MS_COMP_MTP/i.test(i)))) return 'no-debugging';
  return 'none';
}

const SCRIPT = `Get-CimInstance Win32_PnPEntity -Filter "PNPDeviceID LIKE 'USB\\\\%'" | Where-Object { $_.CompatibleID } | ForEach-Object { "$([int]$_.ConfigManagerErrorCode)|$($_.CompatibleID -join ',')" }`;

export const lookAtUsb = (): Promise<UsbSight> => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve('unknown');
  execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 15_000, maxBuffer: 1024 * 1024 }, (err, out) => {
      if (err) return resolve('unknown');
      const devices = String(out).split(/\r?\n/).flatMap((l) => { const m = /^(\d+)\|(.+)$/.exec(l.trim()); return m ? [{ error: Number(m[1]), ids: m[2]!.split(',') }] : []; });
      resolve(devices.length ? judgeUsb(devices) : 'unknown');
    });
});
