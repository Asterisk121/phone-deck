# Takes the Phone Deck Camera off this PC: the class registration and the files. Needs administrator rights.
$ErrorActionPreference = 'Stop'
$clsid = '{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3}'
$id = [Security.Principal.WindowsIdentity]::GetCurrent()
if (-not ([Security.Principal.WindowsPrincipal]$id).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this as administrator.' }
Remove-Item -Path "HKLM:\Software\Classes\CLSID\$clsid" -Recurse -Force -ErrorAction SilentlyContinue
$dir = Join-Path $env:ProgramFiles 'Phone Deck Camera'
if (Test-Path -LiteralPath $dir) {
  Get-ChildItem -LiteralPath $dir -Filter 'PhoneDeckCamera-*.dll' | ForEach-Object { try { Remove-Item -LiteralPath $_.FullName -Force } catch { "still in use: $($_.Name)" } }
  try { Remove-Item -LiteralPath $dir -Force -ErrorAction Stop } catch {}
}
$log = Join-Path $env:ProgramData 'PhoneDeckCamera'
if (Test-Path -LiteralPath $log) { Remove-Item -LiteralPath $log -Recurse -Force -ErrorAction SilentlyContinue }
'removed'
