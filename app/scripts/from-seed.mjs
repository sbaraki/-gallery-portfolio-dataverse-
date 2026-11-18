/* Regenerates app/data/portfolio.json from the repo's data/seed.json (single source of truth).
 * Run: node scripts/from-seed.mjs   (from app/) — or: npm run seed */

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..");
const seed = JSON.parse(readFileSync(join(repoRoot, "data", "seed.json"), "utf8"));

/** "/muse_galleries(@gal-408@)" -> "gal-408" */
function ref(v) {
  const m = /@([^@]+)@/.exec(typeof v === "string" ? v : "");
  return m ? m[1] : undefined;
}
const s = (v) => (typeof v === "string" && v !== "" ? v : undefined);
const n = (v) => (typeof v === "number" ? v : undefined);

const out = {
  generatedFrom: "data/seed.json",
  locations: [],
  galleries: [],
  projects: [],
  gates: []
};

for (const r of seed) {
  const d = r.data;
  switch (r.table) {
    case "muse_locations":
      out.locations.push({
        id: r.tag, name: d.muse_name, code: s(d.muse_code), color: s(d.muse_colorhex),
        status: n(d.muse_status), start: s(d.muse_start), end: s(d.muse_end), progress: n(d.muse_progress)
      });
      break;
    case "muse_galleries":
      out.galleries.push({
        id: r.tag, name: d.muse_name, locationId: ref(d["muse_locationid@odata.bind"]),
        status: n(d.muse_status), start: s(d.muse_start), end: s(d.muse_end),
        baselineStart: s(d.muse_baselinestart), baselineEnd: s(d.muse_baselineend), progress: n(d.muse_progress)
      });
      break;
    case "muse_projects":
      out.projects.push({
        id: r.tag, name: d.muse_name, galleryId: ref(d["muse_galleryid@odata.bind"]),
        status: n(d.muse_status), start: s(d.muse_start), end: s(d.muse_end),
        baselineStart: s(d.muse_baselinestart), baselineEnd: s(d.muse_baselineend),
        progress: n(d.muse_progress), budget: n(d.muse_budgetapproved)
      });
      break;
    case "muse_gates":
      out.gates.push({
        id: r.tag, name: d.muse_name, label: s(d.muse_label), galleryId: ref(d["muse_galleryid@odata.bind"]),
        due: s(d.muse_scheduledate), status: n(d.muse_gatestatus), readiness: n(d.muse_readiness),
        decision: n(d.muse_gatedecision), decisionDate: s(d.muse_decisiondate), decisionBy: s(d.muse_decisionby),
        forum: s(d.muse_forum), criteriaNote: s(d.muse_criterianote)
      });
      break;
    default:
      break; // raid items and expenses stay Dataverse-side; the roadmap app renders the timeline only
  }
}

const locIds = new Set(out.locations.map((l) => l.id));
const galIds = new Set(out.galleries.map((g) => g.id));
const problems = [];
for (const g of out.galleries) if (!locIds.has(g.locationId)) problems.push("gallery " + g.id + " -> unknown location " + g.locationId);
for (const p of out.projects) if (!galIds.has(p.galleryId)) problems.push("project " + p.id + " -> unknown gallery " + p.galleryId);
for (const g of out.gates) if (!galIds.has(g.galleryId)) problems.push("gate " + g.id + " -> unknown gallery " + g.galleryId);
if (problems.length) {
  console.error("seed.json has dangling references: " + problems.join("; "));
  process.exit(1);
}

const dataDir = join(here, "..", "data");
mkdirSync(dataDir, { recursive: true });
const target = join(dataDir, "portfolio.json");
writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log(
  "wrote " + target + ": " + out.locations.length + " locations, " + out.galleries.length +
  " galleries, " + out.projects.length + " projects, " + out.gates.length + " gates"
);
