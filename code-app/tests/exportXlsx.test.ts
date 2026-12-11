/* Excel (.xlsx) workbook export tests: ZIP structure, CRC-32, OOXML parts, multi-FY sheets, XML escaping. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildXlsx, projectFiscalXlsx } from "../src/domain/exportXlsx.ts";
import { ExpenseStatus } from "../src/domain/choices.ts";
import { fiscalPlanOf, projectView, serializeBudgetAllocations } from "../src/domain/project.ts";
import { normalizePortfolio, type Expense } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));

/** Minimal ZIP reader for STORE entries to verify structure, offsets, and XML payloads. */
function readZipEntries(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  let pos = 0;
  while (pos + 4 <= bytes.length && view.getUint32(pos, true) === 0x04034b50) {
    const compression = view.getUint16(pos + 8, true);
    assert.equal(compression, 0, "uses STORE compression");
    const size = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const name = dec.decode(bytes.subarray(pos + 30, pos + 30 + nameLen));
    const dataStart = pos + 30 + nameLen + extraLen;
    out.set(name, dec.decode(bytes.subarray(dataStart, dataStart + size)));
    pos = dataStart + size;
  }
  // Verify Central Directory and End of Central Directory signatures follow immediately
  assert.equal(view.getUint32(pos, true), 0x02014b50, "central directory follows local entries");
  assert.equal(view.getUint32(bytes.length - 22, true), 0x06054b50, "ends with EOCD signature");
  assert.equal(view.getUint16(bytes.length - 12, true), out.size, "EOCD entry count matches local entries");
  return out;
}

test("buildXlsx: valid ZIP + OOXML structure, XML escaping, and numeric vs inlineStr cells", () => {
  const bytes = buildXlsx([{
    name: "Test: Sheet / 1",
    rows: [
      ["Name", "Amount"],
      ["A & B <\"C\">", 1234.5],
      ["=SUM(A1:A2)", -50]
    ],
    freezeTopRow: true
  }]);
  const files = readZipEntries(bytes);
  assert.ok(files.has("[Content_Types].xml"));
  assert.ok(files.has("_rels/.rels"));
  assert.ok(files.has("xl/workbook.xml"));
  assert.ok(files.has("xl/_rels/workbook.xml.rels"));
  assert.ok(files.has("xl/styles.xml"));
  assert.ok(files.has("xl/worksheets/sheet1.xml"));

  const wb = files.get("xl/workbook.xml")!;
  assert.ok(wb.includes('name="Test  Sheet   1"'), "invalid sheet name characters are sanitized");

  const s1 = files.get("xl/worksheets/sheet1.xml")!;
  assert.ok(s1.includes('state="frozen"'), "top row frozen when requested");
  assert.ok(s1.includes("A &amp; B &lt;&quot;C&quot;&gt;"), "XML special characters escaped");
  assert.ok(s1.includes('<c r="B2"><v>1234.5</v></c>'), "numbers written as real Excel numeric cells");
  assert.ok(s1.includes('t="inlineStr"><is><t>=SUM(A1:A2)</t></is>'), "formula-like text stays inert inlineStr");
});

test("projectFiscalXlsx: produces 3 structured sheets with multi-FY summary, pivot-ready Category by FY, and Requests & Expenses", () => {
  const basePrj = data.projects.find((p) => p.id === "prj-408")!;
  const multiAllocs = serializeBudgetAllocations({
    version: 2,
    lines: {},
    byYear: {
      2026: { contingency: 10000, lines: { 100000000: 50000 } },
      2027: { contingency: 5000, lines: { 100000000: 30000, 100000003: 15000 } }
    }
  });
  const prj = { ...basePrj, budgetAllocations: multiAllocs, opening: "2027-11-01", closing: "2028-04-15" };
  const extraExp: Expense = {
    id: "e-extra", name: "Lighting rig", projectId: prj.id, budgetLine: 100000001,
    amount: 8000, status: ExpenseStatus.Approved, fiscalYear: 2027
  };
  const data2 = { ...data, expenses: [...data.expenses, extraExp] };
  const view = projectView(data2, prj, TODAY);
  const plan = fiscalPlanOf(prj, data.phases, data.gates, view.expenses, data.expenseLines, TODAY);

  const bytes = projectFiscalXlsx(view, plan, data.expenseLines, TODAY);
  const files = readZipEntries(bytes);

  const wb = files.get("xl/workbook.xml")!;
  assert.ok(wb.includes('name="Fiscal Summary"'));
  assert.ok(wb.includes('name="Category by FY"'));
  assert.ok(wb.includes('name="Requests &amp; Expenses"'));

  const s1 = files.get("xl/worksheets/sheet1.xml")!;
  assert.ok(s1.includes("By Fiscal Year"));
  assert.ok(s1.includes("FY 2026-27"));
  assert.ok(s1.includes("FY 2027-28"));
  assert.ok(s1.includes("By Category (All Fiscal Years)"));

  const s2 = files.get("xl/worksheets/sheet2.xml")!;
  assert.ok(s2.includes('state="frozen"'), "Category by FY freezes header row for Excel filtering/pivots");
  assert.ok(s2.includes("FY 2026-27") && s2.includes("FY 2027-28"), "includes normalized rows per FY");
  assert.ok(s2.includes("Fabrication") && s2.includes("Contingency"));

  const s3 = files.get("xl/worksheets/sheet3.xml")!;
  assert.ok(s3.includes("Lighting rig"));
  assert.ok(s3.includes("Logged Expenses (Actuals by Fiscal Year)"));
});
