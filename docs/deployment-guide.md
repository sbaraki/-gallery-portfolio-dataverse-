# Deployment guide

## Environments

One home for environment URLs (shared with the `exhibition-pmo` project):

| Alias | URL | Use |
|---|---|---|
| DEV | https://ts-htg-project-dev.crm3.dynamics.com | All iteration: schema deploy, seed, verify, app testing |
| PROD | https://exhibitions.crm3.dynamics.com | Managed environment; receives reviewed releases only |

Rules: every mutating script targets **DEV only** — `deploy-schema.ps1`, `seed-data.ps1` and
`reset-schema.ps1` resolve `-Env dev|prod|<url>` (default `dev`) through `scripts/env.ps1` and
**refuse a PROD target** (they also refuse to run while the active auth profile is PROD);
`reset-schema.ps1` is destructive and has no PROD path at all. `verify-env.ps1` is read-only and may
target PROD only with an explicit `-AllowProduction` flag. Before any environment operation, confirm
the target and caller with `dataverse auth who` + a `WhoAmI` call. PROD changes go through ALM — see
[`alm/README.md`](../alm/README.md) for settings, ledgers and the release flow.

## Prerequisites

| Requirement | Check |
|---|---|
| Node.js 20+ | `node --version` |
| PowerShell 7 (recommended) or Windows PowerShell 5.1 | `pwsh --version` |
| Dataverse CLI (preview) | installed automatically by the script, or `npm install -g @microsoft/dataverse` |
| DEV environment URL | `https://ts-htg-project-dev.crm3.dynamics.com` (see [Environments](#environments)) |
| Security role | System Customizer or System Administrator in the DEV environment |
| Browser access | maker portal (make.powerapps.com) for verification and the model app |

Note: the Dataverse CLI is in preview. If `dataverse auth` prompts, it opens a device-code flow in your browser; sign in with the account that has the customizer role.

## Deploy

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

1. Installs the Dataverse CLI if missing.
2. Creates an auth profile (only when `-EnvironmentUrl` is passed) or uses the active one.
3. `node scripts/generate-schema.mjs` compiles `schema/model.json` into 26 Web API operations (8 choices, 7 tables, 10 relationships, 1 publish).
4. Each operation is checked first (GET); existing definitions are skipped, so the script is safe to re-run.
5. Publishes all customizations at the end.

Expected output ends with:

```
OK   Publish all customizations
Done. Created: 26, skipped (already present): 0.
```

## Automated verification

After deploy + seed, run the step-by-step verifier (one PASS/FAIL per check; exit code = number of failures, so it can gate a pipeline):

```powershell
.\scripts\verify-env.ps1                 # add -EnvironmentUrl <dev-url> to create the auth profile first
```

It checks: Dataverse CLI, active auth profile, environment reachability (WhoAmI), all 7 tables, all 8 choices with option counts, and per-table seed record counts against `data/seed.json`. Tables/choices are read from `schema/model.json`, so the checks stay correct as the model evolves.

For the standalone Gantt app, verify a deployment with:

```bash
node app/scripts/verify-app.mjs http://localhost:8080     # or your deployed app URL
```

## Verify in the maker portal

1. Sign in to [make.powerapps.com](https://make.powerapps.com), select the DEV environment (bottom right).
2. **Tables**: you should see Locations, Galleries, Projects, Gates, RAID Items, Expenses, Expense Lines.
3. Open **Galleries**: 6 records, each with a Location lookup populated.
4. Open **Gates**: 6 records with status chips and exit criteria notes.
5. **Expenses** starts empty (mock data covers sites/galleries/gates/projects only); create records during the test plan.

## Reset (DEV only)

```powershell
.\scripts\reset-schema.ps1   # deletes all 7 tables, the 8 choices, then publishes
```

Then redeploy and reseed with the scripts above. This deletes all data in these tables.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `dataverse` not recognized after install | Restart the PowerShell session so PATH refreshes, or run `npm config get prefix` and add it to PATH. |
| 401/403 on deploy | The signed-in account lacks the customizer role in that environment; re-run `dataverse auth create --environment <url>` with the right account. |
| POST fails on a table | Read the error payload printed by the script; the most common cause is re-running against a partially deployed schema. Run `reset-schema.ps1`, then deploy again. |
| Seed create fails on a lookup | The referenced parent record was not created; check the log lines above the failure for the parent tag. |
| Nothing deploys but exit code is 0 | Run `dataverse auth who` to confirm the active profile points at the intended environment. |
