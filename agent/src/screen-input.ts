import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { DISPLAY_NAME } from './displays.ts';

/**
 * Touch on the phone's Screen page becomes the mouse on the display the phone is shown (controls.screenInput).
 * One long-lived PowerShell helper presses SendInput; the phone only ever sends numbers that are checked here first:
 * positions as fractions (0..1) of that display, a button (left or right) and a scroll amount. Nothing typed, no keys.
 */
export type InputEvent =
  | { t: 'move'; x: number; y: number }
  | { t: 'down' | 'up'; x: number; y: number; b: 'left' | 'right' }
  | { t: 'wheel'; x: number; y: number; dy: number };

const frac = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Only well-formed events pass; anything else is dropped. At most 60 per request. */
export function cleanEvents(input: unknown): InputEvent[] {
  if (!Array.isArray(input)) return [];
  const out: InputEvent[] = [];
  for (const e of input.slice(0, 60)) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    if (!frac(o.x) || !frac(o.y)) continue;
    const x = o.x as number, y = o.y as number;
    if (o.t === 'move') out.push({ t: 'move', x, y });
    else if ((o.t === 'down' || o.t === 'up') && (o.b === 'left' || o.b === 'right')) out.push({ t: o.t, x, y, b: o.b });
    else if (o.t === 'wheel' && typeof o.dy === 'number' && Number.isFinite(o.dy)) out.push({ t: 'wheel', x, y, dy: Math.max(-1200, Math.min(1200, Math.round(o.dy))) });
  }
  return out;
}

/** One line per event for the helper: verb, x and y in 0..1, then the button or the scroll amount. */
export function toLine(e: InputEvent): string {
  const p = `${e.x.toFixed(5)} ${e.y.toFixed(5)}`;
  if (e.t === 'move') return `m ${p}`;
  if (e.t === 'wheel') return `w ${p} ${e.dy}`;
  return `${e.t === 'down' ? 'd' : 'u'} ${p} ${e.b === 'right' ? 'r' : 'l'}`;
}

// The helper: per-monitor DPI-aware, absolute positions across the whole virtual desktop, so a display left of or above the main one works too.
const HELPER = String.raw`
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class PdIn {
  [StructLayout(LayoutKind.Sequential)] public struct MI { public int dx; public int dy; public int data; public uint flags; public uint time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] public struct IN { public uint type; public MI mi; } // 40 bytes on 64-bit, as SendInput expects; any other size and Windows ignores the input
  [DllImport("user32.dll")] static extern uint SendInput(uint n, IN[] i, int size);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public static int Count() { return GetSystemMetrics(80); }
  public static string Size() { return GetSystemMetrics(78) + "x" + GetSystemMetrics(79); }
  public static void Send(double fx, double fy, int L, int T, int W, int H, uint extra, int data) {
    int vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
    double px = L + fx * (W - 1), py = T + fy * (H - 1);
    var i = new IN(); i.type = 0;
    i.mi.dx = (int)Math.Round((px - vx) * 65535.0 / Math.Max(1, vw - 1));
    i.mi.dy = (int)Math.Round((py - vy) * 65535.0 / Math.Max(1, vh - 1));
    i.mi.data = data; i.mi.flags = 0x0001 | 0x8000 | 0x4000 | extra;
    SendInput(1, new IN[] { i }, Marshal.SizeOf(typeof(IN)));
  }
}
'@
# per-monitor aware, so a display scaled differently from the main one gives its real pixels
try { if (-not [PdIn]::SetProcessDpiAwarenessContext([IntPtr]-4)) { [void][PdIn]::SetProcessDPIAware() } } catch { [void][PdIn]::SetProcessDPIAware() }
Add-Type -AssemblyName System.Windows.Forms
# the display whose picture the phone was given; the agent chooses it (displays.ts)
$s = [System.Windows.Forms.Screen]::AllScreens | Where-Object { $_.DeviceName -eq '__DISPLAY__' } | Select-Object -First 1
if (-not $s) { exit }
$count = [PdIn]::Count(); $size = [PdIn]::Size()
$L = $s.Bounds.X; $T = $s.Bounds.Y; $W = $s.Bounds.Width; $H = $s.Bounds.Height
[Console]::Out.WriteLine("ready $L $T $W $H"); [Console]::Out.Flush()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $p = $line.Split(' '); if ($p.Length -lt 3) { continue }
  # displays can change while this runs; leaving lets the next touch look again
  if ([PdIn]::Count() -ne $count -or [PdIn]::Size() -ne $size) { exit }
  $x = [double]::Parse($p[1], [Globalization.CultureInfo]::InvariantCulture); $y = [double]::Parse($p[2], [Globalization.CultureInfo]::InvariantCulture)
  switch ($p[0]) {
    'm' { [PdIn]::Send($x, $y, $L, $T, $W, $H, 0, 0) }
    'd' { [PdIn]::Send($x, $y, $L, $T, $W, $H, $(if ($p[3] -eq 'r') { 0x0008 } else { 0x0002 }), 0) }
    'u' { [PdIn]::Send($x, $y, $L, $T, $W, $H, $(if ($p[3] -eq 'r') { 0x0010 } else { 0x0004 }), 0) }
    'w' { [PdIn]::Send($x, $y, $L, $T, $W, $H, 0x0800, [int]$p[3]) }
  }
}
`;

/** Starts the helper on first use and keeps it; it ends with the agent. */
export class ScreenInput {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readonly log: (m: string) => void;
  private readonly display: () => string | null;
  private shown = '';
  constructor(o: { display: () => string | null; log?: (m: string) => void }) {
    this.log = o.log ?? (() => {});
    this.display = o.display;
  }

  send(events: InputEvent[]): void {
    if (!events.length || process.platform !== 'win32') return;
    const name = this.display();
    // nothing is shown yet, so there is nowhere to click
    if (!name || !DISPLAY_NAME.test(name)) return;
    if (name !== this.shown) this.close();
    this.shown = name;
    if (!this.proc || this.proc.exitCode !== null) {
      const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      this.proc = spawn(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(HELPER.replace('__DISPLAY__', name), 'utf16le').toString('base64')], { windowsHide: true });
      this.proc.stdout.once('data', (d) => this.log(`screen input: ${String(d).trim()}`));
      const own = this.proc;
      const gone = () => { if (this.proc === own) this.proc = null; };
      own.on('exit', gone);
      own.on('error', gone);
    }
    this.proc.stdin.write(events.map(toLine).join('\n') + '\n');
  }

  close(): void { this.proc?.kill(); this.proc = null; }
}
