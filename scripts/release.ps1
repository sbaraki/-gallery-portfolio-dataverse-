#requires -Version 7
<#
.SYNOPSIS
  One-command release: push the code app to DEV, then ship the dataverse-pmo solution to PROD as a managed upgrade.

.DESCRIPTION
  1. Guards: on `main`, clean tree, HEAD == origin/main (what runs anywhere is a commit on origin/main).
  2. DEV: `npm run push` in code-app/ (build + update the existing app). Skip with -SkipDevPush.
  3. Bump the DEV solution version (patch: 1.0.1.0 -> 1.0.2.0; or -Version), export the managed zip to alm/out/.
  4. PROD: `pac solution import --stage-and-upgrade` (components removed in DEV are removed in PROD too).
  5. Read back the PROD version, append the release to alm/ledgers/deployed.prod.json, commit and push the ledger.

  Use -DevOnly to stop after step 2. Needs: pac profiles for DEV and PROD (pac auth list), the Power Apps CLI signed in
  (`npx -y @microsoft/power-apps-cli auth login` if a push says the session expired), Node 22, PowerShell 7.

.EXAMPLE
  ./scripts/release.ps1                 # DEV + PROD
  ./scripts/release.ps1 -DevOnly        # code app to DEV only
  ./scripts/release.ps1 -SkipDevPush    # DEV app already pushed; just ship the solution to PROD
#>
[CmdletBinding()]
param(
  [switch]$DevOnly,
  [switch]$SkipDevPush,
  [string]$Version,
  [string]$Note = ""
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$DEV = "https://ts-htg-project-dev.crm3.dynamics.com"
$PROD = "https://exhibitions.crm3.dynamics.com"
$SOLUTION = "dataversepmo"
$ledgerPath = Join-Path $root "alm/ledgers/deployed.prod.json"

function Invoke-Step([string]$label, [scriptblock]$block) {
  Write-Host "`n== $label" -ForegroundColor Cyan
  & $block
  if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) { throw "$label failed (exit $LASTEXITCODE)" }
}

# 1. Only a pushed commit on main is deployed.
Invoke-Step "Check: main, clean, pushed" {
  git fetch -q origin
  $branch = (git rev-parse --abbrev-ref HEAD).Trim()
  if ($branch -ne "main") { throw "On '$branch'. Merge into main first." }
  if (git status --porcelain) { throw "Uncommitted changes. Commit (and push) first." }
  $head = (git rev-parse HEAD).Trim(); $remote = (git rev-parse origin/main).Trim()
  if ($head -ne $remote) { throw "HEAD $($head.Substring(0,7)) is not origin/main $($remote.Substring(0,7)). Push (or pull) first." }
  $global:LASTEXITCODE = 0
}
$commit = (git rev-parse --short HEAD).Trim()

# 2. DEV code app.
if (-not $SkipDevPush) {
  Invoke-Step "DEV: build and push the code app" { Push-Location code-app; try { npm run push } finally { Pop-Location } }
}
# `pa app push` rewrites power.config.json (it drops the final newline). Undo a whitespace-only rewrite so the tree
# stays clean; a real change (new app id, data source) is left for you to review and commit.
git diff --quiet --ignore-all-space --ignore-blank-lines -- code-app/power.config.json
if ($LASTEXITCODE -eq 0) { git checkout -q -- code-app/power.config.json }
else { Write-Warning "code-app/power.config.json changed during the push: review and commit it." }
$global:LASTEXITCODE = 0
if ($DevOnly) { Write-Host "`nDEV updated at $commit. Done (-DevOnly)." -ForegroundColor Green; return }

# 3. Version and export.
$ledger = Get-Content $ledgerPath -Raw | ConvertFrom-Json
$last = ($ledger.releases | Select-Object -Last 1).version
if (-not $Version) {
  $p = $last.Split("."); $Version = "$($p[0]).$($p[1]).$([int]$p[2] + 1).0"
}
if ([version]$Version -le [version]$last) { throw "Version $Version must be above the last PROD release $last." }
$zip = "alm/out/$($SOLUTION)_$($Version -replace '\.', '_')_managed.zip"
New-Item -ItemType Directory -Force (Join-Path $root "alm/out") | Out-Null

Invoke-Step "DEV: set $SOLUTION to $Version" { pac solution online-version --environment $DEV --solution-name $SOLUTION --solution-version $Version }
Invoke-Step "DEV: export managed $zip" { pac solution export --environment $DEV --name $SOLUTION --path $zip --managed true --overwrite }
$sha = (Get-FileHash $zip -Algorithm SHA256).Hash.ToLower()

# 4. PROD import (managed upgrade).
Invoke-Step "PROD: import $Version (stage and upgrade)" {
  pac solution import --environment $PROD --path $zip --settings-file alm/settings/prod.json --stage-and-upgrade --publish-changes --activate-plugins --async --max-async-wait-time 60
}

# 5. Read back and record.
$list = pac solution list --environment $PROD | Out-String
$line = ($list -split "`n" | Where-Object { $_ -match "^\s*$SOLUTION\s" }) -join ""
if ($line -notmatch [regex]::Escape($Version)) { throw "PROD readback does not show $SOLUTION $Version`n$list" }
Write-Host "PROD readback: $($line.Trim())" -ForegroundColor Green

$entry = [ordered]@{
  date = (Get-Date -Format "yyyy-MM-dd"); solution = $SOLUTION; version = $Version; managed = $true; kind = "upgrade"
  commit = $commit; package = $zip; sha256 = $sha; exportedFrom = $DEV; settingsFile = "alm/settings/prod.json"
  readback = "pac solution list: $($line.Trim() -replace '\s+', ' ')"; notes = $Note
}
$ledger.releases += [pscustomobject]$entry
($ledger | ConvertTo-Json -Depth 10) + "`n" | Set-Content $ledgerPath -NoNewline -Encoding utf8
Invoke-Step "Record the release in the ledger" {
  git add $ledgerPath
  git commit -q -m "release: $SOLUTION $Version to PROD ($commit)"
  git push -q origin main
}
Write-Host "`nReleased $SOLUTION $Version ($commit) to PROD." -ForegroundColor Green
