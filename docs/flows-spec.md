# Power Automate flow specifications (notifications)

Flows cannot be deployed by script ahead of time: they need interactively created connections and a solution context. What the repo keeps is the design, so each flow is minutes of assembly, not an hour of design. Flows live in the DEV environment inside the `dataversepmo` solution (the same one the code app is associated with) and travel to PROD with the managed solution. **Assembled and activated in DEV:** the spending intake notice below. **Shelved (out of scope):** the assignee digest (Flow 4) — spec kept for reference only; see [roadmap.md](roadmap.md). The EO reply logger was retired with the 2026-11-27 spending rearchitecture: the PM drafts the EO email themselves (the reply comes straight back to their mailbox), so there is nothing left to listen for.

## Spending intake notice

**Purpose.** Email the PM the moment a team member raises a spending request, so the triage queue never waits on
someone opening the app ([app strategy](app-strategy.md#spending-approval-pm-drafts-the-email-eo-approves-by-email)).
Decision emails (approve, return) need no flow: the app sends them itself, as the signed-in PM
(`code-app/src/domain/emailApproval.ts` decisionNotice).

**Source of truth:** `flows/spending-intake-notice.json` (the workflow's `clientdata`). It is assembled in the
`dataversepmo` solution as the activated cloud flow **Spending intake notice** (or edit the JSON in the designer and copy the
definition back into the file), and releases with the solution.

| Aspect | Specification |
|---|---|
| Trigger | Dataverse · *When a row is added or modified* (`message: 4`) · table `muse_expenses` · scope Organization · column filter `muse_expensestatus` · filter: `muse_expensestatus eq 100000000 (Submitted)` — covers both new submissions and resubmissions after a return |
| Read | Dataverse *List rows* `muse_settings`: `spending.pmEmail` (the PM) and `notifications.appUrl` (the button); Dataverse *Get a row* `muse_projects` for the project's name; Dataverse *Get a row* `systemusers` for `_modifiedby_value` |
| Send | Outlook *Send an email (V2)*, as the flow's connection owner: subject `Spending request - <project> - <title>` (prefix `[DEV] ` when `muse_ApprovalMailTag` is `DEV`), body with title, formatted `$amount`, project, owner, rationale (if set), and a link that opens the request on the Roadmap with My Work open |
| Keep quiet | No `spending.pmEmail` set, or the modifier's email matches `spending.pmEmail` (don't email the PM on their own entries) |

**Connections (connection references in the solution):** `muse_dataverse` and `muse_office365outlook` (the owner's
Outlook). PROD maps both in `alm/settings/prod.json`.

**Environment variable:** `muse_ApprovalMailTag` (text, default `PROD`). DEV has the value `DEV`, created outside the
solution so it never ships; `alm/settings/prod.json` pins `PROD`.

**Settings.** The notice goes to `muse_setting` `spending.pmEmail`, set in **Settings → Spending approvals** in the
app (the intake notice's recipient; the EO's own draft address is `spending.eoEmail` in the same panel).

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
| Notify | Outlook · "Send an email from a shared mailbox (V2)" from `ExhibitionsRoadmap@gov.ab.ca`, one email per person: subject `Your assignments — <N> open` (prefix `[DEV] ` when `muse_ApprovalMailTag` is `DEV`, reusing the EO flow's tag), body in the app's words (`assignmentMail.ts` noticeHtml is the reference): "Hi <first name>," / "You have N new assignments." / each item as title, "gate (or phase, RAID type, request reference), type, project", "Due <date> (<in N days / N days late>)", then the Fluent button that opens the app — the `muse_setting` `notifications.appUrl` plus the deep link twice over, as query parameters (`?work=1&gate=<id>`, the way the player passes play-link parameters through; `routeFromQuery` in ui/route.ts) and as the hash (`#/?work=1&gate=<id>`), or `?work=1#/?work=1` for several — so My Work sidebar always opens |
| Keep quiet | Nobody with zero open work gets an email; a digest is never sent empty |
