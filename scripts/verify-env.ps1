<#
.SYNOPSIS
  Step-by-step verification of a Dataverse DEV environment after deploy/seed.

.DESCRIPTION
  Prints one PASS/FAIL line per check and exits with the number of failures, so it can be
  run right after deploy-schema.ps1 + seed-data.ps1 (or in CI) to test each layer one by one:

    1. Dataverse CLI installed
    2. Active auth profile (dataverse auth who)
    3. Environment reachable (WhoAmI)
    4. All 11 tables exist (EntityDefinitions)
    5. All 12 global choices exist (GlobalOptionSetDefinitions)
    6. Seed record counts match data/seed.json per table
    7. Auditing on: the organization audit log (isauditenabled) and IsAuditEnabled on every muse_ table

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
  [switch]$AllowProduction,
  [string]$ExpectOrgId = ""
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$API = '/api/data/v9.2'

. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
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
  $r = Invoke-Api GET $Path
  if ($r.Status -eq 0 -or $r.Status -ge 400) { throw "API GET failed for $Path (status $($r.Status)) : $($r.Body)" }
  return $r.Body
}

Write-Host "== Exhibitions Roadmap DEV environment verification ==" -ForegroundColor Cyan

# --- 0/1. transport and auth ---------------------------------------------------
Check "Transport available" {
  if (Test-Bridge) { return "browser bridge (GP_BRIDGE_TOKEN set, target $targetUrl)" }
  if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) { throw "dataverse not found; npm install -g @microsoft/dataverse, or run the browser bridge (tools/browser-bridge/README.md)" }
  return "dataverse CLI present"
}
if (-not (Test-Bridge) -and $EnvironmentUrl) {
  Check "Auth profile for $EnvironmentUrl" {
    dataverse auth create --environment $EnvironmentUrl | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "auth create failed" }
    return "created"
  }
}
if (-not (Test-Bridge)) {
  Check "Active auth profile" {
    $who = dataverse auth who 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0 -or $who -notmatch 'User|environment|https?://') { throw "no active auth profile: $who" }
    return ($who -split "`n" | Select-Object -First 2) -join ' | '
  }
}
Check "Environment reachable (WhoAmI)" {
  $w = ApiGet "$API/WhoAmI"
  if ($w -notmatch 'BusinessUnitId') { throw "unexpected WhoAmI response" }
  $orgId = ($w | ConvertFrom-Json).OrganizationId
  if ($ExpectOrgId -and $orgId -ne $ExpectOrgId) { throw "OrganizationId $orgId does not match expected $ExpectOrgId — wrong environment?" }
  return "OrganizationId=$orgId"
}

# --- model-driven expectations --------------------------------------------------
$model = Get-Content (Join-Path $root 'schema' 'model.json') -Raw | ConvertFrom-Json
$seed = Get-Content (Join-Path $root 'data' 'seed.json') -Raw | ConvertFrom-Json

