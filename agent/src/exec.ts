import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

/** Runs a program with fixed arguments (never through a shell) and returns stdout. */
export type Exec = (file: string, args: string[]) => Promise<string>;

const execFileAsync = promisify(execFile);

export const realExec: Exec = async (file, args) => {
  const { stdout } = await execFileAsync(file, args, { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024 });
  return stdout;
};

/** The same, for adb install: pushing and installing an app can take a minute on an old phone. */
export const slowExec: Exec = async (file, args) => {
  const { stdout } = await execFileAsync(file, args, { windowsHide: true, timeout: 180_000, maxBuffer: 8 * 1024 * 1024 });
  return stdout;
};
