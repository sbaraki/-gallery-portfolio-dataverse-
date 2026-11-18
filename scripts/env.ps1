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

<# URL of the currently active `dataverse auth` profile, or $null if it cannot be parsed. #>
function Get-ActiveEnvUrl {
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
    throw "$Command: the active auth profile points at PROD ($active). Switch to the DEV profile first (dataverse auth create --environment $script:DEV_URL)."
  }
}

<# Guard for read-only scripts: PROD allowed only with an explicit flag. #>
function Assert-VerifyTarget {
  param([string]$Url, [string]$Command, [switch]$AllowProduction)
  if ((Test-ProdUrl $Url) -and -not $AllowProduction) {
    throw "$Command: targeting PROD ($script:PROD_URL) requires the explicit -AllowProduction flag. Confirm the target and caller first: dataverse auth who + WhoAmI."
  }
}
