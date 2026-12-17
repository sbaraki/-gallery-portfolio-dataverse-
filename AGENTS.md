# AGENTS.md — working on this repo as an agent

Entry point for AI agents (and humans) building or maintaining this repository. Read this first,
then follow the doc links. When in doubt: run `npm run check` and keep every check green.

## What this repo is

One product: **the Exhibitions Roadmap** — a tactical Power Apps **code app** (`code-app/`, React + TypeScript + Fluent UI 9,
built with Vite) over the `muse_` Dataverse tables, living in the `dataverse-pmo` solution (publisher `muse`) and
released to PROD as a managed solution by `scripts/release.ps1`. Currently in **v1 live pilot** — real-use friction
fixes are prioritized, with a unified **Budget** sheet (commitments, categories, forecasting) active while Outlook email
automation is parked behind `code-app/src/config/features.ts` and Power BI reporting (`docs/roadmap.md`, `docs/reporting.md`)
is parked post-rollout. Home is the stage-gated **Roadmap**
with a full-viewport Project Workspace, in-workspace Details Sheet, and My Work modal (direction and decisions:
`docs/app-strategy.md`). The stage-gate rules live in `code-app/src/domain/stageGate.ts`.

The schema (`schema/model.json`), seed data (`data/seed.json`), deploy/verify scripts (`scripts/*.ps1`) and the
browser bridge (`tools/browser-bridge/`) are the data backbone. `code-app/src/dataverse.ts` is the create/update/
remove adapter; the sample adapter (`code-app/src/data/sources.ts`) follows the same contract and serves
`code-app/src/data/sample-portfolio.json` (generated) when the app runs outside the Power Apps player.

## Golden rules (invariants — breaking these breaks seeded data, flows, and UI)

- **Choice values are the contract.** The `100000000+` integers in `schema/model.json` are
  referenced by seeds, flows, and `code-app/src/domain/choices.ts`. Labels may change freely; values never.
  `code-app/tests/choices.test.ts` cross-checks every choice against `model.json`, so neither side can drift.
- **`code-app/src/data/sample-portfolio.json` is generated** from `data/seed.json`
  (`cd code-app && npm run sample`). Never hand-edit it; regenerate instead. `npm run check` detects drift.
