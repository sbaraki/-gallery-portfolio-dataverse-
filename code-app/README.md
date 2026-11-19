# code-app — the Gallery Portfolio Power Apps code app

The app UI on Power Platform, living in the **`dataversepmo`** solution ("dataverse-pmo") in DEV.
It ships the `../app` app with a **live Dataverse adapter** (read and write) — no bundler, no React:

| File | Role |
|---|---|
| `src/main.js` | Entry point. Inside the Power Apps player → live Dataverse; opened directly → bundled sample data (badged **Sample data**). Override with `?source=dataverse` / `?source=sample`. |
| `src/dataverse.js` | The Dataverse adapter: reads all 7 muse_ tables (active rows, explicit columns, `nextLink` paging, timeouts, readable errors) into the `portfolio.json` shape, and writes back with `createRecordAsync` / `updateRecordAsync` / `deleteRecordAsync` (`WRITE_MAP`: app field → column, lookups bound via `muse_XId@odata.bind`). |
| `scripts/build.mjs` | `dist/` = `../app` (minus tests/scripts) + `src/` + the `@microsoft/power-apps` SDK vendored to `dist/vendor/power-apps` (zero-dependency ESM, so no bundler) + an `index.html` that boots `main.js`. |
| `power.config.json` | PAC config. Data sources are **native Dataverse** (`databaseReferences["default.cds"]`); `connectionReferences` is intentionally empty (see Wiring). |
| `tests/` | `node --test`: column mapping checked against `data/seed.json` + `schema/model.json`, paging, error/timeout paths, dist layout. Part of `npm run check`. |

## Prerequisites

- PAC CLI with an active **DEV** profile: `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` then `pac auth select`
- The DEV environment must allow code apps: **admin.powerplatform.microsoft.com → Environments → DEV → Settings → Product → Features → "Code apps"** (otherwise `pac code push` fails with `CodeAppOperationNotAllowedInEnvironment`)
- Schema deployed + packaged: `.\scripts\deploy-schema.ps1` (see `../docs/deployment-guide.md`)
- Licensing: all users have premium licenses, so the Dataverse connector used by code apps is covered (no per-app plan needed)

## Commands

```bash
cd code-app
npm install       # once: fetches @microsoft/power-apps (pinned) for the build to vendor
npm test          # loader tests
npm run build     # -> dist/ (power.config.json buildPath)
npm run push      # build + pac code push to DEV (play URL is printed)
npm run serve     # serve dist/ on http://localhost:3000 (localAppUrl) — sample data in a plain tab
pac code list     # lists code apps in the active (DEV) environment
```

Associating the app with the **dataversepmo** solution is a portal step (the .NET pac `-s` flag
takes a name and does not reliably add the app; per Microsoft Learn, use the maker portal or the
npm-based CLI with the solution **GUID**):

- make.powerapps.com → **Solutions** → **dataverse-pmo** ("dataversepmo") → **Add existing** → **App** → **Code app** → **Gallery Portfolio**
- or with the npm-based CLI: `pa app push --solution-id 25cd0c4c-65e3-f111-84ea-70a8a5ab7c92` (dataversepmo's solutionid; GUID, not the name)

For local development with live data, `npm run serve` then `pac code run` (the player loads
`localhost:3000` with connections).

## Wiring Dataverse data

`npm run wire` (`scripts/wire-dataverse.mjs`) writes `databaseReferences["default.cds"].dataSources`
for all 7 entity sets in `../schema/model.json` and sets `connectionReferences` to `{}` — the same
structure `pa app add data-source --connector dataverse --table <t>` produces.

**Native Dataverse needs no connection, connection reference, or dataset** (Microsoft Learn, code
apps CLI reference). It reads the app's own environment as the signed-in user, so security roles
apply and it is ALM-portable as-is (in PROD it reads PROD). An earlier wiring pointed Dataverse at
the `ram2_dataverse` connection reference (`shared_commondataservice` connection); with that, the
player's consent dialog showed *Allow* disabled for some sessions. `tests/dataverse.test.js` now fails
if a connector entry reappears. The `ram2_dataverse` connection reference can stay in the solution
for flows; the app doesn't use it.

First run per user: Power Apps may ask *Allow Gallery Portfolio to access your data?* (Microsoft
Dataverse) — choose **Allow**. If loading times out meanwhile, the app says so; press **Try again**.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| "Could not load … Connecting to the Power Apps host timed out" | Page opened outside the player. Open it from Power Apps, or use `?source=sample`. |
| "Reading muse_x failed: access denied (403)" | The user's security role lacks read on that table. |
| Toast "Couldn't save: Saving the project failed: access denied (403)" | The role lacks Write (or Create/Delete, Append/Append To) on that table; the change was rolled back. |
| "…the request timed out after 90s" | Usually the consent dialog waiting for **Allow**. Allow, then **Try again**. |
| Banner "You're using an old version of this app" | Press **Refresh** in the banner after a push. |
| Rows missing | Only active rows (`statecode eq 0`) with an active parent are shown; skipped orphans are logged to the console. |

## Verify

- `pac code list` shows **Gallery Portfolio**
- make.powerapps.com → DEV → Solutions → **dataversepmo** → the app appears as a component (type **300**),
  next to the connection reference (type **10169**) and the 7 tables (type 1) / 8 choices (type 9)
- `.\scripts\verify-env.ps1` still passes
- Apps → play **Gallery Portfolio** in DEV: badge **Live · Dataverse**, your name top-right, 3 locations · 6 galleries · 10 projects · 6 gates with the seed data; click a bar → details drawer
- Editing round-trip: drag a project bar a week later → toast "… moved to …", "All changes saved"; refresh → the new dates come back from Dataverse (and show in the model-driven form). Create a RAID item on a project, approve an expense, record a gate decision — each persists across Refresh
