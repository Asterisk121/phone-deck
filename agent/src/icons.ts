import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unquote } from './launch.ts';
import type { ShortcutDef } from './shortcuts.ts';

/**
 * Each shortcut's own Windows icon, read once on the PC through the shell (the same icon Explorer shows,
 * without the shortcut arrow) and kept as a small PNG in the data folder. The phone only ever receives the
 * picture; nothing it sends can choose which file is read.
 */

/** Runs the icon reader for these paths and returns one base64 PNG (or '') per path, in order. */
export type IconReader = (paths: string[]) => Promise<string[]>;

const MAX_PNG = 64 * 1024;
const PNG_MAGIC = 'iVBORw0KGgo';

export class ShortcutIcons {
  private icons = new Map<string, string>();
  private pending = false;

  private readonly opts: { dir: string; read: IconReader; platform?: NodeJS.Platform; log?: (m: string) => void };
  constructor(opts: { dir: string; read: IconReader; platform?: NodeJS.Platform; log?: (m: string) => void }) { this.opts = opts; }

  /** Data URL for a shortcut id, if its icon has been read. */
  get(id: string): string | undefined { return this.icons.get(id); }
  get isPending(): boolean { return this.pending; }

  /** Loads cached icons now and reads the missing ones in the background. */
  async load(defs: ShortcutDef[]): Promise<void> {
    if ((this.opts.platform ?? process.platform) !== 'win32') return;
    mkdirSync(this.opts.dir, { recursive: true });
    const missing: { id: string; path: string; cache: string }[] = [];
    for (const d of defs) {
      const path = iconTarget(d);
      const cache = join(this.opts.dir, `${createHash('sha256').update(path.toLowerCase()).digest('hex').slice(0, 24)}.png`);
      if (existsSync(cache)) {
        const b64 = readFileSync(cache).toString('base64');
        if (b64.startsWith(PNG_MAGIC)) { this.icons.set(d.id, `data:image/png;base64,${b64}`); continue; }
      }
      if (path.startsWith('shell:') || existsSync(path)) missing.push({ id: d.id, path, cache });
    }
    if (!missing.length) return;
    this.pending = true;
    try {
      const out = await this.opts.read(missing.map((m) => m.path));
      missing.forEach((m, i) => {
        const b64 = (out[i] ?? '').trim();
        if (b64.startsWith('ERR ')) this.opts.log?.(`icons: ${m.id}: ${b64.slice(4, 200)}`);
        if (!b64.startsWith(PNG_MAGIC) || b64.length > MAX_PNG * 1.4) return;
        writeFileSync(m.cache, Buffer.from(b64, 'base64'));
        this.icons.set(m.id, `data:image/png;base64,${b64}`);
      });
      this.opts.log?.(`icons: read ${this.icons.size} of ${defs.length} shortcut icon(s)`);
    } catch (e) {
      this.opts.log?.(`icons: could not read shortcut icons: ${(e as Error).message}`);
    } finally {
      this.pending = false;
    }
  }
}

/** What to read the icon from: the shortcut's file, or for a Store app (explorer.exe shell:AppsFolder\id) the app itself. */
export function iconTarget(d: Pick<ShortcutDef, 'file' | 'args'>): string {
  const file = unquote(d.file);
  const a0 = d.args?.[0] ?? '';
  return /(^|\\)explorer(\.exe)?$/i.test(file) && /^shell:AppsFolder\\/i.test(a0) ? a0 : file;
}

// ---- the reader: one PowerShell run with a fixed script; the paths arrive in an environment variable ----

