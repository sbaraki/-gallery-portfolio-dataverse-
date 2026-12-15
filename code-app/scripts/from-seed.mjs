/* Regenerates code-app/src/data/sample-portfolio.json from the repo's data/seed.json (single source of
 * truth) — the sample data the app uses when opened outside the Power Apps player.
 * Run: node scripts/from-seed.mjs   (from code-app/) — or: npm run sample */

import { readFileSync, writeFileSync } from "node:fs";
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
const ROLE_LABELS = {
  877640000: "Project Coordinator",
  877640001: "Lead Curator",
  877640002: "Subject Matter Expert",
  877640003: "Conservator",
  877640004: "Lead Technician",
  877640005: "Media Producer",
  877640006: "Interpretive Planner",
  877640007: "Lead Technologist",
  877640008: "Visitor Researcher",
  877640009: "Technician",
  877640010: "Educator",
  877640011: "Exhibit Designer",
  877640012: "Graphic Designer",
  877640013: "Graphic Technician"
};
const s = (v) => (typeof v === "string" && v !== "" ? v : undefined);
const n = (v) => (typeof v === "number" ? v : undefined);

const out = {
  generatedFrom: "data/seed.json",
  locations: [],
  galleries: [],
  projects: [],
  componentGroups: [],
  budgetCategories: [],
  components: [],
  phases: [],
  gates: [],
  gateCriteria: [],
  acceptanceCriteria: [],
  gateDecisions: [],
  raidItems: [],
  expenses: [],
  expenseLines: [],
  keyDates: [],
  milestones: [],
  projectMembers: [],
  comments: [],
  personalTasks: []
};

/* The sample directory's user ids (code-app/src/data/sources.ts SAMPLE_TEAM): "Avery Chen" -> "u-avery". The seed
 * carries names only, because seeding DEV can't know real Dataverse users; admins link real people in the app. */
