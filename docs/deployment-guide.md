# Deployment guide

## Environments

One home for environment URLs (shared with the `exhibition-pmo` project):

| Alias | URL | Use |
|---|---|---|
| DEV | https://ts-htg-project-dev.crm3.dynamics.com | All iteration: schema deploy, seed, verify, app testing. Portal environment id `17188f6d-4198-eb4e-9baf-fcb9e49785f3`; WhoAmI OrganizationId `05e099db-27d9-f111-84db-6045bd5bd6f2` (pin with `-ExpectOrgId`) — same environment, two ids |
| PROD | https://exhibitions.crm3.dynamics.com | Managed environment; receives managed releases from `scripts/release.ps1` only |

**Opening the app (Exhibitions Roadmap) in DEV:** use the player link,
https://apps.powerapps.com/play/e/17188f6d-4198-eb4e-9baf-fcb9e49785f3/app/057e040a-87cf-408f-87a6-f70fcdf86d59.
The org URL above opens model-driven apps only, and none of ours remain (the old Exhibitions App was retired
from DEV and PROD on 2026-11-20). No environment setting makes a code app the landing app, so share the player link.

**Opening the app in PROD** (managed `dataversepmo`, first installed 1.0.0.0 on 2026-11-20; see `alm/ledgers/deployed.prod.json`):
https://apps.powerapps.com/play/e/eb1ba2eb-9ee4-ee06-8a79-73af45594df5/app/49163b53-733c-437f-bf91-5fae500a262f

Rules: every mutating script targets **DEV only** — `deploy-schema.ps1`, `seed-data.ps1` and
`reset-schema.ps1` resolve `-Env dev|prod|<url>` (default `dev`) through `scripts/env.ps1` and
**refuse a PROD target** (they also refuse to run while the active auth profile is PROD);
`reset-schema.ps1` is destructive and has no PROD path at all. `remove-requirements.ps1` is likewise DEV-only and destructive: it deletes the retired legacy `muse_gatecriterion` rows (those with no Scope status) and their children — run `.\scripts\remove-requirements.ps1 -WhatIf` first to see the counts, then again without `-WhatIf` to execute. `verify-env.ps1` is read-only and may
target PROD only with an explicit `-AllowProduction` flag. Before any environment operation, confirm
the target and caller with `dataverse auth who` + a `WhoAmI` call. PROD changes go through ALM — see
[`alm/README.md`](../alm/README.md) for settings, ledgers and the release flow.

## Prerequisites

