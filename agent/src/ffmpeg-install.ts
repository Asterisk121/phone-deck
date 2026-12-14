import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { findFfmpeg } from './cameras.ts';

/** installed: it is there now. no-winget: this Windows lacks the installer. failed: winget ran and there is still none. */
export interface FfmpegInstalled { result: 'installed' | 'no-winget' | 'waiting' | 'failed'; code: number }

/** Every value is fixed here: nothing from the request reaches the command line. Per user, so Windows asks nothing. */
export const WINGET_ARGS = ['install', '--id', 'Gyan.FFmpeg', '--exact', '--source', 'winget', '--silent', '--disable-interactivity', '--accept-package-agreements', '--accept-source-agreements'];

type Launch = (file: string, args: string[]) => Promise<number | 'missing' | 'timeout'>;

const launch: Launch = (file, args) => new Promise((done) => {
  execFile(file, args, { windowsHide: true, timeout: 15 * 60_000, maxBuffer: 10_000_000 }, (err) =>
    done(!err ? 0 : err.killed ? 'timeout' : err.code === 'ENOENT' ? 'missing' : typeof err.code === 'number' ? err.code : 1));
});

let running: Promise<FfmpegInstalled> | null = null;

/** Asks winget for ffmpeg. A second press while one is running waits for the same install. */
export function installFfmpeg(run: Launch = launch, found = () => findFfmpeg() !== null, env = process.env): Promise<FfmpegInstalled> {
  return (running ??= (async (): Promise<FfmpegInstalled> => {
    const winget = env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'winget.exe') : 'winget';
    const code = await run(winget, WINGET_ARGS);
    if (code === 'missing') return { result: 'no-winget', code: 0 };
    // winget also exits with an error when it is already there, so what counts is whether it can be found
    if (found()) return { result: 'installed', code: 0 };
    return code === 'timeout' ? { result: 'waiting', code: 0 } : { result: 'failed', code };
  })().finally(() => { running = null; }));
}
