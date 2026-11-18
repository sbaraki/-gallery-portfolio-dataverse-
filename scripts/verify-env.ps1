<#
.SYNOPSIS
  Step-by-step verification of a Dataverse DEV environment after deploy/seed.

.DESCRIPTION
  Prints one PASS/FAIL line per check and exits with the number of failures, so it can be
  run right after deploy-schema.ps1 + seed-data.ps1 (or in CI) to test each layer one by one:

    1. Dataverse CLI installed
    2. Active auth profile (dataverse auth who)
    3. Environment reachable (WhoAmI)
    4. All 7 tables exist (EntityDefinitions)
    5. All 8 global choices exist (GlobalOptionSetDefinitions)
    6. Seed record counts match data/seed.json per table

  Usage:
    .\scripts\verify-env.ps1                                  # DEV (default via -Env)
    .\scripts\verify-env.ps1 -Env prod -AllowProduction       # read-only PROD check needs the explicit flag
    .\scripts\verify-env.ps1 -EnvironmentUrl <url>            # creates auth profile first

  Tables/choices are read from schema/model.json; expected seed counts from data/seed.json,
  so this script stays correct as the model evolves.
#>
param(
  [string]$EnvironmentUrl = "",
  [string]$Env = "dev",
  [switch]$AllowProduction
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$API = '/api/data/v9.2'

. (Join-Path $PSScriptRoot 'env.ps1')
$targetUrl = if ([string]::IsNullOrWhiteSpace($EnvironmentUrl)) { Resolve-EnvUrl $Env } else { $EnvironmentUrl.Trim().TrimEnd('/') }
Assert-VerifyTarget $targetUrl 'verify-env.ps1' -AllowProduction:$AllowProduction
Write-Host "Verifying environment: $targetUrl (read-only)" -ForegroundColor Yellow
$failures = 0

function Check([string]$Name, [scriptblock]$Body) {
  try {
    $detail = & $Body
    Write-Host ("PASS  " + $Name + $(if ($detail) { "  ($detail)" } else { "" })) -ForegroundColor Green
  } catch {
    $script:failures++
    Write-Host ("FAIL  " + $Name + "  — " + $_.Exception.Message) -ForegroundColor Red
  }
}

function ApiGet([string]$Path) {
  $out = dataverse api request --target dataverse --path $Path 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { throw "dataverse api request failed for $Path : $out" }
  return $out
}

Write-Host "== Gallery Portfolio DEV environment verification ==" -ForegroundColor Cyan

# --- 0/1. CLI and auth ---------------------------------------------------------
Check "Dataverse CLI installed" {
  if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) { throw "dataverse not found; npm install -g @microsoft/dataverse" }
  return (dataverse --version 2>&1 | Out-String).Trim()
}
if ($EnvironmentUrl) {
  Check "Auth profile for $EnvironmentUrl" {
    dataverse auth create --environment $EnvironmentUrl | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "auth create failed" }
    return "created"
  }
}
Check "Active auth profile" {
  $who = dataverse auth who 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0 -or $who -notmatch 'User|environment|https?://') { throw "no active auth profile: $who" }
  return ($who -split "`n" | Select-Object -First 2) -join ' | '
}
Check "Environment reachable (WhoAmI)" {
  $w = ApiGet "$API/WhoAmI"
  if ($w -notmatch 'BusinessUnitId') { throw "unexpected WhoAmI response" }
  return "ok"
}

# --- model-driven expectations --------------------------------------------------
$model = Get-Content (Join-Path $root 'schema\model.json') -Raw | ConvertFrom-Json
$seed = Get-Content (Join-Path $root 'data\seed.json') -Raw | ConvertFrom-Json

$tableSetNames = @{
  'muse_location' = 'muse_locations'; 'muse_gallery' = 'muse_galleries'; 'muse_project' = 'muse_projects'
  'muse_gate' = 'muse_gates'; 'muse_raiditem' = 'muse_raiditems'; 'muse_expense' = 'muse_expenses'; 'muse_expenseline' = 'muse_expenselines'
}

# --- 2. tables ------------------------------------------------------------------
foreach ($t in $model.tables) {
  $name = $t.schemaName
  Check "Table $name exists" {
    $r = ApiGet "$API/EntityDefinitions(LogicalName='$name')"
    if ($r -notmatch [regex]::Escape("`"SchemaName`":`"$name`"")) { throw "SchemaName not found in response" }
    return $t.displayName
  }
}

# --- 3. choices ------------------------------------------------------------------
foreach ($c in $model.choices) {
  $name = $c.name
  Check "Choice $name exists with $($c.options.Count) options" {
    $r = ApiGet "$API/GlobalOptionSetDefinitions(Name='$name')"
    if ($r -notmatch [regex]::Escape("`"Name`":`"$name`"")) { throw "not found" }
    $n = ([regex]::Matches($r, '"Value":')).Count
    if ($n -lt $c.options.Count) { throw "expected >= $($c.options.Count) options, found $n" }
    return "$n options"
  }
}

# --- 4. seed counts ----------------------------------------------------------------
$expected = @{}
foreach ($r in $seed) { $expected[$r.table] = ($expected[$r.table] ?? 0) + 1 }
foreach ($kv in $expected.GetEnumerator()) {
  $set = $kv.Key
  $want = $kv.Value
  Check "Seed count $set = $want" {
    $r = ApiGet "$API/$set?`$count=true&`$top=0"
    if ($r -notmatch '"@odata.count":(\d+)') { throw "no @odata.count in response" }
    $got = [int]$Matches[1]
    if ($got -ne $want) { throw "expected $want, found $got (run .\scripts\seed-data.ps1)" }
    return "$got records"
  }
}

Write-Host ""
if ($failures -eq 0) {
  Write-Host "ALL CHECKS PASS — schema and seed verified. Next: model app quickstart (docs/model-app-quickstart.md), then the standalone Gantt app (app/)." -ForegroundColor Green
} else {
  Write-Host "$failures CHECK(S) FAILED — re-run .\scripts\deploy-schema.ps1 and .\scripts\seed-data.ps1, then verify again." -ForegroundColor Red
}
exit $failures
