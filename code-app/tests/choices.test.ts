/* The choice-value contract: every choice in schema/model.json has its values in
 * code-app/src/domain/choices.ts — exactly those values, each with a label the app can show.
 * Labels may differ on purpose (choices.ts words them for the app's screens); values may never
 * appear, disappear or renumber on one side without the other. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RecordStatus, GateStatus, GateDecisionValue, CriterionStatus, CheckStatus,
  RaidStatus, RaidType, Priority, ExpenseStatus, KeyDateType, ProjectType,
  PhaseType, PaymentMethod, ApprovalRecordStatus, ProjectRole, CommentTarget, BuildRoute, DeliverableStatus,
  KEY_DATE_TYPE_LABEL, keyDateKind, RECORD_STATUS_LABEL, GATE_STATUS_LABEL, DECISION_LABEL, DECIDED_LABEL,
  CRITERION_LABEL, CHECK_LABEL, RAID_TYPE_LABEL, RAID_STATUS_LABEL, PRIORITY_LABEL,
  PROJECT_TYPE_LABEL, PHASE_TYPE_LABEL, BUDGET_LINE_LABEL, PAYMENT_METHOD_LABEL, PROJECT_ROLE_LABEL, COMMENT_TARGET_LABEL,
  BUILD_ROUTE_LABEL, DELIVERABLE_STATUS_LABEL
} from "../src/domain/choices.ts";

type Const = Record<string, number>;
type Model = { choices: { name: string; options: [number, string][] }[] };
const model = JSON.parse(readFileSync(new URL("../../schema/model.json", import.meta.url), "utf8")) as Model;
const of = (name: string) => model.choices.find((c) => c.name === name)!;

/** A choice group: the model choice, the app's value constant, and the label map(s) covering its values. */
/** `map` first (retired values read as a current one) when a value is deliberately relabelled on its way to the UI. */
const groups: { model: string; values: Const; labels: Record<number, string>[]; map?: (v: number) => number | undefined }[] = [
  { model: "muse_recordstatus", values: RecordStatus, labels: [RECORD_STATUS_LABEL] },
  { model: "muse_gatestatus", values: GateStatus, labels: [GATE_STATUS_LABEL] },
  { model: "muse_gatedecision", values: GateDecisionValue, labels: [DECISION_LABEL, DECIDED_LABEL] },
  { model: "muse_criterionstatus", values: CriterionStatus, labels: [CRITERION_LABEL] },
  { model: "muse_checkstatus", values: CheckStatus, labels: [CHECK_LABEL] },
  { model: "muse_raidtype", values: RaidType, labels: [RAID_TYPE_LABEL] },
  { model: "muse_raidstatus", values: RaidStatus, labels: [RAID_STATUS_LABEL] },
  { model: "muse_priority", values: Priority, labels: [PRIORITY_LABEL] },
  { model: "muse_expensestatus", values: ExpenseStatus, labels: [] },
  { model: "muse_keydatetype", values: KeyDateType, labels: [KEY_DATE_TYPE_LABEL], map: (v) => keyDateKind(v) },
  { model: "muse_projecttype", values: ProjectType, labels: [PROJECT_TYPE_LABEL] },
  { model: "muse_phasetype", values: PhaseType, labels: [PHASE_TYPE_LABEL] },
  { model: "muse_budgetline", values: Object.fromEntries(of("muse_budgetline").options.map(([v]) => [String(v), v])) as Const, labels: [BUDGET_LINE_LABEL] },
  { model: "muse_paymentmethod", values: PaymentMethod, labels: [PAYMENT_METHOD_LABEL] },
  { model: "muse_approvalrecordstatus", values: ApprovalRecordStatus, labels: [] },
  { model: "ram2_role", values: ProjectRole, labels: [PROJECT_ROLE_LABEL] },
  { model: "muse_commenttarget", values: CommentTarget, labels: [COMMENT_TARGET_LABEL] },
  { model: "muse_buildroute", values: BuildRoute, labels: [BUILD_ROUTE_LABEL] },
  { model: "muse_deliverablestatus", values: DeliverableStatus, labels: [DELIVERABLE_STATUS_LABEL] }
];

test("every model choice is known to the app, with exactly its values", () => {
  const known = new Set(groups.map((g) => g.model));
  assert.deepEqual(model.choices.map((c) => c.name).filter((n) => !known.has(n)), [],
    "a choice was added to schema/model.json: pair it with a values const in code-app/src/domain/choices.ts and add it to this test");
  for (const g of groups) {
    const expected = of(g.model).options.map(([v]) => v).sort((a, b) => a - b);
    const actual = Object.values(g.values).sort((a, b) => a - b);
    assert.deepEqual(actual, expected, g.model + ": choices.ts values must match schema/model.json exactly (values never renumber)");
  }
});

test("every value has a label the app can show", () => {
  for (const g of groups) {
    for (const labels of g.labels) {
      for (const raw of Object.values(g.values)) {
        const v = g.map ? g.map(raw) : raw;
        assert.ok(v === undefined || labels[v] !== undefined, g.model + " value " + v + " has no label in its *_LABEL map — a value model.json still carries needs words in the app (retired values may reuse a current label)");
      }
    }
  }
});

test("retired values stay readable, and the app's narrower working sets stay inside the model", () => {
  // The key-date kinds offered normalize Closure -> Non-working day (100000001) and Other -> Special event (100000002).
  assert.deepEqual(Object.keys(KEY_DATE_TYPE_LABEL).map(Number).sort(), [100000001, 100000002]);
  assert.equal(keyDateKind(KeyDateType.Closure), KeyDateType.Holiday);
  assert.equal(keyDateKind(KeyDateType.Holiday), KeyDateType.Holiday);
  assert.equal(keyDateKind(KeyDateType.SpecialEvent), KeyDateType.SpecialEvent);
  assert.equal(keyDateKind(KeyDateType.Other), KeyDateType.SpecialEvent);
  assert.equal(keyDateKind(undefined), undefined);
  // Expense status and approval record status are consumed by name (statusLabel maps elsewhere);
  // their values are still checked above so neither side can drift.
});
