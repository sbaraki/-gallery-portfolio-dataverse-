# App strategy v3: the code app is the app (Gantt landing included)

## Direction (decided 2026-11-18)

Merge the strongest parts of exhibition-pmo (the model-driven app on `ram_`, retired from DEV and PROD on 2026-11-20) into this code app:

| Question | Decision |
|---|---|
| Schema | Keep `muse_`. Port exhibition-pmo ideas as additive tables/columns (done: phases, gate criteria, decision log, public run dates). **2026-11-19 re-shape (non-additive)**: operating model baked in — sites + galleries, projects are exhibitions or permanents, phases and gates re-parented to projects (see the [operating model](schema.md#operating-model)). The `ram_` tables were removed with ExhibitionPMO on 2026-11-20. |
| Stack | React + TypeScript + Fluent UI 9 + Vite in `code-app/`. The zero-dependency `app/` stays as a legacy demo. |
| Navigation | Roadmap is home → click into a project (RAID + spending) → portfolio level holds rollups. Notifications in-app first, M365 later. |
| Gates | Hard stage-gate: a phase can't start until the gate before it passes; slipping a gate pushes later phases. Gate clarity = readiness at a glance + gate as the phase boundary + a decision trail. |
| Look | Fluent 2, refined, M365-native. |
| Roles (v1) | Admin (schedule, gates, money, assignments) and Member (their projects' work), from Dataverse security roles granted through two Entra groups; projects carry a team (`muse_projectmember`). See [security.md](security.md). |

Delivered: the roadmap slice (stage-gate rules + roadmap UI); the project page (RAID log, spending with the approval
route, health) and the portfolio screen (rollups, approvals queue, RAID alerts). Spending approvals: one admin decision
per request, the decision logged (who/when), then the team logs expenses against the approved request. Descriptive UI
copy is minimal on purpose and added back deliberately. Delivered since: security-role-driven
Admin/Member with project teams, conflict-safe saves for many users ([security.md](security.md)). Next: notifications.

Decision (DEV deploy session): **Power Apps code app, not a model-driven app.** The Dataverse track
(schema, seed, solution packaging) stays as the data backbone; the UI is a code app living in the
`dataverse-pmo` solution in DEV, with the Gantt timeline as its landing screen.

## The plan now

| Layer | What | Status |
|---|---|---|
| 1 · Dataverse schema + seed | 12 tables, 12 choices, 15 relationships, demo data (key dates `muse_keydate` added after the last DEV deploy; additive) — the data backbone | Deployed to DEV via the scripts (browser bridge transport), packaged into the `dataverse-pmo` solution. **Next DEV deploy is destructive**: gates/phases were re-parented, so `reset-schema.ps1` → `seed-data.ps1` (see [deployment guide](deployment-guide.md)) |
| 2 · Code app (Power Apps, `pac code`) | Full React SPA associated with the `dataverse-pmo` solution; the Gantt timeline ported from `app/` is the landing screen, record-editing screens follow | Next: [code-app quickstart](code-app-quickstart.md) |
| 3 · PCF control (`pcf/GanttTimeline`) | React PCF control | **Shelved** — there is no model-driven shell to embed it in; the code app renders the timeline directly. Kept in the repo (parity tests still enforce `app/src/timelineMath.js` ↔ `pcf/.../timelineMath.ts`) in case a model-driven surface is ever needed |

## Why this shape

- A code app owns its whole shell — navigation, record forms, and the Gantt landing on one screen — and talks to Dataverse with the signed-in user's Entra identity. No generated-form chrome around the timeline.
- Everything the product needs (schema components, connection references, the app) lives in the `dataverse-pmo` solution, so ALM is one story: `pac solution export` → managed zip → PROD import. Other apps in the environment are untouched.
- The standalone `app/` (zero-dependency static Gantt) remains the no-Dataverse demo and the source of the UI modules to port; its pure logic (`model.js`, `view.js`, `timelineMath.js`) carries over with its tests.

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
gated phase so a post-run deinstall can never threaten an opening.

Planners build the structure in the app, not in Dataverse forms: **New project** drafts the phase plan from the
opening (or start) and creates the project, phases, gates and starting exit criteria in one change; the project's
**Plan** tab edits phases, gates and criteria in place; **Settings → Sites & galleries** (behind the header gear, not a top-level section) keeps the places. The rules live in
`code-app/src/domain/setup.ts`: one phase per canonical type in canonical order, gate labels follow the phase type
(G1 Idea … G4 Implementation, so inserting a phase never relabels a decided gate), a decided gate's criteria are
frozen, and only records with no history (no decision, approved spending or started work) can be deleted.

## Assignees (M365 directory)

Every RAID item, spending request and logged expense carries a person from the environment's
user directory. In live Dataverse the pickers list `systemusers` (wired as a code-app data
source — `pac code add-data-source systemusers`); the record stores the user's display name
(`muse_assignee`), seeded sample data mirrors a gallery team. Rules (domain/project.ts):
an item without an assignee refuses to save; new records default to the signed-in user.

## Spending: commitment vs spend

The approval route is described in [Spending approval: PM vets, EO approves by email](#spending-approval-pm-vets-eo-approves-by-email)
(decided 2026-11-21). Without an EO address in Settings it falls back to one admin decision per request.
Then the team records expenses against the commitment in a modal (what, amount, date, paid to,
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

## Spending approval: PM vets, EO approves by email (decided 2026-11-21)

**How spending really works.** Every request goes through the project manager (PM) first. The PM checks it against the
budget, then sends a pre-formatted "FOR APPROVAL" email to the EO. The EO answers by email. The PM exports that email chain
as a PDF, and that PDF is the official record. The spender needs it to claim the expense in SAP Concur. Today this runs
on an MS Form, an automation button and a manual PDF export.

**The rule: the EO's side doesn't change, and nobody uploads anything.** The app takes over the PM's busy work. The
EO keeps working in Outlook and never opens the app. A manual upload step was rejected as busy work.

| Step | Who | What happens | Status |
|---|---|---|---|
| 1. Submit | Team member | Raises the request in the app (replaces the MS Form). | Submitted ("To vet") |
| 2. Vet | PM (admin) | Checks it against the budget (the commitment meter shows the impact), then **Send to EO**. The app sends the "FOR APPROVAL" email **as the PM**, to the EO, CC the shared mailbox. The subject carries the request reference, e.g. `[HOCKEY-FY26-27-004]` (project code, fiscal year, a number counting up; older requests `[EXP-3F2A9C1B]`). | With EO |
| 3. Approve | EO | Replies in Outlook, as today. | With EO |
| 4. Find the reply | App | Searches the **PM's own mailbox** for the reference, keeping only mail from the EO received after the send. The request then shows the reply's first lines. If the EO started a new email instead of replying, **Pick the reply** lists the EO's recent emails. | With EO · reply found |
| 5. Record | PM | Reads the reply, then **Record approval** (or **Return**, if the EO declined). The PM confirms because replies can carry conditions ("approved, cap at $500"). | Approved |
| 6. Keep the real chain | App | Exports **that reply** as `.eml` (Outlook connector `ExportEmail_V2`), which is the genuine message with the earlier emails quoted below it. The `.eml` is saved on the request, a PDF of it in Outlook's print layout is saved beside it, and the PDF is emailed to the spender (owner), CC the shared mailbox. | Record: Pending → Saved → Emailed |
| 7. Claim | Spender | Attaches the PDF to their SAP Concur claim, from the email or from the request. | — |

**What is recorded.** Approver = the EO (name and title from the directory), approved on = when the EO's reply arrived,
recorded by = the PM. The reply's message id is kept, so the record always points to one real email.

**Why the PDF is drawn by the app.** No Microsoft API produces Outlook's own "Print → PDF". The app renders the
exported `.eml` itself: the PM's name at the top, the From / Sent / To / Cc / Subject block, then the message body
unchanged, including the quoted chain. Images and signature layouts are simplified, but the text is the email's own.
The `.eml` stays on the request as the original. If the EO's reply doesn't quote the request (some phone apps trim it),
the PDF adds the request as it was sent, so the chain is always complete.

**Settings.** An admin picks the EO from the user list in **Settings → Spending approvals** (search by name, title or
email; only people with an email address are offered). The app stores their address (new table `muse_setting`; admins
edit, everyone reads). If the user list can't be loaded, the address is typed instead. The shared mailbox stays `ExhibitionProjects@gov.ab.ca` (backlog 0.3). With no EO address set, the
app keeps the earlier one-click admin approval, so nothing breaks before the setting exists.

**Connector use.** Only admins (PMs) send or read mail. They use the Office 365 Outlook connection the app already has:
`SendEmailV2`, `GetEmailsV3` (search), `ExportEmail_V2`. Members never use Outlook from the app, so they never see the
consent prompt. No flow and no service account are needed. Mail is read only from the signed-in PM's own mailbox.

**Choice values.** None added. `muse_expensestatus` 100000001 ("In review") is relabelled **With EO**.

**Limits, accepted:**
- Replies are found when the PM opens the app (or presses Check for replies), not in the background. A background
  flow waits for a service account (backlog 1.9).
- If two PMs share the work, the reply is found in the mailbox of whichever PM sent the request.

