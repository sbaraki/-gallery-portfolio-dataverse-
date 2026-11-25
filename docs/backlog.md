# Backlog: spending approval records and SharePoint libraries

Status: planned for **after user testing**. Agreed with the owner on 2026-11-20.
**2026-11-22 (owner):** the spending record is the emailed approval chain (Epic 5); the SharePoint scope is 2.1 only — see Epic 2.

Two integrations:
1. **Spending approval paper trail (audit).** On approval, an email with every detail of the approval goes to the shared mailbox. The same record is kept as a PDF on the spending request, and anyone who can see the request can download it.
2. **SharePoint Online files.** Seamless access to each project's library on the shared exhibitions site.

**Out of scope for now:**
- In-app notifications: cut as redundant.
- Email notifications for assignments (risks, actions, timeline): on hold until a service account exists. The groundwork in Epic 0 (people stored as real users with email addresses) is what they will need.

## Decisions

- ~~**Approval stays an in-app admin click.**~~ **Superseded 2026-11-21 by Epic 4:** the PM vets in the app, the EO approves by email, and the real email chain is the record (`docs/app-strategy.md`, "Spending approval"). The one-click admin approval stays as the fallback when no EO address is set. There is still no Power Automate approval chain; `docs/flows-spec.md` Flow 1 stays superseded.
- **Only approvals produce a record.** Returns don't.
- **One email per approval**, sent from the EO's own mailbox. It contains the approval and, quoted below it, the full request.
- **No service account yet**, so the **code app does the work as the signed-in approver**, through the Office 365 Outlook and SharePoint connectors. No background flow is needed. This moves to a flow once a service account exists (item 1.9), without changing the screens.
- **One SharePoint library per project** stays. It's the permission boundary, since each project has its own users. Folders with unique permissions in one library are possible, but every folder becomes its own permission scope, which is harder to see and audit and easy to break. The setup work is removed instead by item 2.4.
- **DEV uses the real mailbox and site.** DEV emails start with `[DEV]` so test approvals are easy to tell apart in the shared mailbox.

| Setting (environment variable) | Value (DEV and PROD) |
|---|---|
| `muse_SharedApprovalsInbox` | `ExhibitionsRoadmap@gov.ab.ca` |
| `muse_SpoSiteUrl` | `https://abgov.sharepoint.com/sites/S500D30-RAMVE` |

Admins are owners of the SharePoint site.

## The approval template (fixed)

These categories are non-negotiable. Every spending request stores each one, and the email and PDF are generated from that data. The record keeps today's two halves of the email thread: the requester's "FOR APPROVAL" email and the EO's reply with budget coding.

| Template line | Example | Stored in |
|---|---|---|
| Project (intro + subject) | Hockey: Faster Than Ever | project name (exists) |
| TITLE | Smudging Honorarium | `muse_name` (exists) |
| TOTAL COST / "spend up to" | $600 | `muse_amount` (exists) |
| PAYMENT METHOD | PO | **new** choice `muse_paymentmethod`: 100000000 PO, 100000001 P-Card |
| SOURCE OF FUNDS | IO: 1009093 | **new** text `muse_sourceoffunds` (100), typed by the requester; shown as "IO: <value>" |
| RATIONALE | Budget allocated for… | `muse_justification` (exists; relabelled "Rationale") |
| OWNER | Krystal Newcombe | `muse_assignee` relabelled **Owner**, plus **new** `muse_spendowner` systemuser lookup. The owner isn't the submitter: the submitter is `muse_requestedby`, the signed-in user, set automatically. |
| CATEGORY | Fabrication | `muse_budgetline` relabelled **Category** (see the category list below) |
| EO approval: who and when | Michael Thome, Director of Visitor Experience, 2026-11-19 1:46 PM | **new** `muse_approvedby` lookup, `muse_decisionby` name, **new** `muse_approvedon` datetime, and the approver's job title from systemuser `title` |
| EO budget reference | VE27-03 (Feature - Hockey - install & augment) | **new** text `muse_budgetreference`, **optional** at approval |
| EO note | "Approved. Please use…" | **new** memo `muse_decisionnote`, optional |
| Extra CCs | RAM FIN, Madeleine Finlay | **new** text `muse_approvalcc`. The approver picks people or mailboxes at the approve step; they're saved so the record shows who was told. |
| Classification | Protected A | fixed footer on the email and PDF |

