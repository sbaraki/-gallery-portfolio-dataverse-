<#
.SYNOPSIS
  Web API transport for the ps1 scripts in this folder: the browser bridge when GP_BRIDGE_TOKEN
  is set, otherwise the Dataverse CLI (`dataverse api request`). Dot-source from any script:

    . (Join-Path $PSScriptRoot 'api.ps1')

  Invoke-Api returns [pscustomobject]@{ Status = <int>; Body = <string> }:
    - bridge mode: Status is the real HTTP status (404 etc. come through as-is), Body is the response text;
    - CLI mode: Status 200 on success, Status 0 when `dataverse` exited non-zero (Body then holds the error payload).
  Status 0 also means "transport error" in bridge mode (bridge down / no tab connected).
  See tools/browser-bridge/README.md for how to run the bridge.
#>

$script:GPBridgeToken = $env:GP_BRIDGE_TOKEN

function Test-Bridge {
  return -not [string]::IsNullOrWhiteSpace($script:GPBridgeToken)
}

function Invoke-Api {
  param(
    [string]$Method = 'GET',
    [string]$Path,
    [string]$BodyFile = '',
    [hashtable]$Headers = @{}
  )
  if (Test-Bridge) {
    $apiCli = Join-Path $PSScriptRoot '..' 'tools' 'browser-bridge' 'api.cjs'
    $argList = @($apiCli, $Method, $Path)
    if ($BodyFile) { $argList += @('--body-file', $BodyFile) }
    foreach ($k in $Headers.Keys) { $argList += @('--header', "$k`: $($Headers[$k])") }
    $out = node @argList 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) { return [pscustomobject]@{ Status = 0; Body = $out } }
    $envelope = $out | ConvertFrom-Json
    return [pscustomobject]@{ Status = [int]$envelope.status; Body = [string]$envelope.body }
  }
  if (-not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
    throw "No transport available: GP_BRIDGE_TOKEN is not set and the Dataverse CLI is not installed. Either npm install -g @microsoft/dataverse, or run the browser bridge (tools/browser-bridge/README.md)."
  }
  $argList = @('api', 'request', '--target', 'dataverse', '--method', $Method, '--path', $Path)
  if ($BodyFile) { $argList += @('--body-file', $BodyFile) }
  $out = dataverse @argList 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) { return [pscustomobject]@{ Status = 0; Body = $out } }
  return [pscustomobject]@{ Status = 200; Body = $out }
}
