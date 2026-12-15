import { execFile } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISPLAY_NAME, listDisplays, type Display } from './displays.ts';

/**
 * Gives the virtual display the shape of the phone watching it, so the picture fills the phone without black bars.
 * Only a virtual display is ever changed, never a real screen. When Windows offers no such shape, it is added to the
 * virtual display driver's list and the driver is told to read it again (its own pipe; no administrator rights).
 */
export interface Size { width: number; height: number }

export const SETTINGS_FILE = 'C:\\VirtualDisplayDriver\\vdd_settings.xml';
const CLOSE = 0.015; // shapes this near leave bars too thin to see

export function parseFit(text: string | null | undefined): Size | null {
  const m = /^(\d{3,4})x(\d{3,4})$/.exec(text ?? '');
  if (!m) return null;
  const width = Number(m[1]) & ~1, height = Number(m[2]) & ~1;
  return width >= 640 && width <= 4096 && height >= 360 && height <= 2400 && width > height ? { width, height } : null;
}

export const sameShape = (a: Size, b: Size): boolean => Math.abs(a.width / a.height - b.width / b.height) / (b.width / b.height) <= CLOSE;

/** The listed mode of the phone's shape that is nearest its size without going much past it. */
export function bestMode(modes: Size[], want: Size): Size | null {
  const fit = modes.filter((m) => sameShape(m, want)).sort((a, b) => a.width - b.width);
  return fit.filter((m) => m.width <= want.width * 1.05).pop() ?? fit[0] ?? null;
}

/** The driver's settings with one more resolution, or null when there is nothing to add to. */
export function addResolution(xml: string, size: Size): string | null {
  const end = xml.indexOf('</resolutions>');
  if (end < 0 || (xml.match(/<resolution>/g)?.length ?? 0) >= 40) return null;
  if (new RegExp(`<width>${size.width}</width>\\s*<height>${size.height}</height>`).test(xml)) return null;
  const entry = `    <resolution>\n            <width>${size.width}</width>\n            <height>${size.height}</height>\n            <refresh_rate>60</refresh_rate>\n        </resolution>\n    `;
  return xml.slice(0, end) + entry + xml.slice(end);
}

const MODES = String.raw`
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class PdMode {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DM {
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Device; public ushort Spec, Driver, Size, Extra; public uint Fields;
    public int X, Y; public uint Orientation, FixedOutput; public short Color, Duplex, YRes, TT, Collate;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Form; public ushort LogPixels; public uint Bits, Width, Height, Flags, Frequency, IcmMethod, IcmIntent, Media, Dither, R1, R2, PanW, PanH; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettingsW(string device, int n, ref DM m);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettingsExW(string device, ref DM m, IntPtr w, uint flags, IntPtr p);
  public static string[] List(string device) {
    var all = new List<string>(); var m = new DM(); m.Size = (ushort)Marshal.SizeOf(typeof(DM));
    for (int n = 0; EnumDisplaySettingsW(device, n, ref m); n++) { var s = m.Width + "x" + m.Height; if (!all.Contains(s)) all.Add(s); }
    return all.ToArray();
  }
  public static int Set(string device, uint width, uint height) {
    var m = new DM(); m.Size = (ushort)Marshal.SizeOf(typeof(DM)); m.Width = width; m.Height = height; m.Fields = 0x00080000 | 0x00100000;
    return ChangeDisplaySettingsExW(device, ref m, IntPtr.Zero, 1, IntPtr.Zero);
  }
}
'@
`;

const RELOAD = `$p = New-Object System.IO.Pipes.NamedPipeClientStream('.', 'MTTVirtualDisplayPipe', 'InOut'); $p.Connect(3000); $b = [Text.Encoding]::Unicode.GetBytes('RELOAD_DRIVER'); $p.Write($b, 0, $b.Length); $p.Flush(); $p.Dispose(); Start-Sleep -Seconds 4`;

export interface FitDeps {
  modes: (name: string) => Promise<Size[]>;
  set: (name: string, size: Size) => Promise<boolean>;
  reload: () => Promise<boolean>;
  /** the displays Windows has now; a reloaded driver can give the virtual one a new name */
  list: () => Promise<Display[]>;
  read: () => string;
  write: (xml: string) => void;
}

function powershell(script: string): Promise<{ ok: boolean; out: string }> {
  const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((done) => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 30_000 }, (err, out) => done({ ok: !err, out: String(out) }));
  });
}

const named = (name: string) => { if (!DISPLAY_NAME.test(name)) throw new Error('not a display'); return `'${name}'`; };

export const realFit: FitDeps = {
  modes: async (name) => {
    const r = await powershell(`${MODES}[PdMode]::List(${named(name)})`);
    return r.out.split(/\r?\n/).map((l) => /^(\d+)x(\d+)$/.exec(l.trim())).filter((m) => m !== null).map((m) => ({ width: Number(m[1]), height: Number(m[2]) }));
  },
  set: async (name, s) => (await powershell(`${MODES}[PdMode]::Set(${named(name)}, ${s.width | 0}, ${s.height | 0})`)).out.trim() === '0',
  reload: async () => (await powershell(`$ErrorActionPreference = 'Stop'; ${RELOAD}`)).ok,
  list: listDisplays,
  read: () => readFileSync(SETTINGS_FILE, 'utf8'),
  write: (xml) => writeFileSync(SETTINGS_FILE, xml),
};

/**
 * Returns a function for "a phone of this size is about to watch". True when the display changed. A shape that did not
 * work is not tried again until Phone Deck restarts, so a driver is never reloaded over and over.
 */
export function makeFitter(deps: FitDeps = realFit, log: (m: string) => void = () => {}, waitMs = 2000) {
  const failed = new Set<string>();
  let running: Promise<boolean> | null = null;
  const work = async (d: Display, want: Size): Promise<boolean> => {
    const key = `${want.width}x${want.height}`;
    let name = d.name;
    let mode = bestMode(await deps.modes(name), want);
    if (!mode) {
      let xml = '';
      try { xml = deps.read(); } catch { /* no virtual display driver of ours */ }
      const more = xml ? addResolution(xml, want) : null;
      if (more) {
        deps.write(more);
        log(`screen: added ${key} to the virtual display`);
        if (await deps.reload()) {
          // the virtual display goes away and comes back, which can take a while
          for (let tries = 0; tries < 6 && !mode; tries++) {
            if (tries) await new Promise((r) => setTimeout(r, waitMs));
            const back = (await deps.list()).find((x) => x.virtual && !x.primary);
            if (!back) continue;
            name = back.name;
            mode = bestMode(await deps.modes(name), want);
          }
        }
        if (!mode) log('screen: the new shape shows up after this PC restarts');
      }
    }
    if (mode && await deps.set(name, mode)) { log(`screen: the virtual display is now ${mode.width}x${mode.height}`); return true; }
    failed.add(key);
    log(`screen: the virtual display could not take the phone's shape (${key})`);
    return false;
  };
  return (d: Display, want: Size): Promise<boolean> => {
    if (!d.virtual || d.primary || sameShape(d, want) || failed.has(`${want.width}x${want.height}`)) return Promise.resolve(false);
    running ??= work(d, want).catch((e: unknown) => { log(`screen: ${(e as Error).message}`); return false; }).finally(() => { running = null; });
    return running;
  };
}
