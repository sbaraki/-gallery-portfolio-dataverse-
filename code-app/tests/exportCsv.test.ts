/* CSV export tests: RFC 4180 escaping, formula-injection neutralization, UTF-8 BOM, and the project spending columns. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildCsv, csvCell, projectSpendingCsv } from "../src/domain/exportCsv.ts";
import { projectView } from "../src/domain/project.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));

test("csvCell: RFC 4180 quoting and formula-injection neutralization", () => {
  assert.equal(csvCell("Plain"), "Plain");
  assert.equal(csvCell("One, two"), '"One, two"');
  assert.equal(csvCell('Say "hi"'), '"Say ""hi"""');
  assert.equal(csvCell("Line 1\nLine 2"), '"Line 1\nLine 2"');
  assert.equal(csvCell("=SUM(A1:A5)"), "'=SUM(A1:A5)");
  assert.equal(csvCell("+cmd|' /C calc'!A0"), "'+cmd|' /C calc'!A0");
  assert.equal(csvCell("=1+1,2"), "\"'=1+1,2\"");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@HYPERLINK(1)"), "'@HYPERLINK(1)");
  assert.equal(csvCell(-500), "-500", "negative numeric values stay numeric");
  assert.equal(csvCell(undefined), "");
});

test("buildCsv: UTF-8 BOM and CRLF line endings", () => {
  const csv = buildCsv(["A", "B"], [["1", "x,y"]]);
  assert.ok(csv.startsWith("\uFEFF"), "starts with UTF-8 BOM");
  assert.equal(csv.slice(1), 'A,B\r\n1,"x,y"\r\n');
});

test("projectSpendingCsv: exports filtered requests and totals row", () => {
  const prj = data.projects.find((p) => p.id === "prj-408")!;
  const view = projectView(data, prj, TODAY);
  const csv = projectSpendingCsv(view, view.expenses, data.expenseLines, TODAY);
  const lines = csv.slice(1).trim().split("\r\n");
  assert.equal(lines[0], "Reference,Request,Stage,Category,Owner,Vendor,Fiscal Year,Amount,Spent,Remaining,Submitted,Decision Date");
  assert.equal(lines.length, view.expenses.length + 2, "header + requests + totals row");
  assert.ok(lines[lines.length - 1].startsWith(",Totals,"), "ends with totals row");
});
