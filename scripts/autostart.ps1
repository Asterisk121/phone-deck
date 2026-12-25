<#
.SYNOPSIS
  Start the phonebox-safe agent when you log in (per-user, no admin rights needed).

.DESCRIPTION
  install  Put a shortcut in your Startup folder. It runs run-agent.vbs, which starts
           run-agent.cmd hidden; that restarts the agent if it exits and logs to
           %USERPROFILE%\.phonebox-safe\agent.log
  remove   Delete the shortcut (and stop a running background agent).
  status   Show whether it is installed, running, and listening.
  start    Start the background agent now.
  stop     Stop the background agent started by this script. -Why says in the log who asked.

  Usage:  scripts\autostart.cmd install
#>
param(
  [Parameter(Position = 0)]
  [ValidateSet('install', 'remove', 'status', 'start', 'stop')]
  [string]$Action = 'status',
  # Only for testing: where to put the shortcut.
  [string]$StartupDir = [Environment]::GetFolderPath('Startup'),
  # Only for stop: what the log says stopped it.
  [string]$Why = 'a script or installer'
)

$ErrorActionPreference = 'Stop'
$scripts = $PSScriptRoot
$root = Split-Path $scripts -Parent
$vbs = Join-Path $scripts 'run-agent.vbs'
$cmdPath = Join-Path $scripts 'run-agent.cmd'
$lnk = Join-Path $StartupDir 'PhoneBox Safe Agent.lnk'
$port = '8765'
if ($env:PHONEBOX_PORT) { $port = $env:PHONEBOX_PORT }

function Assert-Node {
  # the installed app carries its own Node
  $bundled = Join-Path $root 'node\node.exe'
  if (Test-Path $bundled) { return (& $bundled --version).Trim() }
  $n = Get-Command node -ErrorAction SilentlyContinue
  if (-not $n) { throw 'Node.js was not found on PATH. Install Node 24 or newer first.' }
  $v = (& node --version).Trim()
  $major = [int]($v.TrimStart('v').Split('.')[0])
  if ($major -lt 24) { throw "Node $v is too old; Node 24 or newer is required." }
  return $v
}

# The cmd.exe loops started from THIS folder's run-agent.cmd, and their node children.
# Matching on our own script path means unrelated node processes are never touched.
function Get-RunnerProcesses {
  $all = Get-CimInstance Win32_Process
  $loops = @($all | Where-Object {
      $_.Name -eq 'cmd.exe' -and $_.CommandLine -and $_.CommandLine.Contains($cmdPath)
    })
  $kids = @()
  foreach ($l in $loops) {
    $kids += @($all | Where-Object { $_.ParentProcessId -eq $l.ProcessId })
  }
  return @{ Loops = $loops; Children = $kids }
}

function Stop-Runner {
  $p = Get-RunnerProcesses
  # stop the loop first so it cannot restart the agent, then the agent itself
  foreach ($l in $p.Loops) { Stop-Process -Id $l.ProcessId -Force -ErrorAction SilentlyContinue }
  foreach ($c in $p.Children) { Stop-Process -Id $c.ProcessId -Force -ErrorAction SilentlyContinue }
  if ($p.Loops.Count -gt 0) { Remove-PhoneTunnels }
  return ($p.Loops.Count -gt 0)
}

# A stop on purpose leaves a line in the log, so it can be told apart from a crash or a power cut.
function Write-Stopped {
  $log = Join-Path $env:USERPROFILE '.phonebox-safe\agent.log'
  if ($env:PHONEBOX_LOG) { $log = $env:PHONEBOX_LOG }
  if (-not (Test-Path $log)) { return }
  try { [IO.File]::AppendAllText($log, "[$([DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss', [Globalization.CultureInfo]::InvariantCulture))] stopped on purpose by $Why`r`n") } catch { }
}

