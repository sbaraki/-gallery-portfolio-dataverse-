/** Pure, zero-dependency Excel (.xlsx) workbook builder for a project's fiscal plan and spending ledger.
 *  Generates a valid OOXML workbook inside an uncompressed (STORE) ZIP archive:
 *  - Sheet 1 ("Fiscal Summary"): project header, By Fiscal Year rollup, and By Category (All FYs) summary.
 *  - Sheet 2 ("Category by FY"): normalized, pivot-ready table with one row per (Fiscal Year, Category).
 *  - Sheet 3 ("Requests & Expenses"): spending requests and logged expense lines (each tagged with its FY).
 *  Uses inline strings (never evaluated as formulas) and real numeric cells with currency formatting. */
import { BUDGET_LINE_LABEL } from "./choices.ts";
import { requestRef } from "./emailApproval.ts";
import {
  fiscalLabel, lineYear, projectCode, requestYear, spentOf, stageOf, STAGE_LABEL,
  type FiscalPlan, type ProjectView
} from "./project.ts";
import type { ExpenseLine, ISODay } from "./types.ts";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/* ------------------------------------------------------------------ styles */

export const XlsxStyle = {
  Text: 0,
  Header: 1,
  HeaderNum: 2,
  Money: 3,
  MoneyCents: 4,
  TotalText: 5,
  TotalMoney: 6,
  TotalMoneyCents: 7,
  Title: 8,
  Subtitle: 9,
  Section: 10
} as const;

export type XlsxCell = {
  v: string | number | undefined | null;
  s?: number;
};

export interface XlsxSheet {
  name: string;
  rows: (XlsxCell | string | number | undefined | null)[][];
  colWidths?: number[];
  freezeTopRow?: boolean;
}

/* ------------------------------------------------------------------ ZIP (STORE) */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface ZipEntry { name: string; data: Uint8Array }

function buildZip(entries: ZipEntry[]): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    const size = e.data.length;

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true);         // Version needed (2.0)
    lv.setUint16(6, 0x0800, true);     // UTF-8 filename flag
    lv.setUint16(8, 0, true);          // Compression: STORE
    lv.setUint16(10, 0, true);         // Mod time
    lv.setUint16(12, 0, true);         // Mod date
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lh.set(nameBytes, 30);
    locals.push(lh, e.data);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);         // Version made by
    cv.setUint16(6, 20, true);         // Version needed
    cv.setUint16(8, 0x0800, true);     // UTF-8 filename flag
    cv.setUint16(10, 0, true);         // Compression: STORE
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);
    centrals.push(ch);

    offset += lh.length + size;
  }

  const cdOffset = offset;
  let cdSize = 0;
  for (const c of centrals) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);   // End of central directory signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdOffset, true);
  ev.setUint16(20, 0, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of locals) { out.set(part, pos); pos += part.length; }
  for (const part of centrals) { out.set(part, pos); pos += part.length; }
  out.set(eocd, pos);
  return out;
}

/* ------------------------------------------------------------------ OOXML helpers */

