<#
.SYNOPSIS
  Restart the phonebox-safe agent and open the panel on the phone plugged in by USB.

.DESCRIPTION
  The agent opens the panel itself when it starts and finds a phone. If it has not done so
  within a few seconds (for example that option is off in Settings), this script opens it.

  Usage:  scripts\restart.cmd
#>
param(
  # Close straight away, even after a problem (for scripts and tests).
  [switch]$NoPause
)

$ErrorActionPreference = 'Stop'
$scripts = $PSScriptRoot
$port = '8765'
if ($env:PHONEBOX_PORT) { $port = $env:PHONEBOX_PORT }
$log = Join-Path $env:USERPROFILE '.phonebox-safe\agent.log'
if ($env:PHONEBOX_LOG) { $log = $env:PHONEBOX_LOG }

function Finish([int]$Code) {
  if (-not $NoPause) {
    if ($Code -eq 0) { Start-Sleep -Seconds 3 } else { Read-Host 'Press Enter to close' | Out-Null }
  }
  exit $Code
}

# Text the log gained since $From. The log can roll over at start-up, in which case all of it is new.
function Get-NewLog([long]$From) {
  if (-not (Test-Path $log)) { return '' }
  $stream = [IO.File]::Open($log, 'Open', 'Read', 'ReadWrite,Delete')
  try {
    if ($stream.Length -lt $From) { $From = 0 }
    [void]$stream.Seek($From, 'Begin')
    return (New-Object IO.StreamReader($stream)).ReadToEnd()
  } finally { $stream.Dispose() }
}

function Test-Agent {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 2
    return $r.StatusCode -eq 200
  } catch { return $false }
}

try {
  $logStart = 0L
  if (Test-Path $log) { $logStart = (Get-Item $log).Length }

  Write-Host 'Restarting Phone Deck...'
  & (Join-Path $scripts 'autostart.ps1') stop
  & (Join-Path $scripts 'autostart.ps1') start

  $up = $false
  for ($i = 0; $i -lt 50 -and -not $up; $i++) {
    Start-Sleep -Milliseconds 500
    $up = Test-Agent
  }
  if (-not $up) {
    Write-Host "The agent did not come back on port $port. See $log"
    Finish 1
  }
  Write-Host 'Agent is running.'

  $adb = Get-Command adb -ErrorAction SilentlyContinue
  if (-not $adb) {
    Write-Host 'adb was not found, so the panel was not opened on the phone.'
    Finish 0
  }
  $phones = @(& $adb.Source devices | Select-Object -Skip 1 | ForEach-Object {
      if ($_ -match '^(\S+)\s+device\s*$') { $Matches[1] }
    })
  if ($phones.Count -eq 0) {
    Write-Host 'No phone found on USB. Plug it in and the panel opens by itself.'
    Finish 0
  }

  $opened = $false
  for ($i = 0; $i -lt 16 -and -not $opened; $i++) {
    $opened = (Get-NewLog $logStart) -match 'adb: opened the (panel|Phone Deck app)'
    if (-not $opened) { Start-Sleep -Milliseconds 500 }
  }
  if ($opened) {
    Write-Host 'Panel opened on the phone.'
    Finish 0
  }

  foreach ($phone in $phones) {
    # the Phone Deck app when it is installed (full screen by itself), otherwise Chrome
    if ((& $adb.Source -s $phone shell pm path app.phonedeck) -match '^package:') {
      & $adb.Source -s $phone shell am start -n app.phonedeck/.MainActivity | Out-Null
      continue
    }
    # the same application id as the agent, so Chrome reuses the panel's tab
    & $adb.Source -s $phone shell am start -a android.intent.action.VIEW --es com.android.browser.application_id phonebox -d "http://127.0.0.1:${port}/?fs=1" com.android.chrome | Out-Null
  }
  Write-Host 'Panel opened on the phone. Touch the screen once for full screen.'
  Finish 0
} catch {
  Write-Host "Could not restart Phone Deck: $($_.Exception.Message)"
  Finish 1
}
