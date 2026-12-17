# Security, access and assignment

Who can use Exhibitions Roadmap, what each person can change, and how to run it for dozens of people with as
little admin work as possible. For a quick capability matrix by role, see [`docs/role-cheatsheet.md`](./role-cheatsheet.md).

## Three tiers

| | **System Customizer** (app owner) | **Admin** (`EXHIBITIONS ROADMAP ADMIN`) | **Member** (`EXHIBITIONS ROADMAP MEMBER`) |
|---|---|---|---|
| Who | App owner / master scheduler | People who run day-to-day portfolio governance | Everyone else across the institution |
| Sees | Everything | Everything | Everything |
| Sites, galleries, key dates, Settings | Create, change, delete | Read | Read |
| Projects, phases, gates, baselines, timeline drag/lock | Create, change, delete | Read (except formal gate decisions & budget forecasts below) | Read |
| Gate decisions, Scope items & subtasks | Full | Record/change decisions; add/edit Scope items | Read; set Scope status, edit notes/links, tick and assign subtasks on assigned projects |
| Spending approvals & guarded budget forecasts | Full | Approve / return / delete requests & expenses; edit budget forecasts | Raise requests & log expenses on **assigned projects**; never delete |
| Who is on each project (Team) | Assign, change role, remove | Assign, change role, remove | Read |
| RAID items, comments | Full | Full | **Only on projects they're assigned to**; never delete |
| Private tasks (`muse_personaltask`) | Own rows only (Basic) | Own rows only (Basic) | Own rows only (Basic) |

Dataverse security roles enforce the table-level rules. They are defined in [`schema/security.json`](../schema/security.json)
and shipped in the `dataverse-pmo` solution as **EXHIBITIONS ROADMAP ADMIN** (105 privileges — read-only on setup tables,
no Create/Delete on master schedule tables) and **EXHIBITIONS ROADMAP MEMBER** (48 privileges).
Each is paired with Microsoft's **App Opener** role, the minimum needed to run an app. The app owner holds **System Customizer**
(or **System Administrator**) in Dataverse to own institutional setup and the shared master schedule.

The app enforces the per-project boundary. Members can edit only projects they are assigned to; that check lives in
[`code-app/src/domain/access.ts`](../code-app/src/domain/access.ts), and every change goes through it. The audit log records
every change (who, when, old and new values), so anything outside the rules can be traced and reversed.

