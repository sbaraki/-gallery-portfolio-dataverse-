<#
.SYNOPSIS
  Removes the Exhibitions Roadmap schema (tables, then global choices) from the connected Dataverse environment.

.DESCRIPTION
  Deletes tables in reverse dependency order (children first), then the global
  choices, then publishes. Use this to tear down and redeploy from scratch.

  WARNING: this deletes all data in the Exhibitions Roadmap tables. DEV use only.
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

Write-Host "== Exhibitions Roadmap schema reset ==" -ForegroundColor Cyan
Write-Host "Transport: $(if (Test-Bridge) { 'browser bridge (GP_BRIDGE_TOKEN set)' } else { 'Dataverse CLI' })" -ForegroundColor Yellow

if (-not (Test-Bridge) -and -not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "No transport: GP_BRIDGE_TOKEN not set and Dataverse CLI not found. Install @microsoft/dataverse or run the browser bridge (tools/browser-bridge/README.md)."
}

# The dataverse-pmo solution itself is kept (it is the packaging container); deleting the tables
# removes their solution components automatically.
# Both lists are read from schema/model.json — the same single source of truth the deploy
# compiles from — so the reset always matches the current model (11 tables, 12 choices).
# Tables delete children-first (the model lists parents first), so no lookup is ever orphaned
# and every choice is unbound before it is deleted.
$modelPath = Join-Path (Join-Path (Split-Path $PSScriptRoot -Parent) 'schema') 'model.json'
$model = Get-Content $modelPath -Raw | ConvertFrom-Json
$tables = @($model.tables | ForEach-Object { $_.schemaName })
[array]::Reverse($tables)
$choices = @($model.choices | ForEach-Object { $_.name })
if (-not $tables -or -not $choices) { throw "Could not read tables/choices from $modelPath" }

foreach ($t in $tables) {
  $r = Invoke-Api DELETE "$API/EntityDefinitions(LogicalName='$t')"
  if ($r.Status -eq 404 -or $r.Body -match 'Does Not Exist|not exist') {
    Write-Host "SKIP $t (not present)" -ForegroundColor DarkGray
  } elseif ($r.Status -eq 0 -or $r.Status -ge 400) {
    # e.g. 400 "referenced by N other components" while a deployed code app still binds the table.
    Write-Host $r.Body
    throw "Failed deleting $t (status $($r.Status)). Remove dependent components first (RetrieveDependenciesForDelete)."
  } else {
    Write-Host "OK   deleted $t" -ForegroundColor Green
  }
}

foreach ($c in $choices) {
  $r = Invoke-Api DELETE "$API/GlobalOptionSetDefinitions(Name='$c')"
  if ($r.Status -eq 404 -or $r.Body -match 'Does Not Exist|not exist|Could not find') {
    Write-Host "SKIP $c (not present)" -ForegroundColor DarkGray
  } elseif ($r.Status -eq 0 -or $r.Status -ge 400) {
    Write-Host $r.Body
    throw "Failed deleting $c (status $($r.Status)). A column still uses it, or another component depends on it."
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
