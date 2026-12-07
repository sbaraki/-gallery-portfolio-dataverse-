/* Roadmap PDF export tests: Tabloid Landscape layout, pagination & orphan prevention, detail modes,
 * custom date windows, WinAnsi text sanitization, filename generation, and valid PDF bytes. */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { isISODay } from "../src/domain/dates.ts";
import {
  TABLOID_H, TABLOID_W, buildRoadmapPdf, describeRoadmapFilter, fmtPdfDay, fmtPdfRunRange,
  pdfRangePreset, pdfText, planRoadmapPdf, roadmapPdfFileName
} from "../src/domain/roadmapPdf.ts";
import { normalizePortfolio, type Portfolio } from "../src/domain/types.ts";

const TODAY = "2026-11-18";
const data = normalizePortfolio(JSON.parse(readFileSync(new URL("../src/data/sample-portfolio.json", import.meta.url), "utf8")));

test("pdfText: sanitizes non-WinAnsi glyphs while preserving standard punctuation", () => {
  assert.equal(pdfText("Gallery A \u00B7 Q1 \u2013 Q4"), "Gallery A \u00B7 Q1 \u2013 Q4");
  assert.equal(pdfText("Phase 1 \u2192 Phase 2 \u2264 5"), "Phase 1 -> Phase 2 <= 5");
  assert.equal(pdfText("Launch \u{1F389} Ready"), "Launch  Ready");
  assert.equal(pdfText("Line 1\nLine 2"), "Line 1 Line 2");
  assert.equal(pdfText(undefined), "");
});

test("roadmapPdfFileName and describeRoadmapFilter reflect active scope", () => {
  assert.equal(roadmapPdfFileName(data, {}, TODAY), `exhibitions-roadmap-${TODAY}.pdf`);
  const site = data.locations[0];
  assert.ok(roadmapPdfFileName(data, { site: site.id }, TODAY).endsWith(`-${TODAY}.pdf`));
  assert.ok(roadmapPdfFileName(data, { site: site.id }, TODAY).includes("exhibitions-roadmap-"));
  assert.equal(describeRoadmapFilter(data, {}), undefined);
  assert.equal(describeRoadmapFilter(data, { site: site.id, attention: true }), `${site.name} \u00B7 Needs attention`);
});

test("buildRoadmapPdf: summary snapshot scales up to fill 11x17 Tabloid Landscape page", async () => {
  const { bytes, plan, fileName } = await buildRoadmapPdf(
    data,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "summary", showKeyDates: true }
  );
  assert.equal(fileName, `exhibitions-roadmap-${TODAY}.pdf`);
  assert.ok(plan.projectCount > 0, "includes seeded projects");
  assert.equal(plan.pages.length, 1, "summary fits on a single 11x17 page");
  assert.ok(plan.rowScale > 1 && plan.rowScale <= 1.30, `summary rows scale crisply within cap (got ${plan.rowScale.toFixed(2)})`);

  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), 1);
  const first = loaded.getPage(0);
  assert.equal(first.getWidth(), TABLOID_W);
  assert.equal(first.getHeight(), TABLOID_H);
});

test("buildRoadmapPdf: expanded seeded portfolio auto-fits onto a single 11x17 printout", async () => {
  const { bytes, plan } = await buildRoadmapPdf(
    data,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "expanded", showKeyDates: true }
  );
  const hasPhase = plan.model.rows.some((r) => r.kind === "phase");
  const hasRun = plan.model.rows.some((r) => r.kind === "run");
  assert.ok(hasPhase, "expanded mode includes phase rows");
  assert.ok(hasRun, "expanded mode includes public run rows");
  assert.equal(plan.pages.length, 1, "expanded seeded portfolio compresses to fit on 1 page");
  assert.ok(plan.rowScale < 1 && plan.rowScale >= 0.50, `rowScale compresses within readable bounds (got ${plan.rowScale.toFixed(2)})`);

  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), 1);
});

test("buildRoadmapPdf: very large portfolio paginates cleanly without orphan site headers", async () => {
  const manyProjects = Array.from({ length: 24 }, (_, idx) => {
    const base = data.projects[idx % data.projects.length];
    return { ...base, id: `prj-many-${idx}`, name: `${base.name} #${idx + 1}` };
  });
  const manyPhases = manyProjects.flatMap((pr, idx) => {
    const srcId = data.projects[idx % data.projects.length].id;
    return data.phases.filter((ph) => ph.projectId === srcId).map((ph) => ({ ...ph, id: `${ph.id}-many-${idx}`, projectId: pr.id }));
  });
  const large: Portfolio = { ...data, projects: manyProjects, phases: manyPhases };

  const { bytes, plan } = await buildRoadmapPdf(
    large,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "expanded", showKeyDates: false }
  );
  assert.ok(plan.pages.length >= 2, `very large portfolio paginates across multiple pages (got ${plan.pages.length})`);
  for (const p of plan.pages) {
    if (p.rows.length > 0) {
      assert.notEqual(p.rows[p.rows.length - 1].kind, "location", `page ${p.index + 1} must not end with an orphan site row`);
      assert.ok(p.rows[0].kind === "location" || p.rows[0].kind === "project", `page ${p.index + 1} must start with a site or project row, not ${p.rows[0].kind}`);
    }
  }
  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), plan.pages.length);
});

