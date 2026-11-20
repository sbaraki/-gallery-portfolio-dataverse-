# Connections and licensing guide

Connections are created interactively, per environment, on first use. They cannot be pre-created by script, and they do not travel between environments (DEV connections stay in DEV; PROD flows need PROD connections). This guide is the checklist so nothing surprises you tomorrow.

## Connections you will create tomorrow

| Connection | Used by | Consent | Notes |
|---|---|---|---|
| Microsoft Dataverse (current environment) | All 3 flows | Automatic, no consent | When a flow is in a solution, use the "(current environment)" connector: no separate connection object, inherits maker identity, and it travels through ALM cleanly |
| Office 365 Outlook | Flow 1, 2, 3 notifications | Sign-in consent | Your work account |
| Microsoft Teams | Flow 2 gate reminders (adaptive cards) | Sign-in consent | Optional for tomorrow; email fallback is fine |
| Approvals | Flow 1 approval chain | Implicit | The Approvals connector requires no separate connection, but approval requests surface in Teams/Outlook, so those licenses matter |

## Licensing checkpoints (why tomorrow's test is free but PROD may not be)

- **Dataverse connector in flows + the code app**: premium. **Confirmed 2026-11-18: all users have premium licenses**, so per-user licensing covers the code app and the flows — no per-app plan needed. The DEV environment with a developer plan covers building and testing solo.
- **Approvals**: included with Office 365 (E1+) licenses for users who only respond to approvals. Makers building approval flows need Power Automate licensing (free seeded plans exist with limits).
- **Teams adaptive cards**: users need Teams; no extra Power Platform license to receive.
- **PROD cost question — answered**: premium is already assigned to all users, so PROD just reuses the same per-user licensing; no per-app plan required for the single code app.

## Practical tips

1. Build flows **inside a solution** in DEV (create the solution first, add the tables, then add flows). Solution-aware flows use connection references and export cleanly to TEST/PROD later. Flows built outside a solution must be recreated or "add existing" later; save yourself the chore.
2. First run of each flow prompts for each connection once; after that, references persist in the environment.
3. If Approvals seems to hang on first use: open Teams → Approvals once interactively to provision it, then retry.
4. Keep connection names boring and predictable (`dev-outlook-sbaraki`) because flow exports keep the reference and misnamed connections confuse ALM diffing later.

## Tomorrow's dependency list (do these before flows)

1. The solution **`dataverse-pmo`**, publisher `muse` and the 12 tables as components are created by `scripts/ensure-solution.ps1` (deploy-schema.ps1 runs it) — verify with `scripts/verify-env.ps1`.
2. Build the code app and associate it with that solution (docs/code-app-quickstart.md).
3. Add flows to the same solution, in the order in [flows-spec.md](flows-spec.md).
