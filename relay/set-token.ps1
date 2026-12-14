<#
.SYNOPSIS
  Checks your GitHub token against the reports repository, then gives it to the relay. The token is never shown or saved.

  Usage:  powershell -ExecutionPolicy Bypass -File relay\set-token.ps1
#>
param([string]$Repo = 'Asterisk121/phone-deck-reports')
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$secure = Read-Host 'Right-click to paste the token, then press Enter' -AsSecureString
$token = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)).Trim()
if ($token -notmatch '^github_pat_[A-Za-z0-9_]{60,}$') {
  Write-Host "That is not a whole fine-grained token: it should start with github_pat_ and be about 93 characters. What arrived is $($token.Length) characters."
  exit 1
}
try {
  Invoke-WebRequest -UseBasicParsing -Uri "https://api.github.com/repos/$Repo/issues" -Headers @{ authorization = "Bearer $token"; 'user-agent' = 'phone-deck-setup' } | Out-Null
} catch {
  $code = [int]$_.Exception.Response.StatusCode
  Write-Host "GitHub refused it ($code). 401: the token is wrong, deleted or expired. 404 or 403: it has no access to $Repo (pick that repository and Issues: Read and write)."
  exit 1
}
Write-Host 'GitHub accepts the token. Storing it in the relay...'
Push-Location $PSScriptRoot
try { $token | & npx --yes wrangler@4 secret put GITHUB_TOKEN; if ($LASTEXITCODE) { throw 'the token was not stored' } } finally { Pop-Location }
