# Schema catalog

Everything below is defined in [`schema/model.json`](../schema/model.json) and compiled by `scripts/generate-schema.mjs`. Publisher prefix: `muse`.

## Entity relationship diagram

```mermaid
erDiagram
    muse_location ||--o{ muse_gallery : "has"
    muse_gallery ||--o{ muse_project : "hosts"
    muse_project ||--o{ muse_phase : "runs through"
    muse_project ||--o{ muse_gate : "governed by"
    muse_phase |o--o| muse_gate : "closed by"
    muse_phase ||--o{ muse_milestone : "checkpoints"
    muse_gate ||--o{ muse_gatecriterion : "requires"
    muse_gatecriterion ||--o{ muse_requirementcriterion : "checklist"
    muse_gate ||--o{ muse_gatedecisionlog : "decision trail"
    muse_project ||--o{ muse_raiditem : "logs"
    muse_project ||--o{ muse_expense : "spends against"
    muse_expense ||--o{ muse_expenseline : "itemizes"
    systemuser |o--o{ muse_gate : "owns"
    systemuser |o--o{ muse_raiditem : "owns"
    systemuser |o--o{ muse_expense : "requests"
    muse_project ||--o{ muse_projectmember : "team"
    systemuser |o--o{ muse_projectmember : "assigned as"
    muse_presence }o--|| systemuser : "heartbeat"
```

## Operating model

