import { execFile } from 'node:child_process';
import { join } from 'node:path';

/**
 * VB-CABLE, which the phone microphone plays into. It is not part of Phone Deck: the owner asks for it in Settings, it is
 * downloaded from its maker then, and Windows asks before its installer runs.
 * opened: the installer is on screen. declined: the owner said no to Windows. download: it could not be fetched.
 * untrusted: what arrived is not signed by VB-Audio, so it was not run.
 */
export interface CableInstalled { result: 'opened' | 'declined' | 'download' | 'untrusted' | 'failed'; code: number }

export const CABLE_URL = 'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip';
/** VB-Audio's name on its code-signing certificate */
export const CABLE_SIGNER = 'O=BUREL VINCENT';

const CODES: Record<number, CableInstalled['result']> = { 0: 'opened', 3: 'download', 4: 'untrusted', 5: 'declined' };

/** Every value is fixed here: nothing from the request reaches the script. `open` is false only to try the checks. */
export const cableScript = (open = true) => String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Get-ChildItem $env:TEMP -Directory -Filter 'phonedeck-vbcable-*' | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $dir = Join-Path $env:TEMP ('phonedeck-vbcable-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory $dir | Out-Null
  $zip = Join-Path $dir 'vbcable.zip'
  Invoke-WebRequest -UseBasicParsing -Uri '${CABLE_URL}' -OutFile $zip
  Expand-Archive -LiteralPath $zip -DestinationPath $dir
} catch { exit 3 }
$setup = Join-Path $dir $(if ([Environment]::Is64BitOperatingSystem) { 'VBCABLE_Setup_x64.exe' } else { 'VBCABLE_Setup.exe' })
$signed = Get-AuthenticodeSignature -LiteralPath $setup
if ($signed.Status -ne 'Valid' -or -not $signed.SignerCertificate.Subject.Contains('${CABLE_SIGNER}')) { exit 4 }
${open ? `try { Start-Process -FilePath $setup -WorkingDirectory $dir -Verb RunAs } catch { exit 5 }` : ''}
exit 0
`;

type Run = (script: string) => Promise<number>;

const powershell: Run = (script) => new Promise((done) => {
  const exe = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  execFile(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 5 * 60_000 }, (err) => done(!err ? 0 : typeof err.code === 'number' ? err.code : 1));
});

let running: Promise<CableInstalled> | null = null;

/** A second press while one is running waits for the same installer. */
export function installCable(run: Run = powershell): Promise<CableInstalled> {
  return (running ??= run(cableScript()).then((code): CableInstalled => {
    const result = CODES[code] ?? 'failed';
    return { result, code: result === 'failed' ? code : 0 };
  }).finally(() => { running = null; }));
}
