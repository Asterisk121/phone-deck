# Diagnosis only (run as administrator): tries to start the camera in two ways and lists what Frame Server loaded. Output: diag.txt next to this file.
$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$o = Join-Path $here 'diag.txt'
$exe = Join-Path $here 'out\PhoneDeckCameraHolder.exe'
function Try-Start($label, $argList) {
  "== $label" | Out-File $o -Append
  $psi = New-Object Diagnostics.ProcessStartInfo $exe
  $psi.Arguments = $argList; $psi.RedirectStandardInput = $true; $psi.RedirectStandardOutput = $true; $psi.RedirectStandardError = $true; $psi.UseShellExecute = $false; $psi.CreateNoWindow = $true
  $p = [Diagnostics.Process]::Start($psi); Start-Sleep -Seconds 4
  if ($p.HasExited) { "exit $($p.ExitCode): $($p.StandardError.ReadToEnd())" | Out-File $o -Append }
  else {
    "running: $($p.StandardOutput.ReadLine())" | Out-File $o -Append
    Get-PnpDevice -Class Camera -ErrorAction SilentlyContinue | Select-Object Status, FriendlyName | Format-Table -AutoSize | Out-String | Out-File $o -Append
    Start-Sleep -Seconds 6
    $p.StandardInput.WriteLine('')
  }
  foreach ($n in 'FrameServerMonitor', 'FrameServer') {
    Get-Process -Name $n -ErrorAction SilentlyContinue | ForEach-Object { "$n pid $($_.Id): " + (($_.Modules | Where-Object { $_.ModuleName -match 'PhoneDeck' } | ForEach-Object { $_.FileName }) -join ', ') } | Out-File $o -Append
  }
}
Remove-Item $o -ErrorAction SilentlyContinue
Try-Start 'session, this user (as administrator)' ''
Try-Start 'system, all users' '{6A1F3C52-8D47-4B9E-9C0A-5D2E7B41F9A3} system'
"== log" | Out-File $o -Append
Get-Content 'C:\ProgramData\PhoneDeckCamera\log.txt' -ErrorAction SilentlyContinue | Out-File $o -Append
