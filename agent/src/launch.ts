import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { Runner } from './shortcuts.ts';

/** Windows shortcut files: not programs, so Explorer opens them the way a double-click would. */
const OPENED_BY_EXPLORER = /\.(lnk|url|appref-ms)$/i;

type SpawnFn = typeof spawn;

/**
 * Starts a configured shortcut and returns as soon as it has started. The program keeps running on its own
 * (it is never waited for or stopped), and its window shows normally. There is still no shell: the file and
 * its fixed arguments go straight to the OS. A .lnk or .url file is handed to explorer.exe as one argument.
 */
export function shortcutLauncher(opts: { spawnFn?: SpawnFn; exists?: (p: string) => boolean; systemRoot?: string } = {}): Runner {
  const spawnFn = opts.spawnFn ?? spawn;
  const exists = opts.exists ?? existsSync;
  const root = opts.systemRoot ?? process.env.SystemRoot ?? 'C:\Windows';
  return (rawFile, args) => new Promise<void>((resolve, reject) => {
    const file = unquote(rawFile);
    if (isAbsolute(file) && !exists(file)) { reject(new Error(`not found: ${file}`)); return; }
    let cmd = file;
    let argv = args;
    if (OPENED_BY_EXPLORER.test(file)) {
      if (args.length) { reject(new Error('a .lnk or .url shortcut cannot take arguments; put them in the shortcut file instead')); return; }
      cmd = join(root, 'explorer.exe');
      argv = [file];
    }
    let child;
    try {
      child = spawnFn(cmd, argv, { detached: true, stdio: 'ignore', windowsHide: false, shell: false });
    } catch (e) { reject(e as Error); return; }
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(); });
  });
}

/** Paths pasted from Explorer's "Copy as path" arrive wrapped in quotes. */
export function unquote(file: string): string {
  const t = file.trim();
  return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1).trim() : t;
}
