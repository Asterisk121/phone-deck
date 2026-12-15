import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { release } from 'node:os';
import { basename, join } from 'node:path';

/**
 * The "Phone Deck Camera": a Windows 11 virtual camera that shows what the phone's camera sees. Its two parts (a media
 * source DLL and a small program that registers the camera while Phone Deck runs) are built from camera/ and shipped
 * in the app folder under camera/. Installing it needs administrator rights once, because Windows' camera service runs
 * as LOCAL SERVICE and reads only machine-wide places: the DLL is copied to Program Files and registered under HKLM.
 */
export const CAMERA_CLSID = '{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3}';
export const CAMERA_NAME = 'Phone Deck Camera';
/** the first Windows 11 build; virtual cameras do not exist before it */
export const MIN_BUILD = 22000;

const powershell = (): string => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const encode = (script: string): string => Buffer.from(script, 'utf16le').toString('base64');
const quote = (s: string): string => `'${s.replaceAll("'", "''")}'`;
const programDir = (): string => join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Phone Deck Camera');

export interface CameraPackage { dll: string; holder: string; sha256: string }

/** What the release shipped: camera/camera.json names the DLL's SHA-256, pinned when it was built. Null when this copy has no camera. */
export function cameraPackage(appDir: string): CameraPackage | null {
  try {
    const dir = join(appDir, 'camera');
    const info = JSON.parse(readFileSync(join(dir, 'camera.json'), 'utf8')) as { sha256?: unknown };
    const sha256 = typeof info.sha256 === 'string' && /^[0-9a-fA-F]{64}$/.test(info.sha256) ? info.sha256.toUpperCase() : null;
    const dll = join(dir, 'PhoneDeckCamera.dll');
    const holder = join(dir, 'PhoneDeckCameraHolder.exe');
    return sha256 && existsSync(dll) && existsSync(holder) ? { dll, holder, sha256 } : null;
  } catch { return null; }
}

export const windowsBuild = (version = release()): number => Number(version.split('.')[2] ?? 0) || 0;

/** The elevated install: checks the file is the one that was built, copies it under Program Files, registers the class. */
export const installScript = (dll: string, sha256: string): string => String.raw`
$ErrorActionPreference = 'Stop'
if ([Environment]::OSVersion.Version.Build -lt ${MIN_BUILD}) { exit 6 }
$dll = ${quote(dll)}
$want = '${sha256}'
if (-not (Test-Path -LiteralPath $dll) -or (Get-FileHash -LiteralPath $dll -Algorithm SHA256).Hash -ne $want) { exit 3 }
# Windows' camera services keep a camera file loaded after it is replaced; both start again by themselves when an app next opens a camera
Stop-Service -Name FrameServer -Force -ErrorAction SilentlyContinue
Stop-Service -Name FrameServerMonitor -Force -ErrorAction SilentlyContinue
$dir = Join-Path $env:ProgramFiles 'Phone Deck Camera'
New-Item -ItemType Directory -Force $dir | Out-Null
$target = Join-Path $dir ('PhoneDeckCamera-' + $want.Substring(0, 12).ToLower() + '.dll')
Copy-Item -LiteralPath $dll -Destination $target -Force
if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $want) { exit 3 }
$key = 'HKLM:\Software\Classes\CLSID\' + '${CAMERA_CLSID}'
New-Item -Path "$key\InprocServer32" -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value '${CAMERA_NAME}'
Set-ItemProperty -Path "$key\InprocServer32" -Name '(default)' -Value $target
Set-ItemProperty -Path "$key\InprocServer32" -Name 'ThreadingModel' -Value 'Both'
Get-ChildItem -LiteralPath $dir -Filter 'PhoneDeckCamera-*.dll' | Where-Object { $_.FullName -ne $target } | ForEach-Object { try { Remove-Item -LiteralPath $_.FullName -Force } catch {} }
exit 0
`;

/** The elevated removal. */
export const removeScript = (): string => String.raw`
$ErrorActionPreference = 'SilentlyContinue'
# Windows' camera services keep a camera file loaded after it is replaced; both start again by themselves when an app next opens a camera
Stop-Service -Name FrameServer -Force -ErrorAction SilentlyContinue
Stop-Service -Name FrameServerMonitor -Force -ErrorAction SilentlyContinue
Remove-Item -Path ('HKLM:\Software\Classes\CLSID\' + '${CAMERA_CLSID}') -Recurse -Force
$dir = Join-Path $env:ProgramFiles 'Phone Deck Camera'
if (Test-Path -LiteralPath $dir) {
  Get-ChildItem -LiteralPath $dir -Filter 'PhoneDeckCamera-*.dll' | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force }
  Remove-Item -LiteralPath $dir -Force
}
exit 0
`;

type Launch = (script: string, timeoutMs: number) => Promise<number>;
const TIMED_OUT = -1;

const launch: Launch = (script, timeout) => new Promise((done) => {
  execFile(powershell(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)], { windowsHide: true, timeout },
    (err) => done(!err ? 0 : err.killed ? TIMED_OUT : typeof err.code === 'number' ? err.code : 1));
});

/** Runs a script as administrator and waits. 1223 (the owner said no to Windows) becomes 2. */
const elevated = (script: string): string => `try {
  $i = New-Object Diagnostics.ProcessStartInfo ${quote(powershell())}
  $i.Arguments = '-NoProfile -NonInteractive -EncodedCommand ${encode(script)}'
  $i.Verb = 'runas'; $i.WindowStyle = 'Hidden'
  $p = [Diagnostics.Process]::Start($i); $p.WaitForExit(); exit $p.ExitCode
} catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; if ($e.NativeErrorCode -eq 1223) { exit 2 }; exit 8 }`;

