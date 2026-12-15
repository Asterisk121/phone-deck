import { execFile } from 'node:child_process';
import { join } from 'node:path';

/**
 * A phone as a webcam is Windows' own feature (Windows 11, "Use as a connected camera"), so Phone Deck only opens the
 * Windows page where it is switched on. The address is fixed here; nothing from a request reaches the command.
 */
export const MOBILE_DEVICES = 'ms-settings:mobile-devices';

type Launch = (file: string, args: string[]) => Promise<boolean>;

const launch: Launch = (file, args) => new Promise((done) => {
  // explorer.exe exits with 1 even when it opened the page, so only a missing program counts as failing
  execFile(file, args, { windowsHide: true, timeout: 15_000 }, (err) => done(!err || typeof err.code === 'number'));
});

/** True when Windows was asked to open the page. */
export function openPhoneCameraSettings(run: Launch = launch, env = process.env): Promise<boolean> {
  return run(join(env.SystemRoot ?? 'C:\\Windows', 'explorer.exe'), [MOBILE_DEVICES]);
}
