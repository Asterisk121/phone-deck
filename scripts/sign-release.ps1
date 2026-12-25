<#
.SYNOPSIS
  Writes and signs release\SHA256SUMS.txt for the installer and phone app of this version.

.DESCRIPTION
  Run it yourself after scripts\android-release.ps1 and scripts\build-release.ps1: it asks for the update key's
  password (scripts\make-update-key.ps1 makes that key). Installed copies only update themselves to a release that carries this signature. Put the four files it
  lists on the GitHub release.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\sign-release.ps1 [-Keystore <path>]
#>
param(
  [string]$Keystore = (Join-Path $HOME '.phonedeck-signing\phonedeck-updates.p12'),
  [string]$Alias = 'phonedeck-updates'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
if (-not $env:JAVA_HOME) { throw 'JAVA_HOME is not set (JDK 17 or newer)' }
$version = (Get-Content (Join-Path $root 'agent\package.json') -Raw | ConvertFrom-Json).version
$out = Join-Path $root 'release'
$files = @("PhoneDeck-Setup-$version.exe", "PhoneDeck-$version.apk")
foreach ($f in $files) { if (-not (Test-Path (Join-Path $out $f))) { throw "release\$f is missing: build it first" } }
$sums = Join-Path $out 'SHA256SUMS.txt'
$lines = foreach ($f in $files) { '{0}  {1}' -f (Get-FileHash -LiteralPath (Join-Path $out $f) -Algorithm SHA256).Hash.ToLower(), $f }
$pending = Join-Path $out 'SHA256SUMS.pending.txt'
[IO.File]::WriteAllText($pending, ($lines -join "`n") + "`n", [Text.UTF8Encoding]::new($false))
Write-Host "Phone Deck $version - local update signing"
$lines | ForEach-Object { Write-Host $_ }
Write-Host 'Enter the update keystore password in this window. It will stay hidden.'
$sig = "$pending.sig"
& (Join-Path $env:JAVA_HOME 'bin\java.exe') (Join-Path $PSScriptRoot 'SignSums.java') $Keystore $Alias $pending
if ($LASTEXITCODE) { throw 'Signing failed. The previous signed checksums have been preserved.' }

# Check the exact files with the same public key as the updater before replacing the previous pair.
& node (Join-Path $PSScriptRoot 'verify-release.mjs') --pending
if ($LASTEXITCODE) { throw 'Signature or file check failed. The previous signed checksums have been preserved.' }
Move-Item -LiteralPath $sig -Destination "$sums.sig" -Force
Move-Item -LiteralPath $pending -Destination $sums -Force
Write-Host "Verified. Put these on the v$version release:"
foreach ($f in ($files + @('SHA256SUMS.txt', 'SHA256SUMS.txt.sig'))) { Write-Host "  release\$f" }
