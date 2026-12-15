# Diagnosis only (run as administrator): installs the build and then runs diag.ps1.
param([Parameter(Mandatory)][string]$Sha256, [Parameter(Mandatory)][string]$LogFor)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
& "$here\register.ps1" -Dll "$here\out\PhoneDeckCamera.dll" -Sha256 $Sha256 -LogFor $LogFor
Remove-Item 'C:\ProgramData\PhoneDeckCamera\log.txt' -ErrorAction SilentlyContinue
& "$here\diag.ps1"
