# Power Automate flow specifications (notifications)

Flows cannot be deployed by script ahead of time: they need interactively created connections and a solution context. What we CAN do in advance is remove all design decisions, so tomorrow each flow is 10 minutes of assembly, not an hour of design. Build these in the DEV environment after the schema is deployed, inside the `dataverse-pmo` solution (the same one the code app is associated with).

## EO reply logger (built and deployed, 2026-11-21)

**Purpose.** Log the EO's emailed answer to a "FOR APPROVAL" request on the spending request, so the PM can approve or
return it with one click (`docs/app-strategy.md`, "Spending approval"). The flow never decides.

**Source of truth:** `flows/eo-reply-logger.json` (the workflow's `clientdata`). It lives in the `dataversepmo` solution
as the cloud flow **EO reply logger**, so it travels to PROD with the managed solution and `--activate-plugins` turns
it on. To change it, edit the JSON, then PATCH the DEV workflow's `clientdata` (or edit it in the designer and copy the
definition back into the file), and release.

| Aspect | Specification |
|---|---|
| Trigger | Office 365 Outlook · *When a new email arrives in a shared mailbox (V2)* · `ExhibitionsRoadmap@gov.ab.ca` · Inbox · every 3 minutes · split per email · trigger condition: the subject has `[` and `]` |
| Reference | The text inside the subject's last brackets (`subjectRef` in `code-app/src/domain/emailApproval.ts` is the same rule, tested) |
| Checks | From = the EO's address (`muse_setting` `spending.eoEmail`, case-insensitive); `[DEV]` in the subject exactly when `muse_ApprovalMailTag` is `DEV`; a reference was found |
| Find | Dataverse *List rows* `muse_expenses`: `muse_requestreference eq '<ref>' and muse_expensestatus eq 100000001` (shown "Submitted"), top 1. None: stop quietly |
| Log | *Update a row*: `muse_eoreplyid` (message id), `muse_eoreplyat` (received), `muse_eoreplyfrom`, `muse_eoreplytext` (body preview) |
| Keep | Outlook *Export email (V2)* from the shared mailbox → Dataverse *Upload a file* into `muse_approvalemail` (`EO reply <ref>.eml`) |

**Connections (connection references in the solution):** `muse_office365outlook` (the owner's Outlook; needs Full
Access to the shared mailbox) and `muse_dataverse`. PROD maps both in `alm/settings/prod.json`.

**Environment variable:** `muse_ApprovalMailTag` (text, default `PROD`). DEV has the value `DEV`, created outside the
solution so it never ships; `alm/settings/prod.json` pins `PROD`.