**Cost categories** (`muse_budgetline`, shown as "Category"). Choice values never change, so existing values get the new names where they match, and the rest of the list is added as new values.

| Value | Today | New label |
|---|---|---|
| 100000000 | Fabrication & casework | Fabrication |
| 100000001 | AV & media | AVIT |
| 100000003 | Interpretation & graphics | Graphics |
| 100000006 | Other | Other |
| 100000007 | — | Base building |
| 100000008 | — | Media production |
| 100000009 | — | General supplies |
| 100000010 | — | Licensing and translation |
| 100000011 | — | Engagement |
| 100000002 / 100000004 / 100000005 | Art handling & logistics / Insurance / Conservation | **Retired.** Keep the values so old rows still load. New requests can't pick them. Map seed rows using them to the new categories; existing DEV/PROD rows keep their stored value. |

**Email:**
- **To:** the shared mailbox.
- **CC:** whoever the approver added.
- **Subject:** `APPROVED - <Project> - <Title>`.
- **Body, top (approval block):** "Approved." with the EO's name and title, date and time, the budget reference if given, and the note.
- **Body, below a divider (request block):** the request exactly as the template lays it out. It opens "Requesting EO approval to spend up to $X in support of <Project>.", lists TITLE … CATEGORY with the same red labels, and ends "Submitted by <requester> on <date>".
- **Footer:** "Classification: Protected A".

**PDF:** the same content, plus the record ID and "Generated by Exhibitions Roadmap on <datetime>".

## Epic 0: Foundations

| # | Item | Notes |
|---|---|---|
| 0.1 | **Spike: code app connectors.** Add Office 365 Outlook and SharePoint Online to `code-app` in DEV. | **Go/no-go.** Confirm: (a) sending mail as the signed-in user with a PDF attached, and whether a sensitivity label can be applied; (b) uploading and downloading a Dataverse file column from the code app; (c) listing, uploading and opening files in a SharePoint library. Write up the result in `docs/app-strategy.md`. |
| 0.2 | **Requester, owner and approver as real users.** Map `muse_requestedby`, `muse_spendowner` and `muse_approvedby` in `code-app/src/dataverse.js`, alongside the name text. Add `internalemailaddress` to the directory query. | `AssigneeField` (`code-app/src/ui/forms.tsx`) already picks systemusers. |
| 0.3 | **Environment variables** (table above) and **connection references** in the solution; values in `alm/settings/{dev,prod}.json`. | Connections are created by hand once per environment. |
| 0.4 | **Docs.** Retire Flow 1 in `docs/flows-spec.md`, and update `docs/connections-guide.md` and `docs/schema.md`. | Same commit as the change. |

## Epic 1: Spending approval record (email + PDF)

What happens on approval:
1. The admin approves, optionally adding a budget reference, a note and CCs.
2. The app saves the decision.
3. It builds the record and renders the PDF.
4. It saves the PDF to the request.
5. It emails the shared mailbox with the PDF attached.
6. The request shows **Approval record · Download PDF**.

