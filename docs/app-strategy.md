# App strategy v3: the code app is the app (Gantt landing included)

## Direction (decided 2026-11-18)

Merge the strongest parts of exhibition-pmo (the model-driven app on `ram_`, retired from DEV and PROD on 2026-11-20) into this code app:

| Question | Decision |
|---|---|
| Schema | Keep `muse_`. Port exhibition-pmo ideas as additive tables/columns (done: phases, gate criteria, decision log, public run dates). **2026-11-19 re-shape (non-additive)**: operating model baked in — sites + galleries, projects are exhibitions or permanents, phases and gates re-parented to projects (see the [operating model](schema.md#operating-model)). The `ram_` tables were removed with ExhibitionPMO on 2026-11-20. |
| Stack | React + TypeScript + Fluent UI 9 + Vite in `code-app/` — the single app. |
| Navigation | **The Roadmap is the app** (2026-12-05 scope cut): home for admins and members → click into a project (RAID + spending) in the docked record rail → cross-project rollups live in a Power BI dashboard over Dataverse ([reporting.md](reporting.md)), not in-app; an exec-only embedded dashboard is deferred. Settings is the header gear's admin dialog. Assignee notifications: an email the moment work is assigned (Outlook, sent as the assigner), a daily digest flow for what's still open ([flows-spec.md](flows-spec.md)). |
| Gates | Independent management decisions recorded in the app as a simple **Decision + Rationale** (any gate can be recorded in any order; never blocked by or freezing Scope). Phase-tagged subtasks appear below as read-only/live **Scope context**. |
| Look | Fluent 2, refined, M365-native. |
| Roles (v1) | Admin (schedule, gates, money, assignments) and Member (their projects' work), from Dataverse security roles granted through two Entra groups; projects carry a team (`muse_projectmember`). See [security.md](security.md). |

Delivered: the roadmap slice (stage-gate rules + roadmap UI); the project page (RAID log, spending with the approval
route, health). The in-app Portfolio screen and full-screen Project Workbench were cut on 2026-12-05 — rollups moved to Power BI ([reporting.md](reporting.md)) — and Settings became the header gear's admin dialog. Spending approvals: one admin decision
per request, the decision logged (who/when), then the team logs expenses against the approved request. Descriptive UI
copy is minimal on purpose and added back deliberately. Delivered since: security-role-driven
Admin/Member with project teams, conflict-safe saves for many users ([security.md](security.md)). Since: assignee
notifications — the "you've been assigned" email when work lands on someone (`code-app/src/domain/assignmentMail.ts`),
with the daily digest specced as Flow 4 ([flows-spec.md](flows-spec.md)).

Decision (DEV deploy session): **Power Apps code app, not a model-driven app.** The Dataverse track
(schema, seed, solution packaging) stays as the data backbone; the UI is a code app living in the
`dataverse-pmo` solution in DEV, with the Gantt timeline as its landing screen.

## The plan now

**Status (2026-12-05): features locked — polish only, plus Power BI reporting.** Everything below is live in DEV and
PROD (`alm/ledgers/deployed.prod.json`). See [docs/roadmap.md](roadmap.md) for the single remaining backlog item
(Power BI reporting over the existing `muse_` tables).

| Layer | What | Status |
|---|---|---|
| 1 · Dataverse schema + seed | `muse_` tables, choices, relationships, security roles, and demo seed — the data backbone | Live in DEV and PROD inside `dataverse-pmo`. Complete; no schema changes needed for Power BI ([reporting.md](reporting.md)). |
| 2 · Code app (Power Apps, `pac code`) | Single-screen React SPA: Roadmap + docked Project Drawer + My Work rail + Settings dialog | Live in DEV and PROD. Features locked; polish and real-use fixes only. |
| 3 · Reporting (Power BI) | Read-only portfolio health, spend vs. budget, and gate calendar over `muse_` tables | Only active backlog item ([reporting.md](reporting.md)). |

## Why this shape

- A code app owns its whole shell — navigation, record forms, and the Gantt landing on one screen — and talks to Dataverse with the signed-in user's Entra identity. No generated-form chrome around the timeline.
- Everything the product needs (schema components, connection references, the app) lives in the `dataverse-pmo` solution, so ALM is one story: `pac solution export` → managed zip → PROD import. Other apps in the environment are untouched.
- The sample data pipeline stays: `data/seed.json` generates `code-app/src/data/sample-portfolio.json` (`code-app/scripts/from-seed.mjs`), so the app can run outside the player with realistic demo data.

## Consequences for the build

1. `pac code push -s dataversepmo` associates the code app with the solution — that is the app's packaging step (see the quickstart).
2. Licensing: code apps use the Dataverse connector, which is **premium** — end users need Power Apps per-app or per-user plans. The DEV developer plan covers building and solo testing.
3. The model-driven quickstart is removed; [code-app-quickstart.md](code-app-quickstart.md) replaces it. The PCF stays shelved, not deleted.
4. Flows ([flows-spec.md](flows-spec.md)) still go into the same solution; connection references travel with ALM exports.

## Decision gates

- **Schema holds**: column/label feedback from the DEV test round lands in `schema/model.json` and redeploys in minutes; the code app reads columns by name, so adding columns is additive.
- **Choice values freeze**: the app and all flows map integers (100000000+) to labels client-side; labels may change freely, values may not.
- **Model-driven app trigger**: only if a governed forms surface is needed alongside the code app (e.g. back-office record admin) — then add a small model-driven app to the same solution; do not migrate the Gantt into it.

## Operating model (implemented)

Projects organize around exhibitions: almost every project is an exhibition, belonging to a
**site** and a **gallery within that site**. Each project runs through the museum's four
development phases — idea development, content development, design development, implementation —
and each phase's gate sits on its last day by default (admins may set another day) **and belongs to the project**. Phases hold dated milestones. Exhibitions then open
(the run, held on the project as opening/closing) and close through a small **deinstall** phase.
**Permanent** projects skip the run: their last gate **is** the opening milestone. The roadmap
shows this spine: site → gallery (group) → project (expandable programme lane) → phase and run
rows; `code-app/src/domain/stageGate.ts` enforces the ladder, and opening risk reads the last
gated phase so a post-run deinstall can never threaten an opening. The grouping (site → gallery) is
fixed; the order within it is the viewer's choice — planned start (the default) or public opening,
undated last — remembered per browser (`code-app/src/domain/roadmap.ts`).

Planners build the structure in the app, not in Dataverse forms: **New project** drafts the phase plan from the
opening (or start) and creates the project, phases, gates and starting exit criteria in one change; the project's
**Plan** tab edits phases, gates and criteria in place; the **Settings dialog → Sites & galleries** keeps the places. The rules live in
`code-app/src/domain/setup.ts`: a phase can be split into sub-phases (design development as Concept, Refinement and Final,
each gated; it varies by project); phases keep the canonical order, sub-phases go by start date, and inserting one
renumbers the sequence without touching any gate's name; a decided gate's criteria are
frozen (except the open conditions of a pass with conditions, which stay workable until settled), and only records with no history (no decision, approved spending or started work) can be deleted.

## Assignees (M365 directory)

Every RAID item, spending request and logged expense carries a person from the environment's
user directory. In live Dataverse the pickers list `systemusers` (wired as a code-app data
source — `pac code add-data-source systemusers`); the record stores the user's display name
(`muse_assignee`), seeded sample data mirrors a gallery team. Rules (domain/project.ts):
an item without an assignee refuses to save; new records default to the signed-in user.

## Spending: commitment vs spend

The approval route is described in [Spending approval: PM drafts the email, EO approves by email](#spending-approval-pm-drafts-the-email-eo-approves-by-email)
(rearchitected 2026-11-27). Then the team records expenses against the commitment in a modal (what, amount, date, paid to,
reference, recorded by, notes). Roll-ups measure spent of committed at every level: request
(spent of its amount), project strip (spent + earmarked), gallery cell and portfolio totals.
Spending past a commitment warns — recorded honestly, never blocked.

## Connectors spike (backlog 0.1, 2026-11-20)

What the code app can do as the signed-in user, checked in DEV:

| Question | Answer |
|---|---|
| (a) Send mail with a PDF attached, as the approver | **Yes.** Office 365 Outlook `SendEmailV2` takes base64 attachments. Its `Sensitivity` field takes a label id, and `GetSensitivityLabels` lists the tenant's labels, so the email carries the real "Protected A" label when the tenant has one by that name. Added with `pac code add-data-source -a shared_office365 -c <connection>`. |
| (b) Upload and download a Dataverse file column | **Yes.** The SDK's data client has `uploadFileToRecord` / `downloadFileFromRecord` (128 MB per file), through the same native Dataverse data sources. No connector needed. |
| (c) List, upload and open files in a SharePoint library | **Not with `pac`.** `pac code add-data-source` binds SharePoint as one fixed library (list-item CRUD only), which doesn't fit a library per project. The npm `pa` CLI generates the full SharePoint service (`ListFolder`, `GetFileContent`, `CreateFile`) taking the site and path per call. Redo with `pa app add data-source --connector sharepointonline` when `pa` is signed in. |

**Open risk: consent.** Each connector in `power.config.json` makes the player ask every user to allow it on first
open. In 2026-11 the Dataverse *connector* left that dialog's Allow button disabled, which is why Dataverse is native.
Outlook is the first connector back in. Check it in the DEV player as an admin and as a member before releasing.
If Allow is disabled again, the fallback is the backlog's later design: a solution flow sends the email (1.9).

**ALM.** The Outlook connection is per environment. DEV has one. PROD needs its own connection, mapped to the app's
connection reference when the managed solution is imported (backlog 0.3).

## Spending approval: PM drafts the email, EO approves by email (rearchitected 2026-11-27)

**How spending really works.** Every request goes through the project manager (PM) first. The PM checks it against the
budget, then emails the EO the standard "FOR APPROVAL" request. The EO answers by email, and that email is the official
record. The email approval is how the workplace works; the app doesn't replace it — and it never sends on anyone's
behalf.

**The rule: the EO's side stays in email, and the PM stays in control.** The app is the team's ask and the PM's triage
zone: it composes the email, and the PM reviews it and sends it themselves from Outlook.

| Step | Who | What happens | Status |
|---|---|---|---|
| 1. Submit | Team member | Raises the request in the app (title, total cost, payment method, source of funds, rationale, owner, category, vendor, fiscal year). The intake-notice flow emails the PM on new submissions and resubmissions (quiet when the PM submits themselves). | Submitted |
| 2. Triage & send | PM only (`spending.pmEmail`) | Reviews in **PM queue → To triage**, then **Send to EO**. Sends the formatted "FOR APPROVAL" email directly from the PM's Outlook (with `Protected A` label and `[HOCKEY-FY26-27-004]` reference), or copies/downloads `.eml` as a fallback. | With EO |
| 3. Approve | EO | Replies in Outlook, as today. The reply lands in the PM's mailbox; the app listens to nothing. | With EO |
| 4. Record | PM only | When the approval arrives, **Approve** (optional approval date, budget ref, note, and EO email attachment — attachable now or later). The requester is emailed the decision. | Approved |
| Return | PM only | Any waiting request can be **Returned** with a note; the requester is emailed and can edit and resubmit. | Returned |

**What is recorded.** Approver = the EO (name from the directory), approved on = when the PM recorded it, recorded by =
the PM, the budget reference, the note, and the attached EO approval (`muse_eoapproval`, its name in
`muse_eoapprovalname`) — the attachment *is* the record, openable from the request. The expense grid follows: the team
logs expenses against the approved commitment, and the roll-ups (request, project, gallery, portfolio) keep budget
utilization accurate across all of them.

**Why this shape (2026-11-27).** The previous route had the app send from the shared mailbox and a cloud flow parse the
EO's reply. That machinery was replaced: drafting keeps the PM's own words and mailbox in the loop (the reply comes
straight back to them), no flow watches email, no reply is parsed, and the record is the EO's own approval, attached
by the person who read it. The app asks nothing of the EO.

**Intake notices.** The spending-intake-notice flow ([flows-spec.md](flows-spec.md)) emails the PM the moment a request
is raised, so the triage zone never waits on someone opening the app. Decision emails (approve, return) are sent by the
app itself, as the signed-in PM, through the Outlook connection — no flow involved.

**Settings.** An admin picks the EO from the user list in the **Settings dialog → Email & notifications** (`muse_setting`
`spending.eoEmail`, which pre-addresses the draft) and the intake notice's recipient (`spending.pmEmail`).

**Connections.** The app's decision emails go through the Outlook connection reference `muse_office365outlook`, sent
as the signed-in PM. The intake-notice flow uses `muse_dataverse` and `muse_office365outlook`; both run as the
connection owner until a service account exists.

**Limits, accepted:**
- The flow runs as the owner's connections. If a connection expires, intake notices stop until it is re-authenticated;
  nothing is lost — the requests are in the queue.
- Approvals recorded by the previous route keep the `.eml` reply the flow saved (`muse_approvalemail`); new approvals
  keep the EO's approval the PM attaches.
