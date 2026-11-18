# Code app quickstart (command-by-command)

Build the **Gallery Portfolio** code app in DEV and associate it with the **`dataverse-pmo`** solution.
The UI starts from the standalone Gantt in `app/` — its pure modules (`src/model.js`, `src/view.js`,
`src/timelineMath.js`) port directly, and `src/app.js` is the DOM layer to rewrite as React components.

## Prerequisites

- PAC CLI: `pac --version` (install: `dotnet tool install -g Microsoft.PowerApps.CLI.Tool`)
- A PAC auth profile for DEV — the browser bridge does **not** cover `pac`, it needs its own profile:
  `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` (then `pac auth select` it)
- Node.js 22+
- Schema deployed and packaged: `.\scripts\deploy-schema.ps1` (see [deployment-guide.md](deployment-guide.md))

## Create the app

1. `mkdir code-app && cd code-app`
2. `pac code init -n "Gallery Portfolio" -env https://ts-htg-project-dev.crm3.dynamics.com`
   — scaffolds the code app in the environment and links this folder (follow any prompts).
3. Add the Dataverse data source for each table:

   ```powershell
   foreach ($t in 'muse_locations','muse_galleries','muse_projects','muse_gates','muse_raiditems','muse_expenses','muse_expenselines') {
     pac code add-data-source -a shared_commondataservicefordynamics -t $t -env https://ts-htg-project-dev.crm3.dynamics.com
   }
   ```

   For solution-aware ALM, prefer a connection reference in the solution instead of an ad-hoc
   connection (portal: Solutions → **dataverse-pmo** → **Connection references** → new → Microsoft
   Dataverse), then pass `--connectionRef`/`--solutionId` to `add-data-source`.
4. Port the Gantt UI from `../app/src/` into the code app (landing screen = locations → galleries →
   projects bars + gate lane; click a bar/chip → record editing screen for that table).
5. Local dev loop: `pac code run -p 3000` plus your dev server; the app authenticates with your
   Entra ID against the DEV org and reads the seeded rows.
6. Publish + package: `pac code push -env https://ts-htg-project-dev.crm3.dynamics.com -s dataverse-pmo`
   — the `-s` associates the code app with the `dataverse-pmo` solution, so the next
   `pac solution export` includes it.

## Verify

- make.powerapps.com → DEV → **Solutions** → **dataverse-pmo**: the code app is listed as a component alongside the 7 tables / 8 choices / 10 relationships.
- `.\scripts\verify-env.ps1` still passes (schema checks are unchanged).
- **Apps** → play **Gallery Portfolio**; sign in; the Gantt renders the seeded locations, galleries, projects and gate chips.

## Notes

- Code apps need **premium licensing** for end users (Power Apps per-app/per-user; the Dataverse connector is premium). The DEV developer plan covers building and solo testing — see [connections-guide.md](connections-guide.md).
- Keep data access in pure, testable modules (the `app/src/model.js` pattern) so the `node --test` conventions carry over into the code app.
- If the CLI is blocked by conditional access, the repo scripts use the browser bridge (`tools/browser-bridge/`) — but `pac` itself still needs its own auth profile.
