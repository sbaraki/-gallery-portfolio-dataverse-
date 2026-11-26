# AGENTS.md — working on this repo as an agent

Entry point for AI agents (and humans) building or maintaining this repository. Read this first,
then follow the doc links. When in doubt: run `npm run check` and keep every check green.

## What this repo is

Two independent tracks:

1. **`app/` — the standalone Gantt roadmap app.** Plain HTML/CSS/JS ES modules, zero runtime
   dependencies, no build step. Deploy = copy the folder to any static host. This is the primary
   deliverable for the dev-environment demo.
2. **The Dataverse track** — `schema/model.json`, `scripts/*.ps1`, `pcf/` (shelved), `docs/`,
   `data/seed.json`. Deployed to the DEV environment with the PowerShell scripts, packaged into the
   `dataverse-pmo` solution; the UI is a Power Apps **code app** in that solution (docs/app-strategy.md).

3. **`code-app/` — the product.** React + TypeScript + Fluent UI 9, built with Vite, published as a Power Apps code
   app over the `muse_` tables. Home is the stage-gated **Roadmap**; project detail and portfolio rollups follow
   (direction and decisions: `docs/app-strategy.md`). Its rules live in `code-app/src/domain/stageGate.ts`.

`app/` does **not** depend on the Dataverse track; don't couple them. Dataverse specifics live in
`code-app/src/dataverse.js` (create/update/remove adapter; the sample adapter in `code-app/src/data/sources.ts` and
`app/src/store.js` follow the same contract).

## Golden rules (invariants — breaking these breaks seeded data, flows, and UI)

- **Choice values are the contract.** The `100000000+` integers in `schema/model.json` are
  referenced by seeds, flows, `app/src/choices.js`, and the PCF. Labels may change freely; values never.
- **`app/src/timelineMath.js` must stay in parity with `pcf/GanttTimeline/timelineMath.ts`** —
  `app/tests/parity.test.js` enforces it. Edit one, port to the other.
- **`app/data/portfolio.json` is generated** from `data/seed.json` (`node app/scripts/from-seed.mjs`).
  Never hand-edit it; regenerate instead. `npm run check` detects drift.
- **`app/` has no build step and no npm dependencies.** Don't add any. Plain ES modules run in the
  browser and in Node 22 tests directly. (`code-app/` is the exception by decision: React/TS/Vite. Keep its rules in
  pure `src/domain/*.ts` modules that `node --test` runs without a build.)
- **Stage-gate rules are the contract for gates.** A phase's gate sits on its last day by default (an admin can set another day; it then keeps that day when the phase moves); phase N+1 is locked until
  gate N passes; slips push later phases forward only; the opening never moves by itself. Change them in
  `code-app/src/domain/stageGate.ts` with tests, and keep `docs/schema.md` in step.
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
- **Releasing to PROD is one command, on request.** PROD has a single user (the owner) until it is shared,
  so "deploy to PROD" from the owner is the release authorization: run `./scripts/release.ps1` (DEV app push →
  version bump → managed export → PROD stage-and-upgrade → readback → ledger commit). No separate review or
  unpack step. Still never edit PROD directly, and still never run schema/seed/reset scripts against it — the
  schema reaches PROD only inside the managed solution. Revisit this rule before PROD is shared with real users.
- **Only touch the `dataverse-pmo` solution.** The DEV and PROD environments may host other work.
  (The old `ExhibitionPMO` model-driven app was retired from both on 2026-11-20.) Scripts and manual changes may create, change
  or delete only `dataverse-pmo` components (publisher `muse`, the `muse_` tables/choices, the Exhibitions
  Roadmap code app) and rows in those tables. If a change would affect anything outside it, stop and ask.

## Commands