| # | Item | Notes |
|---|---|---|
| 1.1 | **Lists confirmed** (2026-11-20): payment methods PO and P-Card; the cost categories above; source of funds is free text. | ✅ Done |
| 1.2 | **Schema** (additive):<br>On `muse_expense`: `muse_paymentmethod`, `muse_sourceoffunds`, `muse_spendowner`, `muse_approvedby`, `muse_approvedon`, `muse_budgetreference`, `muse_decisionnote`, `muse_approvalcc`, `muse_approvalrecord` (file column, PDF), `muse_recordstatus` (Pending / Saved / Emailed / Failed), `muse_recordsentat`.<br>New choice `muse_paymentmethod`. Category options relabelled and added (table above).<br>Relabel Category, Rationale and Owner.<br>Payment method, source of funds, owner and category are required on **new** requests (domain check); Dataverse keeps them optional so existing rows load. | `node scripts/generate-schema.mjs`, deploy to DEV, `verify-env.ps1`, and new fields and categories in `data/seed.json` (then `cd app && npm run seed`). |
| 1.2b | **Request form** in the template's words and order: Title, Total cost, Payment method, Source of funds (IO), Rationale, Owner, Category. Retired categories are hidden from the picker. | `code-app/src/ui/forms.tsx` |
| 1.3 | **`code-app/src/domain/approvalRecord.ts`** (pure, tested): builds the record content shared by the email and the PDF, and the `recordstatus` transitions. | Reuses `budgetOf` and `stageOf` from `project.ts`. |
| 1.4 | **PDF in the browser.** A small lazy-loaded library (e.g. `pdf-lib` or `jsPDF`). File name: `Approval – <project> – <title> – <date>.pdf`. | `code-app/` may have dependencies; `app/` may not. |
| 1.5 | **Approve action.** The approve step has optional fields: budget reference, note, and CCs (person picker or a typed mailbox). `applyApproval` records them with the approver and the date and time, then sets Pending. The store then uploads the PDF (Saved), then sends the email (Emailed). | UI: `PortfolioScreen.tsx` and `ProjectScreen.tsx` |
| 1.6 | **Quiet status on the request:** "Approval record · Download PDF". If a step failed, admins see "Approval email not sent · Try again". Try again resumes from the failed step without duplicating earlier ones. | Anyone who can see the request can download it; only admins can retry. |
| 1.7 | **Lock-down.** Once Saved, the PDF and the approval fields are read-only (`saveExpense` plus role privileges in `schema/security.json`). Dataverse auditing already covers the table. | Audit integrity |
| 1.8 | Optional: a copy of the PDF in the project's library under `Approvals/`. | Needs 2.1 and 2.2 |
| 1.9 | Later, with a service account: move the email and PDF steps to a solution flow triggered on Pending. | Same statuses, so the screens don't change |

## Epic 2: SharePoint Online libraries

**Scope (owner, 2026-11-22):** 2.1 — the manual per-project link — is the whole scope, and it is done. 2.2–2.5 and 1.8 are **removed**: admins paste each project's library address themselves; there is no in-app file browsing or upload, no automatic library creation, and no permission syncing. No flows or integrations beyond that.

| # | Item | Effort |
|---|---|---|
| 2.1 | **Link each project to its library.** A `muse_documentlibraryurl` column; an admin picks from the site's libraries or pastes a URL. A **Files** link opens the library in SharePoint. Backfill the existing projects from the site's library list, confirmed by the owner. | Small |
| 2.2 | **Files tab in the project.** Browse folders, see recently changed files first, open in Office Online, download and upload. It runs as the signed-in user, so SharePoint permissions apply. Anyone without access sees "You don't have access to this project's files" and a way to request it. | Medium |
| 2.3 | **Link documents to the plan.** Pick library files as evidence on gate requirements and RAID items. The gate review lists them. (Started 2026-11-25: a requirement takes a pasted document link on submit; a library picker is still to do.) | Medium |
| 2.4 | **Create the library for a new project** (admin action, run as the admin, who is a site owner): create it from a standard folder template, give it its own permissions, grant the project's people, and fill in 2.1. | Medium–large; spike the permission calls first |
| 2.5 | Later: keep library permissions in step with project team changes (see `docs/security.md`). | Large |

Not recommended: Dataverse's built-in SharePoint document management. It uses one library with a folder per record, which works against the library-per-project permission model.

## Epic 4: PM vets, EO approves by email, the real chain is the record (2026-11-21)

