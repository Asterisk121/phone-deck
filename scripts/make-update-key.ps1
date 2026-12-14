<#
.SYNOPSIS
  Makes the key that signs updates, once, and writes its public half to agent\src\release-key.ts.

.DESCRIPTION
  Run it yourself: it asks you to choose a password. This key is separate from the phone app's key and must never be
  put on GitHub or anywhere else online. Back up the .p12 file and its password: without them, installed copies need
  one more install by hand to accept a new key. Running it again keeps the existing key.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\make-update-key.ps1
#>
param(
  [string]$Keystore = (Join-Path $HOME '.phonedeck-signing\phonedeck-updates.p12'),
  [string]$Alias = 'phonedeck-updates'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not $env:JAVA_HOME) { throw 'JAVA_HOME is not set (JDK 17 or newer)' }
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
if (-not (Test-Path $Keystore)) {
  Write-Host 'Making the update key. Choose a new password (not the app key password) and keep it safe.'
  New-Item -ItemType Directory -Force (Split-Path $Keystore -Parent) | Out-Null
  & $keytool -genkeypair -keystore $Keystore -alias $Alias -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12 -dname 'CN=Phone Deck updates'
  if ($LASTEXITCODE) { throw 'the key was not created' }
}
Write-Host 'Reading its public half: type the update key password once more.'
$pem = Join-Path $env:TEMP "phonedeck-updates-$PID.pem"
try {
  & $keytool -exportcert -rfc -keystore $Keystore -alias $Alias -file $pem
  if ($LASTEXITCODE) { throw 'the public key could not be read (wrong password?)' }
  & node (Join-Path $PSScriptRoot 'write-release-key.mjs') $pem (Join-Path $root 'agent\src\release-key.ts')
  if ($LASTEXITCODE) { throw 'release-key.ts was not written' }
} finally { Remove-Item $pem -Force -ErrorAction SilentlyContinue }
Write-Host 'Done. Rebuild the installer so it carries this key.'