| Task | Command |
|---|---|
| Full repo check (tests + schema + data sync + serve/verify roundtrip) | `npm run check` |
| Tests only | `npm test` |
| App test suite alone | `cd app && npm test` |
| Run the code app (sample data, edits kept in your browser) | `cd code-app && npm install && npm run dev` → http://127.0.0.1:3000/ (`?role=member`, `?today=YYYY-MM-DD`) |
| Code app tests / type-check / build | `cd code-app && npm test` · `npm run typecheck` · `npm run build` |
| **Release: DEV + PROD in one go** (guards, DEV app push, solution version bump, managed export, PROD import, ledger). `-DevOnly` stops after DEV; `-SkipDevPush` ships what DEV already has | `.\scripts\release.ps1` |
| Publish the code app to DEV (build + `pa app push`, updating the existing app in dataversepmo; applies `appSettings` — the purple Power Apps header is shown, `showHeader: true`). First publish into the solution: `npm run push:first` | `cd code-app && npm run push` |
| Run the legacy standalone app | `cd app && npm run serve` → http://localhost:8080/ |
| Verify a deployed app URL | `node app/scripts/verify-app.mjs https://your-dev-host/app` |
| Regenerate app data from the seed | `cd app && npm run seed` |
| Generate Dataverse Web API ops from the model | `node scripts/generate-schema.mjs` |
| Deploy schema to DEV (also packages into the `dataverse-pmo` solution) | `.\scripts\deploy-schema.ps1` (defaults to DEV via `-Env`; PROD refused) |
| Environments | DEV `https://ts-htg-project-dev.crm3.dynamics.com` (all scripts target DEV only) · PROD `https://exhibitions.crm3.dynamics.com` (managed; released only by `scripts/release.ps1`) — see `docs/deployment-guide.md#environments` |
| Seed DEV demo data | `.\scripts\seed-data.ps1` |
| Security roles + auditing in DEV (from `schema/security.json`; idempotent, packages the roles into the solution) | `.\scripts\ensure-security.ps1` |
| Give people access: Entra groups → group teams → roles (DEV default; PROD with `-Env prod -AllowProduction`) — see `docs/security.md` | `.\scripts\setup-access.ps1 -AdminGroupId <id> -MemberGroupId <id>` |
| Verify an environment step by step | `.\scripts\verify-env.ps1` (DEV default; `-Env prod -AllowProduction` for read-only PROD; `-ExpectOrgId <guid>` pins the org) |
| Package schema into the solution (publisher `muse` + solution `dataverse-pmo` + components) | `.\scripts\ensure-solution.ps1` (idempotent; deploy-schema.ps1 runs both phases) |
| Start the browser bridge (when the Dataverse CLI is blocked) | `node tools/browser-bridge/server.cjs`, inject `tab.js` in a signed-in tab on the org origin, `export GP_BRIDGE_TOKEN=<token>` — see `tools/browser-bridge/README.md` |
| Build/push the PCF control | `pcf/GanttTimeline/README.md` (needs .NET 6 SDK + `pac`) |

Requires Node.js 22+ (tests use built-in type stripping for the PCF's `.ts`; the app itself runs on
any modern browser). PowerShell 7 for the Dataverse scripts.

## Layout map

