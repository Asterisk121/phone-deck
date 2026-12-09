<#
.SYNOPSIS
  Builds the signed release APK of the Phone Deck Android app: release\PhoneDeck-<version>.apk and its .sha256.

.DESCRIPTION
  Run it yourself, in a PowerShell window: it asks for the signing key's password, and only you should know it.
  The first time, it creates your signing key (you choose the password; keytool asks for your name, which goes in
  the certificate). Keep the key file and its password safe and backed up: every later update must be signed with the
  same key, or phones cannot update the app.

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\android-release.ps1 [-Keystore <path>]
#>
param(
  [string]$Keystore = (Join-Path $HOME '.phonedeck-signing\phonedeck-release.jks'),
  [string]$Alias = 'phonedeck',
  [string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { (Join-Path $env:USERPROFILE 'tools\android-sdk') })
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$android = Join-Path $root 'android'
if (-not $env:JAVA_HOME) { throw 'JAVA_HOME is not set (JDK 17 or newer)' }
$keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe'
$bt = Get-ChildItem (Join-Path $Sdk 'build-tools') -Directory | Sort-Object { [version]($_.Name -replace '-.*$', '') } | Select-Object -Last 1
if (-not $bt) { throw "no build-tools in $Sdk" }
$apksigner = Join-Path $bt.FullName 'apksigner.bat'
$zipalign = Join-Path $bt.FullName 'zipalign.exe'
$version = ((Get-Content (Join-Path $android 'app\build.gradle.kts') -Raw) | Select-String 'versionName = "([^"]+)"').Matches[0].Groups[1].Value

# 1. the signing key, made once and kept outside the repository
if (-not (Test-Path $Keystore)) {
  Write-Host "No signing key yet. Creating one at $Keystore"
  Write-Host 'Choose a strong password and keep it somewhere safe: losing the key or the password means phones cannot update.'
  New-Item -ItemType Directory -Force (Split-Path $Keystore -Parent) | Out-Null
  & $keytool -genkeypair -keystore $Keystore -alias $Alias -keyalg RSA -keysize 4096 -validity 10000 -storetype PKCS12
  if ($LASTEXITCODE) { throw 'the key was not created' }
}

# 2. the release build (unsigned), shrunk by R8
Push-Location $android
try { & .\gradlew.bat assembleRelease --console=plain -q; if ($LASTEXITCODE) { throw 'the release build failed' } } finally { Pop-Location }
$unsigned = Join-Path $android 'app\build\outputs\apk\release\app-release-unsigned.apk'

# 3. align, sign (apksigner asks for the password), verify
$out = Join-Path $root 'release'
New-Item -ItemType Directory -Force $out | Out-Null
$aligned = Join-Path $out "PhoneDeck-$version-aligned.apk"
$apk = Join-Path $out "PhoneDeck-$version.apk"
& $zipalign -f -p 4 $unsigned $aligned
if ($LASTEXITCODE) { throw 'zipalign failed' }
& $apksigner sign --ks $Keystore --ks-key-alias $Alias --out $apk $aligned
if ($LASTEXITCODE) { throw 'signing failed (wrong password?)' }
Remove-Item $aligned -Force
& $apksigner verify --print-certs $apk | Select-String 'Signer #1 certificate (DN|SHA-256)'
if ($LASTEXITCODE) { throw 'the signed APK did not verify' }
$hash = (Get-FileHash $apk -Algorithm SHA256).Hash.ToLower()
"$hash  $(Split-Path $apk -Leaf)" | Set-Content -Encoding ascii "$apk.sha256"
Write-Host "Done: $apk"
Write-Host "SHA-256: $hash"