const sampleUserId = (name) => "u-" + String(name).split(" ")[0].toLowerCase();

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
        id: r.tag, name: d.muse_name, locationId: ref(d["muse_LocationId@odata.bind"]),
        status: n(d.muse_status), start: s(d.muse_start), end: s(d.muse_end),
        baselineStart: s(d.muse_baselinestart), baselineEnd: s(d.muse_baselineend), progress: n(d.muse_progress)
      });
      break;
    case "muse_phases":
      out.phases.push({
        id: r.tag, name: d.muse_name, projectId: ref(d["muse_ProjectId@odata.bind"]), type: n(d.muse_phasetype), sequence: n(d.muse_sequence),
        start: s(d.muse_start), end: s(d.muse_end), baselineStart: s(d.muse_baselinestart), baselineEnd: s(d.muse_baselineend),
        status: n(d.muse_status)
      });
      break;
    case "muse_gatecriterions":
      out.gateCriteria.push({
        id: r.tag, name: d.muse_name, gateId: ref(d["muse_GateId@odata.bind"]), sequence: n(d.muse_sequence),
        status: n(d.muse_criterionstatus), due: s(d.muse_duedate), category: s(d.muse_category),
        evidence: s(d.muse_evidence), assignee: s(d.muse_assignee),
        description: s(d.muse_description), documentUrl: s(d.muse_documenturl), submittedOn: s(d.muse_submittedon), submittedBy: s(d.muse_submittedby),
        componentId: ref(d["muse_ComponentId@odata.bind"])
      });
      break;
    case "muse_requirementcriterions":
      out.acceptanceCriteria.push({
        id: r.tag, name: d.muse_name, requirementId: ref(d["muse_RequirementId@odata.bind"]), sequence: n(d.muse_sequence),
        status: n(d.muse_checkstatus), note: s(d.muse_note), documentUrl: s(d.muse_documenturl)
      });
      break;
    case "muse_gatedecisionlogs":
      out.gateDecisions.push({
        id: r.tag, name: d.muse_name, gateId: ref(d["muse_GateId@odata.bind"]), decision: n(d.muse_decision),
        date: s(d.muse_decisiondate), by: s(d.muse_decidedby), rationale: s(d.muse_rationale)
      });
      break;
    case "muse_projects":
      out.projects.push({
        id: r.tag, name: d.muse_name, galleryId: ref(d["muse_GalleryId@odata.bind"]), type: n(d.muse_projecttype),
        status: n(d.muse_status), start: s(d.muse_start), end: s(d.muse_end),
        baselineStart: s(d.muse_baselinestart), baselineEnd: s(d.muse_baselineend),
        progress: n(d.muse_progress), budget: n(d.muse_budgetapproved),
        opening: s(d.muse_opening), closing: s(d.muse_closing)
      });
      break;
    case "muse_gates":
      out.gates.push({
        id: r.tag, name: d.muse_name, label: s(d.muse_label), projectId: ref(d["muse_ProjectId@odata.bind"]),
        phaseId: ref(d["muse_PhaseId@odata.bind"]),
        due: s(d.muse_scheduledate), status: n(d.muse_gatestatus), readiness: n(d.muse_readiness),
        decision: n(d.muse_gatedecision), decisionDate: s(d.muse_decisiondate), decisionBy: s(d.muse_decisionby),
        forum: s(d.muse_forum), criteriaNote: s(d.muse_criterianote)
      });
      break;
    case "muse_raiditems":
      out.raidItems.push({
        id: r.tag, name: d.muse_name, projectId: ref(d["muse_ProjectId@odata.bind"]),
        type: n(d.muse_raidtype), priority: n(d.muse_priority), status: n(d.muse_raidstatus),
        due: s(d.muse_duedate), details: s(d.muse_details), assignee: s(d.muse_assignee),
        componentId: ref(d["muse_ComponentId@odata.bind"])
      });
      break;
    case "muse_expenses":
      out.expenses.push({
        id: r.tag, name: d.muse_name, projectId: ref(d["muse_ProjectId@odata.bind"]),
        vendor: s(d.muse_vendor), budgetLine: n(d.muse_budgetline), amount: n(d.muse_amount),
        date: s(d.muse_expensedate), status: n(d.muse_expensestatus), step: n(d.muse_approvalstep),
        justification: s(d.muse_justification), assignee: s(d.muse_assignee),
        decisionDate: s(d.muse_decisiondate), decisionBy: s(d.muse_decisionby),
        paymentMethod: n(d.muse_paymentmethod), sourceOfFunds: s(d.muse_sourceoffunds), fiscalYear: n(d.muse_fiscalyear),
        componentId: ref(d["muse_ComponentId@odata.bind"])
      });
      break;
    case "muse_expenselines":
      out.expenseLines.push({
        id: r.tag, name: d.muse_name, expenseId: ref(d["muse_ExpenseId@odata.bind"]), amount: n(d.muse_lineamount),
        date: s(d.muse_expensedate), vendor: s(d.muse_vendor), reference: s(d.muse_reference),
        notes: s(d.muse_notes), assignee: s(d.muse_assignee), fiscalYear: n(d.muse_fiscalyear),
        componentId: ref(d["muse_ComponentId@odata.bind"])
      });
      break;
    case "muse_milestones":
      out.milestones.push({ id: r.tag, name: d.muse_name, phaseId: ref(d["muse_PhaseId@odata.bind"]), date: s(d.muse_date), status: n(d.muse_status) });
      break;
    case "muse_keydates":
      out.keyDates.push({ id: r.tag, name: d.muse_name, type: n(d.muse_keydatetype), start: s(d.muse_start), end: s(d.muse_end) });
      break;
    case "muse_projectmembers":
      out.projectMembers.push({
        id: r.tag,
        name: d.muse_name,
        projectId: ref(d["muse_ProjectId@odata.bind"]),
        userId: sampleUserId(d.muse_name),
        ...(ROLE_LABELS[d.ram2_role] ? { role: ROLE_LABELS[d.ram2_role] } : {})
      });
      break;
    case "muse_comments":
      out.comments.push({
        id: r.tag,
        name: d.muse_name,
        body: s(d.muse_body) ?? "",
        targetType: n(d.muse_targettype) ?? 100000000,
        targetId: ref(d.muse_targetid) ?? s(d.muse_targetid) ?? "",
        projectId: ref(d["muse_ProjectId@odata.bind"]),
        author: s(d.muse_author),
        authorId: d.muse_author ? sampleUserId(d.muse_author) : undefined,
        createdOn: s(d.muse_createdon)
      });
      break;
    case "muse_personaltasks":
      out.personalTasks.push({
        id: r.tag,
        name: d.muse_name,
        due: s(d.muse_due),
        done: Boolean(d.muse_done),
        pinned: Boolean(d.muse_pinned),
        notes: s(d.muse_notes),
        doneOn: s(d.muse_doneon),
        projectId: ref(d["muse_ProjectId@odata.bind"])
      });
      break;
    case "muse_componentgroups":
      out.componentGroups.push({
        id: r.tag,
        name: d.muse_name,
        code: s(d.muse_code),
        sequence: n(d.muse_sequence)
      });
      break;
    case "muse_budgetcategories":
      out.budgetCategories.push({
        id: r.tag,
        name: d.muse_name,
        code: s(d.muse_code),
        sequence: n(d.muse_sequence),
        budgetLine: n(d.muse_budgetline)
      });
      break;
    case "muse_components":
      out.components.push({
        id: r.tag,
        name: d.muse_name,
        projectId: ref(d["muse_ProjectId@odata.bind"]),
        code: s(d.muse_componentcode),
        groupId: ref(d["muse_ComponentGroupId@odata.bind"]),
        budgetCategoryId: ref(d["muse_BudgetCategoryId@odata.bind"]),
        owner: s(d.muse_owner),
        buildRoute: n(d.muse_buildroute),
        estimate: n(d.muse_estimate),
        confidence: n(d.muse_confidence),
        targetFy: n(d.muse_targetfy),
        folderUrl: s(d.muse_folderurl),
        proceedingWithOpenRisk: d.muse_openrisk === true ? true : d.muse_openrisk === false ? false : undefined,
        decisionNote: s(d.muse_decisionnote)
      });
      break;
    default:
      break;
  }
}

