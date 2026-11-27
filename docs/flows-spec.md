# Power Automate flow specifications (notifications)

Flows cannot be deployed by script ahead of time: they need interactively created connections and a solution context. What the repo keeps is the design, so each flow is minutes of assembly, not an hour of design. Flows live in the DEV environment inside the `dataverse-pmo` solution (the same one the code app is associated with) and travel to PROD with the managed solution. **Live in PROD:** the EO reply logger below. **Planned:** the assignee digest (Flow 4). Everything else once specced here was superseded or never built.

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