# --- 2. tables ------------------------------------------------------------------
foreach ($t in $model.tables) {
  $logicalName = $t.schemaName   # NB: not $name — Check's $Name parameter would shadow it (case-insensitive)
  Check "Table $logicalName exists" {
    $r = ApiGet "$API/EntityDefinitions(LogicalName='$logicalName')"
    if ($r -notmatch [regex]::Escape("`"SchemaName`":`"$logicalName`"")) { throw "SchemaName not found in response" }
    return $t.displayName
  }
}

# --- 3. choices ------------------------------------------------------------------
foreach ($c in $model.choices) {
  $choiceName = $c.name
  Check "Choice $choiceName exists with $($c.options.Count) options" {
    $r = ApiGet "$API/GlobalOptionSetDefinitions(Name='$choiceName')"
    if ($r -notmatch [regex]::Escape("`"Name`":`"$choiceName`"")) { throw "not found" }
    $n = ([regex]::Matches($r, '"Value":')).Count
    if ($n -lt $c.options.Count) { throw "expected >= $($c.options.Count) options, found $n" }
    return "$n options"
  }
}

# --- 3a. auditing (read-only) ---------------------------------------------------------
Check "Environment audit log on (isauditenabled)" {
  $org = ApiGet "$API/organizations?`$select=organizationid,isauditenabled" | ConvertFrom-Json
  if (-not $org.value -or -not $org.value[0].isauditenabled) { throw "organization isauditenabled is not true — run .\\scripts\\ensure-security.ps1" }
  return "on"
}
foreach ($t in $model.tables) {
  $logicalName = $t.schemaName   # NB: not $name — Check's $Name parameter would shadow it (case-insensitive)
  # model.json may deliberately leave a table unaudited ("audit": false — presence pings, private personal
  # tasks); ensure-security.ps1 enforces that same flag, so this check must respect it too.
  if ($t.audit -eq $false) { Write-Host "SKIP  Audit on: $logicalName  (model.json audit: false)" -ForegroundColor DarkGray; continue }
  Check "Audit on: $logicalName" {
    $r = ApiGet "$API/EntityDefinitions(LogicalName='$logicalName')" | ConvertFrom-Json
    if (-not $r.IsAuditEnabled.Value) { throw "IsAuditEnabled is not true — run .\\scripts\\ensure-security.ps1" }
    return "on"
  }
}

# --- 3b. solution packaging ---------------------------------------------------------
$pubPrefix = $model.publisherPrefix
Check "Publisher $pubPrefix exists" {
  $r = ApiGet "$API/publishers?`$filter=uniquename eq '$pubPrefix'&`$select=publisherid,uniquename"
  $v = ($r | ConvertFrom-Json).value
  if (-not $v -or $v.Count -eq 0) { throw "publisher not found — run .\\scripts\\ensure-solution.ps1" }
  return $pubPrefix
}
Check "Solution $($script:SOLUTION_UNIQUENAME) exists" {
  $r = ApiGet "$API/solutions?`$filter=uniquename eq '$($script:SOLUTION_UNIQUENAME)'&`$select=solutionid,uniquename,friendlyname"
  $v = ($r | ConvertFrom-Json).value
  if (-not $v -or $v.Count -eq 0) { throw "solution $($script:SOLUTION_UNIQUENAME) not found — run .\\scripts\\ensure-solution.ps1" }
  return $v[0].friendlyname
}
# Root components are the 12 choices + 11 tables; columns and relationships ride as subcomponents
# of the entity components (AddSolutionComponent includes subcomponents by default).
$expectedComponents = $model.choices.Count + $model.tables.Count
Check "Solution $($script:SOLUTION_UNIQUENAME) has all $expectedComponents root schema components" {
  $sol = ApiGet "$API/solutions?`$filter=uniquename eq '$($script:SOLUTION_UNIQUENAME)'&`$select=solutionid"
  $solId = ($sol | ConvertFrom-Json).value[0].solutionid
  $r = ApiGet "$API/solutioncomponents?`$filter=_solutionid_value eq $solId&`$count=true&`$top=1"
  if ($r -notmatch '"@odata.count":(\d+)') { throw "no @odata.count in response" }
  $got = [int]$Matches[1]
  if ($got -lt $expectedComponents) { throw "expected >= $expectedComponents root components, found $got (run .\\scripts\\ensure-solution.ps1)" }
  return "$got root components (columns/relationships are entity subcomponents)"
}

# The code app reads Dataverse through the connection reference in the solution
# (component type 10169; created in the maker portal — see docs/code-app-quickstart.md).
Check "Solution has the Dataverse connection reference (ram2_dataverse)" {
  $sol = ApiGet "$API/solutions?`$filter=uniquename eq '$($script:SOLUTION_UNIQUENAME)'&`$select=solutionid"
  $solId = ($sol | ConvertFrom-Json).value[0].solutionid
  $r = ApiGet "$API/solutioncomponents?`$filter=_solutionid_value eq $solId and componenttype eq 10169&`$select=objectid"
  $v = ($r | ConvertFrom-Json).value
  if (-not $v -or $v.Count -eq 0) { throw "no connection reference in solution — add it in the maker portal (Solutions > $($script:SOLUTION_UNIQUENAME) > New > Connection reference > Microsoft Dataverse)" }
  # the app's CR must be found among all of the solution's CRs — flows add their own (Outlook, Dataverse…)
  $c = $null
  foreach ($obj in $v) {
    $cr = ApiGet "$API/connectionreferences($($obj.objectid))?`$select=connectionreferencelogicalname,connectionreferencedisplayname,connectorid"
    $candidate = $cr | ConvertFrom-Json
    if ($candidate.connectionreferencelogicalname -eq 'ram2_dataverse') { $c = $candidate; break }
  }
  if (-not $c) { throw "connection reference 'ram2_dataverse' not in the solution (found: $($v.Count) CR(s))" }
  if ($c.connectorid -notmatch 'shared_commondataservice$') { throw "unexpected connector '$($c.connectorid)' (want shared_commondataservice)" }
  return "$($c.connectionreferencedisplayname) ($($c.connectionreferencelogicalname))"
}

# --- 4. seed counts ----------------------------------------------------------------
$expected = @{}
foreach ($r in $seed) { $expected[$r.table] = ($expected[$r.table] ?? 0) + 1 }
foreach ($kv in $expected.GetEnumerator()) {
  $entitySet = $kv.Key   # NB: use ${entitySet} below — "$entitySet?" parses the '?' into the variable name
  $want = $kv.Value
  Check "Seed count $entitySet = $want" {
    $r = ApiGet "$API/${entitySet}?`$count=true&`$top=1"
    if ($r -notmatch '"@odata.count":(\d+)') { throw "no @odata.count in response" }
    $got = [int]$Matches[1]
    if ($got -ne $want) { throw "expected $want, found $got (run .\scripts\seed-data.ps1)" }
    return "$got records"
  }
}

Write-Host ""
if ($failures -eq 0) {
  Write-Host "ALL CHECKS PASS — schema and seed verified. Next: code app quickstart (docs/code-app-quickstart.md)." -ForegroundColor Green
} else {
  Write-Host "$failures CHECK(S) FAILED — re-run .\scripts\deploy-schema.ps1 and .\scripts\seed-data.ps1, then verify again." -ForegroundColor Red
}
exit $failures