const locIds = new Set(out.locations.map((l) => l.id));
const galIds = new Set(out.galleries.map((g) => g.id));
const prjIds = new Set(out.projects.map((p) => p.id));
const problems = [];

// Fill each gate's criteriaNote summary from its structured criteria in sequence order, as the sample seed
// keeps the criteria as records and the app also shows the one-line summary.
const critState = (st) => (st === 100000001 ? "pass" : st === 100000002 ? "fail" : "pending");
for (const g of out.gates) {
  const items = out.gateCriteria.filter((c) => c.gateId === g.id)
    .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0));
  if (items.length && !g.criteriaNote) {
    g.criteriaNote = items.map((it) => {
      const text = it.name.replace(/\s+\u00b7\s+/g, " - ").replace(/[()]/g, "");
      const ev = it.evidence ? ", " + it.evidence.replace(/[()]/g, "").replace(/\s+\u00b7\s+/g, " - ") : "";
      return text + " (" + critState(it.status) + ev + ")";
    }).join(" \u00b7 ");
  }
}
for (const g of out.galleries) if (!locIds.has(g.locationId)) problems.push("gallery " + g.id + " -> unknown location " + g.locationId);
for (const p of out.projects) if (!galIds.has(p.galleryId)) problems.push("project " + p.id + " -> unknown gallery " + p.galleryId);
for (const g of out.gates) if (!prjIds.has(g.projectId)) problems.push("gate " + g.id + " -> unknown project " + g.projectId);
const phIds = new Set(out.phases.map((p) => p.id));
const gateIds = new Set(out.gates.map((g) => g.id));
for (const p of out.phases) if (!prjIds.has(p.projectId)) problems.push("phase " + p.id + " -> unknown project " + p.projectId);
for (const g of out.gates) if (g.phaseId && !phIds.has(g.phaseId)) problems.push("gate " + g.id + " -> unknown phase " + g.phaseId);
for (const c of out.gateCriteria) if (!gateIds.has(c.gateId)) problems.push("criterion " + c.id + " -> unknown gate " + c.gateId);
for (const l of out.gateDecisions) if (!gateIds.has(l.gateId)) problems.push("gate decision " + l.id + " -> unknown gate " + l.gateId);
const expIds = new Set(out.expenses.map((e) => e.id));
for (const r of out.raidItems) if (!prjIds.has(r.projectId)) problems.push("raid item " + r.id + " -> unknown project " + r.projectId);
for (const e of out.expenses) if (!prjIds.has(e.projectId)) problems.push("expense " + e.id + " -> unknown project " + e.projectId);
for (const m of out.projectMembers) if (!prjIds.has(m.projectId)) problems.push("project member " + m.id + " -> unknown project " + m.projectId);
for (const l of out.expenseLines) if (!expIds.has(l.expenseId)) problems.push("expense line " + l.id + " -> unknown expense " + l.expenseId);
if (problems.length) {
  console.error("seed.json has dangling references: " + problems.join("; "));
  process.exit(1);
}

const target = join(here, "..", "src", "data", "sample-portfolio.json");
writeFileSync(target, JSON.stringify(out, null, 2) + "\n");
console.log(
  "wrote " + target + ": " + out.locations.length + " locations, " + out.galleries.length +
  " galleries, " + out.phases.length + " phases, " + out.projects.length + " projects, " + out.gates.length + " gates, " +
  out.gateCriteria.length + " criteria, " + out.gateDecisions.length + " gate decisions, " +
  out.raidItems.length + " RAID items, " + out.expenses.length + " expenses, " + out.expenseLines.length + " expense lines, " + out.keyDates.length + " key dates, " + out.milestones.length + " milestones, " + out.projectMembers.length + " assignments"
);
