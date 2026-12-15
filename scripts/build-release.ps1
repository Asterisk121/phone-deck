<#
.SYNOPSIS
  Builds the Windows release: release\PhoneDeck (the app folder) and release\PhoneDeck-Setup-<version>.exe.

.DESCRIPTION
  1. builds the phone panel and the Settings page (panel\dist)
  2. copies the agent's sources (no tests), the panel build and the scripts into release\PhoneDeck
  3. bundles this PC's node.exe (Node 24 or newer; MIT licence, included) so the target PC needs nothing installed
  4. compiles the tray app with the .NET Framework compiler that ships with Windows
  5. builds the per-user installer with Inno Setup 6 (skip with -NoInstaller)

  Usage:  powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1
#>
param([switch]$NoInstaller)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$version = (Get-Content (Join-Path $root 'agent\package.json') -Raw | ConvertFrom-Json).version
$release = Join-Path $root 'release'
$out = Join-Path $release 'PhoneDeck'

function Copy-Tree($from, $to) {
  robocopy $from $to /E /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "copy failed: $from" }
  $global:LASTEXITCODE = 0
}

Write-Host "Phone Deck $version"
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null

Write-Host '1. building the panel'
Push-Location (Join-Path $root 'panel')
try { & npm.cmd run build | Out-Null; if ($LASTEXITCODE) { throw 'the panel build failed' } } finally { Pop-Location }

Write-Host '2. copying the app'
Copy-Tree (Join-Path $root 'agent\src') (Join-Path $out 'agent\src')
Copy-Item (Join-Path $root 'agent\package.json') (Join-Path $out 'agent')
Copy-Tree (Join-Path $root 'panel\dist') (Join-Path $out 'panel\dist')
Copy-Tree (Join-Path $root 'scripts') (Join-Path $out 'scripts')
Remove-Item (Join-Path $out 'scripts\build-release.ps1'), (Join-Path $out 'scripts\android-release.ps1'), (Join-Path $out 'scripts\update-this-pc.ps1') -Force # only for making releases
Copy-Item (Join-Path $root 'README.md') $out
# the virtual display driver Settings can install
Copy-Tree (Join-Path $root 'third_party') (Join-Path $out 'third_party')

Write-Host '2b. adding the phone app'
# the signed APK made by scripts\android-release.ps1 for the version in android\app\build.gradle.kts; a plugged-in phone
# with an older Phone Deck app is updated from it. Without it the release simply carries no phone app.
$gradle = Get-Content (Join-Path $root 'android\app\build.gradle.kts') -Raw
$appName = ([regex]'versionName = "([^"]+)"').Match($gradle).Groups[1].Value
$appCode = [int](([regex]'versionCode = (\d+)').Match($gradle).Groups[1].Value)
$apk = Join-Path $release "PhoneDeck-$appName.apk"
if ((Test-Path $apk) -and (Test-Path "$apk.sha256")) {
  $want = ((Get-Content "$apk.sha256" -Raw).Trim() -split '\s+')[0]
  if ((Get-FileHash $apk -Algorithm SHA256).Hash.ToLower() -ne $want) { throw "$apk does not match its .sha256 file" }
  New-Item -ItemType Directory -Force (Join-Path $out 'app') | Out-Null
  Copy-Item $apk (Join-Path $out 'app\PhoneDeck.apk')
  (@{ code = $appCode; name = $appName } | ConvertTo-Json -Compress) | Set-Content -Encoding ascii (Join-Path $out 'app\version.json')
  Write-Host "   Phone Deck $appName (versionCode $appCode)"
} else { Write-Host "   no signed APK for $appName in release\; plugged-in phones will not be updated" }

Write-Host '3. bundling Node'
$node = (Get-Command node -ErrorAction Stop).Source
$major = [int]((& $node --version).TrimStart('v').Split('.')[0])
if ($major -lt 24) { throw "Node 24 or newer is needed to build the release (found $(& $node --version))" }
New-Item -ItemType Directory -Force (Join-Path $out 'node') | Out-Null
Copy-Item $node (Join-Path $out 'node\node.exe')
$nodeLicense = Join-Path (Split-Path $node -Parent) 'LICENSE'
if (Test-Path $nodeLicense) { Copy-Item $nodeLicense (Join-Path $out 'node\LICENSE') }

Write-Host '4. compiling the tray app'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc -nologo -target:winexe -optimize "-out:$(Join-Path $out 'PhoneDeckTray.exe')" -r:System.Windows.Forms.dll -r:System.Drawing.dll (Join-Path $root 'tray\PhoneDeckTray.cs')
if ($LASTEXITCODE) { throw 'the tray app did not compile' }

Write-Host '4b. building the phone camera'
# the Windows 11 virtual camera (camera\): needs the Visual Studio Build Tools; without them the release simply carries no camera
$cameraBuild = Join-Path $root 'camera\build.ps1'
try {
  & powershell -NoProfile -ExecutionPolicy Bypass -File $cameraBuild | Out-Null
  if ($LASTEXITCODE) { throw 'the camera did not build' }
  $cam = Join-Path $out 'camera'
  New-Item -ItemType Directory -Force $cam | Out-Null
  Copy-Item (Join-Path $root 'camera\out\PhoneDeckCamera.dll'), (Join-Path $root 'camera\out\PhoneDeckCameraHolder.exe') $cam
  $hash = (Get-FileHash (Join-Path $cam 'PhoneDeckCamera.dll') -Algorithm SHA256).Hash
  (@{ sha256 = $hash } | ConvertTo-Json -Compress) | Set-Content -Encoding ascii (Join-Path $cam 'camera.json')
  Write-Host "   Phone Deck Camera $($hash.Substring(0, 12))"
} catch { Write-Host "   no phone camera in this release: $($_.Exception.Message)" }

if ($NoInstaller) { Write-Host "Done: $out"; return }

Write-Host '5. building the installer'
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 was not found (winget install JRSoftware.InnoSetup)' }
& $iscc /Q "/DAppVersion=$version" "/DSourceDir=$out" "/O$release" (Join-Path $root 'installer\phonebox.iss')
if ($LASTEXITCODE) { throw 'the installer build failed' }
Write-Host "Done: $(Join-Path $release "PhoneDeck-Setup-$version.exe")"
