# Code app quickstart (command-by-command)

Build the **Exhibitions Roadmap** code app in DEV and associate it with the **`dataversepmo`** solution
(friendly name "dataverse-pmo"). The UI starts from the standalone Gantt in `app/` — its pure modules
(`src/model.js`, `src/view.js`, `src/timelineMath.js`) port directly, and `src/app.js` is the DOM layer
to rewrite as React components. The app source lives in [`code-app/`](../code-app/README.md).

## Prerequisites

- PAC CLI: `pac --version` (install: `dotnet tool install -g Microsoft.PowerApps.CLI.Tool`)
- A PAC auth profile for DEV — the browser bridge does **not** cover `pac`, it needs its own profile:
  `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` (then `pac auth select` it)
- Power Apps CLI (`pa`, npm-based) for publishing: `npm install -g @microsoft/power-apps-cli`, then
  `pa auth login` once (`cd code-app && npm run push` runs the CLI via npx)
- The DEV environment must allow code apps — admin center: **admin.powerplatform.microsoft.com →
  Environments → DEV → Settings → Product → Features → "Code apps"**. Without it, `pac code push`
  fails with `CodeAppOperationNotAllowedInEnvironment`.
- Node.js 22+
- Schema deployed and packaged: `.\scripts\deploy-schema.ps1` (see [deployment-guide.md](deployment-guide.md))
- Licensing: all users have premium licenses, so the Dataverse connector is covered — no per-app plan
  needed (see [connections-guide.md](connections-guide.md))

## Create the app

1. `mkdir code-app && cd code-app`
2. `pac code init -n "Exhibitions Roadmap" -env https://ts-htg-project-dev.crm3.dynamics.com`
   — creates `power.config.json` (buildPath `./dist`, entry `index.html`, environmentId = the DEV
   portal id `17188f6d-4198-eb4e-9baf-fcb9e49785f3`) and registers the app in the environment.
3. `npm install && npm run build` — type-checks and builds `./dist` with Vite (React + TypeScript +
   Fluent UI, the `@microsoft/power-apps` SDK bundled). See `code-app/README.md`.
4. Wire Dataverse as **native Dataverse** data sources: `npm run wire` (`scripts/wire-dataverse.mjs`)
   writes `databaseReferences["default.cds"]` for all 10 entity sets from `schema/model.json` and
   leaves `connectionReferences` empty — the same result as
   `pa app add data-source --connector dataverse --table <t>`. Native Dataverse needs no connection
   or connection reference: it reads the app's own environment as the signed-in user (ALM-portable).
   Don't route Dataverse through a `shared_commondataservice` connection reference — with that
   wiring the player's consent dialog left *Allow* disabled. (The `ram2_dataverse` connection
   reference can stay in the solution for flows.)
5. The app reads and writes all 12 muse_ tables as the signed-in user: schedules, gate criteria and
   decisions from the roadmap (see `code-app/README.md`). Users need a security
   role with **Create, Read, Write, Delete** on the muse_ tables (and Append / Append To for the
   lookups); a role with read only gets a clear "access denied" toast and the change is rolled back.
6. Local dev loop: `npm run dev` in `code-app/` (http://127.0.0.1:3000/, sample data in a
   plain tab) or `pac code run` for live connections.
7. Publish: `npm run push` — builds `dist/`, then runs the npm-based Power Apps CLI (`pa app push`), which
   updates the existing app (`power.config.json` `appId`) in place and prints the play URL. The very first
   publish uses `npm run push:first` (adds `--solution-id 25cd0c4c-65e3-f111-84ea-70a8a5ab7c92` so the app
   lands in dataversepmo); that lookup needs a Dataverse token the CLI is refused under conditional access,
   so updates skip it.
   The push also publishes `power.config.json`'s `appSettings`: the purple Power Apps header above
   the app is **shown** (`appSettings.showHeader` is `true`), so it reads as a Power Apps app.
   `npx -y @microsoft/power-apps-cli app set-setting --show-header false` (then push) hides it;
   `?hideNavBar=true` on a play URL hides it per link. Legacy `pac code push` doesn't apply
   `appSettings` — publish through `pa`.
8. Packaging into the solution: the push above already carries the dataversepmo solution GUID
   (the .NET pac `-s` flag doesn't reliably associate). Portal alternative: Solutions →
   **dataverse-pmo** ("dataversepmo") → **Add existing** → **App** → **Code app** → **Exhibitions Roadmap**.
   After that, `pac solution export --name dataversepmo` includes the app.

## Verify

- `pac code list` shows **Exhibitions Roadmap**
- make.powerapps.com → DEV → **Solutions** → **dataverse-pmo**: the code app is listed as a component
  alongside the 13 tables / 12 choices / 15 relationships.
- `.\scripts\verify-env.ps1` still passes (schema checks are unchanged).
- **Apps** → play **Exhibitions Roadmap**; sign in; the Gantt renders the seeded locations, galleries,
  projects and gate chips. The purple Power Apps header sits above the app, with the app's slim section bar under it.

## Notes

- If the CLI is blocked by conditional access, the repo scripts use the browser bridge
  (`tools/browser-bridge/`) — but `pac` itself still needs its own auth profile.
- Keep data access in pure, testable modules (the `app/src/model.js` pattern) so the `node --test`
  conventions carry over into the code app.