```
AGENTS.md                  this file — start here
code-app/                  THE APP: React/TS/Fluent code app (see code-app/README.md)
  src/domain/stageGate.ts  stage-gate rules: gate assessment, locks, forecasts, cascade, decisions (pure, tested)
  src/domain/roadmap.ts    roadmap rows + time scale (pure)
  src/domain/setup.ts      create/shape projects, phase plans, gates, criteria, sites, galleries (pure, tested)
  src/domain/requirements.ts  gate requirements: follow their checklists; reference links, no approval (pure, tested)
  src/domain/project.ts    RAID, spending, approval route, health (pure, tested)
  src/domain/access.ts     roles, project teams, who may apply a change (pure, tested)
  src/domain/portfolio.ts  gallery and portfolio rollups (pure, tested)
  src/domain/list.ts       long lists: search, "Show all" pages, finished projects (pure, tested)
  src/domain/scope.ts      Portfolio scope: current projects, a fiscal year (Apr-Mar), or all (pure, tested)
  src/domain/templates.ts  plan templates: save from a project, read tolerantly, apply to a new project (pure, tested)
  src/domain/approvalRecord.ts  the spending approval record (PDF/email content) in the template's words (pure, tested)
  src/domain/emailApproval.ts   the emailed approval route: sent from the shared mailbox, the EO reply flow logs the answer (pure, tested)
  src/dataverse.js         Dataverse adapter (the muse_ tables), Node-tested with a fake SDK client
  src/data/                source picking (live vs sample), store (optimistic writes, undo)
  src/ui/                  App shell + hash routes; RoadmapScreen, PortfolioScreen (+ Assignments), records in modals; styles.css
  src/domain/assignments.ts  everyone's assignments across projects (portfolio → Assignments) (pure, tested)
  src/domain/assignmentMail.ts  the "you've been assigned" email when work lands on someone (pure, tested; daily digest: docs/flows-spec.md Flow 4)
  src/ui/Modal.tsx         the record and form modal shells: everything opens centred, no side drawers
  src/ui/Records.tsx       the record modal's host: project / gate / phase / gallery, Back trail, decision dialog
  src/ui/InlineEdit.tsx    typing in place: one labelled field with Save/Add + Cancel
  src/ui/GatePanel.tsx     the gate modal (most-read surface): summary, requirements, milestones, decisions
  src/ui/Requirements.tsx  requirement rows + checklist + reference links (gate modal and Plan tab)
  tests/                   node --test (.ts runs via type stripping)
app/                       legacy standalone Gantt app, zero-dependency (see app/README.md)
  src/timelineMath.js      timeline geometry (parity with pcf/.../timelineMath.ts)
  src/model.js             pure data -> rows/range/validation
  src/view.js              pure filters / CSV / URL state / record patching
  src/workspace.js         pure logic for Board / Project / Gate screens + hash routes
  src/app.js               shell, router, timeline renderer (keep DOM thin; logic in model/view/workspace)
  src/screens.js           Board, Project workspace, Gate review DOM
  src/store.js             data layer: ops, validation, undo, adapter contract + local adapter
  src/forms.js             create/edit forms, delete confirmation
  data/portfolio.json      GENERATED from data/seed.json — do not hand-edit
  scripts/                 serve.mjs (static server), from-seed.mjs, verify-app.mjs
  tests/                   node:test suites, no deps (incl. DOM stub smoke + real API server tests)
flows/eo-reply-logger.json the EO reply logger cloud flow (clientdata) in the dataversepmo solution: docs/flows-spec.md
schema/model.json          single source of truth for the Dataverse schema (15 choices, 16 tables, 19 rels)
schema/security.json       the two security roles' privileges (resolved and checked by scripts/security-plan.mjs)
alm/                       ALM scaffold: settings/*.json (placeholders), ledgers/, out/ (gitignored); see alm/README.md
scripts/env.ps1            shared env resolution + PROD guards, dot-sourced by every ps1 script
scripts/api.ps1            Web API transport: browser bridge when GP_BRIDGE_TOKEN is set, else the Dataverse CLI
scripts/                   generate-schema.mjs, deploy/seed/reset/verify-env/ensure-solution .ps1, check.mjs
tools/browser-bridge/      loopback bridge server + tab script: reach Dataverse via a signed-in browser tab (README.md)
data/seed.json             ordered, tagged seed records (source for app/data/portfolio.json)
pcf/GanttTimeline/         React PCF control (Dataverse landing page) — own package.json, needs pac/.NET
docs/                      deployment-guide, dev-test-plan, app-strategy, schema, flows, ...
design/concept.html        the Fluent 2 visual spec the app and PCF port
```

## How to make changes

- **Code app feature**: rules in `code-app/src/domain/` with tests in `code-app/tests/`; UI in `code-app/src/ui/`;
  run `cd code-app && npm test && npm run build`, then check it in a browser (`npm run dev`).
- **Legacy app feature**: put pure logic in `src/model.js` / `src/view.js` / `src/workspace.js`, DOM in `src/app.js` / `src/screens.js`; add tests
  in `app/tests/`; run `cd app && npm test`. Features should be testable one by one after deployment —
  `app/scripts/verify-app.mjs` and `docs/dev-test-plan.md` section 7 are the checklists.
- **Schema change**: edit `schema/model.json` only, then `node scripts/generate-schema.mjs`,
  deploy, `.\scripts\verify-env.ps1`. Additive columns are safe; never renumber choice values.
- **Seed change**: edit `data/seed.json`, run `cd app && npm run seed`, commit both.
- **Docs**: update the matching file in `docs/` and the README index in the same commit.

## Testing conventions

- `node --test`, zero dependencies. The DOM smoke test runs the real renderer against a minimal
  stub (no browser, no deps).
- `scripts/check.mjs` is the single gate: app tests, PCF timeline tests, schema generation matches
  `model.json`, `portfolio.json` in sync with seed, and a serve→`verify-app.mjs` roundtrip on an
  ephemeral loopback port.
- Keep commits focused; put verification (commands run + results) in the commit message when non-obvious.