const CSHARP = String.raw`
using System; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging; using System.IO; using System.Runtime.InteropServices;
public static class PbIcon {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SHFILEINFO { public IntPtr hIcon; public int iIcon; public uint attr; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string name; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)] public string type; }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SHGetFileInfo(string p, uint a, ref SHFILEINFO i, uint s, uint f);
  [DllImport("shell32.dll")] static extern int SHGetImageList(int i, ref Guid riid, out IImageList l);
  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr h);
  [ComImport, Guid("46EB5926-582E-4017-9FDF-E8998DAA0950"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IImageList {
    [PreserveSig] int Add(IntPtr a, IntPtr b, ref int c); [PreserveSig] int ReplaceIcon(int i, IntPtr h, ref int p);
    [PreserveSig] int SetOverlayImage(int a, int b); [PreserveSig] int Replace(int i, IntPtr a, IntPtr b);
    [PreserveSig] int AddMasked(IntPtr a, int c, ref int p); [PreserveSig] int Draw(IntPtr p); [PreserveSig] int Remove(int i);
    [PreserveSig] int GetIcon(int i, int flags, ref IntPtr h);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SHParseDisplayName(string name, IntPtr bc, out IntPtr pidl, uint sfgaoIn, out uint sfgaoOut);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, EntryPoint = "SHGetFileInfoW")] static extern IntPtr SHGetFileInfoPidl(IntPtr pidl, uint a, ref SHFILEINFO i, uint s, uint f);
  [DllImport("ole32.dll")] static extern void CoTaskMemFree(IntPtr p);
  static Bitmap Get(string path, int list) {
    var info = new SHFILEINFO();
    if (path.StartsWith("shell:", StringComparison.OrdinalIgnoreCase)) {
      // a Store app: shell:AppsFolder\<app id>
      IntPtr pidl; uint o;
      if (SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out o) != 0) return null;
      IntPtr ok;
      try { ok = SHGetFileInfoPidl(pidl, 0, ref info, (uint)Marshal.SizeOf(info), 0x4000 | 0x8); } finally { CoTaskMemFree(pidl); }
      if (ok == IntPtr.Zero) return null;
    } else if (SHGetFileInfo(path, 0, ref info, (uint)Marshal.SizeOf(info), 0x4000) == IntPtr.Zero) return null;
    var g = new Guid("46EB5926-582E-4017-9FDF-E8998DAA0950"); IImageList il;
    if (SHGetImageList(list, ref g, out il) != 0) return null;
    IntPtr h = IntPtr.Zero; il.GetIcon(info.iIcon, 1, ref h);
    if (h == IntPtr.Zero) return null;
    try { using (var ic = Icon.FromHandle(h)) return ic.ToBitmap(); } finally { DestroyIcon(h); }
  }
  static Rectangle Bounds(Bitmap b) {
    int x0 = b.Width, y0 = b.Height, x1 = -1, y1 = -1;
    for (int y = 0; y < b.Height; y++) for (int x = 0; x < b.Width; x++) if (b.GetPixel(x, y).A > 16) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    return x1 < 0 ? Rectangle.Empty : Rectangle.FromLTRB(x0, y0, x1 + 1, y1 + 1);
  }
  public static string Png(string path) {
    Bitmap src = Get(path, 4); Rectangle r = src == null ? Rectangle.Empty : Bounds(src);
    if (src == null || Math.Max(r.Width, r.Height) < 64) { if (src != null) src.Dispose(); src = Get(path, 2); r = src == null ? Rectangle.Empty : Bounds(src); }
    if (src == null || r.IsEmpty) return "";
    int side = Math.Max(r.Width, r.Height);
    var sq = new Rectangle(r.X - (side - r.Width) / 2, r.Y - (side - r.Height) / 2, side, side);
    using (src) using (var dst = new Bitmap(96, 96, PixelFormat.Format32bppArgb)) using (var gr = Graphics.FromImage(dst)) {
      gr.InterpolationMode = InterpolationMode.HighQualityBicubic; gr.PixelOffsetMode = PixelOffsetMode.HighQuality; gr.Clear(Color.Transparent);
      gr.DrawImage(src, new Rectangle(0, 0, 96, 96), sq, GraphicsUnit.Pixel);
      using (var ms = new MemoryStream()) { dst.Save(ms, ImageFormat.Png); return Convert.ToBase64String(ms.ToArray()); }
    }
  }
}`;

const SCRIPT = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${CSHARP}
'@ -ReferencedAssemblies System.Drawing
$paths = ConvertFrom-Json -InputObject $env:PB_ICON_PATHS
foreach ($p in $paths) { try { [Console]::Out.WriteLine([PbIcon]::Png([string]$p)) } catch { [Console]::Out.WriteLine('ERR ' + ($_.Exception.Message -replace '[\r\n]+', ' ')) } }
`;

export const powerShellIconReader: IconReader = (paths) => new Promise((resolve, reject) => {
  const root = process.env.SystemRoot ?? 'C:\\Windows';
  const ps = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  execFile(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
    windowsHide: true, timeout: 60_000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, PB_ICON_PATHS: JSON.stringify(paths) },
  }, (err, stdout) => (err ? reject(err) : resolve(String(stdout).split(/\r?\n/).slice(0, paths.length))));
});
