import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Opens the Settings page in your browser, already signed in, without you ever pasting the admin key.
 * It asks the running agent for a ONE-TIME CODE (valid 60 seconds) and puts it in the URL fragment,
 * which browsers never send to a server. Run it from this PC only: scripts\settings.cmd
 */
const dataDir = process.env.PHONEBOX_DATA ?? join(homedir(), '.phonebox-safe');
const port = Number(process.env.PHONEBOX_PORT ?? 8765);

let admin: string;
try {
  admin = readFileSync(join(dataDir, 'admin.key'), 'utf8').trim();
} catch {
  console.error(`Could not read the admin key at ${join(dataDir, 'admin.key')}. Has the agent been started at least once?`);
  process.exit(1);
}

let code: string;
try {
  const res = await fetch(`http://127.0.0.1:${port}/api/settings/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (res.status === 404) throw new Error('this agent version has no settings page; update it and restart');
  if (!res.ok) throw new Error(`the agent answered ${res.status}`);
  code = ((await res.json()) as { code: string }).code;
} catch (e) {
  console.error(`Could not reach the agent on 127.0.0.1:${port}: ${(e as Error).message}`);
  console.error('Start it first (scripts\\autostart.cmd start), then run this again.');
  process.exit(1);
}

const url = `http://127.0.0.1:${port}/settings.html#code=${code}`;
const [cmd, args]: [string, string[]] =
  process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
  : process.platform === 'darwin' ? ['open', [url]]
  : ['xdg-open', [url]];
execFile(cmd, args, (err) => {
  if (err) {
    console.error('Could not open a browser. Open http://127.0.0.1:' + port + '/settings.html yourself and run this command again.');
    process.exit(1);
  }
});
console.log('Opening the settings page in your browser (the one-time sign-in code works for 60 seconds).');