test("planRoadmapPdf: custom date range overrides auto-fitted scale", () => {
  const plan = planRoadmapPdf(
    data,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "summary", start: "2026-04-01", end: "2027-03-31", showKeyDates: false }
  );
  assert.equal(plan.scale.start, "2026-04-01");
  assert.equal(plan.scale.end, "2027-03-31");
  assert.equal(plan.keyDates.length, 0, "hides key dates when showKeyDates is false");
});

test("buildRoadmapPdf: empty portfolio renders a valid 1-page PDF with empty state", async () => {
  const empty: Portfolio = normalizePortfolio({});
  const { bytes, plan } = await buildRoadmapPdf(
    empty,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "summary", showKeyDates: false }
  );
  assert.equal(plan.projectCount, 0);
  assert.equal(plan.pages.length, 1);
  const loaded = await PDFDocument.load(bytes);
  assert.equal(loaded.getPageCount(), 1);
});

test("buildRoadmapPdf: handles unicode/emoji characters in project names without throwing", async () => {
  const mutated: Portfolio = {
    ...data,
    projects: data.projects.map((p, i) => i === 0 ? { ...p, name: `${p.name} \u2192 \u{1F3A8} Special` } : p)
  };
  const { bytes } = await buildRoadmapPdf(
    mutated,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "summary", showKeyDates: false }
  );
  const loaded = await PDFDocument.load(bytes);
  assert.ok(loaded.getPageCount() >= 1);
});

test("fmtPdfDay, fmtPdfRunRange, and pdfRangePreset format multi-year dates and presets cleanly", () => {
  assert.equal(fmtPdfDay("2028-03-30", false), "Mar 30");
  assert.equal(fmtPdfDay("2028-03-30", true), "Mar 30, '28");

  const multi = fmtPdfRunRange("2028-03-30", "2029-05-27", true);
  assert.equal(multi.full, "Mar 30, '28 \u2013 May 27, '29");
  assert.equal(multi.compact, "Mar '28 \u2013 May '29");

  const single = fmtPdfRunRange("2026-06-01", "2026-10-15", false);
  assert.equal(single.full, "Jun 1 \u2013 Oct 15");
  assert.equal(single.compact, "Jun 1 \u2013 Oct 15");

  const openEnded = fmtPdfRunRange("2027-01-13", undefined, true);
  assert.equal(openEnded.full, "Opens Jan 13, '27");
  assert.equal(openEnded.compact, "Jan 13, '27");

  assert.deepEqual(pdfRangePreset("2026-12-07", "18m"), { start: "2026-12-01", end: "2028-06-01" });
  assert.deepEqual(pdfRangePreset("2026-12-07", "24m"), { start: "2026-12-01", end: "2028-12-01" });
});

test("planRoadmapPdf and isISODay: reject mid-typing or extreme custom dates without throwing", async () => {
  for (const bad of ["0202-12-07", "0002-01-01", "9999-12-31", "20270-02-05", "1899-12-31", "2101-01-01", ""]) {
    assert.equal(isISODay(bad), false, `isISODay rejects ${bad}`);
  }
  for (const ok of ["1900-01-01", "2026-12-07", "2100-12-31"]) {
    assert.equal(isISODay(ok), true, `isISODay accepts ${ok}`);
  }

  // Mid-typing / invalid / inverted custom ranges fall back to auto-fitted bounds cleanly.
  for (const [start, end] of [
    ["0202-12-07", "2028-06-01"],
    ["2026-01-01", "9999-12-31"],
    ["2028-01-01", "2027-01-01"],
    ["", "2028-06-01"]
  ]) {
    const plan = planRoadmapPdf(
      data,
      { today: TODAY, filter: {}, sort: "opening" },
      { detail: "current", start, end, showKeyDates: true }
    );
    assert.ok(plan.scale.end > plan.scale.start);
  }

  // Short 1-day custom range and off-window custom range render valid PDFs.
  const shortPdf = await buildRoadmapPdf(
    data,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "expanded", start: "2026-11-18", end: "2026-11-19", showKeyDates: true }
  );
  assert.equal((await PDFDocument.load(shortPdf.bytes)).getPageCount(), shortPdf.plan.pages.length);

  const offPdf = await buildRoadmapPdf(
    data,
    { today: TODAY, filter: {}, sort: "opening" },
    { detail: "summary", start: "2020-01-01", end: "2021-01-01", showKeyDates: false }
  );
  assert.equal((await PDFDocument.load(offPdf.bytes)).getPageCount(), offPdf.plan.pages.length);
});
