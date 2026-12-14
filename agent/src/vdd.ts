import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The virtual display driver that gives Windows a monitor for the phone (third_party/vdd). Installing it needs
 * administrator rights, so Windows asks the person at the PC; only the Settings page can start it, never a phone.
 */
export const VDD_ZIP = 'VirtualDisplayDriver-x64.Driver.Only.zip';
export const VDD_SHA256 = '9238068c6288e05445381e7bfb111d71e1a554d44f5f9293d5156d181c83c066';
const HARDWARE_ID = 'Root\\MttVDD';

export interface DriverState { installed: boolean; canInstall: boolean }
export type InstallResult = 'installed' | 'cancelled' | 'damaged' | 'unsigned' | 'failed' | 'waiting';
/** code is the exit code, which for a failure names the step and Windows' error number */
export interface Installed { result: InstallResult; code: number }

export const zipPath = (appDir: string): string => join(appDir, 'third_party', 'vdd', VDD_ZIP);

const powershell = () => join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const encode = (script: string) => Buffer.from(script, 'utf16le').toString('base64');
const quote = (s: string) => `'${s.replaceAll("'", "''")}'`;

// The same steps as Microsoft's "devcon install": make the device, then give it the driver.
const DEVICE = String.raw`
Add-Type -TypeDefinition @'
using System; using System.ComponentModel; using System.Runtime.InteropServices; using System.Text;
public static class PdVdd {
  [StructLayout(LayoutKind.Sequential)] struct DevInfo { public int cbSize; public Guid ClassGuid; public uint DevInst; public IntPtr Reserved; }
  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr SetupDiCreateDeviceInfoList(ref Guid cls, IntPtr parent);
  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetupDiCreateDeviceInfo(IntPtr set, string name, ref Guid cls, string description, IntPtr parent, int flags, ref DevInfo info);
  [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool SetupDiSetDeviceRegistryProperty(IntPtr set, ref DevInfo info, int property, byte[] buffer, int size);
  [DllImport("setupapi.dll", SetLastError = true)] static extern bool SetupDiCallClassInstaller(int function, IntPtr set, ref DevInfo info);
  [DllImport("setupapi.dll", SetLastError = true)] static extern bool SetupDiDestroyDeviceInfoList(IntPtr set);
  [DllImport("newdev.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool UpdateDriverForPlugAndPlayDevices(IntPtr parent, string hardwareId, string inf, int flags, out bool reboot);
  public static void Install(string inf, string hardwareId) {
    Guid cls = new Guid("4d36e968-e325-11ce-bfc1-08002be10318");
    IntPtr set = SetupDiCreateDeviceInfoList(ref cls, IntPtr.Zero);
    if (set == new IntPtr(-1)) throw new Win32Exception();
    try {
      var info = new DevInfo(); info.cbSize = Marshal.SizeOf(typeof(DevInfo));
      if (!SetupDiCreateDeviceInfo(set, "Display", ref cls, null, IntPtr.Zero, 1, ref info)) throw new Win32Exception();
      byte[] id = Encoding.Unicode.GetBytes(hardwareId + "\0\0");
      if (!SetupDiSetDeviceRegistryProperty(set, ref info, 1, id, id.Length)) throw new Win32Exception();
      if (!SetupDiCallClassInstaller(0x19, set, ref info)) throw new Win32Exception();
      bool reboot;
      if (!UpdateDriverForPlugAndPlayDevices(IntPtr.Zero, hardwareId, inf, 1, out reboot)) {
        var error = new Win32Exception();
        SetupDiCallClassInstaller(0x05, set, ref info);
        throw error;
      }
    } finally { SetupDiDestroyDeviceInfoList(set); }
  }
}
'@
`;

/**
 * What runs as administrator. It trusts nothing a normal program could have changed: the zip is read once, checked
 * against the hash written here, and unpacked into a folder only administrators can write to.
 */
