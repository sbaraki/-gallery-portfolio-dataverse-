# Design audit · concept.html (pre-PCF critique pass)

Critique of `design/concept.html` so its gaps do not get ported into the React build. Findings are ordered by severity; each has a concrete fix.

## P1 · Accessibility gaps that will fail a real audit

1. **Dialogs lack a focus trap and focus restoration.** `role="dialog"` + `aria-modal="true"` are correct, and Escape closes (good), but Tab can leave the dialog, and focus is not returned to the invoking button on close. Fix: on open, focus the first field; trap Tab within the dialog; on close, restore focus to the opener. In React/Fluent this comes free with `<Dialog>`; in the vanilla concept add a 10-line trap.
2. **Timeline is mouse-only.** Bars, gate chips, rows and zoom controls have no `tabindex`, no key handlers, no `role="button"`/`aria-label`. A keyboard or screen reader user gets a static picture. Fix: make rows/chips focusable with Enter/Space activation and `aria-label` like "Gallery 408, In progress, 64 percent, gate G3 due January 29, 2027".
3. **No `prefers-reduced-motion` handling.** Bar growth, dialog entrance and today-line animations run unconditionally. Fix: one media query that disables transitions.
4. **Progress/status semantics are visual only.** Progress fills and status chips rely on color/shape. Fix: `role="progressbar"` with `aria-valuenow`, and status text (already present as labels) exposed to assistive tech, not just rendered as chip text.

## P2 · Responsive and input gaps

5. **Single breakpoint.** Below 1200px the details pane simply disappears. No tablet portrait, no phone story. Acceptable for a concept; decide the phone story before the PCF build (suggestion: horizontal scroll is fine, but the left pane should collapse to a drawer, not vanish).
6. **Tooltips are `title` attributes only** (6 instances): invisible on touch and unstyled. Fix: CSS tooltip or Fluent `Tooltip` in the React port.
7. **Zoom has no pinch or wheel handling**; keyboard-only users cannot zoom. Fix: add Ctrl+wheel and +/- buttons with `aria-label` in the port.

## P3 · Nice-to-haves

8. No empty-state design for filters (e.g., "no At-risk projects" is a good empty state, not a blank canvas).
9. Data scale is fine for 15 rows; the React port must paginate via the dataset API (FetchXML page size) rather than rendering all galleries at once.
10. No high-contrast theme check; Fluent tokens used are otherwise faithful (brand #0F6CBD, success #0E700E, warning #BC4B09, danger #B10E1C all pass contrast on their tint backgrounds).

## What the audit found already strong

- Fluent 2 token fidelity (colors, radii, strokes, type ramp) is high and maps cleanly to Fluent UI v9 theme tokens.
- Focus-visible styles exist for buttons, segments, tree chevrons and inputs.
- Dialogs labeled and scrim-click and Escape dismissals both implemented.
- Gate readiness, baseline ghosts and in-bar progress are all data-driven from one model, which is why the Dataverse mapping was 1:1.

## Critique of the plan itself (challenge pass)

1. **Deployment vehicle risk.** The whole flow rests on a preview CLI. Mitigation exists and is already in the docs: the reset/redeploy round-trip proves the schema is regenerable, and `pac` + solution export is the escape hatch. Keep the round-trip in tomorrow's test plan (it is step 6) so the risk is retired, not assumed.
2. **The seed data validates structure, not truth.** Fictional galleries prove the schema round-trips but not that it fits the museum's real programme data (multi-year budgets, shared galleries, staff turnover). Tomorrow, capture any column you reach for that is not there; the generator makes additions cheap, which is the point of the design.
3. **Solo testing will under-test approvals.** Flow 1's multi-approver path needs a second licensed user; do not sign off notifications tomorrow, only the flow wiring.
4. **Tomorrow's demo is plain forms.** If stakeholders expect the timeline, run the concept HTML alongside; the model app is deliberately the data backbone, and the strategy doc says when React arrives.
5. **Choice values are the contract.** Flows, seeds, and the future PCF all reference integers (100000001 etc.). Labels can change freely; if a value ever changes, everything seeded or coded against it breaks. The docs already say this; it is the one invariant worth repeating.

The thing I'd be least confident defending to a museum programme board is: the approval-step integer as a stand-in for finance process. It demos the flow, but real spend governance (PO matching, actuals vs commitments) is a Phase 2 conversation, and the roadmap should say so before someone assumes it is solved.
