import test from "node:test";
import assert from "node:assert/strict";
import { RecordStatus } from "../src/domain/choices.ts";
import { isFinished, matchesSearch, pageOf } from "../src/domain/list.ts";

test("search: every word, any field, any case; empty matches all", () => {
  assert.equal(matchesSearch("", ["x"]), true);
  assert.equal(matchesSearch("  vitrine  muir ", ["Casework · vitrines", "Muirhead & Co.", undefined]), true);
  assert.equal(matchesSearch("vitrine glass", ["Casework · vitrines", "Muirhead"]), false);
});

test("pages: the first N until Show all, with how many are held back", () => {
  const rows = Array.from({ length: 30 }, (_, i) => i);
  assert.deepEqual(pageOf(rows, false, 25).more, 5);
  assert.equal(pageOf(rows, false, 25).shown.length, 25);
  assert.equal(pageOf(rows, true, 25).shown.length, 30);
  assert.equal(pageOf(rows.slice(0, 25), false, 25).more, 0);
});

test("finished means Complete", () => {
  assert.equal(isFinished({ status: RecordStatus.Complete }), true);
  assert.equal(isFinished({ status: undefined }), false);
});
