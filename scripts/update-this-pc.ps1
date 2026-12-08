<#
.SYNOPSIS
  Puts the current code on this PC as an update: builds the release, installs it quietly over the installed Phone Deck,
  and starts it again. Plugged-in phones then get the newer phone app over USB by themselves (when the release
  carries one: see scripts\android-release.ps1).

.DESCRIPTION
  Your settings, phone keys and history are kept: they live in %USERPROFILE%\.phonebox-safe, outside the app folder.
  "Start Phone Deck when I sign in" stays on.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\update-this-pc.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content (Join-Path $root 'agent\package.json') -Raw | ConvertFrom-Json).version
$app = Join-Path $env:LOCALAPPDATA 'Programs\Phone Deck'

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'build-release.ps1')
if ($LASTEXITCODE) { throw 'the release build failed' }
$setup = Join-Path $root "release\PhoneDeck-Setup-$version.exe"

Write-Host 'stopping Phone Deck'
Get-Process PhoneDeckTray -ErrorAction SilentlyContinue | Stop-Process -Force
foreach ($s in @((Join-Path $app 'scripts\autostart.ps1'), (Join-Path $PSScriptRoot 'autostart.ps1'))) {
  if (Test-Path $s) { & powershell -NoProfile -ExecutionPolicy Bypass -File $s stop | Out-Null }
}

Write-Host "installing Phone Deck $version"
$log = Join-Path $env:TEMP 'PhoneDeck-update.log'
# WaitForExit, not -Wait: -Wait would also wait for the tray the installer starts at the end, which keeps running
$p = Start-Process $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/TASKS=startup', "/LOG=$log" -PassThru
$p.WaitForExit()
if ($p.ExitCode) { throw "the installer failed (exit $($p.ExitCode)); see $log" }

Write-Host 'starting Phone Deck'
# the installer starts the tray itself after a quiet update; start it here only if it didn't
Start-Sleep 3
if (-not (Get-Process PhoneDeckTray -ErrorAction SilentlyContinue)) { Start-Process (Join-Path $app 'PhoneDeckTray.exe') -WorkingDirectory $app }
$ok = $false
for ($i = 0; $i -lt 30 -and -not $ok; $i++) {
  Start-Sleep 1
  try { $ok = (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 'http://127.0.0.1:8765/').StatusCode -eq 200 } catch {}
}
if (-not $ok) { throw 'Phone Deck did not start; see %USERPROFILE%\.phonebox-safe\agent.log' }
Write-Host "Done: Phone Deck $version is running"