> **Known limit.** A member's role technically allows editing RAID items, requests, expenses and milestones on *any*
> project if they bypass the app and call the Dataverse API directly. The app refuses it, and the audit log would show it.
> Closing this fully needs record-level sharing: an owner team per project, kept in sync with assignments by a flow. That
> adds moving parts, so it is not built yet. See [Hardening options](#hardening-options).

### How the app knows your role

Dataverse decides, not the app. Only the Admin role (and System Administrators) can read the `muse_plantemplate` table — the retired plan-templates table, kept in the schema purely as this probe — so
the app reads one row of it at startup. If the read succeeds you're an admin; if access is denied you're a member. If
the check can't be made at all (for example, a network failure), you get the member view, which is the safe default.
`?role=` only works with the sample data.

## Assigning people to projects

Open a project → **Team** tab. Admins pick a person from the organisation's directory and add them to the team.
Everyone on a team is listed as a team member: there is no lead or other designation. One row per person per
project is stored in `muse_projectmember`. The row records the person's
Dataverse user, so access follows the person, not a typed name.

Removing someone from a team keeps everything they did. They just can't change that project any more.

## Giving people access (no per-user admin work)

Access comes from two Microsoft Entra security groups:

| Entra group (suggested name) | Dataverse group team | Roles on the team |
|---|---|---|
| `Exhibitions Roadmap Admins` | Exhibitions Roadmap Admins | App Opener + EXHIBITIONS ROADMAP ADMIN |
| `Exhibitions Roadmap Members` | Exhibitions Roadmap Members | App Opener + EXHIBITIONS ROADMAP MEMBER |

A group can be an Entra security group or a Microsoft 365 group (every Teams team is one; its object ID is the
`groupId` in the team's link). For a Microsoft 365 group the team counts members only, so the group's guests get
nothing. Only direct members count: people in a group nested inside it do not.

**PROD today (2026-11-24):** the members are one Teams team (Microsoft 365 group `8b7a75a5-212a-4b25-b17e-eaa3c654d5c7`)
linked as the group team *Exhibitions Roadmap Members*. Admins hold the admin role directly; there is no admin group yet.

**Nothing here notifies anyone.** Linking groups and assigning roles is silent. The only step that can email people is
sharing the app: untick *Send an email invitation to new users* in the Share panel.

To add or remove someone, add them to or remove them from a group in Entra / Microsoft 365. Dataverse picks it up the
next time they open the app. Nobody edits users or roles in Dataverse. Someone in both groups is an admin.

## Setting up an environment (one time)

### DEV
1. `./scripts/deploy-schema.ps1`: tables, including `muse_projectmember`.
2. `./scripts/ensure-security.ps1`: creates or updates both roles with exactly the privileges in `schema/security.json`,
   adds them to the solution, and turns on auditing for every `muse_` table and the environment. Safe to re-run.
3. `cd code-app && npm run push`.

### PROD
PROD only ever receives the managed solution, so the roles, the new table and auditing settings arrive with
`./scripts/release.ps1`. After the first release that includes them:

1. **Create the two Entra security groups** (Entra admin centre → Groups → New group → Security). Note each group's
   *Object ID*.
2. **Connect them**:
   `./scripts/setup-access.ps1 -Env prod -AllowProduction -AdminGroupId <admins-object-id> -MemberGroupId <members-object-id>`
   (either group alone is fine; add `-MemberGroupType m365` / `-AdminGroupType m365` for a Microsoft 365 group or Teams team)
   (needs a PROD transport: `dataverse auth select` the PROD profile, or the browser bridge with `GP_ENV=prod`).
   This creates the two group teams, gives each its roles, and turns on the environment's audit log.
3. **Share the app** with both groups: make.powerapps.com → PROD environment → Apps → Exhibitions Roadmap → Share → add
   both groups as *users* (not co-owners). Leave "Send an email invitation" as you prefer.
4. **Licences**: the app uses Dataverse, a premium connector, so every user needs a Power Apps Premium (per user) or
   per-app licence.
5. **Remove broad roles**: anyone who was given *System Administrator* or *System Customizer* only to use the app
   should lose it. Those roles bypass everything above.

### Recommended environment settings (PROD, Power Platform admin centre)
- **Auditing**: on (step 2 does it). Set a retention period that suits records policy; 1 year is a sensible default.
- **Backups**: PROD is a production environment, so system backups run automatically (7+ days). Take a manual backup
  before each release that changes the schema.
- **Data policy (DLP)**: keep Dataverse in the *Business* group; block connectors the app doesn't use.
- **Environment security group**: optional. Restricting PROD to one Entra group (for example, a parent group containing
  both) stops anyone outside it from being added to the environment. Only do this if no other team's app relies on PROD.

## Resilience built into the app

- **No silent overwrites.** Every row carries its last-changed stamp. Before saving, the app checks that the rows it's
  about to change or delete haven't been changed by someone else since they were loaded. If they have, nothing is
  written, the change is rolled back, and the latest data loads, with a message saying what happened.
- **Fresh data.** The portfolio reloads when you come back to the tab (after a minute away) and every five minutes
  while it's open, but never while a save is in progress. Undo steps that a colleague's later change has overtaken are
  dropped, so undo can't revert someone else's work.
- **Throttling and blips.** Reads retry on Dataverse throttling (429) and temporary gateway errors with back-off.
  Writes retry only on 429 (Dataverse guarantees nothing ran), so a create is never sent twice.
- **All-or-nothing changes.** A change that spans several records is undone on the server if any part fails.
- **Never partial data.** A table too large to load fully stops with an error instead of showing part of it as if it
  were everything.

## Hardening options

These aren't built; they're listed in order of value.

1. **Column security on approval fields** (`muse_expense` status / approval step / decision). This would stop a member
   from approving their own request through the raw API. The catch: members also set status when submitting and
   resubmitting, so it needs the submit flow reworked first.
2. **Owner team per project.** Cascade-assign a project's records to a team whose members mirror `muse_projectmember`
   (a flow on create/delete of an assignment), then give members *User*-level write. This makes the per-project rule a
   Dataverse rule too. The cost: a flow with connection references in PROD, sync lag, and more failure modes.
