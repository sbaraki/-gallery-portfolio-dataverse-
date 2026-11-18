<#
.SYNOPSIS
  Removes the Gallery Portfolio schema (tables, then global choices) from the connected Dataverse environment.

.DESCRIPTION
  Deletes tables in reverse dependency order (children first), then the global
  choices, then publishes. Use this to tear down and redeploy from scratch.

  WARNING: this deletes all data in the Gallery Portfolio tables. DEV use only.
#>
param(
  [string]$Env = "dev"
)
$ErrorActionPreference = 'Stop'
$API = '/api/data/v9.2'

. (Join-Path $PSScriptRoot 'env.ps1')
$targetUrl = Resolve-EnvUrl $Env
Assert-DevOnly $targetUrl 'reset-schema.ps1'
Write-Host "Target environment: $targetUrl (destructive, DEV-only)" -ForegroundColor Yellow

Write-Host "== Gallery Portfolio schema reset ==" -ForegroundColor Cyan

if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "Dataverse CLI not found. Install it with: npm install -g @microsoft/dataverse"
}

$tables = @('muse_expenseline','muse_expense','muse_raiditem','muse_gate','muse_project','muse_gallery','muse_location')
$choices = @('muse_recordstatus','muse_gatestatus','muse_gatedecision','muse_raidtype','muse_raidstatus','muse_priority','muse_expensestatus','muse_budgetline')

foreach ($t in $tables) {
  $out = dataverse api request --target dataverse --method DELETE --path "$API/EntityDefinitions(LogicalName='$t')" 2>&1 | Out-String
  if ($out -match 'Does Not Exist' -or $out -match 'not exist') {
    Write-Host "SKIP $t (not present)" -ForegroundColor DarkGray
  } else {
    Write-Host "OK   deleted $t" -ForegroundColor Green
  }
}

foreach ($c in $choices) {
  $out = dataverse api request --target dataverse --method DELETE --path "$API/GlobalOptionSetDefinitions(Name='$c')" 2>&1 | Out-String
  if ($out -match 'Does Not Exist' -or $out -match 'not exist') {
    Write-Host "SKIP $c (not present)" -ForegroundColor DarkGray
  } else {
    Write-Host "OK   deleted $c" -ForegroundColor Green
  }
}

$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-body.json'
[System.IO.File]::WriteAllText($bodyFile, '{"ParameterXml":"<importexportxml><entities/></importexportxml>"}')
dataverse api request --target dataverse --method POST --path "$API/PublishXml" --body-file $bodyFile | Out-Null
Write-Host "OK   published" -ForegroundColor Green
Write-Host "Reset complete. Redeploy with scripts\deploy-schema.ps1 and reseed with scripts\seed-data.ps1." -ForegroundColor Cyan