export function installScript(zip: string, sha256 = VDD_SHA256): string {
  return `$ErrorActionPreference = 'Stop'
$step = 1
try {
  $bytes = [IO.File]::ReadAllBytes(${quote(zip)})
  $hash = -join ([Security.Cryptography.SHA256]::Create().ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') })
  if ($hash -ne '${sha256}') { exit 3 }
  $dir = Join-Path $env:SystemRoot ('Temp\\phonedeck-vdd-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $dir | Out-Null
  [IO.File]::WriteAllBytes("$dir\\driver.zip", $bytes)
  $step = 2
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory("$dir\\driver.zip", "$dir\\files")
  $sig = Get-AuthenticodeSignature "$dir\\files\\MttVDD.cat"
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notlike 'CN=SignPath Foundation,*') { exit 4 }
  # the driver reads its resolutions from here; an existing file is the owner's and stays
  New-Item -ItemType Directory -Force 'C:\\VirtualDisplayDriver' | Out-Null
  if (-not (Test-Path 'C:\\VirtualDisplayDriver\\vdd_settings.xml')) { Copy-Item "$dir\\files\\vdd_settings.xml" 'C:\\VirtualDisplayDriver' }
  $step = 3
  ${DEVICE}
  $step = 4
  [PdVdd]::Install("$dir\\files\\MttVDD.inf", '${HARDWARE_ID}')
  Remove-Item -LiteralPath $dir -Recurse -Force
  exit 0
} catch {
  $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }
  $win = 0; if ($e -is [ComponentModel.Win32Exception]) { $win = $e.NativeErrorCode -band 0xFFFF }
  exit ($step * 100000 + $win)
}
`;
}

const TIMED_OUT = -1;
const run = (script: string, timeout: number): Promise<{ code: number; out: string }> => new Promise((done) => {
  execFile(powershell(), ['-NoProfile', '-NonInteractive', '-EncodedCommand', encode(script)], { windowsHide: true, timeout }, (err, out) => done({ code: err ? (err.killed ? TIMED_OUT : typeof err.code === 'number' ? err.code : 1) : 0, out: String(out) }));
});

export async function driverState(appDir: string): Promise<DriverState> {
  if (process.platform !== 'win32') return { installed: false, canInstall: false };
  const r = await run(`[bool](Get-CimInstance Win32_PnPEntity -Filter "PNPClass='Display'" | Where-Object { $_.HardwareID -contains '${HARDWARE_ID}' })`, 20_000);
  // when Windows cannot be asked, offer nothing: installing twice would add a second monitor
  if (r.code !== 0) return { installed: false, canInstall: false };
  const installed = /true/i.test(r.out);
  return { installed, canInstall: !installed && process.arch === 'x64' && existsSync(zipPath(appDir)) };
}

/** Asks Windows to run the install as administrator and waits for it. Exit codes are those of installScript. */
export async function installDriver(appDir: string, launch = run, script?: string): Promise<Installed> {
  const zip = zipPath(appDir);
  if (!existsSync(zip) || createHash('sha256').update(readFileSync(zip)).digest('hex') !== VDD_SHA256) return { result: 'damaged', code: 3 };
  // started this way, not with Start-Process, so a refused prompt (1223) can be told from any other failure
  const elevate = `try {
  $i = New-Object Diagnostics.ProcessStartInfo ${quote(powershell())}
  $i.Arguments = '-NoProfile -NonInteractive -EncodedCommand ${encode(script ?? installScript(zip))}'
  $i.Verb = 'runas'; $i.WindowStyle = 'Hidden'
  $p = [Diagnostics.Process]::Start($i); $p.WaitForExit(); exit $p.ExitCode
} catch { $e = $_.Exception; while ($e.InnerException) { $e = $e.InnerException }; if ($e.NativeErrorCode -eq 1223) { exit 2 }; exit 8 }`;
  const { code } = await launch(elevate, 5 * 60_000);
  const result: InstallResult = code === 0 ? 'installed' : code === 2 ? 'cancelled' : code === 3 ? 'damaged' : code === 4 ? 'unsigned' : code === TIMED_OUT ? 'waiting' : 'failed';
  return { result, code };
}
