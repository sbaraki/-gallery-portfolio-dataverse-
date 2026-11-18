<#
.SYNOPSIS
  Shared environment resolution and PROD guards (pattern adapted from the
  exhibition-pmo repo). Dot-source from any script in this folder:

    . (Join-Path $PSScriptRoot 'env.ps1')

  Rules (see docs/deployment-guide.md#environments and alm/README.md):
  - DEV  ts-htg-project-dev.crm3.dynamics.com  : all iteration (schema, seed, app)
  - PROD exhibitions.crm3.dynamics.com       : managed; reviewed solution imports only
  - Schema/seed/reset scripts are DEV-only and refuse PROD outright.
  - Read-only verification may target PROD only with an explicit -AllowProduction
    flag; the flag is a guard, not conversational authorization.
#>

$script:DEV_URL  = 'https://ts-htg-project-dev.crm3.dynamics.com'
$script:PROD_URL = 'https://exhibitions.crm3.dynamics.com'

<# The solution in DEV that packages this project (schema + the code app + flows), separate from
   any other app in the environment. Created in the maker portal with friendly name "dataverse-pmo"
   (uniquename `dataversepmo`, publisher ram2); ensure-solution.ps1 creates it if missing (publisher
   from schema/model.json publisherPrefix); verify-env.ps1 checks it. pac commands take the
   uniquename: e.g. `pac code push -s dataversepmo`. #>
$script:SOLUTION_UNIQUENAME = 'dataversepmo'

<# Resolve an alias ('dev'/'prod') or pass through a full URL. Defaults to DEV. #>
function Resolve-EnvUrl {
  param([string]$Env = 'dev')
  $v = if ([string]::IsNullOrWhiteSpace($Env)) { 'dev' } else { $Env.Trim().TrimEnd('/') }
  if ($v -ieq 'dev')  { return $script:DEV_URL }
  if ($v -ieq 'prod') { return $script:PROD_URL }
  if ($v -match '^https?://') { return $v }
  throw "Unknown environment '$Env'. Use 'dev', 'prod', or a full https:// URL."
}

function Test-ProdUrl {
  param([string]$Url)
  if ([string]::IsNullOrWhiteSpace($Url)) { return $false }
  return ($Url.TrimEnd('/') -eq $script:PROD_URL)
}

<# URL of the currently active transport target: the browser-bridge origin when GP_BRIDGE_TOKEN is set
   (GP_ENV, default dev), else the active `dataverse auth` profile, or $null if it cannot be parsed. #>
function Get-ActiveEnvUrl {
  if ($env:GP_BRIDGE_TOKEN) {
    $gpEnv = if ([string]::IsNullOrWhiteSpace($env:GP_ENV)) { 'dev' } else { $env:GP_ENV }
    return Resolve-EnvUrl $gpEnv
  }
  $out = dataverse auth who 2>&1 | Out-String
  $m = [regex]::Match($out, 'https?://[^\s"''<>]+')
  if ($m.Success) { return $m.Value.TrimEnd('/') }
  return $null
}

<# Hard guard for mutating scripts: never run against PROD. #>
function Assert-DevOnly {
  param([string]$Url, [string]$Command)
  if (Test-ProdUrl $Url) {
    throw "$Command must never run against PROD ($script:PROD_URL). Schema/seed changes are DEV-only; PROD is updated via reviewed solution imports (alm/README.md)."
  }
  $active = Get-ActiveEnvUrl
  if ($active -and (Test-ProdUrl $active)) {
    throw "${Command}: the active transport target points at PROD ($active). Switch to DEV first (dataverse auth create --environment $script:DEV_URL, or GP_ENV=dev with the browser bridge)."
  }
}

<# Guard for read-only scripts: PROD allowed only with an explicit flag. #>
function Assert-VerifyTarget {
  param([string]$Url, [string]$Command, [switch]$AllowProduction)
  if ((Test-ProdUrl $Url) -and -not $AllowProduction) {
    throw "${Command}: targeting PROD ($script:PROD_URL) requires the explicit -AllowProduction flag. Confirm the target and caller first: dataverse auth who + WhoAmI."
  }
}
