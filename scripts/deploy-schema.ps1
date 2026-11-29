<#
.SYNOPSIS
  Deploys the Exhibitions Roadmap schema to a Dataverse environment using the Dataverse CLI.

.DESCRIPTION
  1. Transport: the browser bridge when GP_BRIDGE_TOKEN is set (tools/browser-bridge/README.md),
     else ensures the Dataverse CLI (@microsoft/dataverse) is installed and optionally creates an
     auth profile:  .\deploy-schema.ps1 -EnvironmentUrl <url>
     Target defaults to DEV via -Env dev|prod|<url>; PROD is refused (scripts\env.ps1).
  2. Generates Web API payloads from schema/model.json (node scripts/generate-schema.mjs).
  3. Idempotently applies each operation: GET first (skip if it exists), then POST.
  4. Publishes all customizations.
  5. Packages everything into the `dataverse-pmo` solution (scripts\ensure-solution.ps1).

.NOTES
  Re-running is safe: existing choices, tables and relationships are skipped.
#>
param(
  [string]$EnvironmentUrl = "",
  [string]$Env = "dev"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$API = '/api/data/v9.2'
$targetUrl = if ([string]::IsNullOrWhiteSpace($EnvironmentUrl)) { Resolve-EnvUrl $Env } else { $EnvironmentUrl.Trim().TrimEnd('/') }
Assert-DevOnly $targetUrl 'deploy-schema.ps1'
Write-Host "Target environment: $targetUrl (DEV-only script)" -ForegroundColor Yellow

Write-Host "== Exhibitions Roadmap schema deployment ==" -ForegroundColor Cyan
Write-Host "Transport: $(if (Test-Bridge) { 'browser bridge (GP_BRIDGE_TOKEN set)' } else { 'Dataverse CLI' })" -ForegroundColor Yellow

# --- 1/2. Transport and auth --------------------------------------------------
if (Test-Bridge) {
  $who = Invoke-Api GET "$API/WhoAmI"
  if ($who.Status -ne 200) {
    throw "Bridge WhoAmI failed (status $($who.Status)) — is the bridge server running and a tab injected on $targetUrl ? See tools/browser-bridge/README.md. $($who.Body)"
  }
  $w = $who.Body | ConvertFrom-Json
  Write-Host "Bridge active: OrganizationId=$($w.OrganizationId) UserId=$($w.UserId)" -ForegroundColor Yellow
} else {
  if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
    Write-Host "Installing Dataverse CLI (@microsoft/dataverse)..." -ForegroundColor Yellow
    npm install -g "@microsoft/dataverse"
    if ($LASTEXITCODE -ne 0) { throw "Failed to install the Dataverse CLI. Is Node.js 20+ installed?" }
  }
  if ($EnvironmentUrl) {
    Write-Host "Creating auth profile for $EnvironmentUrl ..." -ForegroundColor Yellow
    dataverse auth create --environment $EnvironmentUrl
    if ($LASTEXITCODE -ne 0) { throw "Authentication failed. Check the environment URL and your credentials." }
  }
  Write-Host "Active auth profile:" -ForegroundColor Yellow
  dataverse auth who
}
Write-Host ""

# --- 2b. Solution container (publisher + solution) before any table is created --
& (Join-Path $PSScriptRoot 'ensure-solution.ps1') -Env $Env -EnvironmentUrl $EnvironmentUrl -Phase Container
if ($LASTEXITCODE -ne 0) { throw "ensure-solution.ps1 -Phase Container failed." }
Write-Host ""

# --- 3. Generate payloads -----------------------------------------------------
Push-Location $root
node (Join-Path $PSScriptRoot 'generate-schema.mjs')
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Schema generation failed." }
Pop-Location

$opsFile = Join-Path $root 'schema' 'generated' 'operations.json'
$ops = (Get-Content $opsFile -Raw | ConvertFrom-Json).operations
$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-body.json'

