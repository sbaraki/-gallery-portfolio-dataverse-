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
. (Join-Path $PSScriptRoot 'api.ps1')
$targetUrl = Resolve-EnvUrl $Env
Assert-DevOnly $targetUrl 'reset-schema.ps1'
Write-Host "Target environment: $targetUrl (destructive, DEV-only)" -ForegroundColor Yellow

Write-Host "== Gallery Portfolio schema reset ==" -ForegroundColor Cyan
Write-Host "Transport: $(if (Test-Bridge) { 'browser bridge (GP_BRIDGE_TOKEN set)' } else { 'Dataverse CLI' })" -ForegroundColor Yellow

if (-not (Test-Bridge) -and -not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "No transport: GP_BRIDGE_TOKEN not set and Dataverse CLI not found. Install @microsoft/dataverse or run the browser bridge (tools/browser-bridge/README.md)."
}

# The dataverse-pmo solution itself is kept (it is the packaging container); deleting the tables
# removes their solution components automatically.
$tables = @('muse_expenseline','muse_expense','muse_raiditem','muse_gate','muse_project','muse_gallery','muse_location')
$choices = @('muse_recordstatus','muse_gatestatus','muse_gatedecision','muse_raidtype','muse_raidstatus','muse_priority','muse_expensestatus','muse_budgetline')

foreach ($t in $tables) {
  $r = Invoke-Api DELETE "$API/EntityDefinitions(LogicalName='$t')"
  if ($r.Status -eq 0 -or $r.Status -ge 500) { Write-Host $r.Body; throw "Failed deleting $t" }
  if ($r.Status -eq 404 -or $r.Body -match 'Does Not Exist|not exist') {
    Write-Host "SKIP $t (not present)" -ForegroundColor DarkGray
  } else {
    Write-Host "OK   deleted $t" -ForegroundColor Green
  }
}

foreach ($c in $choices) {
  $r = Invoke-Api DELETE "$API/GlobalOptionSetDefinitions(Name='$c')"
  if ($r.Status -eq 0 -or $r.Status -ge 500) { Write-Host $r.Body; throw "Failed deleting $c" }
  if ($r.Status -eq 404 -or $r.Body -match 'Does Not Exist|not exist') {
    Write-Host "SKIP $c (not present)" -ForegroundColor DarkGray
  } else {
    Write-Host "OK   deleted $c" -ForegroundColor Green
  }
}

$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-body.json'
[System.IO.File]::WriteAllText($bodyFile, '{"ParameterXml":"<importexportxml><entities/></importexportxml>"}')
$r = Invoke-Api POST "$API/PublishXml" -BodyFile $bodyFile
if ($r.Status -ge 400 -or $r.Status -eq 0) { Write-Host $r.Body; throw "Failed publishing after reset" }
Write-Host "OK   published" -ForegroundColor Green
Write-Host "Reset complete. Redeploy with scripts\deploy-schema.ps1 and reseed with scripts\seed-data.ps1." -ForegroundColor Cyan
