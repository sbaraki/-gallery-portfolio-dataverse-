<#
.SYNOPSIS
  Builds the Exhibitions Roadmap security in DEV: the Admin and Member security roles (exact privileges from
  schema/security.json), packaged into the dataverse-pmo solution so a release carries them to PROD, plus
  auditing on every muse_ table and on the environment.

.DESCRIPTION
  Idempotent; safe to re-run after any change to schema/security.json or schema/model.json:
    1. node scripts/security-plan.mjs (validates the plan, writes schema/generated/security.json)
    2. each role: create in the root business unit if missing, then ReplacePrivilegesRole with the plan
       (the role ends up with exactly the planned privileges, nothing left over from earlier runs)
    3. add each role to the solution (component type Role)
    4. auditing: turn on IsAuditEnabled for each muse_ table (PUT of the table definition), publish,
       and turn on the environment's audit switch (organization.isauditenabled)

  Users get access through scripts/setup-access.ps1 (Entra security groups -> group teams -> roles), never by
  editing roles by hand: a hand edit in DEV is overwritten here, and PROD's roles are managed (read-only).
  DEV-only: PROD receives the roles inside the managed solution (scripts/release.ps1).
  Transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI (scripts/api.ps1).
#>
param(
  [string]$EnvironmentUrl = "",
  [string]$Env = "dev",
  [switch]$SkipAudit
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$API = '/api/data/v9.2'
. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$targetUrl = if ([string]::IsNullOrWhiteSpace($EnvironmentUrl)) { Resolve-EnvUrl $Env } else { $EnvironmentUrl.Trim().TrimEnd('/') }
Assert-DevOnly $targetUrl 'ensure-security.ps1'
Write-Host "== Exhibitions Roadmap security (roles + auditing) -> $targetUrl ==" -ForegroundColor Cyan

node (Join-Path $PSScriptRoot 'security-plan.mjs')
if ($LASTEXITCODE -ne 0) { throw "security-plan.mjs failed: fix schema/security.json first." }
$plan = Get-Content (Join-Path $root 'schema' 'generated' 'security.json') -Raw | ConvertFrom-Json
$model = Get-Content (Join-Path $root 'schema' 'model.json') -Raw | ConvertFrom-Json
$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-security-body.json'

function Get-Json($r, [string]$what) {
  if ($r.Status -ne 200) { throw "$what failed (status $($r.Status)): $($r.Body)" }
  return $r.Body | ConvertFrom-Json
}
function Send-Json([string]$Method, [string]$Path, $Body, [hashtable]$Headers = @{}) {
  [System.IO.File]::WriteAllText($bodyFile, ($Body | ConvertTo-Json -Depth 100 -Compress))
  $r = Invoke-Api $Method $Path -BodyFile $bodyFile -Headers $Headers
  if ($r.Status -ge 400 -or $r.Status -eq 0) { throw "$Method $Path failed (status $($r.Status)): $($r.Body)" }
  return $r
}

# --- root business unit ---------------------------------------------------------------------------
$bu = (Get-Json (Invoke-Api GET "$API/businessunits?`$filter=_parentbusinessunitid_value eq null&`$select=businessunitid,name") 'Reading the root business unit').value[0]
Write-Host "Root business unit: $($bu.name) ($($bu.businessunitid))" -ForegroundColor DarkGray

# --- privilege ids, once for all roles ---------------------------------------------------------------
$names = @($plan.roles | ForEach-Object { $_.privileges.name } | Sort-Object -Unique)
$privId = @{}
for ($i = 0; $i -lt $names.Count; $i += 20) {
  $chunk = $names[$i..([Math]::Min($i + 19, $names.Count - 1))]
  $filter = ($chunk | ForEach-Object { "name eq '$_'" }) -join ' or '
  foreach ($p in (Get-Json (Invoke-Api GET "$API/privileges?`$select=privilegeid,name&`$filter=$filter") 'Reading privileges').value) { $privId[$p.name] = $p.privilegeid }
}
$missing = $names | Where-Object { -not $privId.ContainsKey($_) }
if ($missing) { throw "Privileges not found (is the schema deployed? run deploy-schema.ps1): $($missing -join ', ')" }

# --- solution component type for roles, read live ------------------------------------------------------
$ct = Get-Json (Invoke-Api GET "$API/EntityDefinitions(LogicalName='solutioncomponent')/Attributes(LogicalName='componenttype')/Microsoft.Dynamics.CRM.PicklistAttributeMetadata?`$expand=OptionSet") 'Reading component types'
$ctRole = ($ct.OptionSet.Options | Where-Object { $_.Label.LocalizedLabels[0].Label -eq 'Role' } | Select-Object -First 1).Value
if (-not $ctRole) { throw "No 'Role' solution component type found." }
$sol = (Get-Json (Invoke-Api GET "$API/solutions?`$filter=uniquename eq '$($script:SOLUTION_UNIQUENAME)'&`$select=solutionid") 'Reading the solution').value[0]
if (-not $sol) { throw "Solution $($script:SOLUTION_UNIQUENAME) not found: run deploy-schema.ps1 first." }

# --- roles ---------------------------------------------------------------------------------------------
foreach ($role in $plan.roles) {
  $q = "$API/roles?`$select=roleid,name&`$filter=name eq '$($role.name)' and _businessunitid_value eq $($bu.businessunitid)"
  $existing = (Get-Json (Invoke-Api GET $q) "Finding role $($role.name)").value
  if ($existing.Count -gt 0) {
    $roleId = $existing[0].roleid
    Write-Host "SKIP create role $($role.name) (exists)" -ForegroundColor DarkGray
  } else {
    Send-Json POST "$API/roles" @{ name = $role.name; description = $role.description; 'businessunitid@odata.bind' = "/businessunits($($bu.businessunitid))" } | Out-Null
    $roleId = (Get-Json (Invoke-Api GET $q) "Re-reading role $($role.name)").value[0].roleid
    Write-Host "OK   created role $($role.name) ($roleId)" -ForegroundColor Green
  }
  $privs = @($role.privileges | ForEach-Object { @{ PrivilegeId = $privId[$_.name]; Depth = $_.depth; BusinessUnitId = $bu.businessunitid } })
  Send-Json POST "$API/roles($roleId)/Microsoft.Dynamics.CRM.ReplacePrivilegesRole" @{ Privileges = $privs } | Out-Null
  Write-Host "OK   $($role.name): $($privs.Count) privileges set" -ForegroundColor Green

  $inSol = Get-Json (Invoke-Api GET "$API/solutioncomponents?`$filter=_solutionid_value eq $($sol.solutionid) and objectid eq $roleId&`$select=solutioncomponentid&`$top=1") 'Checking the solution'
  if ($inSol.value.Count -eq 0) {
    Send-Json POST "$API/AddSolutionComponent" @{ SolutionUniqueName = $script:SOLUTION_UNIQUENAME; ComponentType = $ctRole; ComponentId = $roleId; AddRequiredComponents = $false } | Out-Null
    Write-Host "OK   + role $($role.name) in $($script:SOLUTION_UNIQUENAME)" -ForegroundColor Green
  }
}

# --- auditing ------------------------------------------------------------------------------------------
if (-not $SkipAudit) {
  foreach ($t in $model.tables) {
    $wantAudit = ($t.audit -ne $false)
    $def = Get-Json (Invoke-Api GET "$API/EntityDefinitions(LogicalName='$($t.schemaName)')") "Reading $($t.schemaName)"
    if ([bool]$def.IsAuditEnabled.Value -eq $wantAudit) {
      Write-Host "SKIP audit $($t.schemaName) ($(if ($wantAudit) { 'on' } else { 'off' }))" -ForegroundColor DarkGray
      continue
    }
    $def.IsAuditEnabled.Value = $wantAudit
    $def.PSObject.Properties.Remove('@odata.context')
    Send-Json PUT "$API/EntityDefinitions($($def.MetadataId))" $def @{ 'MSCRM.MergeLabels' = 'true' } | Out-Null
    Write-Host "OK   audit $(if ($wantAudit) { 'on' } else { 'off' }): $($t.schemaName)" -ForegroundColor Green
  }
  Send-Json POST "$API/PublishXml" @{ ParameterXml = '<importexportxml><entities/></importexportxml>' } | Out-Null
  $org = (Get-Json (Invoke-Api GET "$API/organizations?`$select=organizationid,isauditenabled") 'Reading the organization').value[0]
  if (-not $org.isauditenabled) {
    Send-Json PATCH "$API/organizations($($org.organizationid))" @{ isauditenabled = $true } | Out-Null
    Write-Host "OK   environment auditing switched on" -ForegroundColor Green
  } else { Write-Host "SKIP environment auditing (on)" -ForegroundColor DarkGray }
}

Write-Host ""
Write-Host "Roles ready in DEV. Give people access with scripts/setup-access.ps1 (security groups); ship the roles to PROD with scripts/release.ps1." -ForegroundColor Cyan