- **Stage-gate rules are the contract for gates.** A phase is the length it takes to close its gate (`phase.end === gate.due`:
  setting a gate date moves the phase's end to match, and moving a phase moves its gate with it); phase N+1 is locked until gate N passes; slips push later phases forward only; the opening
  never moves by itself. Gates are independent management decisions: any gate can be decided in any order, and Scope items/subtasks are never inputs to, frozen by, or blocking a gate decision. Change them in `code-app/src/domain/stageGate.ts` with tests, and keep `docs/schema.md` in step.
- **Never expose sandbox or dev resources publicly** — servers here bind loopback (127.0.0.1).
  Never commit secrets, tokens, or environment URLs with credentials. That includes the browser
  bridge's per-run `GP_BRIDGE_TOKEN` (see `tools/browser-bridge/README.md`).
- **`scripts/reset-schema.ps1` is destructive and DEV-only.** Never run it against TEST/PROD.
- **Every edit session ends committed and merged into `main`.** There is a single editor, so no PR
  process is needed: work (on a short-lived branch if convenient), run `npm run check`, commit with a
  clear message, merge into `main` (fast-forward/squash), and delete the branch. Never leave
  uncommitted changes or unmerged branches behind — `main` is always the clean, current app.
- **Deploy only what is merged.** Before (or in the same session as) any deployment to DEV or PROD —
  schema, seed, code app push, solution import — merge the work into `main` and push `main` to origin.
  What runs in an environment must always be a commit on `origin/main`; never deploy from a side
  branch or a dirty working tree. (`scripts/release.ps1` enforces this.)
- **Releasing to PROD requires DEV verification + readiness check.** PROD is transitioning to a shared multi-user
  team: before running `./scripts/release.ps1` (DEV app push → version bump → managed export → PROD stage-and-upgrade →
  readback → ledger commit), complete a clean DEV verification (`.\scripts\verify-env.ps1`) and confirm a current
  PROD data backup / readiness check with the owner. Still never edit PROD directly, and still never run
  schema/seed/reset scripts against it — the schema reaches PROD only inside the managed solution.
- **Only touch the `dataverse-pmo` solution.** The DEV and PROD environments may host other work.
  Scripts and manual changes may create, change or delete only `dataverse-pmo` components (publisher `muse`,
  the `muse_` tables/choices, the Exhibitions Roadmap code app) and rows in those tables. If a change would
  affect anything outside it, stop and ask.

## Commands

| Task | Command |
|---|---|
| Full repo check (tests + build + schema + sample-data sync + browser smoke) | `npm run check` |
| CI (every push and PR: `npm run check` on GitHub Actions, incl. the Playwright smoke) | `.github/workflows/check.yml` |
| Browser smoke of the built app (loopback, sample data; `npx playwright install chromium` once) | `cd code-app && npm run smoke` |
| Tests only | `npm test` |
| Code app tests / type-check / build | `cd code-app && npm test` · `npm run typecheck` · `npm run build` |
| Run the code app (sample data, edits kept in your browser) | `cd code-app && npm install && npm run dev` → http://127.0.0.1:3000/ (`?role=member`, `?today=YYYY-MM-DD`) |
| **Release: DEV + PROD in one go** (guards, DEV app push, solution version bump, managed export, PROD import, ledger). `-DevOnly` stops after DEV; `-SkipDevPush` ships what DEV already has | `.\scripts\release.ps1` |
| Publish the code app to DEV (build + `pa app push`, updating the existing app in dataversepmo). First publish into the solution: `npm run push:first` | `cd code-app && npm run push` |
| Regenerate the sample data from the seed | `cd code-app && npm run sample` |
| Generate Dataverse Web API ops from the model | `node scripts/generate-schema.mjs` |
| Deploy schema to DEV (also packages into the `dataverse-pmo` solution) | `.\scripts\deploy-schema.ps1` (defaults to DEV via `-Env`; PROD refused) |
| Environments | DEV `https://ts-htg-project-dev.crm3.dynamics.com` (all scripts target DEV only) · PROD `https://exhibitions.crm3.dynamics.com` (managed; released only by `scripts/release.ps1`) — see `docs/deployment-guide.md#environments` |
| Seed DEV demo data | `.\scripts\seed-data.ps1` |
| Security roles + auditing in DEV (from `schema/security.json`; idempotent, packages the roles into the solution) | `.\scripts\ensure-security.ps1` |
| Give people access: Entra groups → group teams → roles (DEV default; PROD with `-Env prod -AllowProduction`) — see `docs/security.md` | `.\scripts\setup-access.ps1 -AdminGroupId <id> -MemberGroupId <id>` |
| Verify an environment step by step | `.\scripts\verify-env.ps1` (DEV default; `-Env prod -AllowProduction` for read-only PROD; `-ExpectOrgId <guid>` pins the org) |
| Package schema into the solution (publisher `muse` + solution `dataverse-pmo` + components) | `.\scripts\ensure-solution.ps1` (idempotent; deploy-schema.ps1 runs both phases) |
| Start the browser bridge (when the Dataverse CLI is blocked) | `node tools/browser-bridge/server.cjs`, inject `tab.js` in a signed-in tab on the org origin, `export GP_BRIDGE_TOKEN=<token>` — see `tools/browser-bridge/README.md` |

Requires Node.js 22+ (tests run `.ts` via built-in type stripping). PowerShell 7 for the Dataverse scripts.

## Layout map

```
AGENTS.md                  this file — start here
code-app/                  THE APP: React/TS/Fluent code app (see code-app/README.md)
  src/domain/stageGate.ts  stage-gate rules: gate assessment, locks, forecasts, cascade, decisions (pure, tested)
  src/domain/roadmap.ts    roadmap rows + time scale (pure)
  src/domain/setup.ts      create/shape projects, phases, gates, Scope items, sites, galleries (pure, tested)
  src/domain/components.ts  Scope items & subtasks: status, notes, links, assign, add/remove (pure, tested)
  src/domain/project.ts    RAID, spending, approval route, health (pure, tested)
  src/domain/access.ts     roles, project teams, who may apply a change (pure, tested)
  src/domain/list.ts       long lists: search, "Show all" pages, finished projects (pure, tested)
  src/domain/approvalRecord.ts  the spending request as the approval email template lays it out (draft HTML/text) (pure, tested)
  src/domain/emailApproval.ts   the emailed approval route: the PM drafts the EO email, records the EO's answer with its attachment (pure, tested)
  src/domain/assignments.ts      everyone's assignments across projects (My Work rail) (pure, tested)
  src/domain/assignmentMail.ts   the "you've been assigned" email when work lands on someone (pure, tested; daily digest: docs/flows-spec.md Flow 4)
  src/dataverse.ts         Dataverse adapter (the muse_ tables), Node-tested with a fake SDK client
  src/data/                source picking (live vs sample), store (optimistic writes, undo)
  src/ui/                  App shell + hash routes; the Roadmap is the app — RoadmapScreen, docked record rail, My Work rail, admin Settings dialog (SetupDialog); styles.css
  src/data/sample-portfolio.json  GENERATED from data/seed.json — do not hand-edit
  scripts/from-seed.mjs    regenerates the sample data
  tests/                   node --test (.ts runs via type stripping)
flows/spending-intake-notice.json  the spending intake notice cloud flow (clientdata) in the dataversepmo solution: docs/flows-spec.md
powerbi/                   Power BI Project (PBIP + TMDL + PBIR) over the muse_ Dataverse tables (see powerbi/README.md)
schema/model.json          single source of truth for the Dataverse schema (19 choices, 19 tables, 24 rels)
schema/security.json       the two security roles' privileges (resolved and checked by scripts/security-plan.mjs)
alm/                       ALM scaffold: settings/*.json (placeholders), ledgers/, out/ (gitignored); see alm/README.md
scripts/env.ps1            shared env resolution + PROD guards, dot-sourced by every ps1 script
scripts/api.ps1            Web API transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI
scripts/                   generate-schema.mjs, deploy/seed/reset/verify-env/ensure-solution .ps1, check.mjs
tools/browser-bridge/      loopback bridge server + tab script: reach Dataverse via a signed-in browser tab (README.md)
data/seed.json             ordered, tagged seed records (source for DEV demo data + the sample portfolio)
docs/                      app-strategy, schema, security, deployment, code-app-quickstart, flows, roadmap
DESIGN.md / PRODUCT.md     product and design-system definition (.impeccable/design-full.md is the full design spec)
```

## How to make changes

- **Code app feature**: rules in `code-app/src/domain/` with tests in `code-app/tests/`; UI in `code-app/src/ui/`;
  run `cd code-app && npm test && npm run build`, then check it in a browser (`npm run dev`).
- **Schema change**: edit `schema/model.json` only, then `node scripts/generate-schema.mjs`,
  deploy, `.\scripts\verify-env.ps1`. Additive columns are safe; never renumber choice values.
  Rollup/calculated columns are `"manual": true` — the Web API cannot create them; they are made in the DEV
  maker portal inside the solution and only reported by the deploy script (see `docs/schema.md`).
- **Seed change**: edit `data/seed.json`, run `cd code-app && npm run sample`, commit both.
- **Docs**: update the matching file in `docs/` and the README index in the same commit.

## Testing conventions

- `node --test`, zero dependencies in tests. Domain rules live in pure modules; the Dataverse adapter is
  Node-tested with a fake SDK client.
- `scripts/check.mjs` is the single gate: code-app tests, type-check, Vite build, schema generation matches
  `model.json`, `sample-portfolio.json` in sync with the seed, and the Playwright smoke (CI runs it even when
  no local browser is installed).
- Keep commits focused; put verification (commands run + results) in the commit message when non-obvious.
