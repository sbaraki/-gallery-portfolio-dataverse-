# code-app — the Gallery Portfolio Power Apps code app

The app UI on Power Platform, living in the **`dataversepmo`** solution ("dataverse-pmo") in DEV.
`power.config.json` is the PAC CLI config (created by `pac code init -n "Gallery Portfolio"`).
The initial build is a copy of the standalone Gantt in `../app` (`npm run build`); the React port
of the timeline + record screens happens here next (see `../docs/app-strategy.md`).

## Prerequisites

- PAC CLI with an active **DEV** profile: `pac auth create -env https://ts-htg-project-dev.crm3.dynamics.com` then `pac auth select`
- The DEV environment must allow code apps: **admin.powerplatform.microsoft.com → Environments → DEV → Settings → Product → Features → "Code apps"** (otherwise `pac code push` fails with `CodeAppOperationNotAllowedInEnvironment`)
- Schema deployed + packaged: `.\scripts\deploy-schema.ps1` (see `../docs/deployment-guide.md`)
- Licensing: all users have premium licenses, so the Dataverse connector used by code apps is covered (no per-app plan needed)

## Commands

```bash
cd code-app
npm run build     # copies ../app -> ./dist (the code app's buildPath)
pac code push -env https://ts-htg-project-dev.crm3.dynamics.com   # publish (play URL is printed)
pac code list     # lists code apps in the active (DEV) environment
npm run serve     # local preview of the current build at http://localhost:8080/
```

Associating the app with the **dataversepmo** solution is a portal step (the .NET pac `-s` flag
takes a name and does not reliably add the app; per Microsoft Learn, use the maker portal or the
npm-based CLI with the solution **GUID**):

- make.powerapps.com → **Solutions** → **dataverse-pmo** ("dataversepmo") → **Add existing** → **App** → **Code app** → **Gallery Portfolio**
- or with the npm-based CLI: `pa app push --solution-id 25cd0c4c-65e3-f111-84ea-70a8a5ab7c92` (dataversepmo's solutionid; GUID, not the name)

For local development with live data connections, use `pac code run` (serves the app locally with
connection loading; the npm-based CLI `npx power-apps ...` has the newest features).

## Wiring Dataverse data

Add a **connection reference** in the solution (travels through ALM): maker portal → Solutions →
**dataversepmo** → **New** → **Connection reference** → **Microsoft Dataverse** (current
environment). Reference it from `power.config.json` `connectionReferences` / via
`pac code add-data-source -a shared_commondataservicefordynamics -t <table> -c <connectionId>`
(non-interactive mode requires `-c`; create the connection interactively once in the portal first).

## Verify

- `pac code list` shows **Gallery Portfolio**
- make.powerapps.com → DEV → Solutions → **dataversepmo** → the app appears as a component (type 80)
- `.\scripts\verify-env.ps1` still passes
- Apps → play **Gallery Portfolio** in DEV
