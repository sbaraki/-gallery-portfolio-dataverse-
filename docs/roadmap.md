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

## 3. Rollups as server-side columns (before any reporting)

- Rollup: sum of approved expenses per project → Budget remaining; open RAID count per project; gates pending per
  gallery. Calculated: days until gate decision due; variance against baseline finish.
- Do these **before** any Power BI / dashboard work: the app currently computes rollups client-side
  (`code-app/src/domain/portfolio.ts`); reporting over raw tables would fork the numbers. Server-side rollup
  columns give the app and reporting one source of truth.

## 4. Reporting

- Power BI portfolio dashboard over the Dataverse tables: portfolio health, spend vs budget by gallery, gate calendar.
- Gate readiness trend chart feeding the monthly exhibitions committee pack.

## 5. Accessibility

- Keyboard paths for the timeline's drag edits (bars, gate diamonds, the public run), focus handling, reduced motion,
  non-colour status. No product-specific standard confirmed yet; treat WCAG AA as the working bar
  (public-sector context).

## 6. Model extensions (when the data asks for them)

- `muse_budget` table: multi-year budgets per gallery with annual splits, if project-level budgets prove too coarse.
- `muse_object` or loan tables: link projects to the actual works being installed (registrar integration).
- Document management: enable notes and activities on gates for the review pack.