# --- 4. Apply operations --------------------------------------------------------
$created = 0; $skipped = 0
foreach ($op in $ops) {
  if ($op.type -eq 'publish') {
    $bodyJson = $op.body | ConvertTo-Json -Depth 20 -Compress
    [System.IO.File]::WriteAllText($bodyFile, $bodyJson)
    $r = Invoke-Api POST $op.path -BodyFile $bodyFile
    if ($r.Status -ge 400 -or $r.Status -eq 0) {
      Write-Host $r.Body
      throw "Failed publishing customizations. See the output above."
    }
    Write-Host "OK  $($op.label)" -ForegroundColor Green
    continue
  }

  # Retired component: delete it only if it still exists (DEV only; this script refuses PROD).
  if ($op.type -eq 'retire') {
    $check = Invoke-Api GET $op.checkPath
    if (-not ($check.Status -eq 200 -and $check.Body -match [regex]::Escape($op.checkNeedle))) {
      Write-Host "SKIP $($op.label)  (already gone)" -ForegroundColor DarkGray
      $skipped++
      continue
    }
    $r = Invoke-Api DELETE $op.path
    if ($r.Status -ge 400 -or $r.Status -eq 0) { Write-Host $r.Body; throw "Failed: $($op.label). See the output above." }
    Write-Host "OK   $($op.label)" -ForegroundColor Yellow
    $created++
    continue
  }

  # A manual column (rollup or calculated: only the maker portal can create them): report its
  # state, never fail the deploy. The definitions live in docs/schema.md; create them in the DEV
  # solution so they travel to PROD inside the managed export.
  if ($op.type -eq 'manual') {
    $check = Invoke-Api GET $op.checkPath
    if ($check.Status -eq 200 -and $check.Body -match [regex]::Escape($op.checkNeedle)) {
      Write-Host "SKIP $($op.label)  (present)" -ForegroundColor DarkGray
    } else {
      Write-Host "MANUAL $($op.label)" -ForegroundColor Yellow
    }
    $skipped++
    continue
  }

  # Idempotency check: GET the definition; if it exists (2xx) and the needle appears in the response, skip.
  $check = Invoke-Api GET $op.checkPath
  if ($check.Status -eq 200 -and $check.Body -match [regex]::Escape($op.checkNeedle)) {
    Write-Host "SKIP $($op.label)  (already exists)" -ForegroundColor DarkGray
    $skipped++
    continue
  }

  $bodyJson = $op.body | ConvertTo-Json -Depth 100 -Compress
  # A column added to an existing table (POST .../Attributes) must bind its global choice by
  # MetadataId; Dataverse rejects the Name= key there ("Guid should contain 32 digits"). Columns
  # created inline with their table accept Name=, so only standalone column ops are rewritten.
  if ($op.type -eq 'column') {
    $bodyJson = [regex]::Replace($bodyJson, "/GlobalOptionSetDefinitions\(Name='([^']+)'\)", {
      param($m)
      $os = Invoke-Api GET "$API/GlobalOptionSetDefinitions(Name='$($m.Groups[1].Value)')?`$select=MetadataId"
      if ($os.Status -ne 200) { Write-Host $os.Body; throw "Choice $($m.Groups[1].Value) not found; deploy it before its columns." }
      "/GlobalOptionSetDefinitions($(($os.Body | ConvertFrom-Json).MetadataId))"
    })
  }
  [System.IO.File]::WriteAllText($bodyFile, $bodyJson)
  $result = Invoke-Api POST $op.path -BodyFile $bodyFile
  if ($result.Status -ge 400 -or $result.Status -eq 0) {
    Write-Host $result.Body
    throw "Failed deploying: $($op.label). See the output above."
  }
  Write-Host "OK   $($op.label)" -ForegroundColor Green
  $created++
}

Write-Host ""
Write-Host "Done. Created: $created, skipped (already present): $skipped." -ForegroundColor Cyan

# --- 5. Package schema components into the solution -------------------------------
& (Join-Path $PSScriptRoot 'ensure-solution.ps1') -Env $Env -EnvironmentUrl $EnvironmentUrl -Phase Components
if ($LASTEXITCODE -ne 0) { throw "ensure-solution.ps1 -Phase Components failed." }

Write-Host "Next: seed demo data with scripts\seed-data.ps1, then build the code app in the solution (docs\code-app-quickstart.md)."