Strategy and reasons: `docs/app-strategy.md`, "Spending approval: PM vets, EO approves by email". This replaces the
MS Form, the automation button and the manual PDF export. The EO's side is unchanged, and there is no manual upload.

| # | Item | Notes |
|---|---|---|
| 4.1 | **Status flow:** Submitted (To vet) → With EO → Approved / Returned. 100000001 is relabelled "With EO", and no values are added. | `domain/emailApproval.ts` + tests |
| 4.2 | **Settings → Spending approvals:** the EO, picked from the user list (their address is stored in the new `muse_setting` table: key/value; admins write). | Optional table: environments without it load. |
| 4.3 | **Request reference** `EXP-XXXXXXXX`, taken from the row id, so no column is needed. | Pure |
| 4.4 | **Send to EO** (PM): the "FOR APPROVAL" email in the template's words, as the PM, to the EO, CC the shared mailbox, with the reference in the subject. Stamps `muse_senttoeoat`. | `SendEmailV2` |
| 4.5 | **Reply matching:** search the PM's mailbox for the reference, keeping only mail from the EO received after the send; newest first. **Pick the reply** lists recent EO mail as the fallback. | `GetEmailsV3`; pure matcher + tests |
| 4.6 | **Record approval** (PM): the approver is the EO, the time is the reply's arrival, recorded by is the PM, and the reply's id goes in `muse_eoreplyid`. Return stays available. | `applyEoApproval` |
| 4.7 | **The real chain:** export the reply as `.eml` (`muse_approvalemail`), render it as a PDF in Outlook's print layout (`muse_approvalrecord`), and add the request as sent when the reply doesn't quote it. | `domain/eml.ts` (MIME parsing) + tests; `ui/chainPdf.ts` |
| 4.8 | **To the spender:** email the PDF to the owner, CC the shared mailbox. The same Pending → Saved → Emailed steps and Try again as Epic 1. | |
| 4.9 | **Waiting too long:** With EO for 5 days or more is flagged on the request and in the portfolio queue. | |
| 4.10 | **Sample mailbox:** in sample mode the EO "replies" at once, so the whole route can be tried without Outlook. | `data/sampleMail.ts` |

**Schema (additive):** on `muse_expense`, `muse_senttoeoat` (datetime), `muse_eoreplyid` (text 400), `muse_recordedby`
(text 100) and `muse_approvalemail` (file); the new table `muse_setting` (`muse_name` key, `muse_value` memo).

**DEV status (2026-11-21):** schema deployed, added to the `dataversepmo` solution and published; both security roles
have `muse_setting` access (admin full, member read); the app is pushed (496f6a7). The §5b test below is next. PROD
waits until it passes, then one release carries fiscal year (with its PROD backfill) and Epic 4.

**DEV test:**
1. Pick the EO in Settings from the user list: a test colleague or your own second account (it must be a user in the environment).
2. As a member, submit a request.
3. As the PM, use Send to EO, then check the email in the EO's inbox and the shared mailbox.
4. Reply "Approved" as the EO.
5. In the app, use Check for replies, then Record approval.
6. Check that the `.eml` and the PDF are on the request, the PDF email reached the owner, and the PDF matches the Outlook chain.

## Epic 5: simpler and sturdier — send from the shared mailbox, a flow logs the reply (2026-11-21)

Epic 4 in PROD was too brittle: the app searched the PM's mailbox from the browser, exported and parsed the reply, drew
a PDF and emailed it on, and every step waited for the PM to open the app. The owner's call: the email approval is how
the workplace works, so the app sends the email and logs the answer, nothing more. `docs/app-strategy.md`, "Spending
approval" has the route; `docs/flows-spec.md` the flow. **Supersedes 4.5, 4.7 and 4.8.**

