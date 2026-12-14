<#
.SYNOPSIS
  Sets up the report relay: publishes the Worker to your free Cloudflare account, gives it your GitHub token, adds the
  notification to your private reports repository, and puts the relay's address in agent\package.json.

.DESCRIPTION
  Run it yourself. Before you do:
   1. Make a PRIVATE repository on GitHub named phone-deck-reports, with "Add a README" ticked.
   2. Make a fine-grained token (GitHub > Settings > Developer settings) for that one repository only, with
      "Issues: Read and write". Copy it. It expires on the date you choose; reports stop then until you make a new one.
   3. Make a free account at dash.cloudflare.com, and open "Workers & Pages" there once so it gives you an address.

  Usage:  powershell -ExecutionPolicy Bypass -File relay\setup.ps1
#>
param([string]$Repo = 'Asterisk121/phone-deck-reports')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Push-Location $PSScriptRoot
try {
  Write-Host '1. Sign in to Cloudflare: open the address below in the browser where you are signed in, and press Allow'
  # only what publishing a Worker needs, not everything wrangler would otherwise ask for
  & npx --yes wrangler@4 login --browser=false --scopes account:read user:read workers:write workers_scripts:write
  if ($LASTEXITCODE) { throw 'Cloudflare sign-in failed' }

  Write-Host '2. Publishing the relay'
  & npx --yes wrangler@4 deploy --var "REPO:$Repo"
  if ($LASTEXITCODE) { throw 'the relay was not published' }
  $url = (Read-Host 'Copy the https://....workers.dev address printed above and paste it here').Trim().TrimEnd('/')
  if ($url -notmatch '^https://[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$') { throw 'that is not a workers.dev address' }

  Write-Host '3. Paste the GitHub token when asked (it is stored by Cloudflare, not on this PC)'
  & npx --yes wrangler@4 secret put GITHUB_TOKEN
  if ($LASTEXITCODE) { throw 'the token was not stored' }

  Write-Host '4. Adding the notification to the reports repository'
  $tmp = Join-Path $env:TEMP "phonedeck-reports-$PID"
  & git clone --depth 1 "https://github.com/$Repo.git" $tmp
  if ($LASTEXITCODE) { throw "could not open $Repo" }
  New-Item -ItemType Directory -Force (Join-Path $tmp '.github\workflows') | Out-Null
  Copy-Item (Join-Path $PSScriptRoot 'notify.yml') (Join-Path $tmp '.github\workflows\notify.yml') -Force
  & git -C $tmp add -A
  & git -C $tmp diff --cached --quiet
  if ($LASTEXITCODE) {
    & git -C $tmp -c user.name='Phone Deck' -c user.email='noreply@users.noreply.github.com' commit -m 'Mention the owner on new reports'
    & git -C $tmp push
    if ($LASTEXITCODE) { throw 'the notification was not pushed' }
  }
  Remove-Item $tmp -Recurse -Force

  Write-Host '5. Writing the relay address into agent\package.json'
  & node (Join-Path $PSScriptRoot 'set-url.mjs') (Join-Path $root 'agent\package.json') "$url/report"
  if ($LASTEXITCODE) { throw 'the address was not written' }
  Write-Host '6. Sending a test report twice (the second should say it is already known)'
  $test = '{"kind":"idea","where":"pc","app":"setup","os":"","message":"Relay setup test","stack":""}'
  foreach ($i in 1, 2) { Write-Host (Invoke-WebRequest -UseBasicParsing -Method Post -Uri "$url/report" -ContentType 'application/json' -Body $test).Content }

  Write-Host "Done: reports go to $url and then to $Repo. Rebuild Phone Deck so it carries the address."
} finally { Pop-Location }