**Releases that add columns the flow writes:** the import can fail to turn the flow on ("The API operation does not
contain a definition for parameter 'item/muse_…'"), because the connector reads the table before the new columns
settle. The import itself succeeds. Turn the flow on afterwards: PATCH the workflow `statecode: 1, statuscode: 2` (it
worked straight away on 1.0.12.0, 2026-11-21), or use the On switch in make.powerautomate.com.

**When it misses a reply** (the EO wrote a new email without the reference, or replied from another address): the
request stays Submitted with "No reply yet"; the PM ticks "approved, but their reply hasn't shown up" and approves.

## Flow 1 · Expense approval chain (superseded)

Superseded by the emailed approval route and the EO reply logger above. Kept for the record.

**Purpose.** Replace the manual approval-step integer with a real routed approval, mirroring the concept's approval tracker.

| Aspect | Specification |
|---|---|
| Trigger | Dataverse connector · "When a row is added, modified or deleted" · Table: Expense · Trigger condition: `muse_expensestatus` Equal `100000000` (Submitted) · Select columns: `muse_expensestatus` |
| Step 1 | "Get a row by ID" from Related table: Project (via `muse_projectid`) → captures `muse_budgetapproved` and project name for the approval details |
| Step 2 | Condition: `muse_amount` is less than 5000 |
| Branch A (< $5,000) | Approvals · "Start and wait for an approval" · Approval type: Approve/Reject · Assigned to: the Exhibitions Roadmap Admins group (docs/security.md; projects have no lead) |
| Branch B (≥ $5,000) | Two sequential approvals: first an admin (curator review), then the Exhibitions director (a named user or Azure AD group you nominate tomorrow). Use "Start and wait" twice in series |
| On Approve | "Update a row" (Expense): `muse_expensestatus` = 100000002 (Approved), `muse_approvalstep` = 4 |
| On Reject | "Update a row" (Expense): `muse_expensestatus` = 100000003 (Returned), `muse_approvalstep` = 0 |
| Notify | Office 365 Outlook · "Send an email (V2)" to Requested by (`muse_requestedby`): approval outcome, remaining budget. Optional: post to the Exhibitions Teams channel |

**Key detail.** Approvals connector responses come back as a single outcome string ("Approve"/"Reject") even with multiple assignees; set "Assigned to" as a group with "Anyone from the group can approve" if one signature suffices, or "Everyone must approve" for dual sign-off.

## Flow 2 · Gate review reminder

**Purpose.** Keep gate owners and the committee ahead of decision-due dates (the concept's gate chips become proactive).

| Aspect | Specification |
|---|---|
| Trigger | Schedule · Recurrence: every day at 08:00 (DEV: set to every hour to test faster) |
| Step 1 | Dataverse · "List rows" · Table: Gate · Filter rows: `muse_gatestatus eq 100000001 (In review) and muse_scheduledate le @{addDays(utcNow(), 14)}` · Sort: `muse_scheduledate` ascending |
| Step 2 | "Apply to each" gate row |
| Notify per row | Microsoft Teams · "Post card in a chat or channel" (adaptive card) to the gate owner: gate name, gallery, label, readiness %, days until due. Fallback/also: Outlook email |
| Dedupe guard | Add a boolean-ish check: only notify when days-until-due is in {14, 7, 3, 1, 0} so it ramps up rather than spamming daily |

## Flow 3 · RAID overdue digest

**Purpose.** Weekly digest of overdue RAID items to each project's team (muse_projectmember), grouped.

| Aspect | Specification |
|---|---|
| Trigger | Schedule · Recurrence: every Monday at 08:00 |
| Step 1 | Dataverse · "List rows" · Table: RAID Item · Filter: `muse_raidstatus ne 100000002 (Closed) and muse_duedate lt @{utcNow()}` |
| Step 2 | Compose an HTML digest grouped by Project (use a Select + Filter array, or a simple "Apply to each" for DEV) |
| Notify | Outlook · "Send an email (V2)" to each project's team members: item name, type, priority, days overdue |

## Flow 4 · Assignee digest

**Purpose.** Each morning, everyone with work still open gets one email listing it — the daily half of assignee
notifications. (The other half is in the app already: the moment work is assigned, `code-app/src/domain/assignmentMail.ts`
emails the assignee as the person who assigned them — no flow involved.)

| Aspect | Specification |
|---|---|
| Trigger | Schedule · Recurrence: every day at 08:00 (America/Edmonton; DEV: every hour to test faster) |
| Step 1 | Dataverse · "List rows", four times — one per work table, each filtered to the work that is still someone's to do and `muse_assignee ne null`:<br>• Gate criteria `muse_gatecriterion`: `muse_criterionstatus ne 100000001 (Met) and muse_criterionstatus ne 100000003 (Waived)`<br>• Milestones `muse_milestones`: `muse_status ne 100000003 (Complete)`<br>• RAID items `muse_raiditem`: `muse_raidstatus ne 100000002 (Closed)`<br>• Spending requests `muse_expenses`: `muse_expensestatus eq 100000003 (Returned)` — the only request state that's the assignee's move (Submitted/In review wait on the approver; Approved is done) |
| Step 2 | Expand each row with its context (Lookups or a second "List rows"): the project's name; a requirement's gate name and `muse_scheduledate`, a milestone's phase name and date, a RAID item's due date. Keep the row's kind label ("Requirement", "Milestone", "RAID", "Spending request") so the email can say it |
| Step 3 | Dataverse · "List rows" `systemusers`: `isdisabled eq false`, columns `fullname`, `internalemailaddress` — resolve each row's `muse_assignee` (a display name) to an address, matching full name case-insensitively. Rows whose assignee has no address are dropped (the app's on-assign email already warns the assigner at the moment of assignment) |
| Step 4 | Group the rows by assignee (Select + Filter array or "Apply to each"); sort each person's work with overdue first, then by due date |
| Notify | Outlook · "Send an email from a shared mailbox (V2)" from `ExhibitionsRoadmap@gov.ab.ca`, one email per person: subject `Your assignments — <N> open` (prefix `[DEV] ` when `muse_ApprovalMailTag` is `DEV`, reusing the EO flow's tag), body in the app's words (`assignmentMail.ts` noticeHtml is the reference): "Hi <first name>," / "You have N new assignments." / each item as title, "gate (or phase, RAID type, request reference), type, project", "Due <date> (<in N days / N days late>)", then the Fluent button that opens the app — the `muse_setting` `notifications.appUrl` plus the deep link twice over, as query parameters (`?gate=<id>`, the way the player passes play-link parameters through; `routeFromQuery` in ui/route.ts) and as the hash (`#/?gate=<id>`), or `?view=assignments#/portfolio/assignments` for several |
| Keep quiet | Nobody with zero open work gets an email; a digest is never sent empty |

## Build order tomorrow

1. Flow 2, 3 and 4 first (scheduled, no approval dependencies, easy to verify: run a manual test and watch Teams/Outlook).
2. Flow 1 last: it needs the Approvals connection and a nominated director account, and testing it properly requires a second user to approve (see connections guide).

## What cannot be tested solo tomorrow

Be realistic: with one account in DEV, you can trigger Flow 1 and approve your own request (Approvals allows self-approval in test), but the multi-approver ≥ $5,000 path and the "anyone in group" behavior need at least one other licensed user. Note the gap; validate in TEST with colleagues before PROD.
