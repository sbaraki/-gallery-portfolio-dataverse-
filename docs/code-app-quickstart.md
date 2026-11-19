# Code app quickstart (command-by-command)

Build the **Gallery Portfolio** code app in DEV and associate it with the **`dataversepmo`** solution
(friendly name "dataverse-pmo"). The UI starts from the standalone Gantt in `app/` — its pure modules
(`src/model.js`, `src/view.js`, `src/timelineMath.js`) port directly, and `src/app.js` is the DOM layer
to rewrite as React components. The app source lives in [`code-app/`](../code-app/README.md).

## Prerequisites

- PAC CLI: `pac --version` (install: `dotnet tool install -g Microsoft.PowerApps.CLI.Tool`)
- A PAC auth profile for DEV — the browser bridge does **not** cover `pac`, it needs its own profile:
  `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` (then `pac auth select` it)
- The DEV environment must allow code apps — admin center: **admin.powerplatform.microsoft.com →
  Environments → DEV → Settings → Product → Features → "Code apps"**. Without it, `pac code push`
  fails with `CodeAppOperationNotAllowedInEnvironment`.
- Node.js 22+
- Schema deployed and packaged: `.\scripts\deploy-schema.ps1` (see [deployment-guide.md](deployment-guide.md))
- Licensing: all users have premium licenses, so the Dataverse connector is covered — no per-app plan
  needed (see [connections-guide.md](connections-guide.md))

## Create the app

1. `mkdir code-app && cd code-app`
2. `pac code init -n "Gallery Portfolio" -env https://ts-htg-project-dev.crm3.dynamics.com`
   — creates `power.config.json` (buildPath `./dist`, entry `index.html`, environmentId = the DEV
   portal id `17188f6d-4198-eb4e-9baf-fcb9e49785f3`) and registers the app in the environment.
3. `npm install && npm run build` — builds `./dist` from `../app` (renderer + pure modules) plus
   `code-app/src` (live Dataverse loader) and the vendored `@microsoft/power-apps` SDK. No bundler.
   See `code-app/README.md`.
4. Wire Dataverse as **native Dataverse** data sources: `npm run wire` (`scripts/wire-dataverse.mjs`)
   writes `databaseReferences["default.cds"]` for all 7 entity sets from `schema/model.json` and
   leaves `connectionReferences` empty — the same result as
   `pa app add data-source --connector dataverse --table <t>`. Native Dataverse needs no connection
   or connection reference: it reads the app's own environment as the signed-in user (ALM-portable).
   Don't route Dataverse through a `shared_commondataservice` connection reference — with that
   wiring the player's consent dialog left *Allow* disabled. (The `ram2_dataverse` connection
   reference can stay in the solution for flows.)
5. The app reads and writes all 7 muse_ tables as the signed-in user: create/edit/delete from the
   timeline, board, project and gate screens (see `app/README.md#editing`). Users need a security
   role with **Create, Read, Write, Delete** on the muse_ tables (and Append / Append To for the
   lookups); a role with read only gets a clear "access denied" toast and the change is rolled back.
6. Local dev loop: `npm run serve` in `code-app/` (dist/ at http://localhost:3000/, sample data in a
   plain tab) or `pac code run` for live connections.
7. Publish: `pac code push -env https://ts-htg-project-dev.crm3.dynamics.com` — prints the play URL.
8. Package into the solution (per Microsoft Learn's ALM-for-code-apps doc, the .NET pac `-s` flag
   doesn't reliably associate; use the portal or the npm CLI with the solution GUID):
   - portal: Solutions → **dataverse-pmo** ("dataversepmo") → **Add existing** → **App** → **Code app** → **Gallery Portfolio**
   - or npm-based CLI: `pa app push --solution-id 25cd0c4c-65e3-f111-84ea-70a8a5ab7c92` (dataversepmo's solutionid)
   After that, `pac solution export --name dataversepmo` includes the app.

## Verify

- `pac code list` shows **Gallery Portfolio**
- make.powerapps.com → DEV → **Solutions** → **dataverse-pmo**: the code app is listed as a component
  alongside the 7 tables / 8 choices / 10 relationships.
- `.\scripts\verify-env.ps1` still passes (schema checks are unchanged).
- **Apps** → play **Gallery Portfolio**; sign in; the Gantt renders the seeded locations, galleries,
  projects and gate chips.

## Notes

- If the CLI is blocked by conditional access, the repo scripts use the browser bridge
  (`tools/browser-bridge/`) — but `pac` itself still needs its own auth profile.
- Keep data access in pure, testable modules (the `app/src/model.js` pattern) so the `node --test`
  conventions carry over into the code app.
