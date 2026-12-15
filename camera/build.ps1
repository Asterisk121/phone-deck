# Builds the Phone Deck Camera: the media source DLL and the holder program, into camera\out. x64, static runtime
# (no Visual C++ redistributable needed on another PC). Needs the Visual Studio Build Tools and the Windows 11 SDK.
param([switch]$Log)
$ErrorActionPreference = 'Stop'
$def = if ($Log) { '/DPD_LOG' } else { '' }
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
if (-not (Test-Path $vcvars)) { throw 'Visual Studio Build Tools 2022 (C++) was not found.' }
$out = Join-Path $here 'out'
New-Item -ItemType Directory -Force $out | Out-Null
$cmd = "call `"$vcvars`" >nul && cd /d `"$here`" && " +
  "cl /nologo /O2 /MT /W4 /EHsc $def /LD source.cpp /Fe:out\PhoneDeckCamera.dll /Fo:out\ /link /DEF:source.def && " +
  "cl /nologo /O2 /MT /W4 /EHsc holder.cpp /Fe:out\PhoneDeckCameraHolder.exe /Fo:out\"
cmd /c $cmd
if ($LASTEXITCODE -ne 0) { throw 'The camera did not build.' }
Get-FileHash (Join-Path $out 'PhoneDeckCamera.dll') -Algorithm SHA256 | ForEach-Object { "dll sha256 $($_.Hash)" }
