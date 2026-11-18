/* Test suite for timelineMath.ts + component row logic.
 * Run: node --experimental-strip-types tests/timeline.test.ts
 * (Node 22+; no npm install needed) */

import { DAY, dt, xOf, widthOf, unitCells, snapRange, defaultRange, fmtD, fmtFull, LEVELS } from "../timelineMath.ts";

let fails = 0;
function ok(name: string, cond: boolean) {
  if (!cond) { fails++; console.log("FAIL " + name); } else console.log("ok   " + name);
}

/* ---------- math module ---------- */

ok("dt simple", dt("2026-03-02") === Date.UTC(2026, 2, 2));
ok("dt datetime", dt("2026-03-02T00:00:00Z") === Date.UTC(2026, 2, 2));
ok("dt empty", dt(undefined) === undefined && dt("") === undefined && dt(null) === undefined);

const start = Date.UTC(2026, 0, 1);
ok("xOf origin", xOf(start, start, 2.6) === 0);
ok("xOf 30 days", Math.abs(xOf(start + 30 * DAY, start, 2.6) - 78) < 1e-9);
ok("widthOf 60-day bar", widthOf(Date.UTC(2026, 2, 2), Date.UTC(2026, 2, 2) + 60 * DAY, 2.6) === 156);

const end = Date.UTC(2027, 6, 1);
const quarters = unitCells("quarter", start, end, 2.6);
ok("quarters count 6", quarters.length === 6);
ok("quarters labels", quarters.map((c) => c.label).join(",") === "Q1,Q2,Q3,Q4,Q1,Q2");
ok("quarters widths sum", Math.abs(quarters.reduce((s, c) => s + c.w, 0) - (end - start) / DAY * 2.6) < 1e-6);
ok("months count 18", unitCells("month", start, end, 6).length === 18);
ok("weeks width 7d", unitCells("week", start, Date.UTC(2026, 3, 1), 16)[0].w === 112);
ok("years count 2", unitCells("year", start, end, 2.6).length === 2);

const s1 = snapRange(Date.UTC(2026, 11, 17), Date.UTC(2027, 2, 3));
ok("snap start", s1.start === Date.UTC(2026, 11, 1));
ok("snap end", s1.end === Date.UTC(2027, 3, 1));
const dr = defaultRange(Date.UTC(2026, 10, 18));
ok("default range span ~15m", (dr.end - dr.start) / DAY >= 450 && (dr.end - dr.start) / DAY <= 465);
ok("fmtD 2027 suffix", fmtD("2027-01-29") === "Jan 29 '27");
ok("fmtD 2026 no suffix", fmtD("2026-11-18") === "Nov 18");
ok("fmtFull", fmtFull("2026-11-18") === "Nov 18, 2026");
ok("zoom levels", LEVELS.quarters.dw === 2.6 && LEVELS.months.dw === 6 && LEVELS.weeks.dw === 16);

/* ---------- component row logic (Gallery 408 sample) ---------- */

const locations = [{ id: "L1", name: "Main Building", color: "#3E85D6", start: "2026-01-05", end: "2027-06-11", progress: 62 }];
const galleries = [{ id: "G1", name: "Gallery 408", locationId: "L1", start: "2026-09-28", end: "2027-01-29", baselineEnd: "2026-12-18", status: 100000001, progress: 64 }];
const projects = [
  { id: "P1", name: "Install & AV", galleryId: "G1", start: "2026-09-28", end: "2026-11-27", status: 100000001, progress: 78 },
  { id: "P2", name: "Mock-up", galleryId: "G1", start: "2026-10-19", end: "2026-12-18", status: 100000002, progress: 55 }
];
const gates = [{ id: "K1", name: "Installation readiness gate", label: "G3", galleryId: "G1", due: "2027-01-29", status: 100000001, readiness: 68 }];

const rows: any[] = [];
for (const loc of locations) {
  const gals = galleries.filter((g: any) => g.locationId === loc.id);
  const galRows: any[] = gals.map((g: any) => {
    const prjRows = projects.filter((p: any) => p.galleryId === g.id).map((p: any) => ({
      startMs: dt(p.start), endMs: dt(p.end) === undefined ? undefined : (dt(p.end) as number) + DAY
    }));
    const starts = prjRows.map((p: any) => p.startMs).filter((v: any) => v !== undefined);
    const ends = prjRows.map((p: any) => p.endMs).filter((v: any) => v !== undefined);
    return {
      depth: 1,
      startMs: dt(g.start) ?? Math.min(...starts),
      endMs: dt(g.end) === undefined ? (ends.length ? Math.max(...ends) : undefined) : (dt(g.end) as number) + DAY,
      baselineEndMs: dt(g.baselineEnd) === undefined ? undefined : (dt(g.baselineEnd) as number) + DAY
    };
  });
  rows.push({ depth: 0, startMs: dt(loc.start), endMs: dt(loc.end) === undefined ? undefined : (dt(loc.end) as number) + DAY });
  for (const g of galRows) {
    rows.push(g);
    rows.push(...projects.filter((p: any) => p.galleryId === "G1").map((p: any) => ({
      depth: 2, startMs: dt(p.start), endMs: (dt(p.end) as number) + DAY
    })));
  }
}

ok("rows: loc + gal + 2 projects", rows.length === 4);
ok("depths 0,1,2,2", rows.map((r: any) => r.depth).join(",") === "0,1,2,2");
ok("project end inclusive (+1 day)", rows[2].endMs === (dt("2026-11-27") as number) + DAY);
ok("gallery uses own end, not project max", rows[1].endMs === (dt("2027-01-29") as number) + DAY);
ok("gallery baseline inclusive", rows[1].baselineEndMs === (dt("2026-12-18") as number) + DAY);

const all: number[] = [];
for (const r of rows) { all.push(r.startMs); all.push(r.endMs); }
for (const g of gates) { all.push(dt(g.due) as number); all.push((dt(g.due) as number) + DAY); }
const range = snapRange(Math.min(...all), Math.max(...all));
ok("range start Jan 2026", range.start === Date.UTC(2026, 0, 1));
ok("range end Jul 2027 (location bar)", range.end === Date.UTC(2027, 6, 1));

const dw = LEVELS.quarters.dw;
const totalW = (range.end - range.start) / DAY * dw;
ok("totalW = 546 days * 2.6", Math.abs(totalW - 546 * dw) < 1e-9);
ok("P1 width 61 days", widthOf(rows[2].startMs, rows[2].endMs, dw) === 61 * dw);
ok("gate chip on canvas", xOf(dt(gates[0].due) as number, range.start, dw) > 0 && xOf(dt(gates[0].due) as number, range.start, dw) < totalW);
ok("quarters cells 6", unitCells("quarter", range.start, range.end, dw).length === 6);

console.log(fails === 0 ? "ALL PASS" : fails + " FAILURES");
process.exit(fails ? 1 : 0);
