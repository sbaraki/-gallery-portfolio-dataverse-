# Roadmap

Forward-looking work, ordered by leverage per unit of effort. Everything already built ships in the
`dataversepmo` managed solution (see `alm/ledgers/deployed.prod.json` for what is live in PROD).

## 1. SharePoint libraries per project (agreed scope)

- One SharePoint library per project on the shared exhibitions site (`muse_documentlibraryurl` already exists on
  `muse_project`); admins are owners of the site. Seamless access from the project page, the library as the
  permission boundary (each project has its own users).
- `muse_SpoSiteUrl` (`https://abgov.sharepoint.com/sites/S500D30-RAMVE`) names the site in both environments.

## 2. Notifications: the service account and the digest

- **Assignee digest (Flow 4)** — specced and ready to assemble in `docs/flows-spec.md`; needs the service account first.
- **Service account** — once it exists, move the on-assign email and the approval email out of the signed-in user's
  Outlook and into a flow, without changing the screens. The groundwork (people stored as real users with email
  addresses) is already in place.

## 3. Rollups as server-side columns — **specified, creation pending**

Done: the four columns are specified in `schema/model.json` (`"manual": true`) with exact definitions in
[docs/schema.md](schema.md) → "Rollup and calculated columns" (the Web API cannot create them; the maker portal can).
The app deliberately does **not** read them — it computes live (`portfolio.ts`), and rollups refresh hourly, which
would show stale money right after an approval.

**Remaining:** create the four columns in the DEV maker portal inside the `dataverse-pmo` solution (one sitting,
~10 minutes with the schema.md definitions); `deploy-schema.ps1` then reports `SKIP … (present)` and the next
release ships them to PROD.

## 4. Reporting — gated on 3

- [docs/reporting.md](reporting.md) is the contract: report from the server-side columns and plain measures, never
  re-derive the app's rules; the hourly refresh window and its mitigations are spelled out.
- First dashboard (portfolio health): health from `muse_status` / `muse_baselinevariance` / `muse_openraidcount`,
  spend vs budget by gallery, the gate calendar from `muse_daysuntildue`.
- Gate readiness trend chart feeding the monthly exhibitions committee pack.

## 5. Accessibility

- Keyboard paths for the timeline's drag edits (bars, gate diamonds, the public run), focus handling, reduced motion,
  non-colour status. No product-specific standard confirmed yet; treat WCAG AA as the working bar
  (public-sector context).

## 6. Model extensions (when the data asks for them)

- `muse_budget` table: multi-year budgets per gallery with annual splits, if project-level budgets prove too coarse.
- `muse_object` or loan tables: link projects to the actual works being installed (registrar integration).
- Document management: enable notes and activities on gates for the review pack.

**Deferred from the 2026-11-29 design critique:** notes/comments on gates (pre-decision deliberation) need an additive
schema change plus a DEV deploy — deferred until the schema work is scheduled; workload surfaces as per-person open
counts inside the Assignments Who filter, not a new view; global search and a notification center are decided
against for now (owner, 2026-11-29).
