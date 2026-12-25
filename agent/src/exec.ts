import { execFile } from 'node:child_process';
import { basename } from 'node:path';
import { promisify } from 'node:util';

/** Runs a program with fixed arguments (never through a shell) and returns stdout. */
export type Exec = (file: string, args: string[]) => Promise<string>;

const execFileAsync = promisify(execFile);

/** Says in the first line why a program failed; Node's own text ("Command failed: ...") leaves out that it ran out of time. */
export function explain(file: string, timeoutMs: number, e: unknown): unknown {
  if (!(e instanceof Error)) return e;
  const x = e as Error & { killed?: boolean; code?: unknown; stderr?: string };
  const name = basename(file.replace(/\\/g, '/'));
  const said = (x.stderr ?? '').trim().split(/\r?\n/)[0];
  const why = x.code === 'ENOENT' ? 'is not on this PC'
    : x.killed ? `took longer than ${timeoutMs / 1000} s and was stopped`
    : typeof x.code === 'number' ? `failed with code ${x.code}${said ? `: ${said}` : ''}` : null;
  if (why) x.message = `${name} ${why}\n${x.message}`;
  return x;
}

async function run(file: string, args: string[], timeout: number): Promise<string> {
  try {
    const { stdout } = await execFileAsync(file, args, { windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024 });
    return stdout;
  } catch (e) { throw explain(file, timeout, e); }
}

export const realExec: Exec = (file, args) => run(file, args, 10_000);

/** The same, for adb install: pushing and installing an app can take a minute on an old phone. */
export const slowExec: Exec = (file, args) => run(file, args, 180_000);
