<#
.SYNOPSIS
  Deletes retired gate-requirement rows (the old requirements workflow) from the Exhibitions Roadmap tables.

.DESCRIPTION
  The app model is now Gates hold Scope hold Subtasks. Legacy muse_gatecriterion rows — those with NO
  muse_deliverablestatus (Scope status) — belong to the retired requirements workflow and are deleted here,
  children first:
    1. muse_comment rows targeting them (muse_targettype = 100000001, the Requirement target)
    2. muse_requirementcriterion subtasks whose parent is one of them
    3. the _muse_criterionid_value lookup on muse_raiditem / muse_expense rows that reference them (cleared, not deleted)
    4. the muse_gatecriterion rows themselves

  DEV-only (Assert-DevOnly): PROD is updated via reviewed solution imports, never by scripts.
  Supports -WhatIf: run `.\scripts\remove-requirements.ps1 -WhatIf` first to see the counts, then again without
  -WhatIf to execute. Transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI (scripts/api.ps1).
#>
[CmdletBinding(SupportsShouldProcess)]
param(
  [string]$Env = "dev"
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent

. (Join-Path $PSScriptRoot 'env.ps1')
. (Join-Path $PSScriptRoot 'api.ps1')
$API = '/api/data/v9.2'
$targetUrl = Resolve-EnvUrl $Env
Assert-DevOnly $targetUrl 'remove-requirements.ps1'
Write-Host "Target environment: $targetUrl (DEV-only script)" -ForegroundColor Yellow
Write-Host "Transport: $(if (Test-Bridge) { 'browser bridge (GP_BRIDGE_TOKEN set)' } else { 'Dataverse CLI' })" -ForegroundColor Yellow

if (-not (Test-Bridge) -and -not (Get-Command dataverse -ErrorAction SilentlyContinue)) {
  throw "No transport: GP_BRIDGE_TOKEN not set and Dataverse CLI not found. Install @microsoft/dataverse or run the browser bridge (tools/browser-bridge/README.md)."
}

function Get-Rows([string]$path) {
  $resp = Invoke-Api GET "$API/$path"
  if ($resp.Status -ne 200) { throw "GET $path failed ($($resp.Status)): $($resp.Body)" }
  $json = $resp.Body | ConvertFrom-Json
  return @($json.value)
}

Write-Host "== Retired gate-requirement cleanup ==" -ForegroundColor Cyan

# 1. The legacy rows: gate criteria with no Scope status.
$legacy = Get-Rows "muse_gatecriterions?`$select=muse_gatecriterionid,muse_name&`$filter=muse_deliverablestatus eq null"
$legacyIds = @($legacy | ForEach-Object { $_.muse_gatecriterionid })
Write-Host "Legacy gate-requirement rows (no Scope status): $($legacyIds.Count)" -ForegroundColor Yellow
if ($legacyIds.Count -eq 0) { Write-Host "Nothing to do." -ForegroundColor Green; return }
foreach ($r in $legacy) { Write-Host "  - $($r.muse_name) ($($r.muse_gatecriterionid))" }
$inLegacy = { param($id) return $legacyIds -contains $id }

# 2. Children: comments targeting them, subtasks under them, lookups pointing at them.
$comments = @(Get-Rows "muse_comments?`$select=muse_commentid,muse_targettype,muse_targetid&`$filter=muse_targettype eq 100000001" | Where-Object { & $inLegacy $_.muse_targetid })
$subtasks = @(Get-Rows "muse_requirementcriterions?`$select=muse_requirementcriterionid,_muse_requirementid_value" | Where-Object { & $inLegacy $_._muse_requirementid_value })
$raidRefs = @(Get-Rows "muse_raiditems?`$select=muse_raiditemid,_muse_criterionid_value" | Where-Object { & $inLegacy $_._muse_criterionid_value })
$expenseRefs = @(Get-Rows "muse_expenses?`$select=muse_expenseid,_muse_criterionid_value" | Where-Object { & $inLegacy $_._muse_criterionid_value })
Write-Host "Children to remove/clear: $($comments.Count) comments, $($subtasks.Count) subtasks, $($raidRefs.Count) RAID links, $($expenseRefs.Count) expense links" -ForegroundColor Yellow

# 3. Delete children first, then the rows themselves. Every mutating call honors -WhatIf.
foreach ($c in $comments) {
  if ($PSCmdlet.ShouldProcess("comment $($c.muse_commentid)", "Delete")) {
    $resp = Invoke-Api DELETE "$API/muse_comments($($c.muse_commentid))"
    if ($resp.Status -notin 200, 204) { throw "DELETE comment $($c.muse_commentid) failed ($($resp.Status)): $($resp.Body)" }
  }
}
foreach ($s in $subtasks) {
  if ($PSCmdlet.ShouldProcess("subtask $($s.muse_requirementcriterionid)", "Delete")) {
    $resp = Invoke-Api DELETE "$API/muse_requirementcriterions($($s.muse_requirementcriterionid))"
    if ($resp.Status -notin 200, 204) { throw "DELETE subtask $($s.muse_requirementcriterionid) failed ($($resp.Status)): $($resp.Body)" }
  }
}
$bodyFile = Join-Path ([System.IO.Path]::GetTempPath()) 'muse-clear-lookup.json'
[System.IO.File]::WriteAllText($bodyFile, '{ "_muse_criterionid_value": null }')
foreach ($r in $raidRefs) {
  if ($PSCmdlet.ShouldProcess("raid item $($r.muse_raiditemid)", "Clear criterion link")) {
    $resp = Invoke-Api PATCH "$API/muse_raiditems($($r.muse_raiditemid))" -BodyFile $bodyFile
    if ($resp.Status -notin 200, 204) { throw "PATCH raid item $($r.muse_raiditemid) failed ($($resp.Status)): $($resp.Body)" }
  }
}
foreach ($e in $expenseRefs) {
  if ($PSCmdlet.ShouldProcess("expense $($e.muse_expenseid)", "Clear criterion link")) {
    $resp = Invoke-Api PATCH "$API/muse_expenses($($e.muse_expenseid))" -BodyFile $bodyFile
    if ($resp.Status -notin 200, 204) { throw "PATCH expense $($e.muse_expenseid) failed ($($resp.Status)): $($resp.Body)" }
  }
}
foreach ($id in $legacyIds) {
  if ($PSCmdlet.ShouldProcess("gate criterion $id", "Delete")) {
    $resp = Invoke-Api DELETE "$API/muse_gatecriterions($id)"
    if ($resp.Status -notin 200, 204) { throw "DELETE gate criterion $id failed ($($resp.Status)): $($resp.Body)" }
  }
}

Write-Host "Done: $($legacyIds.Count) legacy rows processed (run with -WhatIf to preview only)." -ForegroundColor Green
Write-Host "Remember: regenerate the sample data (cd code-app && npm run sample) if the seed changes to match." -ForegroundColor Yellow
