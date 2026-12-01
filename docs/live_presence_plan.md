# Build Plan — Live Active-User Presence Icons

**Target:** Exhibitions Roadmap (`code-app/`, `schema/`, `dataverse-pmo` solution)

**Proposed repo location:** `docs/live-presence-plan.md`

**Status:** Ready to build

## 1. Goal & Scope

Display compact, live user-initial avatars in the top-right corner of the `48px` app header showing who else is currently using Exhibitions Roadmap. When you are the only person in the app, the cluster stays hidden. Hovering or clicking reveals full names and active status using Fluent UI 9 overlays.

### In scope

* **Dataverse-backed presence table (`muse_presence`)** packaged inside the `dataverse-pmo` solution (publisher `muse`) with zero external Azure infrastructure.
* **Heartbeat and polling engine** with tab-visibility pausing, silent failure degradation, and Dataverse API-limit safety.
* **Pure domain module (`code-app/src/domain/presence.ts`)** for initials derivation, TTL staleness filtering, deduplication, deterministic avatar tones, and overflow partitioning.
* **Header UI component (`code-app/src/ui/PresenceBar.tsx`)** built with Fluent UI 9 `AvatarGroup`, styled through `--gp-*` CSS tokens in `code-app/src/ui/styles.css`, hidden when no other users are active.
* **Sample-mode simulation** in `code-app/src/data/sources.ts` so local development (`npm run dev`) and Playwright smoke tests (`npm run smoke`) exercise single-user, normal, and overflow states without Dataverse.
* **Security, tests, docs, and ALM rollout** aligned with `AGENTS.md`, `DESIGN.md`, and `PRODUCT.md`.

### Out of scope (for v1)

* **Current screen / route tracking** — presence shows only who is active in the app, not which screen or project they are viewing.
* Sub-second WebSocket / Azure SignalR push or live co-editing cursors.
* Field-level record locking.
* User profile photos from Microsoft Graph (initials only for v1, avoiding extra Graph connector/consent setup).

## 2. Architectural Decision: Dataverse Heartbeat vs. Push Infrastructure

Power Apps code apps do not ship with a built-in WebSocket/presence channel. The two realistic options are a Dataverse heartbeat table inside `dataverse-pmo` or an external push service (e.g., Azure SignalR + Azure Functions).

| Dimension | Option A: Dataverse `muse_presence` heartbeat (Recommended) | Option B: Azure SignalR + Function |
| ----- | ----- | ----- |
| Infrastructure | None beyond existing `dataverse-pmo` solution | New Azure resources, auth plumbing, CORS, ongoing cost |
| Deployment | Ships automatically via `scripts/release.ps1` managed solution | Separate CI/CD and environment configuration |
| Freshness | 20–30 second updates (90–120 second leave timeout) | Sub-second join/leave |
| API footprint | ~1,600 calls per active 8h user-day (paused when tab hidden) | Minimal Dataverse calls |
| Best fit | Small-to-medium museum PMO & project teams | High-frequency collaborative editing |

