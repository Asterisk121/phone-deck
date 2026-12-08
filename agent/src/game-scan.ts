import { execFile } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Finding games that aren't from Steam, for Settings on this PC: Windows' own pickers, and a look through a folder the
 * owner chose. Nothing is started or added here; the owner ticks what to add and saves.
 */
export interface Found { name: string; path: string }

/** Programs that come with games but aren't the game. */
const HELPER = /crash|report|setup|install|redist|unins|handler|vc_?redist|dxsetup|dotnet|directx|prereq|anticheat|battleye|easyanti|launcherhelper|updater?\.exe|bugreport|cefprocess|webhelper|ffmpeg|touchup|cleanup|support/i;
/** Folders that are never a game of their own (Steam's own, Windows', and games Steam already lists). */
const SKIP = /^(steamapps|appcache|bin|clientui|config|controller_base|depotcache|dumps|friends|graphics|htmlcache|logs|movies|music|package|public|remote|resource|servers|skins|steam|steamui|tenfoot|userdata|windows|\$.*|system volume information|common files|_commonredist|redist)$/i;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The most likely game program in a folder: named like the folder, or else the biggest. */
function bestProgram(dir: string, budget: { left: number }): string | null {
  let best: { path: string; score: number } | null = null;
  const want = plain(basename(dir.replace(/\\/g, '/')));
  const scan = (d: string, depth: number) => {
    if (budget.left-- <= 0) return;
    let list;
    try { list = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const p = join(d, e.name);
      if (e.isDirectory()) { if (depth > 0 && !/redist|prereq|directx|support|anticheat|battleye/i.test(e.name)) scan(p, depth - 1); }
      else if (/\.exe$/i.test(e.name) && !HELPER.test(e.name)) {
        let size = 0;
        try { size = statSync(p).size; } catch { continue; }
        const n = plain(e.name.slice(0, -4));
        const alike = n.length >= 3 && want.length >= 3 && (want.includes(n) || n.includes(want));
        const score = size / 1e6 + (alike ? 400 : 0) + depth * 5;
        if ((alike || size > 3e6) && (!best || score > best.score)) best = { path: p, score };
      }
    }
  };
  scan(dir, 4);
  return (best as { path: string } | null)?.path ?? null;
}

/** Likely games in a folder: the folder itself when it is one game's, otherwise one per folder inside it. */
export function scanFolder(folder: unknown): Found[] {
  if (typeof folder !== 'string' || folder.length > 240 || !/^[A-Za-z]:\\/.test(folder) || /[\u0000-\u001f"<>|*?]/.test(folder)) throw new Error('choose a folder on this PC');
  let list;
  try { list = readdirSync(folder, { withFileTypes: true }); } catch { throw new Error('that folder could not be read'); }
  const budget = { left: 6000 };
  const own = list.filter((e) => e.isFile() && /\.exe$/i.test(e.name) && !HELPER.test(e.name));
  const steamHere = list.some((e) => /^steam\.exe$/i.test(e.name));
  if (own.length && !steamHere && !/^[A-Za-z]:\\?$/.test(folder)) {
    const p = bestProgram(folder, budget);
    return p ? [{ name: basename(folder.replace(/\\/g, '/')), path: p }] : [];
  }
  const out: Found[] = [];
  for (const e of list) {
    if (!e.isDirectory() || SKIP.test(e.name) || out.length >= 60) continue;
    const p = bestProgram(join(folder, e.name), budget);
    if (p) out.push({ name: e.name, path: p });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Windows' own "choose a folder" or "choose a program" window, on this PC's screen. Null when it was cancelled. */
export function pickPath(kind: 'folder' | 'program'): Promise<string | null> {
  const script = [
    'Add-Type -AssemblyName System.Windows.Forms',
    '$o = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; Opacity = 0; StartPosition = "CenterScreen" }',
    '$o.Show(); $o.Activate()',
    kind === 'folder'
      ? '$d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Choose a folder to look for games in"; $d.ShowNewFolderButton = $false'
      : '$d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = "Choose a game"; $d.Filter = "Programs (*.exe)|*.exe"',
    '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
    `if ($d.ShowDialog($o) -eq "OK") { [Console]::Out.Write($d.${kind === 'folder' ? 'SelectedPath' : 'FileName'}) }`,
    '$o.Close()',
  ].join('; ');
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') return reject(new Error('only on Windows'));
    execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, timeout: 5 * 60_000, encoding: 'utf8' }, (err, out) => (err ? reject(new Error('the window could not be shown')) : resolve(String(out).trim() || null)));
  });
}
