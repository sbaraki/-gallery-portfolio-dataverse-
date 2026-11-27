/* Store helpers: a project created with its phases, gates and criteria in one change reaches Dataverse with every
 * child pointing at its parent's real id, and the Dataverse body binds those lookups. */
import test from "node:test";
import assert from "node:assert/strict";
import { extractDiagnostics, remapForeignKeys } from "../src/data/store.ts";
import { toDataverse } from "../src/dataverse.js";
import { formatSaveError } from "../src/ui/ctx.ts";

test("children created after their parent point at the id Dataverse issued", () => {
  const aliases = new Map([["prj-t1", "aaaa-1111"], ["ph-t2", "bbbb-2222"]]);
  const gate = remapForeignKeys("gates", { id: "gate-t3", name: "Idea development gate", projectId: "prj-t1", phaseId: "ph-t2" }, aliases);
  assert.equal(gate.projectId, "aaaa-1111");
  assert.equal(gate.phaseId, "bbbb-2222");
  const body = toDataverse("gates", { ...gate, id: undefined }) as Record<string, unknown>;
  assert.equal(body["muse_ProjectId@odata.bind"], "/muse_projects(aaaa-1111)");
  assert.equal(body["muse_PhaseId@odata.bind"], "/muse_phases(bbbb-2222)");
  const untouched = remapForeignKeys("raidItems", { id: "r", projectId: "existing-id", name: "x" }, aliases);
  assert.equal(untouched.projectId, "existing-id", "ids that weren't temporary are left alone");
});

test("extractDiagnostics normalizes dropped count, missing fields, and skipped tables", () => {
  const diag = extractDiagnostics({
    dropped: 2,
    missing: { expenses: new Set(["sourceOfFunds", "paymentMethod"]), gates: new Set() },
    skippedTables: ["templates", "keyDates"]
  });
  assert.equal(diag.dropped, 2);
  assert.deepEqual(diag.missingFields, { expenses: ["paymentMethod", "sourceOfFunds"] });
  assert.deepEqual(diag.skippedTables, ["keyDates", "templates"]);
});

test("formatSaveError keeps conflict messages clean and appends rollback note for write errors", () => {
  assert.equal(formatSaveError({ kind: "idle" }), undefined);
  assert.deepEqual(
    formatSaveError({ kind: "error", message: "Changed by someone else. Make your change again.", conflict: true }),
    { intent: "warning", text: "Changed by someone else. Make your change again." }
  );
  assert.deepEqual(
    formatSaveError({ kind: "error", message: "Saving failed: HTTP 500." }),
    { intent: "error", text: "Saving failed: HTTP 500. The change was undone." }
  );
});