| # | Item | Notes |
|---|---|---|
| 5.1 | **Send from the shared mailbox** (Send As), to the EO, CC the PM, note signed with the PM's name. Reply and Reply All both land in the shared mailbox. Sending stores the reference. | `SharedMailboxSendEmailV2` |
| 5.2 | **EO reply logger** cloud flow in `dataversepmo`: shared-mailbox trigger, EO + reference + environment checks, logs the reply and saves the `.eml`. | `flows/eo-reply-logger.json`; connection reference `muse_dataverse`; environment variable `muse_ApprovalMailTag` |
| 5.3 | **Approve from the logged reply:** the request shows "EO replied" with their words; the PM approves (budget reference started from the reply) or returns. Without a logged reply, a tick box records an approval given some other way. | No PDF, no second email |
| 5.4 | **Removed:** Check for replies, Pick the reply, `domain/eml.ts`, the chain PDF, the email to the spender. | |

**Schema (additive):** on `muse_expense`, `muse_eoreplyat` (datetime), `muse_eoreplyfrom` (text 200), `muse_eoreplytext`
(memo 2000).

**DEV and PROD (2026-11-21):** PROD got it in 1.0.12.0 (the flow was turned on after the import). DEV: columns deployed and in the solution; `muse_dataverse` and `muse_ApprovalMailTag` (DEV value
outside the solution) created; the flow created in the solution and turned on.

## Sequence

1. 0.1 spike (go/no-go).
2. 0.2–0.4, 1.1–1.2b.
3. 1.3–1.7.
4. 2.1 — done 2026-11-20.
5. Removed from scope (owner, 2026-11-22): 1.8, 2.2–2.4.
6. Parked until there's a service account: 1.9, and email notifications for assignments.

## Progress

**2026-11-20: the template and the record, without email.**
- ✅ 1.2 Schema in `schema/model.json`: the approval columns on `muse_expense`, `muse_spendowner` and `muse_approvedby` lookups, the
  `muse_paymentmethod` and `muse_approvalrecordstatus` choices, and the new cost categories. The record status column is
  `muse_approvalrecordstatus`, not `muse_recordstatus`: that name is already the global record-status choice. **Not added yet:**
  the `muse_approvalrecord` file column, which waits for spike 0.1(b).
- ✅ 1.2b Request form in template order (Title, Total cost, Payment method, Source of funds (IO), Rationale, Owner, Category),
  with retired categories hidden. The submitter is stamped on create.
- ✅ 1.3 `code-app/src/domain/approvalRecord.ts`. The status transitions wait until the email step exists.
- ✅ 1.4 PDF in the browser (`code-app/src/ui/approvalPdf.ts`, pdf-lib, loaded on demand).
- ✅ 1.5 Approve dialog with optional budget reference, note and CCs. It stamps the approver, their user id and the moment.
- 🟡 1.6 Anyone who can see an approved request can download its record (PDF icon on the request). The PDF is built from
  the request's locked approval fields each time. Keeping the file on the request, and "Try again", wait for 0.1.
- 🟡 1.7 Approved requests can't be edited (`saveExpense`). The role-privilege lock waits for the file column.
- ⏳ The email itself, and 0.1–0.3, need the connectors spike in DEV.

The app reads every new column as optional, so it can be deployed before or after the schema without breaking.

**2026-11-20, later: the connectors spike and the record pipeline.**
- ✅ 0.1 Spike, written up in `docs/app-strategy.md`: Outlook yes (with sensitivity labels), Dataverse file column
  yes, SharePoint needs the `pa` CLI (not `pac`). **Open:** the consent prompt in the player (see the write-up).
- ✅ 0.2 The directory now reads `internalemailaddress`, so CC names resolve to addresses. The approve dialog refuses
  names it can't resolve.
- ✅ 1.2 `muse_approvalrecord` file column added.
- ✅ 1.5–1.6 Live, approving runs: decision (Pending, can't be undone) → PDF saved on the request (Saved) → email from
  the approver to the shared mailbox with CCs and the PDF (Emailed). A failure shows "Record not saved" or "Email not
  sent · Try again" to admins, and Try again resumes without a second PDF or a second email. Downloads use the saved
  PDF. In the sample, or where the schema isn't deployed yet, approvals stay undoable and send nothing.
- ⏳ 0.3: the shared mailbox is a constant (`APPROVALS_INBOX`), because the value is the same in DEV and PROD.
  The environment variable and the PROD connection reference come with the first PROD release that has the connector.
- ✅ 1.7 Decided 2026-11-20: the app's lock is enough for now (approved requests and their PDF can't change in
  the app; Dataverse auditing covers the rest). No column security profile.