| Requirement | Check |
|---|---|
| Node.js 20+ | `node --version` |
| PowerShell 7 (recommended) or Windows PowerShell 5.1 | `pwsh --version` |
| Transport: Dataverse CLI (preview) **or** the browser bridge | `npm install -g @microsoft/dataverse`, or see [Transport: browser bridge](#transport-browser-bridge) |
| DEV environment URL | `https://ts-htg-project-dev.crm3.dynamics.com` (see [Environments](#environments)) |
| Security role | System Customizer or System Administrator in the DEV environment |
| Browser access | a tab signed in to the DEV org (for the bridge) and the maker portal (make.powerapps.com) for verification and adding the code app to the solution |

Note: the Dataverse CLI is in preview. If `dataverse auth` prompts, it opens a device-code flow in your browser; sign in with the account that has the customizer role. When the CLI is blocked (e.g. conditional access refusing CLI logins), use the browser bridge below instead — the scripts pick it up automatically when `GP_BRIDGE_TOKEN` is set.

## Transport: browser bridge

Adapted from the `exhibition-pmo` repo (`tools/browser-bridge/README.md` has the full runbook). The bridge lets the scripts reach Dataverse through a browser tab that is signed in to the environment, so no CLI token is needed:

```bash
# 1. Start the bridge (loopback only; prints a per-run token)
node tools/browser-bridge/server.cjs

# 2. In a browser signed in to DEV, open a tab ON THE ORG ORIGIN — https://ts-htg-project-dev.crm3.dynamics.com/
#    (not make.powerapps.com) — and inject tab.js, e.g. with browser-mcp's evaluate:
#      window.__gpBridgeToken = '<token from step 1>';
#      fetch('http://127.0.0.1:8787/tab.js').then(r => r.text()).then(t => eval(t))
#    Stop later with: window.__gpBridgeStop = true

# 3. In the shell running the scripts:
export GP_BRIDGE_TOKEN='<token from step 1>'   # GP_ENV=dev is the default

# 4. Smoke test
node tools/browser-bridge/api.cjs GET /api/data/v9.2/WhoAmI
```

With `GP_BRIDGE_TOKEN` set, `scripts/api.ps1` (`Invoke-Api`) routes every Web API call in `deploy-schema.ps1`, `seed-data.ps1`, `verify-env.ps1`, `reset-schema.ps1` and `ensure-solution.ps1` through the bridge. The bridge binds 127.0.0.1, requires its token on every call, and only proxies same-origin `/api/data/` URLs; the server refuses to start against PROD unless `GP_ALLOW_PRODUCTION=1` (read-only inspection). Never commit the token.

## Deploy

> **Re-shape (2026-11-19): phases and gates were re-parented from galleries to projects, projects
> gained `muse_projecttype`/`muse_opening`/`muse_closing`, and the galleries lost their run columns.
> This deploy is NOT additive:** run `reset-schema.ps1` first (below), then
> `deploy-schema.ps1` → publish the code app (`cd code-app && npm run push`) → `seed-data.ps1`. Old seed
> exports with `muse_GalleryId` gate rows must not be posted against the new schema.

```powershell
cd gallery-portfolio-dataverse

# First run: authenticate and deploy
.\scripts\deploy-schema.ps1 -EnvironmentUrl https://ts-htg-project-dev.crm3.dynamics.com

# Later runs (auth profile already active): idempotent, skips what exists
.\scripts\deploy-schema.ps1

# Seed demo data
.\scripts\seed-data.ps1
```

What the deploy does:

1. Picks the transport: browser bridge when `GP_BRIDGE_TOKEN` is set, else installs the Dataverse CLI if missing and creates an auth profile (only when `-EnvironmentUrl` is passed) or uses the active one.
2. `node scripts/generate-schema.mjs` compiles `schema/model.json` into Web API operations (19 choices, an insert and a relabel step per choice option, 19 tables, 138 columns, 24 relationships plus 1 retired-relationship removal, 1 publish — 394 operations with the current model; an option added to or relabelled in an existing choice reaches it this way). Column operations let additive columns reach tables that already exist; each skips when present.
3. Each operation is checked first (GET); existing definitions are skipped, so the script is safe to re-run.
4. Publishes all customizations at the end.
5. Packages everything into the **`dataverse-pmo` solution** (`scripts/ensure-solution.ps1`, phases run around the deploy): ensures publisher `muse` and the unmanaged solution exist, then adds every choice, table, column and relationship to the solution via `AddSolutionComponent`. This keeps the schema — and later the code app and flows — in their own solution, separate from any other app in the environment, and exportable for ALM.

Expected output ends with the publish `OK`, a `Done. Created: N, skipped (already present): M.` line from the
schema phase, and the ensure-solution component counts — on a reset environment everything is created;
on re-runs the same components are skipped.

## Automated verification

After deploy + seed, run the step-by-step verifier (one PASS/FAIL per check; exit code = number of failures, so it can gate a pipeline):

```powershell
.\scripts\verify-env.ps1                 # add -EnvironmentUrl <dev-url> to create the auth profile first
.\scripts\verify-env.ps1 -ExpectOrgId 05e099db-27d9-f111-84db-6045bd5bd6f2   # pin DEV by WhoAmI OrganizationId
```

It checks: transport (bridge or CLI), active auth profile, environment reachability (WhoAmI, optionally pinned to an expected OrganizationId), publisher `muse`, the `dataverse-pmo` solution and its component count, all 19 tables, all 19 choices with option counts, and per-table seed record counts against `data/seed.json`. Tables/choices are read from `schema/model.json`, so the checks stay correct as the model evolves.

## Verify in the maker portal

1. Sign in to [make.powerapps.com](https://make.powerapps.com), select the DEV environment (bottom right).
2. **Solutions**: **dataverse-pmo** exists (unmanaged) with the 19 tables, 19 choices and 24 relationships as components — your other apps/solutions are untouched. (Publisher `muse` is created for the `muse_` schema prefix.)
3. **Tables**: Sites, Galleries, Projects, Phases, Gates, Scope Items, Gate Decision Logs, RAID Items, Expenses, Expense Lines.
4. Open **Galleries**: 6 records, each with a Site lookup populated.
5. Open **Gates**: 24 records, each bound to its project (and phase), with status chips.
6. **Projects** carry the run: type, opening (and closing for exhibitions); expenses and lines are seeded with the approval trail.

## Reset (DEV only)

```powershell
.\scripts\reset-schema.ps1   # deletes all 19 tables, the 19 choices, then publishes
```

Then redeploy and reseed with the scripts above. This deletes all data in these tables.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `dataverse` not recognized after install | Restart the PowerShell session so PATH refreshes, or run `npm config get prefix` and add it to PATH. Or switch to the browser bridge (above). |
| Bridge WhoAmI fails / status 0 | The bridge server is not running or no tab is injected. Check `curl -H "x-gp-bridge-token: $GP_BRIDGE_TOKEN" http://127.0.0.1:8787/status` (tabs should be ≥ 1) and that the tab is on the org origin, not make.powerapps.com. |
| 401/403 on deploy | The signed-in account lacks the customizer role in that environment; re-run `dataverse auth create --environment <url>` with the right account, or re-inject the tab with an account that has the role. |
| POST fails on a table | Read the error payload printed by the script; the most common cause is re-running against a partially deployed schema. Run `reset-schema.ps1`, then deploy again. |
| Seed create fails on a lookup | The referenced parent record was not created; check the log lines above the failure for the parent tag. |
| Nothing deploys but exit code is 0 | Run `dataverse auth who` to confirm the active profile points at the intended environment. |
