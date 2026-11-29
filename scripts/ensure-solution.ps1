<#
.SYNOPSIS
  Ensures the solution packaging for this project in DEV: publisher (prefix from schema/model.json,
  `muse`) and the unmanaged solution (scripts/env.ps1 $SOLUTION_UNIQUENAME, `dataverse-pmo`), then adds
  every schema component from schema/model.json to the solution (12 global choices, 11 tables, their
  columns, 14 relationships) via AddSolutionComponent.

.DESCRIPTION
  Idempotent: re-running skips what already exists. Phases:
    -Phase Container   publisher + solution only (deploy-schema.ps1 runs this before creating tables)
    -Phase Components  add schema components to the solution (deploy-schema.ps1 runs this after publish)
    -Phase All         both (default for standalone use)

  Keeping the components in a dedicated solution means the code app and flows added later land in the
  same solution, and `pac solution export` gives clean ALM packages (alm/README.md) without touching
  any other app in the environment.

  Transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI (scripts/api.ps1).
#>
param(
  [string]$EnvironmentUrl = "",
  [string]$Env = "dev",
  [string]$Phase = "All",
  [string]$PublisherUniqueName = "",
  [string]$SolutionUniqueName = "",
  [string]$SolutionFriendlyName = ""
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$API = '/api/data/v9.2'

. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$targetUrl = if ([string]::IsNullOrWhiteSpace($EnvironmentUrl)) { Resolve-EnvUrl $Env } else { $EnvironmentUrl.Trim().TrimEnd('/') }
Assert-DevOnly $targetUrl 'ensure-solution.ps1'

$model = Get-Content (Join-Path $root 'schema' 'model.json') -Raw | ConvertFrom-Json
if (-not $PublisherUniqueName) { $PublisherUniqueName = $model.publisherPrefix }
if (-not $SolutionUniqueName) { $SolutionUniqueName = $script:SOLUTION_UNIQUENAME }
if (-not $SolutionFriendlyName) { $SolutionFriendlyName = $SolutionUniqueName }
if ($Phase -notin @('Container', 'Components', 'All')) { throw "Unknown -Phase '$Phase'. Use Container, Components or All." }
$doContainer = $Phase -in @('Container', 'All')
$doComponents = $Phase -in @('Components', 'All')

Write-Host "== Exhibitions Roadmap solution packaging (phase: $Phase) ==" -ForegroundColor Cyan
Write-Host "Target environment: $targetUrl | solution: $SolutionUniqueName | transport: $(if (Test-Bridge) { 'browser bridge' } else { 'dataverse CLI' })" -ForegroundColor Yellow

$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-solution-body.json'
$pubId = $null
$solId = $null

# --- phase Container: publisher + solution ----------------------------------------------------
if ($doContainer) {
  # 1. publisher (publisher has no alternate key on uniquename — query with $filter)
  $pubFilter = "$API/publishers?`$filter=uniquename eq '$PublisherUniqueName'&`$select=publisherid,uniquename,friendlyname"
  $pub = Invoke-Api GET $pubFilter
  if ($pub.Status -eq 200 -and ($pub.Body | ConvertFrom-Json).value.Count -gt 0) {
    $pubId = ($pub.Body | ConvertFrom-Json).value[0].publisherid
    Write-Host "SKIP publisher $PublisherUniqueName (already exists)" -ForegroundColor DarkGray
  } else {
    [System.IO.File]::WriteAllText($bodyFile, (@{
      uniquename = $PublisherUniqueName
      friendlyname = 'Muse'
      customizationprefix = $PublisherUniqueName
      description = 'Exhibitions Roadmap publisher (gallery-portfolio-dataverse repo)'
    } | ConvertTo-Json -Compress))
    $r = Invoke-Api POST "$API/publishers" -BodyFile $bodyFile
    if ($r.Status -ge 400 -or $r.Status -eq 0) { throw "Failed creating publisher ${PublisherUniqueName}: $($r.Body)" }
    $pub = Invoke-Api GET $pubFilter
    if ($pub.Status -ne 200 -or ($pub.Body | ConvertFrom-Json).value.Count -eq 0) { throw "Publisher created but could not be re-read: $($pub.Body)" }
    $pubId = ($pub.Body | ConvertFrom-Json).value[0].publisherid
    Write-Host "OK   publisher $PublisherUniqueName  ($pubId)" -ForegroundColor Green
  }

  # 2. solution (same: uniquename is not a key — use $filter)
  $solFilter = "$API/solutions?`$filter=uniquename eq '$SolutionUniqueName'&`$select=solutionid,uniquename,friendlyname"
  $sol = Invoke-Api GET $solFilter
  if ($sol.Status -eq 200 -and ($sol.Body | ConvertFrom-Json).value.Count -gt 0) {
    $solId = ($sol.Body | ConvertFrom-Json).value[0].solutionid
    Write-Host "SKIP solution $SolutionUniqueName (already exists)" -ForegroundColor DarkGray
  } else {
    [System.IO.File]::WriteAllText($bodyFile, (@{
      uniquename = $SolutionUniqueName
      friendlyname = $SolutionFriendlyName
      description = 'Exhibitions Roadmap (dataverse-pmo): locations, galleries, projects, stage gates, RAID log, expenses (schema/model.json) + the code app. See gallery-portfolio-dataverse repo.'
      'publisherid@odata.bind' = "/publishers($pubId)"
    } | ConvertTo-Json -Compress))
    $r = Invoke-Api POST "$API/solutions" -BodyFile $bodyFile
    if ($r.Status -ge 400 -or $r.Status -eq 0) { throw "Failed creating solution ${SolutionUniqueName}: $($r.Body)" }
    $sol = Invoke-Api GET $solFilter
    if ($sol.Status -ne 200 -or ($sol.Body | ConvertFrom-Json).value.Count -eq 0) { throw "Solution created but could not be re-read: $($sol.Body)" }
    $solId = ($sol.Body | ConvertFrom-Json).value[0].solutionid
    Write-Host "OK   solution $SolutionUniqueName  ($solId)" -ForegroundColor Green
  }
}

# --- phase Components: add schema components to the solution (idempotent) -----------------------
if ($doComponents) {
  if (-not $solId) {
    $sol = Invoke-Api GET "$API/solutions?`$filter=uniquename eq '$SolutionUniqueName'&`$select=solutionid,uniquename"
    if ($sol.Status -ne 200 -or ($sol.Body | ConvertFrom-Json).value.Count -eq 0) { throw "Solution $SolutionUniqueName not found — run ensure-solution.ps1 -Phase Container first. $($sol.Body)" }
    $solId = ($sol.Body | ConvertFrom-Json).value[0].solutionid
  }

  # componenttype values, resolved live from the solutioncomponent.componenttype picklist
  # (Entity=1, Attribute=2, Relationship=3, Option Set=9 on a current environment — but read live)
  $ctResp = Invoke-Api GET "$API/EntityDefinitions(LogicalName='solutioncomponent')/Attributes(LogicalName='componenttype')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?`$expand=OptionSet"
  if ($ctResp.Status -ne 200) { throw "Could not read the componenttype optionset: $($ctResp.Body)" }
  $ctByLabel = @{}
  foreach ($o in ($ctResp.Body | ConvertFrom-Json).OptionSet.Options) {
    $ctByLabel[$o.Label.LocalizedLabels[0].Label] = [int]$o.Value
  }
  function Get-ComponentType([string[]]$LabelPatterns) {
    foreach ($p in $LabelPatterns) {
      $hit = $ctByLabel.GetEnumerator() | Where-Object { $_.Key -match $p } | Select-Object -First 1
      if ($hit) { return $hit.Value }
    }
    throw "No componenttype option matching [$($LabelPatterns -join ' | ')] in optionset. Available: $($ctByLabel.Keys -join ', ')"
  }
  $ctEntity = Get-ComponentType @('^Entity$')
  $ctAttribute = Get-ComponentType @('^Attribute$')
  # relationships are added as "Entity Relationship" (type 10); plain "Relationship" (3) is rejected by AddSolutionComponent
  $ctRelationship = Get-ComponentType @('^Entity Relationship$')
  $ctOptionSet = Get-ComponentType @('^Option ?Set$', '^Global Option', 'OptionSet')

  $added = 0; $skipped = 0
  function Add-ToSolution([string]$Label, [int]$ComponentType, [string]$ObjectId) {
    $existing = Invoke-Api GET "$API/solutioncomponents?`$filter=_solutionid_value eq $script:solId and objectid eq '$ObjectId'&`$select=solutioncomponentid&`$top=1"
    if ($existing.Status -eq 200 -and ($existing.Body | ConvertFrom-Json).value.Count -gt 0) {
      Write-Host "SKIP $Label  (already in solution)" -ForegroundColor DarkGray
      $script:skipped++
      return
    }
    [System.IO.File]::WriteAllText($script:bodyFile, (@{
      SolutionUniqueName = $SolutionUniqueName
      ComponentType = $ComponentType
      ComponentId = $ObjectId
      AddRequiredComponents = $false
    } | ConvertTo-Json -Compress))
    $r = Invoke-Api POST "$API/AddSolutionComponent" -BodyFile $script:bodyFile
    if ($r.Status -ge 400 -or $r.Status -eq 0) { throw "AddSolutionComponent failed for $Label ($ObjectId): $($r.Body)" }
    Write-Host "OK   + $Label" -ForegroundColor Green
    $script:added++
  }
  $script:solId = $solId
  $script:bodyFile = $bodyFile

  foreach ($c in $model.choices) {
    $r = Invoke-Api GET "$API/GlobalOptionSetDefinitions(Name='$($c.name)')?`$select=MetadataId,Name"
    if ($r.Status -ne 200) { throw "Choice $($c.name) not deployed yet — run deploy-schema.ps1 first. $($r.Body)" }
    Add-ToSolution "Choice $($c.name)" $ctOptionSet ($r.Body | ConvertFrom-Json).MetadataId
  }

  foreach ($t in $model.tables) {
    $r = Invoke-Api GET "$API/EntityDefinitions(LogicalName='$($t.schemaName)')?`$select=MetadataId,SchemaName"
    if ($r.Status -ne 200) { throw "Table $($t.schemaName) not deployed yet — run deploy-schema.ps1 first. $($r.Body)" }
    Add-ToSolution "Table $($t.schemaName)" $ctEntity ($r.Body | ConvertFrom-Json).MetadataId

    $attrNames = @($t.primaryName.schemaName)
    foreach ($a in $t.attributes) { $attrNames += $a.schemaName }
    foreach ($rel in $model.relationships) { if ($rel.referencing -eq $t.schemaName) { $attrNames += $rel.lookupLogical } }
    foreach ($attr in $attrNames) {
      $r = Invoke-Api GET "$API/EntityDefinitions(LogicalName='$($t.schemaName)')/Attributes(LogicalName='$attr')?`$select=MetadataId,LogicalName"
      if ($r.Status -ne 200) { throw "Attribute $($t.schemaName).$attr not found — deploy first. $($r.Body)" }
      Add-ToSolution "Column $($t.schemaName).$attr" $ctAttribute ($r.Body | ConvertFrom-Json).MetadataId
    }
  }

  foreach ($rel in $model.relationships) {
    $r = Invoke-Api GET "$API/RelationshipDefinitions?`$filter=SchemaName eq '$($rel.schemaName)'&`$select=MetadataId,SchemaName"
    if ($r.Status -ne 200 -or ($r.Body | ConvertFrom-Json).value.Count -eq 0) { throw "Relationship $($rel.schemaName) not found — deploy first. $($r.Body)" }
    Add-ToSolution "Relationship $($rel.schemaName)" $ctRelationship ($r.Body | ConvertFrom-Json).value[0].MetadataId
  }

  Write-Host ""
  Write-Host "Components: added $added, skipped (already in solution): $skipped." -ForegroundColor Cyan
}

Write-Host ""
Write-Host "Solution '$SolutionUniqueName' packages this project. Next: build the code app and associate it with this solution (docs/code-app-quickstart.md), then export via pac for ALM (alm/README.md)." -ForegroundColor Cyan
