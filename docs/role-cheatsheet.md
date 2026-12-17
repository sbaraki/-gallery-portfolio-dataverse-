# Exhibitions Roadmap — Role Cheatsheet

Quick reference for what belongs to each role in the **Exhibitions Roadmap** app: **System Customizer**, **Admin**, and **Member**.

For setup, Entra security groups, and environment administration, see [`docs/security.md`](./security.md).

---

## The Three Tiers at a Glance

- **System Customizer** *(App owner / master scheduler)* — Owns **institutional setup** and the **shared master schedule**, plus full Admin & Member capabilities and the **Role Preview** menu.
- **Admin** *(`EXHIBITIONS ROADMAP ADMIN` + `App Opener`)* — Runs **day-to-day portfolio governance** (gate decisions, Scope items, team staffing, spending approvals, budget forecasts, project log) across all projects, without risking accidental edits to institutional setup or the master schedule.
- **Member** *(`EXHIBITIONS ROADMAP MEMBER` + `App Opener`)* — Sees the **full institutional roadmap** (unassigned projects appear dimmed and open as a compact read-only Exhibition Card); does hands-on project work **only on projects they are assigned to**, and can never delete shared records.

---

## Capability Matrix

| Area / Action | System Customizer | Admin | Member |
|---|:---:|:---:|:---:|
| **Header & Navigation** | | | |
| Settings gear (`Sites & galleries`, `Org dates`, `Project archive`, `Configuration`) | **Full** | Hidden | Hidden |
| Timeline date lock toggle (`Edit timeline dates` + drag/resize bars) | **Full** | Hidden | Hidden |
| Role Preview switcher (`Customizer` / `Admin` / `Member` / `Viewer`) | **Full** | Hidden | Hidden |
| My Hub (assigned work + private tasks) | **Full** (portfolio queue + private tasks) | **Full** (portfolio queue + private tasks) | **Own work** + private tasks |
| Export Roadmap PDF & Copy filtered view link | **Yes** | **Yes** | **Yes** |
| **Institutional Setup** | | | |
| Sites (`muse_location`) & Galleries (`muse_gallery`) | Create / Edit / Delete | Read | Read |
| Org Key Dates (`muse_keydate`) | Create / Edit / Delete | Read | Read |
| Plan Templates (`muse_plantemplate`) — feature retired; table kept only as the admin probe | No access in the app | Read *(probe only)* | No access *(admin probe)* |
| App Settings — EO/PM emails, App URL (`muse_setting`) | Create / Edit / Delete | Read | Read |
| **Master Schedule** | | | |
| Projects (`muse_project`) — Create, Rename, Edit details, Archive/Restore, Delete | **Full** | Read *(budget forecast only)* | Read |
| Phases (`muse_phase`) — Add, Edit, Move, Remove, Sub-phases, Baselines | **Full** | Read | Read |
| Gates (`muse_gate`) — Add, Rename, Reschedule, Remove | **Full** | Read *(decisions only)* | Read |
| Milestones (`muse_milestone`) | **Full** | Create / Edit / Delete | Assigned projects *(no delete)* |
| **Gates & Scope** | | | |
| Record / change Gate decisions (`muse_gate` decision fields + `muse_gatedecision`) | **Full** | **Full** | Read |
| Scope items (`muse_gatecriterion`) — Add, Edit, Reorder, Delete; set status, notes | **Full** | **Full** | **Assigned projects only**: set status, notes (admins assign) |
| Scope item reference links (`documentUrl`) | **Full** | **Full** | **Assigned projects only** |
| Scope subtasks (`muse_requirementcriterion`) — Add, Tick, Edit, Assign | **Full** | **Full** | **Assigned projects only** (no delete) |
| **Team & Staffing** | | | |
| Add / Remove project members & set museum roles (`muse_projectmember`) | **Full** | **Full** | Read |
| **Spending & Budgets** | | | |
| Guarded budget forecasts (`muse_project.budgetAllocations`) & Add fiscal year | **Full** | **Full** | Read |
| Spending requests (`muse_expense`) — Create / Edit | **Full** | **Full** | **Assigned projects only** |
| Spending approvals — Send to EO, Record EO approval/attachment, Return, Reopen, Delete | **Full** | **Full** | No |
| Expenses (`muse_expenseline`) — Log against approved requests | **Full** | **Full** | **Assigned projects only** |
| Expenses (`muse_expenseline`) — Delete | **Full** | **Full** | No |
| Export project spending Excel (`.xlsx`) | **Yes** | **Yes** | **Assigned projects only** |
| **Project Log & Updates** | | | |
| RAID items (`muse_raiditem`) — Create, Edit, Close/Reopen | **Full** | **Full** | **Assigned projects only** |
| RAID items (`muse_raiditem`) — Delete | **Full** | **Full** | No |
| Comments / Updates (`muse_comment`) — Post | **Full** | **Full** | **Assigned projects only** |
| Comments / Updates (`muse_comment`) — Delete | **Full** | **Full** | No |
| **Unassigned Projects (Roadmap & Modal)** | | | |
| Clicking a project you aren't on | Full 2-col Project Modal | Full 2-col Project Modal | **Compact read-only Exhibition Card** |
| Expanding phases on the Roadmap | All projects | All projects | **Assigned projects only** |
| **Personal / Private** | | | |
| Private tasks (`muse_personaltask`) — Quick-add, Edit, Complete, Pin, Delete | **Own rows only** | **Own rows only** | **Own rows only** |

---

## How Access Is Enforced

1. **Dataverse Security Roles (`schema/security.json`):**
   - **System Customizer** (or **System Administrator**): full Dataverse privileges.
   - **EXHIBITIONS ROADMAP ADMIN** (105 privileges): read-only on setup tables (`muse_location`, `muse_gallery`, `muse_keydate`, `muse_plantemplate`, `muse_setting`); no Create/Delete on `muse_project`, `muse_phase`, `muse_gate`; no Write on `muse_phase`; Basic (own-row) on `muse_personaltask` and `muse_presence`.
   - **EXHIBITIONS ROADMAP MEMBER** (48 privileges): no access to `muse_plantemplate`; no Delete on any shared table; Basic (own-row) on `muse_personaltask` and `muse_presence`.
2. **Role Detection at Startup:**
   - The app probes `muse_plantemplate` (readable only by Admin / Customizer). If denied or offline, it defaults safely to **Member**.
   - Among Admins, **System Customizer** is gated to the app owner identity in `code-app/src/ui/ctx.ts`.
3. **App-Level Per-Project & Field Guard (`code-app/src/domain/access.ts`):**
   - Every write passes through `mayApply()`: enforces Admin field restrictions (`projects: ["budgetAllocations"]`, `gates: ["status", "decision", "decisionDate", "decisionBy"]`) and Member project-team scoping (`muse_projectmember`).
