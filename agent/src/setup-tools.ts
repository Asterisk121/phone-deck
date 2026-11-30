import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

/**
 * Two first-run helpers behind buttons on the Settings page, so nobody needs a terminal:
 *  - getting adb (Google's Android platform-tools), which cannot be bundled under Google's licence;
 *  - the Windows Firewall rule for the Wi-Fi port, which needs administrator rights.
 * Both run only when the signed-in owner presses the button on this PC, and both are audited by the caller.
 */

/** Runs a program with fixed arguments (never through a shell) and a timeout. */
export type LongExec = (file: string, args: string[], timeoutMs: number) => Promise<string>;
const execFileAsync = promisify(execFile);
export const longExec: LongExec = async (file, args, timeoutMs) => {
  const { stdout } = await execFileAsync(file, args, { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 });
  return stdout;
};

export const PLATFORM_TOOLS_URL = 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip';
export const PLATFORM_TOOLS_TERMS = 'https://developer.android.com/studio/releases/platform-tools';
const MAX_ZIP = 60 * 1024 * 1024;

/** Where a downloaded copy of platform-tools lives (inside the data folder, so it survives reinstalls). */
export const localAdb = (dataDir: string) => join(dataDir, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');

export interface AdbInstall { via: 'winget' | 'download'; path?: string }

/**
 * Gets platform-tools: winget's package when winget is on this PC (it then updates with everything else),
 * otherwise Google's own zip, unpacked into the data folder. The caller re-resolves adb afterwards.
 */
export async function installAdb(dataDir: string, deps: { exec?: LongExec; fetchFn?: typeof fetch; system32?: string } = {}): Promise<AdbInstall> {
  const exec = deps.exec ?? longExec;
  let winget = false;
  try { await exec('winget', ['--version'], 10_000); winget = true; } catch { /* no winget: download instead */ }
  if (winget) {
    try {
      await exec('winget', ['install', '--id', 'Google.PlatformTools', '--exact', '--silent', '--disable-interactivity',
        '--accept-package-agreements', '--accept-source-agreements'], 5 * 60_000);
      return { via: 'winget' };
    } catch (e) {
      // winget exits non-zero when the package is already there; anything else falls back to the download
      const out = String((e as { stdout?: string }).stdout ?? '');
      if (/already installed|No newer package/i.test(out)) return { via: 'winget' };
    }
  }
  const res = await (deps.fetchFn ?? fetch)(PLATFORM_TOOLS_URL, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`the download from Google failed (${res.status})`);
  const size = Number(res.headers.get('content-length') ?? 0);
  if (size > MAX_ZIP) throw new Error('the download is larger than expected');
  const zip = Buffer.from(await res.arrayBuffer());
  if (zip.length > MAX_ZIP || zip.length < 1024 || zip.readUInt32LE(0) !== 0x04034b50) throw new Error('the download is not the expected zip file');
  mkdirSync(dataDir, { recursive: true });
  const zipPath = join(dataDir, 'platform-tools.zip');
  writeFileSync(zipPath, zip);
  try {
    rmSync(join(dataDir, 'platform-tools'), { recursive: true, force: true });
    // Windows 10 and later ship bsdtar, which unpacks zip files
    const tar = deps.system32 ? join(deps.system32, 'tar.exe') : join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
    await exec(tar, ['-xf', zipPath, '-C', dataDir], 120_000);
  } finally { rmSync(zipPath, { force: true }); }
  const path = localAdb(dataDir);
  if (!existsSync(path)) throw new Error('adb was not in the download');
  return { via: 'download', path };
}

// ---- Windows Firewall rule for the Wi-Fi port ----------------------------------------------------------------

export const FIREWALL_RULE = 'Phone Deck Wi-Fi';
const OLD_RULES = ['PhoneBox Safe Wi-Fi'];
const ps = (system32?: string) => join(system32 ?? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'), 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const encode = (script: string) => Buffer.from(script, 'utf16le').toString('base64');
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

export type FirewallState = 'allowed' | 'missing' | 'unknown';

/** Is there an enabled inbound rule (ours, or one added by hand under the old name) for this port? Reading needs no admin rights. */
export async function firewallState(port: number, program: string, deps: { exec?: LongExec; system32?: string } = {}): Promise<FirewallState> {
  if (process.platform !== 'win32' && !deps.exec) return 'unknown';
  if (!Number.isInteger(port) || port < 1 || port > 65535 || /[\u0000-\u001f]/.test(program)) return 'unknown';
  const names = [FIREWALL_RULE, ...OLD_RULES].map(quote).join(',');
  // the rule must cover this port AND this Node: an installed copy runs its own node.exe, which a rule for another one does not let in
  const script = `$r = Get-NetFirewallRule -DisplayName ${names} -ErrorAction SilentlyContinue | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }
$ok = $r | Where-Object { ($_ | Get-NetFirewallPortFilter).LocalPort -eq '${port}' -and (($_ | Get-NetFirewallApplicationFilter).Program -in @('Any', ${quote(program)})) }
if ($ok) { 'allowed' } else { 'missing' }`;
  try {
    const out = (await (deps.exec ?? longExec)(ps(deps.system32), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)], 20_000)).trim();
    return out === 'allowed' ? 'allowed' : out === 'missing' ? 'missing' : 'unknown';
  } catch { return 'unknown'; }
}