export type CameraResult = 'ok' | 'declined' | 'damaged' | 'unsupported' | 'missing' | 'waiting' | 'failed';
const RESULTS: Record<number, CameraResult> = { 0: 'ok', 2: 'declined', 3: 'damaged', 6: 'unsupported', [TIMED_OUT]: 'waiting' };

let working: Promise<{ result: CameraResult; code: number }> | null = null;
const once = (job: () => Promise<{ result: CameraResult; code: number }>) => (working ??= job().finally(() => { working = null; }));

export function installCamera(appDir: string, run: Launch = launch, build = windowsBuild()): Promise<{ result: CameraResult; code: number }> {
  if (build < MIN_BUILD) return Promise.resolve({ result: 'unsupported', code: 0 });
  const pack = cameraPackage(appDir);
  if (!pack) return Promise.resolve({ result: 'missing', code: 0 });
  // the file is checked here as well, so a damaged copy never gets as far as the Windows prompt
  if (createHash('sha256').update(readFileSync(pack.dll)).digest('hex').toUpperCase() !== pack.sha256) return Promise.resolve({ result: 'damaged', code: 3 });
  return once(async () => {
    const code = await run(elevated(installScript(pack.dll, pack.sha256)), 5 * 60_000);
    return { result: RESULTS[code] ?? 'failed', code };
  });
}

export const removeCamera = (run: Launch = launch): Promise<{ result: CameraResult; code: number }> => once(async () => {
  const code = await run(elevated(removeScript()), 5 * 60_000);
  return { result: RESULTS[code] ?? 'failed', code };
});

export interface CameraState {
  /** Windows 11 or later */
  supported: boolean;
  /** this copy of Phone Deck carries the camera files */
  packaged: boolean;
  installed: boolean;
  /** installed, and it is the version this copy of Phone Deck carries */
  current: boolean;
  /** the camera is on the PC's list of cameras right now */
  running: boolean;
}

/** The DLL path Windows has registered for the camera, or null. */
export const registeredDll = (run: (file: string, args: string[]) => Promise<string> = reg): Promise<string | null> =>
  run('reg.exe', ['query', `HKLM\\Software\\Classes\\CLSID\\${CAMERA_CLSID}\\InprocServer32`, '/ve']).then((out) => {
    const m = /REG_SZ\s+(.+?)\s*$/m.exec(out);
    return m ? m[1]! : null;
  });

function reg(file: string, args: string[]): Promise<string> {
  return new Promise((done) => execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', file), args, { windowsHide: true, timeout: 10_000 }, (err, out) => done(err ? '' : String(out))));
}

export async function cameraState(appDir: string, holder: { running: boolean }, build = windowsBuild(), query = registeredDll): Promise<CameraState> {
  const pack = cameraPackage(appDir);
  const at = build >= MIN_BUILD ? await query() : null;
  const installed = !!at && existsSync(at);
  return { supported: build >= MIN_BUILD, packaged: !!pack, installed, current: installed && !!pack && basename(at!).toLowerCase() === `phonedeckcamera-${pack.sha256.slice(0, 12).toLowerCase()}.dll`, running: holder.running };
}

/**
 * Keeps the small program running that registers the camera, for as long as Phone Deck runs and the camera is on. When
 * Phone Deck ends, the program's input closes and it takes the camera off the list by itself.
 */
export class CameraHolder {
  private child: ChildProcess | null = null;
  private wantExe: string | null = null;
  private tries = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readyAt = 0;
  private readonly spawnFn: (exe: string) => ChildProcess;
  private readonly retryMs: number;

  constructor(spawnFn: (exe: string) => ChildProcess = (exe) => spawn(exe, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }), retryMs = 5000) {
    this.spawnFn = spawnFn;
    this.retryMs = retryMs;
  }

  get running(): boolean { return !!this.child && this.readyAt > 0; }

  start(exe: string): void {
    if (this.child && this.wantExe === exe) return;
    this.stop();
    this.wantExe = exe;
    this.tries = 0;
    this.launch();
  }

  stop(): void {
    this.wantExe = null;
    if (this.timer) clearTimeout(this.timer);
    const c = this.child;
    this.child = null;
    this.readyAt = 0;
    // closing its input is how it is told to take the camera away; killing it is the fallback
    if (c) { try { c.stdin?.end(); } catch { /* gone */ } const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 3000); t.unref(); }
  }

  private launch(): void {
    const exe = this.wantExe;
    if (!exe) return;
    let child: ChildProcess;
    try { child = this.spawnFn(exe); } catch { this.again(); return; }
    this.child = child;
    child.stdout?.on('data', (d: Buffer) => { if (this.child === child && String(d).includes('running')) { this.readyAt = Date.now(); } });
    child.stdin?.on('error', () => { /* it has gone; close follows */ });
    const ended = () => {
      if (this.child !== child) return;
      this.child = null;
      const ran = this.readyAt > 0 && Date.now() - this.readyAt > 60_000;
      this.readyAt = 0;
      if (ran) this.tries = 0;
      this.again();
    };
    child.on('close', ended);
    child.on('error', ended);
  }

  private again(): void {
    if (!this.wantExe || this.tries >= 5) return;
    this.tries++;
    this.timer = setTimeout(() => this.launch(), this.retryMs);
    this.timer.unref();
  }
}
