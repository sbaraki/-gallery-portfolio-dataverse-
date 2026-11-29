<#
.SYNOPSIS
  Seeds demo data (locations, galleries, projects, phases, gates, criteria, decision logs, RAID items, spending requests, expense lines, key dates) into the Exhibitions Roadmap tables.

.DESCRIPTION
  Reads data/seed.json (an ordered array of tagged records), creates each record
  (POST to its entity set with Prefer: return=representation), captures the returned
  ID, and substitutes @tag@ placeholders in lookup bindings (@odata.bind) of later records.

  Transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI (scripts/api.ps1).

  Lookups use the Web API bind syntax:
    "muse_GalleryId@odata.bind": "/muse_galleries(@gal-408@)" (navigation property = the lookup SchemaName, case-sensitive)

  Re-running will create duplicate records; to start over run scripts\reset-schema.ps1 (drops the tables) or delete rows manually.
#>
param(
  [string]$Env = "dev"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$API = '/api/data/v9.2'
$targetUrl = Resolve-EnvUrl $Env
Assert-DevOnly $targetUrl 'seed-data.ps1'
Write-Host "Target environment: $targetUrl (DEV-only script)" -ForegroundColor Yellow

Write-Host "== Exhibitions Roadmap demo data seeding ==" -ForegroundColor Cyan
Write-Host "Transport: $(if (Test-Bridge) { 'browser bridge (GP_BRIDGE_TOKEN set)' } else { 'Dataverse CLI' })" -ForegroundColor Yellow

if (-not (Test-Bridge) -and -not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "No transport: GP_BRIDGE_TOKEN not set and Dataverse CLI not found. Install @microsoft/dataverse or run the browser bridge (tools/browser-bridge/README.md)."
}

$records = Get-Content (Join-Path $root 'data' 'seed.json') -Raw | ConvertFrom-Json
$dataFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-record.json'
$ids = @{}
$count = 0

foreach ($r in $records) {
  $bodyJson = $r.data | ConvertTo-Json -Depth 20
  # Substitute @tag@ placeholders in lookup bindings with captured GUIDs.
  foreach ($tag in $ids.Keys) {
    $bodyJson = $bodyJson -replace [regex]::Escape("@$tag@"), $ids[$tag]
  }
  [System.IO.File]::WriteAllText($dataFile, $bodyJson)

  $resp = Invoke-Api POST "$API/$($r.table)" -BodyFile $dataFile -Headers @{ 'Prefer' = 'return=representation' }
  if ($resp.Status -ge 400 -or $resp.Status -eq 0) {
    Write-Host $resp.Body
    throw "Failed creating record '$($r.tag)' in $($r.table)."
  }
  $out = $resp.Body

  # Capture the created record's ID: muse_galleries -> muse_galleryid, muse_expenses -> muse_expenseid, etc.
  $idField = ($r.table -replace 'ies$', 'y') -replace 's$', ''
  $idField = $idField + 'id'
  $id = $null
  try { $id = ($out | ConvertFrom-Json).$idField } catch { }
  if (-not $id -and $out -match '"([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})"') {
    $id = $Matches[1]
  }
  if (-not $id) { throw "Created record '$($r.tag)' but could not read its ID. Raw output:`n$out" }

  $ids[$r.tag] = $id
  $count++
  Write-Host "OK   $($r.tag.PadRight(16)) $($r.table)  ->  $id" -ForegroundColor Green
}

Write-Host ""
Write-Host "Done. Created $count records." -ForegroundColor Cyan
