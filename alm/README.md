# ALM — environments, settings and release scaffolding

Pattern adapted from the `exhibition-pmo` repo. Environment URLs have one home in
[`docs/deployment-guide.md`](../docs/deployment-guide.md#environments); this folder holds the
release-side artifacts.

## Environments

| Alias | URL | Use |
|---|---|---|
| `dev` | https://ts-htg-project-dev.crm3.dynamics.com | All iteration: schema deploy, seed, verify, standalone app testing |
| `prod` | https://exhibitions.crm3.dynamics.com | Managed; receives reviewed solution imports only |

Script guards (see `scripts/env.ps1`, dot-sourced by every ps1 script):

- `deploy-schema.ps1`, `seed-data.ps1`, `reset-schema.ps1` are **DEV-only** — they refuse a PROD
  target and refuse to run while the active auth profile is PROD. `-Env dev|prod|<url>` selects the
  target; it defaults to `dev`.
- `verify-env.ps1` is read-only and may target PROD only with an explicit `-AllowProduction` flag
  (a guard, not authorization — confirm target/caller with `dataverse auth who` + WhoAmI first).
- `reset-schema.ps1` is destructive and has no PROD path at all.

## Layout

```
alm/
  README.md                  this file
  settings/dev.json          PAC import settings for DEV (environment variables, connection refs)
  settings/prod.json         PAC import settings for PROD — fill at release time, review before use
  ledgers/deployed.dev.json  deploy ledger for DEV (fingerprints/readbacks of what is live)
  ledgers/deployed.prod.json deploy ledger for PROD
  out/                       solution export zips (gitignored — never the only recovery record)
```

`settings/*.json` follow the PAC `--settings-file` shape (`EnvironmentVariables` /
`ConnectionReferences`). Keep placeholders until the `muse` solution exists; never commit tokens,
client secrets or connection secrets — connection *references* (logical names) are fine.

## Release flow

1. The publisher (`muse`) and the unmanaged **`dataverse-pmo`** solution are created in DEV by
   `scripts/ensure-solution.ps1` (run automatically by `deploy-schema.ps1`), which also adds the
   12 choices, 11 tables, their columns and 14 relationships to the solution. The code app
   (`pac code push -s dataversepmo`) and flows built later go into the same solution. Nothing else
   in the environment is touched.
2. Export unmanaged + managed zips to `alm/out/`:
   `pac solution export --environment <DEV url> --name dataversepmo --path alm/out/<v>.zip --managed false|true --overwrite`
3. Review the unpacked diff (`pac solution unpack`), commit, push.
4. Import the managed zip into PROD only with explicit release authorization:
   `pac solution import --environment <PROD url> --path alm/out/<v>_managed.zip --settings-file alm/settings/prod.json --publish-changes --activate-plugins --async --max-async-wait-time 60`
5. Post-import: run `scripts/verify-env.ps1 -Env prod -AllowProduction`, probe, then record the
   release fingerprint in `alm/ledgers/deployed.prod.json`.

Never edit metadata, flows or web resources directly in PROD — an unmanaged layer blocks future
managed releases. Never copy PROD data into DEV.
