# Installs the Phone Deck Camera for every user of this PC. Needs administrator rights (the user approves one Windows prompt).
#   -Dll       the built PhoneDeckCamera.dll
#   -Sha256    its SHA-256, pinned when it was built; the copy is refused if the file differs
# Frame Server runs the camera as LOCAL SERVICE, which cannot read a user's folders or HKCU, so the DLL goes under Program Files
# (writable by administrators only) and the class is registered under HKLM. Never make that folder writable for ordinary users:
# whoever can replace the DLL runs code as LOCAL SERVICE.
# -LogFor <user> is for diagnosing a build made with -Log only: it makes a log folder LOCAL SERVICE can write and that user can read.
param([Parameter(Mandatory)][string]$Dll, [Parameter(Mandatory)][string]$Sha256, [string]$LogFor = '')
$ErrorActionPreference = 'Stop'
$clsid = '{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3}'
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this as administrator.' }
if ([Environment]::OSVersion.Version.Build -lt 22000) { throw 'The Phone Deck camera needs Windows 11.' }
$have = (Get-FileHash -LiteralPath $Dll -Algorithm SHA256).Hash
if ($have -ne $Sha256) { throw "The camera file is not the one that was built ($have)." }
$dir = Join-Path $env:ProgramFiles 'Phone Deck Camera'
New-Item -ItemType Directory -Force $dir | Out-Null
# a new file name for every build: Frame Server may still have the old one loaded
$target = Join-Path $dir ("PhoneDeckCamera-" + $Sha256.Substring(0, 12).ToLower() + '.dll')
Copy-Item -LiteralPath $Dll -Destination $target -Force
if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $Sha256) { throw 'The copy does not match.' }
$key = "HKLM:\Software\Classes\CLSID\$clsid"
New-Item -Path "$key\InprocServer32" -Force | Out-Null
Set-ItemProperty -Path $key -Name '(default)' -Value 'Phone Deck Camera'
Set-ItemProperty -Path "$key\InprocServer32" -Name '(default)' -Value $target
Set-ItemProperty -Path "$key\InprocServer32" -Name 'ThreadingModel' -Value 'Both'
# older builds' files are removed when nothing holds them
Get-ChildItem -LiteralPath $dir -Filter 'PhoneDeckCamera-*.dll' | Where-Object { $_.FullName -ne $target } | ForEach-Object { try { Remove-Item -LiteralPath $_.FullName -Force } catch {} }
if ($LogFor) {
  $log = Join-Path $env:ProgramData 'PhoneDeckCamera'
  New-Item -ItemType Directory -Force $log | Out-Null
  icacls $log /inheritance:r /grant 'NT AUTHORITY\SYSTEM:(OI)(CI)F' 'BUILTIN\Administrators:(OI)(CI)F' 'NT AUTHORITY\LOCAL SERVICE:(OI)(CI)M' "${LogFor}:(OI)(CI)RX" | Out-Null
}
"registered $target"
