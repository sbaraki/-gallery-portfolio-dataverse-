<#
.SYNOPSIS
  Connects Microsoft Entra groups to Exhibitions Roadmap: everyone in the Admins group is an admin, everyone in
  the Members group is a member. Give one or both. A group can be a security group or a Microsoft 365 group
  (every Teams team is one: its object id is the groupId in the team's link). After this, giving someone access is just adding them
  to a group (Entra / M365 admin); nobody edits Dataverse users or roles by hand.

.DESCRIPTION
  For each group, idempotently:
    1. a Dataverse group team bound to the group's object id, in the root business unit: teamtype 2 (Entra
       security group) or 3 (Microsoft 365 group, members only: the group's guests get nothing);
    2. that team holds two roles: App Opener (Microsoft's minimum to run an app) and the matching
       Exhibitions Roadmap role (shipped in the dataverse-pmo solution: ensure-security.ps1 in DEV, release.ps1
       to PROD).
  It also switches on the environment's audit log (every change: who, when, old -> new values).

  What this changes is environment data (teams, role assignments, one setting), never solution metadata.
  PROD needs the explicit -AllowProduction flag. Someone who is in both groups is an admin.
  Members join a group team (and get its roles) the first time they open the app after being added to the group.

  Still manual (docs/security.md): share the app with both groups (make.powerapps.com > Exhibitions Roadmap >
  Share), and Power Apps licences for every user.

.EXAMPLE
  ./scripts/setup-access.ps1 -AdminGroupId <guid> -MemberGroupId <guid>                          # DEV
  ./scripts/setup-access.ps1 -Env prod -AllowProduction -AdminGroupId <guid> -MemberGroupId <guid> # PROD
  ./scripts/setup-access.ps1 -Env prod -AllowProduction -MemberGroupId <guid> -MemberGroupType m365 # a Teams team as members
#>
param(
  [guid]$AdminGroupId,
  [guid]$MemberGroupId,
  [ValidateSet("security", "m365")][string]$AdminGroupType = "security",
  [ValidateSet("security", "m365")][string]$MemberGroupType = "security",
  [string]$Env = "dev",
  [string]$AdminTeamName = "Exhibitions Roadmap Admins",
  [string]$MemberTeamName = "Exhibitions Roadmap Members",
  [switch]$AllowProduction
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$API = '/api/data/v9.2'
. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$targetUrl = Resolve-EnvUrl $Env
if ((Test-ProdUrl $targetUrl) -and -not $AllowProduction) { throw "setup-access.ps1: PROD needs -AllowProduction." }
$active = Get-ActiveEnvUrl
if ($active -and $active -ne $targetUrl) { throw "The active transport points at $active, not $targetUrl. Switch first (GP_ENV with the bridge, or dataverse auth select)." }
if (-not $AdminGroupId -and -not $MemberGroupId) { throw "Give -AdminGroupId, -MemberGroupId, or both." }
if ($AdminGroupId -and $AdminGroupId -eq $MemberGroupId) { throw "Use two different groups." }
Write-Host "== Exhibitions Roadmap access -> $targetUrl ==" -ForegroundColor Cyan

$security = Get-Content (Join-Path $root 'schema' 'security.json') -Raw | ConvertFrom-Json
$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-access-body.json'
function Get-Json($r, [string]$what) {
  if ($r.Status -ne 200) { throw "$what failed (status $($r.Status)): $($r.Body)" }
  return $r.Body | ConvertFrom-Json
}
function Send-Json([string]$Method, [string]$Path, $Body) {
  [System.IO.File]::WriteAllText($bodyFile, ($Body | ConvertTo-Json -Depth 20 -Compress))
  $r = Invoke-Api $Method $Path -BodyFile $bodyFile
  if ($r.Status -ge 400 -or $r.Status -eq 0) { throw "$Method $Path failed (status $($r.Status)): $($r.Body)" }
  return $r
}

$me = Get-Json (Invoke-Api GET "$API/WhoAmI") 'WhoAmI'
$bu = (Get-Json (Invoke-Api GET "$API/businessunits?`$filter=_parentbusinessunitid_value eq null&`$select=businessunitid") 'Reading the root business unit').value[0].businessunitid

function Get-RoleId([string]$name) {
  $r = (Get-Json (Invoke-Api GET "$API/roles?`$select=roleid&`$filter=name eq '$name' and _businessunitid_value eq $bu") "Finding role $name").value
  if ($r.Count -eq 0) { throw "Role '$name' not found in $targetUrl. DEV: run ensure-security.ps1. PROD: release the solution first (release.ps1)." }
  return $r[0].roleid
}

function Set-GroupTeam([guid]$GroupId, [string]$GroupType, [string]$TeamName, [string[]]$RoleNames) {
  # Security group: teamtype 2, everyone in it. Microsoft 365 group: teamtype 3, membershiptype 1 = members only (no guests).
  $teamType = if ($GroupType -eq "m365") { 3 } else { 2 }
  $membership = if ($GroupType -eq "m365") { 1 } else { 0 }
  $q = "$API/teams?`$select=teamid,name&`$filter=teamtype eq $teamType and azureactivedirectoryobjectid eq $GroupId"
  $team = (Get-Json (Invoke-Api GET $q) "Finding the team for $GroupId").value
  if ($team.Count -eq 0) {
    Send-Json POST "$API/teams" @{
      name = $TeamName; teamtype = $teamType; membershiptype = $membership; azureactivedirectoryobjectid = "$GroupId"
      'businessunitid@odata.bind' = "/businessunits($bu)"; 'administratorid@odata.bind' = "/systemusers($($me.UserId))"
    } | Out-Null
    $team = (Get-Json (Invoke-Api GET $q) "Re-reading the team for $GroupId").value
    Write-Host "OK   group team '$TeamName' -> $GroupType group $GroupId" -ForegroundColor Green
  } else { Write-Host "SKIP group team '$($team[0].name)' (exists)" -ForegroundColor DarkGray }
  $teamId = $team[0].teamid
  $held = (Get-Json (Invoke-Api GET "$API/teams($teamId)/teamroles_association?`$select=name") "Reading roles of $TeamName").value.name
  foreach ($rn in $RoleNames) {
    if ($held -contains $rn) { Write-Host "SKIP $TeamName has $rn" -ForegroundColor DarkGray; continue }
    $roleId = Get-RoleId $rn
    Send-Json POST "$API/teams($teamId)/teamroles_association/`$ref" @{ '@odata.id' = "$targetUrl$API/roles($roleId)" } | Out-Null
    Write-Host "OK   $TeamName + $rn" -ForegroundColor Green
  }
}

if ($AdminGroupId) { Set-GroupTeam $AdminGroupId $AdminGroupType $AdminTeamName @($security.baseRole, $security.roles.admin.name) }
if ($MemberGroupId) { Set-GroupTeam $MemberGroupId $MemberGroupType $MemberTeamName @($security.baseRole, $security.roles.member.name) }

$org = (Get-Json (Invoke-Api GET "$API/organizations?`$select=organizationid,isauditenabled") 'Reading the organization').value[0]
if (-not $org.isauditenabled) {
  Send-Json PATCH "$API/organizations($($org.organizationid))" @{ isauditenabled = $true } | Out-Null
  Write-Host "OK   environment audit log on" -ForegroundColor Green
} else { Write-Host "SKIP environment audit log (on)" -ForegroundColor DarkGray }

Write-Host ""
Write-Host "Done. Still to do once (docs/security.md): share the app with the group(s) (untick the email invitation to stay quiet); check licences." -ForegroundColor Cyan
