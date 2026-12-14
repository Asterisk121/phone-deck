import { execFile } from 'node:child_process';
import { join } from 'node:path';

/**
 * The displays Windows has, and which one the phone shows. The picture and the mouse both go by the choice made here,
 * so a tap always lands on the display the phone is looking at.
 */
export interface Display {
  /** Windows' own name, like \\.\DISPLAY2 */
  name: string;
  width: number;
  height: number;
  primary: boolean;
  /** made by a virtual display driver, not a real screen */
  virtual: boolean;
  /** its number for screen capture (DXGI output of its graphics adapter), or -1 when capture cannot reach it */
  output: number;
  /** the DXGI adapter (graphics card) it is on; a virtual display is often not on the first one */
  card: number;
}

export const DISPLAY_NAME = /^\\\\\.\\DISPLAY\d{1,4}$/;

/** The chosen display; without a choice the virtual one, else the second. The main one only when allowed and alone. */
export function pickDisplay(all: Display[], choice: string | undefined, allowMain: boolean): Display | null {
  const others = all.filter((d) => !d.primary && d.output >= 0);
  const picked = others.find((d) => d.name === choice) ?? others.find((d) => d.virtual) ?? others[0];
  if (picked) return picked;
  return (allowMain && all.length === 1 && all[0]!.output >= 0) ? all[0]! : null;
}

// Screen capture numbers displays its own way (DXGI), which need not match Windows' numbers, so both are read and
// matched by name. Per-monitor DPI aware, so a scaled display reports its real pixels.
const LIST = String.raw`
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class PdDisp {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct DD { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Adapter; public int Flags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key; }
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] public struct OD { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name; public int L, T, R, B; public int Attached; public int Rotation; public IntPtr Monitor; }
  [ComImport, Guid("770aae78-f26f-4dba-a829-253c83d1b387"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface Factory {
    void a(); void b(); void c(); void d(); void e(); void f(); void g(); void h(); void i();
    [PreserveSig] int Adapter(uint n, out Adapter1 adapter); }
  [ComImport, Guid("29038f61-3839-4626-91fd-086879011a05"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface Adapter1 {
    void a(); void b(); void c(); void d(); [PreserveSig] int Output(uint n, out Output0 output); }
  [ComImport, Guid("ae02eedb-c735-4690-8d52-5a8dc20213aa"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface Output0 {
    void a(); void b(); void c(); void d(); [PreserveSig] int Desc(out OD desc); }
  [DllImport("dxgi.dll")] static extern int CreateDXGIFactory1(ref Guid id, out Factory factory);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplayDevices(string device, uint n, ref DD d, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  public static string[] Outputs() {
    var names = new List<string>(); var id = new Guid("770aae78-f26f-4dba-a829-253c83d1b387"); Factory f; Adapter1 a; Output0 o; OD d;
    if (CreateDXGIFactory1(ref id, out f) != 0) return names.ToArray();
    for (uint c = 0; f.Adapter(c, out a) == 0; c++)
      for (uint n = 0; a.Output(n, out o) == 0; n++) { o.Desc(out d); names.Add(c + "|" + n + "|" + d.Name); }
    return names.ToArray();
  }
}
'@
[void][PdDisp]::SetProcessDpiAwarenessContext([IntPtr]-4)
Add-Type -AssemblyName System.Windows.Forms
$adapters = @{}
for ($n = 0; ; $n++) {
  $d = New-Object PdDisp+DD; $d.cb = [Runtime.InteropServices.Marshal]::SizeOf($d)
  if (-not [PdDisp]::EnumDisplayDevices($null, $n, [ref]$d, 0)) { break }
  $adapters[$d.Name] = $d.Adapter
}
$out = @{}
foreach ($line in [PdDisp]::Outputs()) { $c, $n, $name = $line.Split('|'); if (-not $out.ContainsKey($name)) { $out[$name] = @([int]$c, [int]$n) } }
ConvertTo-Json -Compress @([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
  @{ name = $_.DeviceName; width = $_.Bounds.Width; height = $_.Bounds.Height; primary = $_.Primary; adapter = $adapters[$_.DeviceName]; card = $(if ($out[$_.DeviceName]) { $out[$_.DeviceName][0] } else { 0 }); output = $(if ($out[$_.DeviceName]) { $out[$_.DeviceName][1] } else { -1 }) }
})
`;

/** Reads the helper's answer; anything that is not a list of displays gives an empty one. */
export function parseDisplays(text: string): Display[] {
  try {
    const list: unknown = JSON.parse(text);
    if (!Array.isArray(list)) return [];
    return (list as Record<string, unknown>[])
      .filter((d) => typeof d?.name === 'string' && DISPLAY_NAME.test(d.name) && Number.isInteger(d.width) && (d.width as number) >= 320 && Number.isInteger(d.height))
      .map((d) => ({ name: d.name as string, width: d.width as number, height: d.height as number, primary: d.primary === true, virtual: /virtual|idd/i.test(String(d.adapter ?? '')), output: Number.isInteger(d.output) ? (d.output as number) : -1, card: Number.isInteger(d.card) ? (d.card as number) : 0 }));
  } catch { return []; }
}

export function listDisplays(): Promise<Display[]> {
  if (process.platform !== 'win32') return Promise.resolve([]);
  const ps = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((done) => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(LIST, 'utf16le').toString('base64')], { windowsHide: true, timeout: 20_000 }, (err, out) => done(err ? [] : parseDisplays(String(out).trim())));
  });
}