The museum organizes around **exhibitions**: each `muse_project` is almost always an exhibition, and it
belongs to a **site** (`muse_location`) and a **gallery within that site** (`muse_gallery`). A project runs
through four development phases — idea development, content development, design development, implementation —
each closed by a **gate that belongs to the project** (`muse_project_gates`). The development phases are
followed by the **public run** (the exhibition's opening to closing dates, held on the project, not a phase),
and exhibitions close through a small **deinstall** phase. Permanent projects skip the run: they have a
single **opening milestone** instead, which for them is the project's last gate. Only Permanent has no run;
Traveller, Capital and Other projects can all have one.

A new project starts empty or from a saved **plan template** (`muse_plantemplate`). Nothing is invented: a gate
starts with the requirements and approver the planner gave, by hand or from the template. Phases a project lacks
are drawn on the roadmap.

A **phase** is one of the five above (`muse_phasetype`). A project can split a phase into **sub-phases**, each its
own `muse_phase` row with its own name and gate: a large project may split design development into Concept,
Refinement and Final, while a small one keeps it whole. A row is a sub-phase when its phase has more than one row in
the project and its name differs from the phase's; a lone row is the phase itself, whatever it is called. Phases keep
the order above, sub-phases of a phase go by start date, and deinstall comes after the run.

## Tables

### muse_presence — active-user presence heartbeat (auditing off; parked)
*Parked (2026-12-05):* presence heartbeats were removed from the code app; the table stays in the managed schema to avoid a destructive removal in PROD.
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | User display name (`ctx.user.fullName`) |
| muse_userobjectid | String (64) | Microsoft Entra Object ID (`ctx.user.objectId`) |
| muse_useremail | String (200) | User principal name (fallback initials) |
| muse_lastseen | DateTime (UTC) | Timestamp of most recent heartbeat |
| muse_sessionid | String (64) | Optional host session ID for diagnostics |

### muse_location — a museum site
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | Primary name |
| muse_code | String (20) | Short code: MB, EW, NA |
| muse_colorhex | String (7) | Timeline bar color, e.g. #3E85D6 |
| muse_status | Choice | muse_recordstatus |
| muse_start / muse_end | Date only | |
| muse_progress | Whole number | 0-100 |

### muse_gallery — a room within a site
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | Primary name, e.g. "Gallery 408 · Special Exhibitions" |
| muse_locationid | Lookup → muse_location | Required, cascade delete |
| muse_status | Choice | muse_recordstatus |
| muse_start / muse_end | Date only | |
| muse_baselinestart / muse_baselineend | Date only | Baseline ghosts in the concept |
| muse_progress | Whole number | 0-100 |

The public run (opening to closing) now lives on the **project**, not the gallery: each gallery hosts many
projects over time, and each project carries its own run — or, for permanents, a single opening milestone.

### muse_project — an exhibition (or permanent) project within a gallery
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | Primary name, e.g. "408 special exhibition" |
| muse_galleryid | Lookup → muse_gallery | Required, cascade delete |
| muse_projecttype | Choice | Traveller / Capital / Permanent / Other |
| muse_status | Choice | muse_recordstatus |
| muse_start / muse_end | Date only | |
| muse_baselinestart / muse_baselineend | Date only | |
| muse_progress | Whole number | 0-100 |
| muse_budgetapproved | Currency | The approved budget expenses draw down |
| muse_opening | Date only | Exhibitions: first public day. Permanents: the opening milestone. The schedule never moves it; a late last gate shows as an opening risk |
| muse_closing | Date only | Exhibitions: last public day. Empty for permanents, which run indefinitely after opening |
| muse_documentlibraryurl | String (1000) | The project's SharePoint library on the exhibitions site. An admin pastes it in Edit project; the app trims it to the library and refuses sharing links, lists and other sites. The project's **Files** button opens it |
| muse_projectcode | String (20) | Short code that starts each spending request's reference (e.g. HOCKEY). Admins set it in Edit project; empty uses the first word of the name. Unique across projects (app check) |

### muse_phase — one development phase of a project
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | The phase's name, or the sub-phase's (e.g. Concept, Refinement, Final); unique within the project |
| muse_projectid | Lookup → muse_project | Required, cascade delete |
| muse_phasetype | Choice | Idea development / Content development / Design development / Implementation / Deinstall. The phase; repeats when the phase is split into sub-phases. It places the row and decides whether it has a gate (all but Deinstall) |
| muse_sequence | Whole number | 1, 2, 3… — the stage-gate order; renumbered when a phase is inserted |
| muse_start / muse_end | Date only | The phase's gate is dated on its last day by default |
| muse_baselinestart / muse_baselineend | Date only | |
| muse_status | Choice | muse_recordstatus. A phase can't be started while the gate before it is undecided |

Stage-gate rules (enforced in the code app, `code-app/src/domain/stageGate.ts`): phase N+1 is locked until phase N's gate
passes (Approved or Conditional go); when a gate slips, later phases are pushed forward just enough (never pulled back);
an undecided gate whose date has passed is forecast for today; the opening date never moves by itself. The opening-risk
rule reads the **last gated phase**: for exhibitions the implementation gate (before the run); for permanents the
opening milestone gate. A deinstall after the run can never threaten the opening.

### muse_gate — a stage-gate review on a project
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "Design development gate"; "Opening" for a permanent's milestone gate |
| muse_projectid | Lookup → muse_project | Required, cascade delete — gates belong to projects |
| muse_gateowner | Lookup → systemuser | |
| muse_label | String (10) | Gate lane label: G1… G4 |
| muse_scheduledate | Date only | Decision due. Defaults to the phase's last day; an admin may set another day (an override: it stays put when the phase moves, shifts with it when pushed, and the next phase still starts after it) |
| muse_gatestatus | Choice | Upcoming / In review / Passed / Failed |
| muse_readiness | Whole number | 0-100, drives the gate chip fill |
| muse_gatedecision | Choice | Approved / Conditional go / Hold / Recycle. A decision is never dated after today; a passed gate can't be held or sent back while a later gate has been decided |
| muse_decisiondate | Date only | |
| muse_decisionby | String (200) | e.g. "Aug 12, 2026 · Exhibitions committee" |
| muse_forum | String (200) | Approver (shown as "Approver" in the app) |
| muse_phaseid | Lookup → muse_phase | The phase this gate closes (optional, remove-link on delete) |
| muse_criterianote | Memo | Legacy free-text criteria; superseded by muse_gatecriterion rows (`code-app/scripts/from-seed.mjs` synthesizes the summary line for the sample data) |

### muse_gatecriterion — a gate requirement
Shown as **Gate requirement**; the table name predates requirements having criteria and is kept (renaming a deployed
table is destructive). A requirement is something the team delivers to pass the gate — "Final design documentation
delivered". Its status follows its checklist (`muse_requirementcriterion`); document links are references to
the outputs of the work, with no approval tied to them (changed 2026-11-25: there is no submit-and-review step). Rules:
`code-app/src/domain/requirements.ts`.

```
checklist items (admin confirms each: Complete · Incomplete · N/A)
  all Complete or N/A ──▶ Complete (stamped: confirmed by, on)      any Incomplete ──▶ Incomplete      otherwise ──▶ Open
no checklist: an admin clicks Mark complete (or Mark incomplete)      Waive (admin, with a reason) · Reopen undoes a waiver
```

- Adding an item to a Met requirement takes it back to Open; removing the last open item can complete it. A waived
  requirement's checklist is frozen until reopened; a decided gate freezes everything, except the **conditions** of a
  pass with conditions: requirements still open when the gate passed stay workable (confirm the checklist, mark complete,
  waive, links) until settled. Their wording and checklist stay as decided. With none left open the gate reads
  "Conditions met".
- Links: one on the requirement (`muse_documenturl`) and one on each checklist item. The project team adds, changes or
  clears them at any status until the gate is decided.
- The gate counts requirements, not checklist items: readiness = (met + waived) / total.
- Legacy: Submitted (100000004) is no longer set; rows that carry it read as Open (its label is now "Open").

| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "Final design documentation delivered" |
| muse_gateid | Lookup → muse_gate | Required, cascade delete |
| muse_sequence | Whole number | Display order |
| muse_criterionstatus | Choice | Requirement status: Pending ("Open") / Met ("Complete") / Not met ("Incomplete") / Waived; Submitted is legacy and reads as Open |
| muse_description | Memo | What the requirement is |
| muse_documenturl | String (1000) | Reference link to an output of the work (normally in the project's SharePoint library); no approval tied to it |
| muse_submittedon / muse_submittedby | Date only / String (200) | Legacy (the old submit step); cleared when such a row moves on |
| muse_reviewedon / muse_reviewedby | Date only / String (200) | Who confirmed it met (or waived it), and when |
| muse_evidence | Memo | Shown as **Review note**: why it was waived (legacy: why it was returned) |
| muse_assignee | String (100) | The project team member responsible for meeting it (display name; the app's picker lists the project's team). Can only be changed while the gate is undecided |

Members have Write on this table (they add reference links); adding, removing, confirming and waiving requirements is admin-only, enforced in
the app (`domain/access.ts` scopes a member's change to their projects).

### muse_requirementcriterion — a checklist item of a requirement
What the work must include ("Floor plan and elevations at 1:50"). An admin confirms each one; the requirement
follows. Members have Write too, for the reference link only (the app keeps everything else admin-only).

| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "Case layouts with object numbers" |
| muse_requirementid | Lookup → muse_gatecriterion | Required, cascade delete |
| muse_sequence | Whole number | Display order |
| muse_checkstatus | Choice | muse_checkstatus |
| muse_note | Memo | The reviewer's note on this item |
| muse_documenturl | String (1000) | Reference link to an output of the work this item confirms (added 2026-11-25) |

Plan templates (`muse_plantemplate`, version 2) carry each requirement's description and checklist; version 1
templates (requirements as plain strings) still read.

### muse_gatedecisionlog — the gate's decision trail
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "G2 conditional go" |
| muse_gateid | Lookup → muse_gate | Required, cascade delete |
| muse_decision | Choice | muse_gatedecision |
| muse_decisiondate | Date only | |
| muse_decidedby | String (200) | Person or forum |
| muse_rationale | Memo | Required for Conditional go, Hold and Recycle |

### muse_raiditem — a RAID log entry on a project
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | Title |
| muse_projectid | Lookup → muse_project | Required, cascade delete |
| muse_raidowner | Lookup → systemuser | |
| muse_raidtype | Choice | Risk / Action / Issue / Decision |
| muse_priority | Choice | High / Medium / Low |
| muse_raidstatus | Choice | Open / In progress / Closed |
| muse_duedate | Date only | |
| muse_details | Memo | |
| muse_assignee | String (100) | Owner: the M365 user's display name (text mirror of the strategy's systemuser lookup; pickers list live `systemusers`) |

### muse_expense — a spend request against a project budget

Fields follow the museum's approval template: TITLE, TOTAL COST, PAYMENT METHOD, SOURCE OF FUNDS,
RATIONALE, OWNER, CATEGORY. Payment method, owner and category are required on **new** requests by the app
(`saveExpense`); Dataverse keeps them optional so older rows load. Source of funds is optional: it often arrives after
approval, and it can be added or changed at any stage, approved included (`setSourceOfFunds`).

| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | TITLE |
| muse_projectid | Lookup → muse_project | Required, cascade delete |
| muse_amount | Currency | TOTAL COST ("spend up to") |
| muse_paymentmethod | Choice | PAYMENT METHOD: PO (100000000) · P-Card (100000001) |
| muse_requestreference | String (40) | The reference, e.g. `HOCKEY-FY26-27-004`: project code, fiscal year, a number counting up from 001 (`nextReference`). Given once, when raised; never renumbered. Older rows are empty and use `EXP-<8 hex>` from the row id |
| muse_sourceoffunds | String (100) | SOURCE OF FUNDS, optional: an IO number or other funding as typed (a bare number is shown as "IO: <number>"; empty is "To be confirmed" on the record) |
| muse_justification | Memo | RATIONALE |
| muse_assignee | String (100) | OWNER: display name. Not the submitter |
| muse_spendowner | Lookup → systemuser | OWNER as a directory user, when picked from the directory |
| muse_budgetline | Choice | CATEGORY (see muse_budgetline below) |
| muse_requestedby | Lookup → systemuser | Who submitted it: the signed-in user, stamped on create |
| muse_vendor | String (100) | Optional |
| muse_expensedate | Date only | Was "Needed by"; no longer asked for (2026-11-21). Older rows keep it |
| muse_expensestatus | Choice | Submitted (shown "Open") / In review (100000001, shown "Submitted") / Approved / Returned |
| muse_approvalstep | Whole number | 0 Returned · 1 Submitted · 2 Approved. (The legacy standalone app wrote a longer 0-4 curator/director route.) |
| muse_decisiondate | Date only | Approval: the day an admin approved it |
| muse_decisionby | String (100) | Approval: who approved it (name) |
| muse_approvedby | Lookup → systemuser | Approval: the approver as a directory user (their job title goes on the record) |
| muse_approvedon | Date and time | Approval: the moment of approval |
| muse_budgetreference | String (200) | Approval: the EO's budget coding, optional |
| muse_decisionnote | Memo | Approval: the EO's note, optional |
| muse_approvalcc | String (1000) | Approval: who else was told, "; "-separated |
| muse_approvalrecord | File (10 MB) | Legacy: the approval record PDF the app once generated and emailed. Kept for requests approved before 2026-11-27; no longer written |
| muse_approvalrecordstatus | Choice | Legacy: the generated record's progress (Pending · Saved · Emailed · Failed). No longer written |
| muse_recordsentat | Date and time | Legacy: when the generated record's email went. No longer written |
| muse_fiscalyear | Whole number | The fiscal year the request is budgeted in, by the calendar year it starts: 2026 = FY 2026-27 (April–March). Required on new requests; on the draft email as FISCAL YEAR |
| muse_senttoeoat | Date and time | The emailed route: when the PM drafted the approval email and sent it to the EO |
| muse_eoapproval | File (10 MB) | The EO's emailed approval (PDF or the email itself) the PM attaches when recording the decision: this attachment is the approval record |
| muse_eoapprovalname | String (300) | The file name of the attached EO approval, so lists can offer it without reading the file |
| muse_recordedby | String (100) | The PM who recorded the EO's approval |
| muse_eoreplyid | String (400) | Legacy: the EO's reply message id, logged by the EO reply flow (retired 2026-11-27) |
| muse_eoreplyat | Date and time | Legacy: when the EO's reply reached the shared mailbox (flow-logged) |
| muse_eoreplyfrom | String (200) | Legacy: the address the EO's reply came from (flow-logged) |
| muse_eoreplytext | Multiline (2000) | Legacy: the first lines of the EO's reply (flow-logged) |
| muse_approvalemail | File (10 MB) | Legacy: the EO's reply as .eml, exported by the EO reply flow (retired 2026-11-27); kept for approvals recorded before it |

**The approval route** ([app strategy](app-strategy.md#spending-approval-pm-drafts-the-email-eo-approves-by-email)):
the PM vets a request against its project's budget and drafts the standard "FOR APPROVAL" email (`code-app/src/domain/emailApproval.ts`
composes it; the PM sends it from Outlook), the EO replies in email, and the PM records the decision: `muse_decisionby` /
`muse_approvedby` / `muse_approvedon` name the EO, `muse_recordedby` the PM, and `muse_eoapproval` keeps the EO's
approval itself — the record is the attachment, openable from the request. The requester is emailed the decision
(approve or return) as the signed-in PM. The app reads every approval column as optional: an environment whose schema
predates them still loads, and writes leave them out (`TABLES.expenses.optional` in `code-app/src/dataverse.ts`).

### muse_expenseline — an expense logged against an approved request
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | Line description |
| muse_expenseid | Lookup → muse_expense | Required, cascade delete |
| muse_lineamount | Currency | |
| muse_expensedate | Date only | When the expense was incurred |
| muse_vendor | String (150) | Paid to (defaults from the request) |
| muse_reference | String (100) | Invoice / purchase-order number |
| muse_notes | Memo (2000) | |
| muse_assignee | String (100) | Recorded by: the M365 user's display name |
| muse_fiscalyear | Whole number | The fiscal year the expense counts in (2026 = FY 2026-27). Defaults from the date incurred and can differ from the request's year (an accrual); required on new expenses |

Fiscal years on costs: a cost without a recorded year counts in the year of its date (`requestYear` / `lineYear` in
`code-app/src/domain/project.ts`). The Portfolio's fiscal-year view adds up costs by these years
(`fiscalYearMoney` in `code-app/src/domain/scope.ts`). Both columns are optional to the app, like the approval columns.

Spending terms: `muse_expense.amount` is the **commitment** an admin approves; the team logs
expenses (`muse_expenseline`) only against approved requests, and every roll-up measures
**spent of committed** (request → project → gallery → portfolio).

### muse_milestone — a dated checkpoint inside a phase
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "AV installed" |
| muse_phaseid | Lookup → muse_phase | Required, cascade delete |
| muse_date | Date only | On or after the phase start, on or before its gate. Moves with the phase when it is pushed later |
| muse_status | Choice (muse_recordstatus) | Complete = done; anything else = open |
| muse_assignee | String (100) | The project team member responsible for it (display name; the app's picker lists the project's team) |

Admins add, edit and remove milestones on the project's Plan tab; members tick them done. Requirements and milestones
can each name one person from the project's team (`muse_assignee`), or nobody — a name stays on what it was assigned to
even after the person leaves the team, until someone reassigns it. Milestones don't gate anything.

### muse_keydate — a museum-wide notable day or span
Closures, holidays and special days, kept under **Settings → Key dates** and drawn as shaded bands on the
roadmap timeline. Standalone: no lookups. Not yet used by the working-day arithmetic (Mon–Fri only).
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "Winter closure" |
| muse_keydatetype | Choice (muse_keydatetype) | Holiday · Special event · Other (Closure is retired: stored closures show as holidays) |
| muse_start | Date only | The day, or the first day of a span |
| muse_end | Date only | Last day of a span (inclusive); empty for a single day |

### muse_plantemplate — a reusable phase plan
Saved by a planner from a project's plan (**Save as template**), listed under **Settings → Plan templates**, and
offered when creating a project. Standalone: no lookups; projects made from it are copies. Admins only: members have no access, and the app uses that to tell the roles apart ([security](security.md#how-the-app-knows-your-role)).
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | e.g. "Travelling show" |
| muse_definition | Multiline (100000) | JSON `{ version, phases: [{ type, name, days, approver?, requirements[] }] }` — lengths in Mon–Fri days; no dates, statuses or decisions. Read tolerantly (code-app/src/domain/templates.ts) |

### muse_projectmember — a person on a project team
Admins manage it on the project's **Team** tab. Everyone on a team is a team member: there is no lead or other
designation. Members can change a project's work (RAID items, spending requests,
expenses, milestones) only when they have a row here ([security](security.md)).
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | The person's display name (a mirror for showing the team) |
| muse_projectid | Lookup → muse_project | Required, cascade delete |
| muse_userid | Lookup → systemuser | The Dataverse user: what access checks match. Remove-link if the user is deleted. Seeded rows have none and match by name |

### muse_setting — an app setting by key
Admins edit them under **Settings**; everyone can read them. Optional table: an environment without it loads.
| Column | Type | Notes |
|---|---|---|
| muse_name | String (200) | The key, e.g. `spending.eoEmail` (the EO's address: set, spending uses the emailed route) |
| muse_value | Multiline (4000) | The value as text |

### Retired
Removed from the model after deployment (`retired` in model.json). `deploy-schema.ps1` deletes each from DEV, with its
column and any data in it; the next release then removes it from PROD.
| Retired | Was | Why |
|---|---|---|
| muse_systemuser_project_owner (column `muse_owner` on muse_project) | "Project lead" lookup | Never used by the app. Project teams (`muse_projectmember`) replace it, with no lead designation |

## Global choices

| Choice | Values |
|---|---|
| muse_recordstatus | Not started (100000000) · In progress (100000001) · At risk (100000002) · Complete (100000003) · Upcoming (100000004) |
| muse_gatestatus | Upcoming · In review · Passed · Failed |
| muse_gatedecision | Approved · Conditional go · Hold · Recycle |
| muse_raidtype | Risk · Action · Issue · Decision |
| muse_raidstatus | Open · In progress · Closed |
| muse_priority | High · Medium · Low |
| muse_expensestatus | Submitted · In review · Approved · Returned |
| muse_budgetline | Fabrication (100000000) · AVIT (100000001) · Graphics (100000003) · Other (100000006) · Base building (100000007) · Media production (100000008) · General supplies (100000009) · Licensing and translation (100000010) · Engagement (100000011). Retired, kept so old rows load: Art handling & logistics (100000002) · Insurance (100000004) · Conservation (100000005) |
| muse_paymentmethod | PO (100000000) · P-Card (100000001) |
| muse_approvalrecordstatus | Pending (100000000) · Saved (100000001) · Emailed (100000002) · Failed (100000003) |
| muse_criterionstatus | Pending (100000000, shown "Open") · Met (100000001, shown "Complete") · Not met (100000002, shown "Incomplete") · Waived (100000003) · Submitted (100000004) |
| muse_checkstatus (Checklist status) | Open (100000000) · Met (100000001, shown "Complete") · Not met (100000002, shown "Incomplete") · Not applicable (100000003) |
| muse_projecttype | Traveller (100000000, was "Exhibition") · Permanent (100000001) · Capital (100000002) · Other (100000003) |
| muse_phasetype | Idea development (100000000) · Content development (100000001) · Design development (100000002) · Implementation (100000003) · Deinstall (100000004) |
| muse_keydatetype | Closure (100000000, retired — shown and saved as Holiday) · Holiday (100000001) · Special event (100000002) · Other (100000003) |

All choice values start at 100000000 (the safe custom range, above Microsoft's reserved 0-segment) so seeded integer values are stable across environments.

## Design rationale: concept → tables

- **Timeline rows (Site / Gallery / Project)** map 1:1 to the three hierarchy tables; each carries the same status, dates, progress and baseline columns the timeline renders.
- **The operating model** is expressed in the data: exhibition and permanent projects share the site → gallery → project spine; development phases and gates are re-parented to projects (`muse_project_phases`, `muse_project_gates`) so each project owns its own stage-gate ladder, while the public run (or a permanent's opening milestone) lives on the project itself. Deinstall is a phase like the others — the run isn't.
- **The gate lane** became `muse_gate`, parented to projects, with label, readiness, status, decision and criteria mirroring the concept's gate chips and decision dialog. A permanent project's last gate **is** its opening milestone.
- **The project page's RAID log** became `muse_raiditem` with the concept's four types and priority chips.
- **The budget card and approval flow** became `muse_budgetapproved` on the project plus `muse_expense` (status, approval step and the logged decision on `muse_decisiondate`/`muse_decisionby`) and `muse_expenseline` for the team's expenses against an approved request.
- **User lookups** (gate owner, RAID owner, requested by) are optional systemuser references, NoCascade, so staff changes never disturb delivery records.

## Rollup and calculated columns (reporting)

The Web API cannot create rollup or calculated columns (no such metadata types — the maker portal sets
their `SourceType`), so these four are **created by hand in the DEV maker portal, inside the
`dataverse-pmo` solution**, and travel to PROD inside the managed export. `schema/model.json` carries
them (`"manual": true`) so the deploy script *reports* them — `MANUAL …` when missing, `SKIP` when
present — and never fails. The definitions are the reporting contract; the app computes the same
figures live (given below), so a report and the app can differ only inside a rollup refresh window.

| Column | Table | Kind | Definition (maker portal wording) | App's live twin |
|---|---|---|---|---|
| `muse_approvedtotal` | `muse_project` | Rollup (money) | SUM of `muse_amount` on `muse_expense` (related via `muse_ProjectId`) where `muse_expensestatus` **equals** Approved (100000002) | `budgetOf().committed` (`code-app/src/domain/project.ts`) |
| `muse_openraidcount` | `muse_project` | Rollup (whole number) | COUNT of `muse_raiditem` (related via `muse_ProjectId`) where `muse_raidstatus` **does not equal** Closed (100000002) | `isOpenRaid` / `raidCounts().open` (`code-app/src/domain/project.ts`) |
| `muse_baselinevariance` | `muse_project` | Calculated (whole number) | `DiffInDays(muse_end, muse_baselineend)` → finish minus baseline finish; positive is late against baseline | the baseline ghost on the roadmap (planned vs planned-baseline) |
| `muse_daysuntildue` | `muse_gate` | Calculated (whole number) | `DiffInDays(Now()`, **`muse_scheduledate`**) → due minus today; negative is overdue | `gateTiming` (`code-app/src/domain/stageGate.ts`) |

**Creating them (DEV, once):** make.powerapps.com → Tables → the table → Add column → the kind and
definition above, data type Money / Whole number, always inside the `dataverse-pmo` solution
(Tables → the solution's tables, not "All" tables, so the column is a solution component). Then
`.\scripts\deploy-schema.ps1` reports `SKIP … (present)`, and the next `release.ps1` ships them.

**Refresh:** rollups recalculate on the platform's hourly schedule. Reporting should say so, and can
force a recalc on demand (`CalculateRollupField`) before a committee pack — see
[reporting.md](reporting.md).

## Deliberate exclusions (MVP)
- Security: two roles (EXHIBITIONS ROADMAP ADMIN / MEMBER) from `schema/security.json`; auditing on for every table (`auditAllTables`). See [security.md](security.md).