# With the agent gone, a plugged-in phone keeps knocking on its USB tunnel. On Windows every refused connection to a
# closed local port takes about two seconds, which backs up the adb server until no adb command answers. So the
# tunnel to this port is closed as soon as the agent stops; the agent opens it again when it starts.
function Remove-PhoneTunnels {
  $adb = @((Join-Path $env:USERPROFILE '.phonebox-safe\platform-tools\adb.exe'), (Get-Command adb -ErrorAction SilentlyContinue).Source) |
    Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
  if (-not $adb) { return }
  $list = Invoke-Adb $adb @('devices')
  foreach ($line in ($list -split "`r?`n")) {
    if ($line -match '^(\S+)\s+device$') { Invoke-Adb $adb @('-s', $Matches[1], 'reverse', '--remove', "tcp:$port") | Out-Null }
  }
}

# runs adb, but gives up after a few seconds rather than hang the stop
function Invoke-Adb($adb, [string[]]$adbArgs) {
  $out = Join-Path $env:TEMP "phonedeck-adb-$PID.txt"
  try {
    $proc = Start-Process -FilePath $adb -ArgumentList $adbArgs -NoNewWindow -PassThru -RedirectStandardOutput $out
    if (-not $proc.WaitForExit(5000)) { Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue; return '' }
    return (Get-Content $out -Raw -ErrorAction SilentlyContinue)
  } catch { return '' } finally { Remove-Item $out -Force -ErrorAction SilentlyContinue }
}

function Start-Runner {
  if ((Get-RunnerProcesses).Loops.Count -gt 0) { Write-Host 'Already running in the background.'; return }
  $listening = Get-NetTCPConnection -LocalPort ([int]$port) -State Listen -ErrorAction SilentlyContinue
  if ($listening) {
    Write-Warning "Something is already listening on port $port (maybe an agent you started by hand). Stop it first, or the background agent will keep failing to start."
  }
  Start-Process -FilePath (Join-Path $env:WINDIR 'System32\wscript.exe') -ArgumentList ('"' + $vbs + '"') | Out-Null
  Write-Host 'Started in the background.'
}

switch ($Action) {
  'install' {
    $v = Assert-Node
    if (-not (Test-Path (Join-Path $root 'agent\src\main.ts'))) { throw "agent\src\main.ts not found under $root" }
    if (-not (Test-Path (Join-Path $root 'panel\dist\index.html'))) {
      Write-Warning 'panel\dist is missing: the agent will start but will not serve the panel. Run "npm.cmd run build" in panel\ first.'
    }
    if (-not (Test-Path $StartupDir)) { New-Item -ItemType Directory -Path $StartupDir -Force | Out-Null }
    $ws = New-Object -ComObject WScript.Shell
    $s = $ws.CreateShortcut($lnk)
    $s.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $s.Arguments = '"' + $vbs + '"'
    $s.WorkingDirectory = $root
    $s.WindowStyle = 7
    $s.Description = 'Starts the phonebox-safe agent (hidden) at login'
    $s.Save()
    Write-Host "Installed (Node $v). It will start the next time you log in:"
    Write-Host "  $lnk"
    Write-Host 'Run "scripts\autostart.cmd start" to start it now.'
  }
  'remove' {
    if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host 'Removed the Startup shortcut.' }
    else { Write-Host 'No Startup shortcut was installed.' }
    if (Stop-Runner) { Write-Host 'Stopped the running background agent.' }
  }
  'start' { Assert-Node | Out-Null; Start-Runner }
  'stop' {
    if (Stop-Runner) { Write-Stopped; Write-Host 'Stopped the background agent.' }
    else { Write-Host 'No background agent was running (an agent started by hand is not affected).' }
  }
  'status' {
    $installed = Test-Path $lnk
    $running = (Get-RunnerProcesses).Loops.Count -gt 0
    $listen = [bool](Get-NetTCPConnection -LocalPort ([int]$port) -State Listen -ErrorAction SilentlyContinue)
    Write-Host ('Starts at login : ' + $installed)
    Write-Host ('Background agent: ' + $running)
    Write-Host ("Listening on $port : " + $listen)
    Write-Host ('Log             : ' + (Join-Path $env:USERPROFILE '.phonebox-safe\agent.log'))
  }
}