function xmlEsc(s: string): string {
  // Strip XML 1.0 invalid control characters before escaping.
  return s
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colRef(colIdx: number): string {
  let n = colIdx + 1;
  let s = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function safeSheetName(name: string, used: Set<string>): string {
  const base = (name.replace(/[:\\/?*[\]]/g, " ").trim() || "Sheet").slice(0, 31);
  if (!used.has(base)) { used.add(base); return base; }
  for (let i = 2; ; i++) {
    const suffix = ` (${i})`;
    const candidate = base.slice(0, 31 - suffix.length) + suffix;
    if (!used.has(candidate)) { used.add(candidate); return candidate; }
  }
}

function renderSheetXml(sheet: XlsxSheet): string {
  const colWidths = sheet.colWidths ?? [];
  const colsXml = colWidths.length
    ? `<cols>${colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const sheetViewsXml = sheet.freezeTopRow
    ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    : `<sheetViews><sheetView workbookViewId="0"/></sheetViews>`;

  const rowXmls: string[] = [];
  for (let r = 0; r < sheet.rows.length; r++) {
    const row = sheet.rows[r];
    const cellXmls: string[] = [];
    for (let c = 0; c < row.length; c++) {
      const raw = row[c];
      const cell: XlsxCell = raw !== null && typeof raw === "object" ? raw : { v: raw };
      const ref = `${colRef(c)}${r + 1}`;
      const sAttr = cell.s ? ` s="${cell.s}"` : "";
      if (cell.v === undefined || cell.v === null || cell.v === "") {
        if (cell.s) cellXmls.push(`<c r="${ref}"${sAttr}/>`);
      } else if (typeof cell.v === "number") {
        if (Number.isFinite(cell.v)) cellXmls.push(`<c r="${ref}"${sAttr}><v>${cell.v}</v></c>`);
      } else {
        const text = xmlEsc(String(cell.v));
        const spaceAttr = /^\s|\s$/.test(String(cell.v)) ? ' xml:space="preserve"' : "";
        cellXmls.push(`<c r="${ref}" t="inlineStr"${sAttr}><is><t${spaceAttr}>${text}</t></is></c>`);
      }
    }
    if (cellXmls.length > 0) rowXmls.push(`<row r="${r + 1}">${cellXmls.join("")}</row>`);
  }

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + sheetViewsXml
    + colsXml
    + `<sheetData>${rowXmls.join("")}</sheetData>`
    + `</worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
  + `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  + `<numFmts count="2">`
  + `<numFmt numFmtId="164" formatCode="$#,##0;($#,##0);&quot;-&quot;"/>`
  + `<numFmt numFmtId="165" formatCode="$#,##0.00;($#,##0.00);&quot;-&quot;"/>`
  + `</numFmts>`
  + `<fonts count="4">`
  + `<font><sz val="11"/><color rgb="FF111111"/><name val="Aptos"/></font>`
  + `<font><b/><sz val="11"/><color rgb="FF111111"/><name val="Aptos"/></font>`
  + `<font><b/><sz val="13"/><color rgb="FF111111"/><name val="Aptos"/></font>`
  + `<font><sz val="10"/><color rgb="FF686870"/><name val="Aptos"/></font>`
  + `</fonts>`
  + `<fills count="4">`
  + `<fill><patternFill patternType="none"/></fill>`
  + `<fill><patternFill patternType="gray125"/></fill>`
  + `<fill><patternFill patternType="solid"><fgColor rgb="FFF4F4F5"/><bgColor indexed="64"/></patternFill></fill>`
  + `<fill><patternFill patternType="solid"><fgColor rgb="FFFAFAFA"/><bgColor indexed="64"/></patternFill></fill>`
  + `</fills>`
  + `<borders count="3">`
  + `<border><left/><right/><top/><bottom/><diagonal/></border>`
  + `<border><left/><right/><top/><bottom style="thin"><color rgb="FFD4D4D8"/></bottom><diagonal/></border>`
  + `<border><left/><right/><top style="thin"><color rgb="FF111111"/></top><bottom style="double"><color rgb="FF111111"/></bottom><diagonal/></border>`
  + `</borders>`
  + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
  + `<cellXfs count="11">`
  + `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>`
  + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>`
  + `<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="0" fontId="1" fillId="3" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>`
  + `<xf numFmtId="164" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="165" fontId="1" fillId="3" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf>`
  + `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
  + `<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
  + `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>`
  + `</cellXfs>`
  + `</styleSheet>`;

/** Build a valid OOXML .xlsx byte array from one or more sheets. */
export function buildXlsx(sheets: XlsxSheet[]): Uint8Array {
  const enc = new TextEncoder();
  const used = new Set<string>();
  const named = sheets.map((s) => ({ ...s, name: safeSheetName(s.name, used) }));

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + named.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
    + `</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
    + `<sheets>`
    + named.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 2}"/>`).join("")
    + `</sheets></workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`
    + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + named.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `</Relationships>`;

  const entries: ZipEntry[] = [
    { name: "[Content_Types].xml", data: enc.encode(contentTypes) },
    { name: "_rels/.rels", data: enc.encode(rootRels) },
    { name: "xl/workbook.xml", data: enc.encode(workbookXml) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(wbRels) },
    { name: "xl/styles.xml", data: enc.encode(STYLES_XML) },
    ...named.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(renderSheetXml(s)) }))
  ];

  return buildZip(entries);
}

/* ------------------------------------------------------------------ project fiscal workbook */

const cell = (v: string | number | undefined | null, s: number = XlsxStyle.Text): XlsxCell => ({ v, s });
const moneyCell = (v: number | undefined, cents = false): XlsxCell =>
  ({ v, s: cents ? XlsxStyle.MoneyCents : XlsxStyle.Money });
const totalMoneyCell = (v: number | undefined, cents = false): XlsxCell =>
  ({ v, s: cents ? XlsxStyle.TotalMoneyCents : XlsxStyle.TotalMoney });

