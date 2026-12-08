import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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

const askForCode = async (): Promise<string> => {
  const res = await fetch(`http://127.0.0.1:${port}/api/settings/session`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404) throw Object.assign(new Error('this agent version has no settings page; update it and restart'), { final: true });
  if (!res.ok) throw Object.assign(new Error(`the agent answered ${res.status}`), { final: true });
  return ((await res.json()) as { code: string }).code;
};

/** Phone Deck isn't running (after a restart with start-at-sign-in off, say): start it the way the tray does, hidden. */
function startAgent(): void {
  const root = join(import.meta.dirname, '..', '..');
  const tray = join(root, 'PhoneDeckTray.exe');
  const vbs = join(root, 'scripts', 'run-agent.vbs');
  if (process.platform !== 'win32') return;
  if (existsSync(tray)) spawn(tray, [], { cwd: root, detached: true, stdio: 'ignore' }).unref();
  else if (existsSync(vbs)) spawn('wscript.exe', [vbs], { cwd: root, detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

let code = '';
try {
  code = await askForCode();
} catch (e) {
  if ((e as { final?: boolean }).final) { console.error(`Could not open Settings: ${(e as Error).message}`); process.exit(1); }
  console.log('Phone Deck is not running on this PC; starting it…');
  startAgent();
  for (let i = 0; i < 30 && !code; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    code = await askForCode().catch(() => '');
  }
  if (!code) {
    console.error(`Phone Deck did not start. Its log is ${join(dataDir, 'agent.log')}.`);
    process.exit(1);
  }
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
