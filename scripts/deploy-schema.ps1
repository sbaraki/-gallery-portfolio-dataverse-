<#
.SYNOPSIS
  Deploys the Gallery Portfolio schema to a Dataverse environment using the Dataverse CLI.

.DESCRIPTION
  1. Ensures the Dataverse CLI (@microsoft/dataverse) is installed.
  2. Optionally creates an auth profile:  .\deploy-schema.ps1 -EnvironmentUrl <url>
     Target defaults to DEV via -Env dev|prod|<url>; PROD is refused (scripts\env.ps1).
  3. Generates Web API payloads from schema/model.json (node scripts/generate-schema.mjs).
  4. Idempotently applies each operation: GET first (skip if it exists), then POST.
  5. Publishes all customizations.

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
$targetUrl = if ([string]::IsNullOrWhiteSpace($EnvironmentUrl)) { Resolve-EnvUrl $Env } else { $EnvironmentUrl.Trim().TrimEnd('/') }
Assert-DevOnly $targetUrl 'deploy-schema.ps1'
Write-Host "Target environment: $targetUrl (DEV-only script)" -ForegroundColor Yellow

Write-Host "== Gallery Portfolio schema deployment ==" -ForegroundColor Cyan

# --- 1. Dataverse CLI --------------------------------------------------------
if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  Write-Host "Installing Dataverse CLI (@microsoft/dataverse)..." -ForegroundColor Yellow
  npm install -g "@microsoft/dataverse"
  if ($LASTEXITCODE -ne 0) { throw "Failed to install the Dataverse CLI. Is Node.js 20+ installed?" }
}

# --- 2. Auth ------------------------------------------------------------------
if ($EnvironmentUrl) {
  Write-Host "Creating auth profile for $EnvironmentUrl ..." -ForegroundColor Yellow
  dataverse auth create --environment $EnvironmentUrl
  if ($LASTEXITCODE -ne 0) { throw "Authentication failed. Check the environment URL and your credentials." }
}
Write-Host "Active auth profile:" -ForegroundColor Yellow
dataverse auth who
Write-Host ""

# --- 3. Generate payloads -----------------------------------------------------
Push-Location $root
node (Join-Path $PSScriptRoot 'generate-schema.mjs')
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Schema generation failed." }
Pop-Location

$opsFile = Join-Path $root 'schema\generated\operations.json'
$ops = (Get-Content $opsFile -Raw | ConvertFrom-Json).operations
$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-body.json'

# --- 4. Apply operations --------------------------------------------------------
$created = 0; $skipped = 0
foreach ($op in $ops) {
  if ($op.type -eq 'publish') {
    $bodyJson = $op.body | ConvertTo-Json -Depth 20 -Compress
    [System.IO.File]::WriteAllText($bodyFile, $bodyJson)
    dataverse api request --target dataverse --method POST --path $op.path --body-file $bodyFile | Out-Null
    Write-Host "OK  $($op.label)" -ForegroundColor Green
    continue
  }

  # Idempotency check: GET the definition; if the needle appears in the response it exists.
  $check = dataverse api request --target dataverse --path $op.checkPath 2>&1 | Out-String
  if ($check -match [regex]::Escape($op.checkNeedle)) {
    Write-Host "SKIP $($op.label)  (already exists)" -ForegroundColor DarkGray
    $skipped++
    continue
  }

  $bodyJson = $op.body | ConvertTo-Json -Depth 100 -Compress
  [System.IO.File]::WriteAllText($bodyFile, $bodyJson)
  $result = dataverse api request --target dataverse --method POST --path $op.path --body-file $bodyFile 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Host $result
    throw "Failed deploying: $($op.label). See the output above."
  }
  Write-Host "OK   $($op.label)" -ForegroundColor Green
  $created++
}

Write-Host ""
Write-Host "Done. Created: $created, skipped (already present): $skipped." -ForegroundColor Cyan
Write-Host "Next: seed demo data with scripts\seed-data.ps1, then build the model app (docs\model-app-quickstart.md)."