- ✅ 2.1 (links only, decided 2026-11-20): `muse_documentlibraryurl` on the project. An admin pastes the library's
  address in Edit details; the app keeps only links to a library on the exhibitions site. A **Files** button in the
  project header opens it in SharePoint. Admins link each project themselves: no automatic matching. The column
  is in DEV and in the `dataversepmo` solution (2026-11-21).
- ❌ Removed from scope (owner, 2026-11-22): 2.2–2.4 and 1.8 — admins link each project's library by hand (2.1);
  no in-app Files tab, no upload, no PDF copy to the library, no library creation.
- ✅ Fiscal year on every cost (2026-11-21): `muse_fiscalyear` on requests and expenses, in DEV and the solution;
  the 19 requests and 13 expenses already in DEV were backfilled from their dates. In PROD since release 1.0.8.0.
- ✅ DEV: the app (with the Outlook connector) and the schema are deployed, and the new columns, choices and
  relationships are in the `dataversepmo` solution. The player's Outlook consent prompt shows Allow enabled.
  **Still to do in DEV:** allow the connection, approve one test request, and check the `[DEV]` email in the shared mailbox.

**2026-11-21: Epic 4 built (emailed approvals).**
- ✅ Strategy in `docs/app-strategy.md`; schema in `schema/model.json` (four expense columns, the `muse_setting` table,
  "In review" relabelled "With EO").
- ✅ 4.1–4.10 in the code app: `domain/emailApproval.ts` and `domain/eml.ts` (pure, tested), Outlook search and export
  in `data/mail.ts`, the chain PDF in `ui/approvalPdf.ts`, Send to EO / Record approval dialogs on the Spending tab and
  the Portfolio queue, Settings → Spending approvals, and the sample mailbox. Tried end to end in the browser on sample data.
- ⏳ DEV: deploy the schema (`.\scripts\deploy-schema.ps1`), push the app (`cd code-app && npm run push`), then run
  `docs/dev-test-plan.md` §5b. Open question for the DEV test: what `ExportEmail_V2` returns in the player (raw MIME
  or base64; `emlBytes` takes either), and whether Outlook's search finds the `[EXP-…]` reference in subjects.

**2026-11-21: changes from DEV testing.**
- ✅ Source of funds is optional free text (an IO or other funding); it can be added after approval from the request panel.
- ✅ "Needed by" removed from the request form and panel (older rows keep their date).
- ✅ Readable references: `<project code>-FY26-27-001`, counting up per project and fiscal year, stored in
  `muse_requestreference`; projects get `muse_projectcode` (Edit details). Older requests keep `EXP-…`.
- ✅ Mailbox search fixed: the reference was quoted twice ("An identifier was expected at position 0"). If Outlook's
  search still refuses, the app reads the EO's newest messages and matches the subject itself.

## Verification

- **Code:** `cd code-app && npm test` (record content, status transitions, approval stamping, lock-down), then `npm run typecheck` and `npm run build`, then root `npm run check`.
- **Schema:** `node scripts/generate-schema.mjs`, `.\scripts\deploy-schema.ps1`, `.\scripts\verify-env.ps1`.
- **DEV end to end:**
  - Approving a test request sends a `[DEV]` email from the approver to the shared mailbox, with the PDF and CCs.
  - A member can download the same PDF.
  - A forced email failure shows Try again, and retrying sends once.
  - Editing an approved request is refused.
  - The Files tab works as a user with library access and as one without.
- **Release:** `.\scripts\release.ps1 -DevOnly`, then a full release. Readback confirms the environment variables and connection references are set in PROD.