/** Build a 3-sheet Excel workbook for a project's fiscal plan and spending ledger. */
export function projectFiscalXlsx(
  view: ProjectView,
  plan: FiscalPlan,
  lines: ExpenseLine[],
  today: ISODay
): Uint8Array {
  const S = XlsxStyle;
  const code = projectCode(view.project);
  const approvedBudget = view.project.budget ?? 0;
  const subtitleParts = [
    `Code: ${code}`,
    approvedBudget > 0 ? `Approved budget: $${approvedBudget.toLocaleString("en-CA")}` : "No approved budget recorded",
    `Fiscal years: ${plan.byYear.map((y) => y.shortLabel).join(", ")}`,
    `Exported: ${today}`
  ];

  /* ---- Sheet 1: Fiscal Summary ---- */
  const summaryRows: XlsxCell[][] = [
    [cell(view.project.name, S.Title)],
    [cell(subtitleParts.join("  ·  "), S.Subtitle)],
    [],
    [cell("By Fiscal Year", S.Section)],
    [
      cell("Fiscal Year", S.Header),
      cell("Forecast", S.HeaderNum),
      cell("Committed", S.HeaderNum),
      cell("Pending", S.HeaderNum),
      cell("Spent", S.HeaderNum),
      cell("Left (Committed - Spent)", S.HeaderNum)
    ]
  ];

  for (const y of plan.byYear) {
    summaryRows.push([
      cell(y.label, S.Text),
      moneyCell(y.hasForecast ? y.forecast : undefined),
      moneyCell(y.committed),
      moneyCell(y.pending),
      moneyCell(y.spent, true),
      moneyCell(y.left, true)
    ]);
  }
  summaryRows.push([
    cell("Total", S.TotalText),
    totalMoneyCell(plan.totals.hasAllocations ? plan.totals.totalAllocated : undefined),
    totalMoneyCell(plan.totals.committed),
    totalMoneyCell(plan.totals.pending),
    totalMoneyCell(plan.totals.spent, true),
    totalMoneyCell(plan.totals.left, true)
  ]);

  if (approvedBudget > 0) {
    summaryRows.push([
      cell(plan.totals.unallocated < 0 ? "Over-allocated vs Approved Budget" : "Unallocated vs Approved Budget", S.Subtitle),
      moneyCell(plan.totals.unallocated)
    ]);
  }

  summaryRows.push(
    [],
    [cell("By Category (All Fiscal Years)", S.Section)],
    [
      cell("Category", S.Header),
      cell("Forecast", S.HeaderNum),
      cell("Committed", S.HeaderNum),
      cell("Pending", S.HeaderNum),
      cell("Spent", S.HeaderNum),
      cell("Left", S.HeaderNum)
    ]
  );

  for (const r of plan.totals.rows) {
    summaryRows.push([
      cell(r.label, S.Text),
      moneyCell(r.allocated),
      moneyCell(r.committed),
      moneyCell(r.pending),
      moneyCell(r.spent, true),
      moneyCell(r.remaining, true)
    ]);
  }
  if (plan.totals.contingency !== undefined) {
    summaryRows.push([
      cell("Contingency", S.Text),
      moneyCell(plan.totals.contingency),
      cell(undefined, S.Money),
      cell(undefined, S.Money),
      cell(undefined, S.MoneyCents),
      cell(undefined, S.MoneyCents)
    ]);
  }
  summaryRows.push([
    cell("Total", S.TotalText),
    totalMoneyCell(plan.totals.hasAllocations ? plan.totals.totalAllocated : undefined),
    totalMoneyCell(plan.totals.committed),
    totalMoneyCell(plan.totals.pending),
    totalMoneyCell(plan.totals.spent, true),
    totalMoneyCell(plan.totals.left, true)
  ]);

  const summarySheet: XlsxSheet = {
    name: "Fiscal Summary",
    rows: summaryRows,
    colWidths: [28, 16, 16, 16, 16, 26]
  };

  /* ---- Sheet 2: Category by FY (normalized pivot-ready data) ---- */
  const byFyRows: XlsxCell[][] = [[
    cell("Fiscal Year", S.Header),
    cell("Category", S.Header),
    cell("Forecast", S.HeaderNum),
    cell("Committed", S.HeaderNum),
    cell("Pending", S.HeaderNum),
    cell("Spent", S.HeaderNum),
    cell("Left", S.HeaderNum)
  ]];

  for (const y of plan.byYear) {
    for (const r of y.rows) {
      byFyRows.push([
        cell(y.label, S.Text),
        cell(r.label, S.Text),
        moneyCell(r.allocated),
        moneyCell(r.committed),
        moneyCell(r.pending),
        moneyCell(r.spent, true),
        moneyCell(r.remaining, true)
      ]);
    }
    if (y.contingency !== undefined) {
      byFyRows.push([
        cell(y.label, S.Text),
        cell("Contingency", S.Text),
        moneyCell(y.contingency),
        moneyCell(0),
        moneyCell(0),
        moneyCell(0, true),
        moneyCell(0, true)
      ]);
    }
  }

  const byFySheet: XlsxSheet = {
    name: "Category by FY",
    rows: byFyRows,
    colWidths: [14, 28, 16, 16, 16, 16, 16],
    freezeTopRow: true
  };

  /* ---- Sheet 3: Requests & Expenses ---- */
  const reqRows: XlsxCell[][] = [[
    cell("Reference", S.Header),
    cell("Request", S.Header),
    cell("Stage", S.Header),
    cell("Category", S.Header),
    cell("Owner", S.Header),
    cell("Vendor", S.Header),
    cell("Fiscal Year", S.Header),
    cell("Amount", S.HeaderNum),
    cell("Spent", S.HeaderNum),
    cell("Remaining", S.HeaderNum),
    cell("Submitted", S.Header),
    cell("Decision Date", S.Header)
  ]];

  const roundCents = (n: number) => Math.round(n * 100) / 100;
  let reqAmtTotal = 0;
  let reqSpentTotal = 0;
  let reqRemTotal = 0;
  const expById = new Map(view.expenses.map((e) => [e.id, e]));

  for (const e of view.expenses) {
    const st = stageOf(e);
    const amt = e.amount ?? 0;
    const { spent } = st === "approved" ? spentOf(e, lines) : { spent: 0 };
    const rem = st === "approved" ? roundCents(amt - spent) : 0;
    if (st !== "returned") {
      reqAmtTotal = roundCents(reqAmtTotal + amt);
      reqSpentTotal = roundCents(reqSpentTotal + spent);
      reqRemTotal = roundCents(reqRemTotal + rem);
    }
    reqRows.push([
      cell(requestRef(e) ?? "", S.Text),
      cell(e.name, S.Text),
      cell(STAGE_LABEL[st], S.Text),
      cell(BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "", S.Text),
      cell(e.assignee ?? "", S.Text),
      cell(e.vendor ?? "", S.Text),
      cell(fiscalLabel(requestYear(e, today)), S.Text),
      moneyCell(amt),
      moneyCell(spent, true),
      moneyCell(rem, true),
      cell(e.submittedOn ?? "", S.Text),
      cell(e.decisionDate ?? "", S.Text)
    ]);
  }
  if (view.expenses.length > 0) {
    reqRows.push([
      cell("", S.TotalText),
      cell("Totals", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      totalMoneyCell(reqAmtTotal),
      totalMoneyCell(reqSpentTotal, true),
      totalMoneyCell(reqRemTotal, true),
      cell("", S.TotalText),
      cell("", S.TotalText)
    ]);
  }

  const projLines = lines
    .filter((l) => {
      const parent = expById.get(l.expenseId);
      return !!parent && stageOf(parent) === "approved";
    })
    .sort((a, b) => (a.date ?? "").localeCompare(b.date ?? "") || a.name.localeCompare(b.name));

  if (projLines.length > 0) {
    reqRows.push(
      [],
      [cell("Logged Expenses (Actuals by Fiscal Year)", S.Section)],
      [
        cell("Expense Date", S.Header),
        cell("Fiscal Year", S.Header),
        cell("Request Ref", S.Header),
        cell("Request", S.Header),
        cell("Category", S.Header),
        cell("Description", S.Header),
        cell("Vendor", S.Header),
        cell("Amount", S.HeaderNum),
        cell("Invoice / Ref", S.Header),
        cell("Recorded By", S.Header)
      ]
    );
    let lineTotal = 0;
    for (const l of projLines) {
      const parent = expById.get(l.expenseId);
      const amt = l.amount ?? 0;
      lineTotal = roundCents(lineTotal + amt);
      reqRows.push([
        cell(l.date ?? "", S.Text),
        cell(fiscalLabel(lineYear(l, today)), S.Text),
        cell(parent ? (requestRef(parent) ?? "") : "", S.Text),
        cell(parent?.name ?? "", S.Text),
        cell(parent ? (BUDGET_LINE_LABEL[parent.budgetLine ?? -1] ?? "") : "", S.Text),
        cell(l.name, S.Text),
        cell(l.vendor ?? "", S.Text),
        moneyCell(amt, true),
        cell(l.reference ?? "", S.Text),
        cell(l.assignee ?? "", S.Text)
      ]);
    }
    reqRows.push([
      cell("Total", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      cell("", S.TotalText),
      totalMoneyCell(lineTotal, true),
      cell("", S.TotalText),
      cell("", S.TotalText)
    ]);
  }

  const ledgerSheet: XlsxSheet = {
    name: "Requests & Expenses",
    rows: reqRows,
    colWidths: [20, 30, 12, 24, 18, 22, 14, 15, 15, 15, 14, 14],
    freezeTopRow: true
  };

  return buildXlsx([summarySheet, byFySheet, ledgerSheet]);
}