/**
 * Adds the rule: inbound TCP on the Wi-Fi port, private networks only, for this Node program only.
 * Windows shows its own administrator prompt; nothing changes if the owner says no there.
 */
export async function allowFirewall(port: number, program: string, deps: { exec?: LongExec; system32?: string } = {}): Promise<void> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('bad port');
  if (!program || /[\u0000-\u001f]/.test(program)) throw new Error('bad program path');
  const inner = `Get-NetFirewallRule -DisplayName ${quote(FIREWALL_RULE)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName ${quote(FIREWALL_RULE)} -Description 'Lets phones added in Phone Deck reach this PC over home Wi-Fi.' -Direction Inbound -Protocol TCP -LocalPort ${port} -Profile Private -Action Allow -Program ${quote(program)} | Out-Null`;
  const outer = `try { $p = Start-Process -FilePath ${quote(ps(deps.system32))} -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encode(inner)}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { 'cancelled'; exit 2 }`;
  try {
    await (deps.exec ?? longExec)(ps(deps.system32), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(outer)], 3 * 60_000);
  } catch (e) {
    const out = String((e as { stdout?: string }).stdout ?? '');
    throw new Error(/cancelled/.test(out) ? 'Windows did not get permission (the prompt was declined)' : 'Windows could not add the rule');
  }
}

/**
 * Lets this Windows account read frame timing (for FPS on the game page) by adding it to Windows' built-in
 * "Performance Log Users" group. Windows shows its own administrator prompt; the change takes effect after the
 * owner signs out and back in.
 */
export async function allowFrameReading(account: string, deps: { exec?: LongExec; system32?: string } = {}): Promise<void> {
  if (!/^[^\u0000-\u001f"'`$;|&<>]{1,104}$/.test(account)) throw new Error('bad account name');
  const inner = `Add-LocalGroupMember -SID 'S-1-5-32-559' -Member ${quote(account)} -ErrorAction SilentlyContinue`;
  const outer = `try { $p = Start-Process -FilePath ${quote(ps(deps.system32))} -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encode(inner)}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode } catch { 'cancelled'; exit 2 }`;
  try {
    await (deps.exec ?? longExec)(ps(deps.system32), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(outer)], 3 * 60_000);
  } catch (e) {
    const out = String((e as { stdout?: string }).stdout ?? '');
    throw new Error(/cancelled/.test(out) ? 'Windows did not get permission (the prompt was declined)' : 'Windows could not change the group');
  }
}