**Recommendation:** Use **Option A (Dataverse `muse_presence`)**. Keeping one row per user (updated in place) keeps table volume tiny (tens of rows total), requires no external infrastructure, and stays well within [Dataverse service protection API limits](https://learn.microsoft.com/en-us/power-apps/developer/data-platform/api-limits) (6,000 requests per user per 5-minute window) and [Power Platform daily request allocations](https://learn.microsoft.com/en-us/power-platform/admin/api-request-limits-allocations).

## 3. Data Model & Security (`schema/`)

### 3.1 New table: `muse_presence` in `schema/model.json`

Use **User-owned** ownership so Dataverse security natively enforces that every user can read everyone's presence while only modifying their own row.

| Column | Type | Max / Format | Purpose |
| ----- | ----- | ----- | ----- |
| `muse_name` | String (Primary Name) | 200 | User display name from `ctx.user.fullName` (e.g., `"Maya Chen"`) |
| `muse_userobjectid` | String | 64 | Microsoft Entra Object ID (`ctx.user.objectId`) — immutable user key |
| `muse_useremail` | String | 200 | `ctx.user.userPrincipalName` (fallback initials) |
| `muse_lastseen` | DateTime | UTC (`DateAndTime`) | Timestamp of the user's most recent heartbeat |
| `muse_sessionid` | String (optional) | 64 | `ctx.host.sessionId` for multi-tab diagnostics |

**Schema invariants to preserve:**

* **No new or modified choice values** — preserves the `100000000+` choice contract checked by `code-app/tests/choices.test.ts`.
* **Disable Dataverse auditing on `muse_presence`** so periodic heartbeats do not bloat the environment audit log.
* **One row per user:** The client looks up its own row by `muse_userobjectid` once on startup, creates it if absent, caches `muse_presenceid` in memory, and sends lightweight `PATCH` updates (`muse_lastseen`) thereafter. This prevents row accumulation and naturally deduplicates multiple open tabs for the same user.

### 3.2 Security roles in `schema/security.json`

Grant both **Admin** and **Member** roles identical privileges on `muse_presence`:

| Privilege | Depth | Rationale |
| ----- | ----- | ----- |
| Read | Organization | Every signed-in user can see all currently active users |
| Create | User | Users can register their own presence row |
| Write | User | Users can update only their own `muse_lastseen` timestamp |
| Delete | User | Optional cleanup of a user's own row |

### 3.3 Schema generation & DEV deployment commands

1. Edit `schema/model.json` and `schema/security.json`.
2. Run `node scripts/generate-schema.mjs` to regenerate Web API ops.
3. Deploy to DEV via `.\scripts\deploy-schema.ps1` and `.\scripts\ensure-security.ps1` (packages into `dataverse-pmo` automatically).
4. Verify with `.\scripts\verify-env.ps1`.

## 4. Pure Domain Layer (`code-app/src/domain/presence.ts`)

Following `AGENTS.md`, all presence rules live in a pure, zero-dependency TypeScript module covered by `node --test` (`code-app/tests/presence.test.ts`).

### Data types

* `PresenceRecord`: `{ id: string; userObjectId: string; displayName: string; email: string; lastSeen: string }`
* `ActiveUser`: `{ userObjectId: string; displayName: string; email: string; initials: string; lastSeen: string; toneIndex: number }`

### Pure functions to implement

1. `getInitials(displayName: string, email?: string): string`
   * Normalizes whitespace and strips parenthetical suffixes (e.g., `"Maya Chen (PMO)"` → `"MC"`).
   * Handles `"Last, First"` format (`"Chen, Maya"` → `"MC"`).
   * Uses first + last token initials for multi-word names; first two letters for single-word names; falls back to email local part (`"m.chen@museum.org"` → `"MC"`); ultimate fallback `"?"`.
2. `isPresenceActive(lastSeenIso: string, nowMs: number, ttlMs = 120_000): boolean`
   * Returns `true` when `lastSeenIso` parses cleanly and `nowMs - Date.parse(lastSeenIso) <= ttlMs` (also tolerates small client/server clock skew, e.g., future timestamps up to 60s).
3. `resolveActiveOthers(records: PresenceRecord[], currentUserObjectId: string | null, nowMs: number, ttlMs = 120_000): ActiveUser[]`
   * Excludes `currentUserObjectId` so the current user never appears in their own header cluster.
   * Filters out stale records using `isPresenceActive`.
   * Deduplicates by `userObjectId`, keeping the freshest `lastSeen`.
   * Sorts deterministically (alphabetical by `displayName`) so avatars do not jump around between polls.
4. `partitionPresence(users: ActiveUser[], maxVisible = 4): { visible: ActiveUser[]; overflow: ActiveUser[] }`
   * Splits active colleagues into inline avatars (`visible`) and overflow popover entries (`overflow`).
5. `getPresenceToneIndex(userObjectId: string, paletteSize = 6): number`
   * Deterministic hash of `userObjectId` so each person keeps a consistent avatar hue across sessions and screens.
6. `formatPresenceRecency(lastSeenIso: string, nowMs: number): string`
   * Returns `"Active now"` (< 60s) or `"Active 1m ago"` / `"Active 2m ago"` for tooltips and the detail popover.

## 5. Identity, Data Adapter & Heartbeat Engine

### 5.1 Resolving the current user

In the Power Apps player, use `getContext()` from `@microsoft/power-apps/app` ([How to: Get context data](https://learn.microsoft.com/en-us/power-apps/developer/code-apps/how-to/retrieve-context)):

* `ctx.user.objectId` → `muse_userobjectid`
* `ctx.user.fullName` → `muse_name`
* `ctx.user.userPrincipalName` → `muse_useremail`
* `ctx.host.sessionId` → `muse_sessionid`

Outside the player (sample mode), synthesize a stable local identity matching the active `?role=admin|member` preview user.

### 5.2 Adapter contract (`code-app/src/dataverse.ts` & `code-app/src/data/sources.ts`)

Add three methods to the shared data-source interface so live and sample modes stay strictly symmetric:

* `heartbeatPresence(input: { userObjectId: string; displayName: string; email: string; sessionId?: string }): Promise<string>` — returns the Dataverse row ID (`muse_presenceid`); caches it in memory after first lookup/create so subsequent ticks issue a single `PATCH` updating `muse_lastseen`.
* `listActivePresence(sinceIso: string): Promise<PresenceRecord[]>` — queries `muse_presences` with `$select=muse_presenceid,muse_name,muse_userobjectid,muse_useremail,muse_lastseen&$filter=muse_lastseen ge <sinceIso>&$top=50`.
* `clearPresence(rowId: string): Promise<void>` — best-effort backdate or delete on clean sign-out / unmount (never blocks navigation; 120s TTL handles abrupt tab closes).

### 5.3 Heartbeat & polling hook (`code-app/src/data/usePresence.ts`)

* **Cadence:**
  * Read poll every **30 seconds** (+ 0–3s random jitter).
  * Write heartbeat on initial mount and every **45 seconds** thereafter (no extra writes on route changes).
  * Staleness **TTL = 120 seconds** (tolerates two missed heartbeats without avatar flicker).
* **Visibility-aware:** Listen to `document.visibilitychange`. Pause both timers when `document.visibilityState === 'hidden'`; trigger an immediate heartbeat + poll when the tab returns to `'visible'`.
* **Resilience ("Honest, not obstructive"):**
  * Any Dataverse error (401/403, 429 throttle, network offline) is caught silently inside `usePresence`.
  * Apply exponential backoff (30s → 60s → 120s → 300s max) on consecutive failures and hide the header cluster rather than flashing error toasts or disrupting roadmap work.
* **Sample-mode simulation (`sources.ts`):**
  * Return 2–3 fictional active colleagues with fresh `new Date().toISOString()` timestamps (do **not** hardcode static timestamps in `data/seed.json`, which would immediately go stale).
  * Support a `?presence=solo|few|many` query param in `npm run dev` to test 0 others (hidden), 3 colleagues, and 8 colleagues (`+N` overflow) locally and in Playwright smoke tests.

## 6. UI & Design System Integration (`code-app/src/ui/`)

### 6.1 Header placement & solo-user visibility

Place `<PresenceBar />` on the right side of the existing `48px` header (`padding: 0 16px`, `--gp-surface: #ffffff`), keeping the top-level navigation strictly at three tabs (**Roadmap | Portfolio | Settings**) per `DESIGN.md`.

When `resolveActiveOthers` returns an empty list (you are the only active user), `<PresenceBar />` returns `null` so the header stays completely uncluttered.

### 6.2 Fluent UI 9 components

Use native Fluent UI 9 primitives ([React AvatarGroup](https://fluent2.microsoft.design/components/web/react/core/avatargroup/usage), [Fluent UI v9 AvatarGroup docs](https://storybooks.fluentui.dev/react/?path=/docs/components-avatargroup--docs)):

* `AvatarGroup` with `layout="stack"` and `size={24}` (compact enough for the `48px` header with breathing room).
* `AvatarGroupItem` for up to **4 inline avatars** (`2` on narrow viewports).
* `AvatarGroupPopover` for the `+N` overflow indicator and full active-user list (`shadow16` floating elevation).
* Fluent `Tooltip` on each inline avatar showing full name and recency (e.g., `"Maya Chen · Active now"`). Do not mix native `title` and Fluent `Tooltip` on the same element (`DESIGN.md`).

### 6.3 Visual tokens & rules (`code-app/src/ui/styles.css`)

Add new `--gp-*` aliases in `styles.css` rather than hardcoding hex values:

* **Ring separation:** `1.5px solid var(--gp-surface)` around each stacked avatar ("Rings, not shadows").
* **Color discipline:** Do **not** use `Communication Blue (#0f6cbd)` (reserved for actions/focus), `Gallery Amethyst (#7a5bb5)` (reserved for public run/openings), or `Hold Red (#b10e1c)` (reserved for gate holds) as avatar fills. Define 6 muted, WCAG ≥4.5:1 text-safe avatar fill/ink pairs (`--gp-presence-1-bg` / `--gp-presence-1-ink` through `6`) harmonized with the warm stone surface (`#faf9f7` / `#f6f5f2`).
* **Live indicator:** Subtle `--gp-passed-green` (`#0e700e`) dot (or Fluent `badge={{ status: 'available' }}`), static (no pulsing animation, respecting calm UI and reduced motion).
* **Say It Twice & Accessibility:**
  * Container carries `role="region"` and `aria-label="Active now: 3 colleagues"`.
  * Clicking any avatar or the `+N` trigger opens the `Popover` listing each person's initials, full name, and `"Active now"` / `"Active 1m ago"` text label so status is never conveyed by color alone.
  * Full keyboard tab/Enter/Escape support comes automatically from Fluent UI 9 `AvatarGroupPopover`.

## 7. Phased Implementation Plan

| Phase | Scope | Files touched | Verification |
| ----- | ----- | ----- | ----- |
| **Phase 1: Schema & Security** | Add `muse_presence` table (User-owned, auditing off, no route column) and Org-Read / User-Write privileges for Admin & Member | `schema/model.json`, `schema/security.json`, generated schema ops | `node scripts/generate-schema.mjs`, `npm run check` |
| **Phase 2: Pure Domain** | Implement initials, TTL, self-exclusion, dedupe, sorting, overflow partitioning, tone hash, recency formatting | `code-app/src/domain/presence.ts`, `code-app/tests/presence.test.ts` | `cd code-app && npm test` |
| **Phase 3: Data & Heartbeat** | Add Dataverse adapter methods, sample-mode simulation (`?presence=`), and visibility-aware `usePresence` hook | `code-app/src/dataverse.ts`, `code-app/src/data/sources.ts`, `code-app/src/data/usePresence.ts`, adapter tests | `cd code-app && npm test && npm run typecheck` |
| **Phase 4: Header UI** | Build `<PresenceBar />` with Fluent `AvatarGroup`, `--gp-*` CSS tokens, tooltips, popover, and solo hide behavior; wire into App shell header | `code-app/src/ui/PresenceBar.tsx`, App shell header, `code-app/src/ui/styles.css` | `cd code-app && npm run dev` (check `?presence=solo`, `few`, `many`) |
| **Phase 5: Smoke, Docs & Rollout** | Add Playwright smoke assertions (including hidden solo state); update schema/security/README docs; run full gate; merge to `main` and deploy | Playwright smoke test, `docs/schema.md`, `docs/security.md`, `README.md` | `npm run check`, DEV deploy + 2-account live test, `.\scripts\release.ps1` |

## 8. Verification & Release Checklist

1. **Automated repo gate:** Run `npm run check` (domain + adapter unit tests, TypeScript typecheck, Vite production build, schema sync, `sample-portfolio.json` sync, and Playwright browser smoke).
2. **Git discipline (`AGENTS.md`):** Commit changes, merge into `main`, and push `origin/main` before deploying anywhere.
3. **DEV schema + security:**
   * `.\scripts\deploy-schema.ps1`
   * `.\scripts\ensure-security.ps1`
   * `.\scripts\verify-env.ps1`
4. **DEV app push & live two-user test:**
   * `cd code-app && npm run push`
   * Open the DEV code app in two separate browser profiles (one Admin, one Member). Confirm the cluster stays hidden when only one user is open, appears with the other person's initials within 30s when the second user joins, shows full name + recency in the tooltip/popover (with no screen info), clears after ~120s when a tab closes, and prevents a Member from modifying another user's `muse_presence` row.
5. **PROD release (when authorized):**
   * Run `.\scripts\release.ps1` to bump the managed `dataverse-pmo` solution version, export, stage-and-upgrade PROD, and commit the release ledger.