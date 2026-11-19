<#
.SYNOPSIS
  Seeds demo data (locations, galleries, gates, projects, RAID items, expenses, expense lines) into the Gallery Portfolio tables.

.DESCRIPTION
  Reads data/seed.json (an ordered array of tagged records), creates each record
  with `dataverse data create`, captures the returned ID, and substitutes
  @tag@ placeholders in lookup bindings (@odata.bind) of later records.

  Lookups use the Web API bind syntax:
    "muse_galleryid@odata.bind": "/muse_galleries(@gal-408@)"

  Re-running will create duplicate records; to start over run scripts\reset-schema.ps1 (drops the tables) or delete rows manually.
#>
param(
  [string]$Env = "dev"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

. (Join-Path $PSScriptRoot 'env.ps1')
$targetUrl = Resolve-EnvUrl $Env
Assert-DevOnly $targetUrl 'seed-data.ps1'
Write-Host "Target environment: $targetUrl (DEV-only script)" -ForegroundColor Yellow

Write-Host "== Gallery Portfolio demo data seeding ==" -ForegroundColor Cyan

if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "Dataverse CLI not found. Install it with: npm install -g @microsoft/dataverse"
}

$records = Get-Content (Join-Path $root 'data\seed.json') -Raw | ConvertFrom-Json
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

  $out = dataverse data create --table $r.table --data-file $dataFile --return --json 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Host $out
    throw "Failed creating record '$($r.tag)' in $($r.table)."
  }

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
