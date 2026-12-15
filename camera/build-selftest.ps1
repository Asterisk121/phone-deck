$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$vcvars = 'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat'
cmd /c "call `"$vcvars`" >nul && cd /d `"$here`" && cl /nologo /O2 /MT /W4 /EHsc selftest.cpp /Fe:out\selftest.exe /Fo:out\"
if ($LASTEXITCODE -ne 0) { throw 'selftest did not build' }
& "$here\out\selftest.exe"
