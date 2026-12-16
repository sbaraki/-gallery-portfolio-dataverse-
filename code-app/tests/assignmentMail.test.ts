/* Assignment notifications: the "you've been assigned" email built from the change that assigned the work. */
import test from "node:test";
import assert from "node:assert/strict";
import { assignmentNotices, newlyAssigned, noticeSubject, openLink, userByName } from "../src/domain/assignmentMail.ts";
import type { Changes } from "../src/domain/stageGate.ts";
import { normalizePortfolio, type Portfolio, type User } from "../src/domain/types.ts";

const TODAY = "2026-11-25";
const USERS: User[] = [
  { id: "u1", name: "Ana Ruiz", email: "ana.ruiz@gov.ab.ca" },
  { id: "u2", name: "Ben Ode", email: "ben.ode@gov.ab.ca" },
  { id: "u3", name: "Cara Vey" }, // no address in the directory
  { id: "u4", name: "Sana Iqbal", email: "sana.iqbal@gov.ab.ca" }
];

const data = (): Portfolio => normalizePortfolio({
  projects: [{ id: "p", name: "Mammoths", galleryId: "gal" }],
  phases: [{ id: "ph", name: "Design", projectId: "p" }],
  gates: [{ id: "g", name: "Design gate", projectId: "p", phaseId: "ph", due: "2026-12-01" }],
  gateCriteria: [{ id: "r", name: "Final drawings", gateId: "g", assignee: "Ben Ode" }],
  milestones: [{ id: "m", name: "Drawings issued", phaseId: "ph", date: "2026-11-20", assignee: "Ben Ode" }],
  raidItems: [{ id: "x", name: "Loan late", projectId: "p", type: 100000000, status: 100000000, due: "2026-11-30", assignee: "Ben Ode" }],
  expenses: [{ id: "e", name: "Model maker", projectId: "p", reference: "MAMMOTH-FY26-27-001", assignee: "Ben Ode" }]
} as unknown as Partial<Portfolio> & Record<string, unknown>);

const change = (c: Partial<Changes>): Changes => ({ ok: true, patches: [], creates: [], summary: [], ...c });
const notice = (c: Changes, opts: Partial<Parameters<typeof assignmentNotices>[3]> = {}) =>
  assignmentNotices(data(), c, USERS, { today: TODAY, ...opts });

test("newlyAssigned: a created record with an assignee, and a reassignment, are new work; the rest is not", () => {
  const d = data();
  const created = newlyAssigned(d, change({ creates: [{ collection: "milestones", record: { id: "m2", name: "Cases built", phaseId: "ph", date: "2026-12-15", assignee: "Ana Ruiz" } }] }));
  assert.equal(created.length, 1);
  assert.deepEqual(created[0].work, {
    kind: "milestone",
    name: "Cases built",
    project: "Mammoths",
    gallery: undefined,
    opening: undefined,
    partOf: "Design",
    due: "2026-12-15",
    open: "#/?work=1&phase=ph"
  }, "each item opens its record in My Work on the roadmap");

  const moved = newlyAssigned(d, change({ patches: [{ collection: "raidItems", id: "x", set: { assignee: "Ana Ruiz" }, prev: { assignee: "Ben Ode" } }] }));
  assert.equal(moved.length, 1, "a reassignment tells the new owner");
  assert.equal(moved[0].work.partOf, "Risk", "a RAID item says its type");
  assert.equal(moved[0].work.open, "#/?work=1&project=p&tab=raid&item=x", "a RAID item opens the project workspace on its RAID tab");

  assert.equal(newlyAssigned(d, change({ patches: [{ collection: "raidItems", id: "x", set: { assignee: "Ben Ode" }, prev: { assignee: "Ben Ode" } }] })).length, 0, "the same person again tells no one");
  assert.equal(newlyAssigned(d, change({ patches: [{ collection: "raidItems", id: "x", set: { assignee: undefined }, prev: { assignee: "Ben Ode" } }] })).length, 0, "taking work off someone tells no one");
  assert.equal(newlyAssigned(d, change({ patches: [{ collection: "raidItems", id: "x", set: { due: "2026-12-31" }, prev: { due: "2026-11-30" } }] })).length, 0, "a change that doesn't touch the assignee tells no one");
  assert.equal(newlyAssigned(d, change({ creates: [{ collection: "keyDates", record: { id: "k", name: "Closure", assignee: "Ana Ruiz" } }] })).length, 0, "only work collections count");
  assert.equal(newlyAssigned(d, change({ creates: [{ collection: "expenses", record: { id: "e2", name: "Crates", projectId: "p", assignee: "Ana Ruiz" } }] })).length, 0, "creating a spending request with an owner sends no assignment email");
  assert.equal(newlyAssigned(d, change({ patches: [{ collection: "expenses", id: "e", set: { assignee: "Ana Ruiz" }, prev: { assignee: "Ben Ode" } }] })).length, 0, "reassigning a spending request owner sends no assignment email");
});

test("assignmentNotices: one email per person, with what they were assigned and who assigned it", () => {
  const c = change({ creates: [
    { collection: "gateCriteria", record: { id: "r2", name: "Fabric samples", gateId: "g", assignee: "ana ruiz" } },
    { collection: "milestones", record: { id: "m2", name: "Crates", phaseId: "ph", date: "2026-12-10", assignee: "Ana Ruiz" } }
  ] });
  const { emails, noEmail } = notice(c, { appUrl: "https://apps.example/", assignedBy: "Spencer Baraki" });
  assert.deepEqual(noEmail, []);
  assert.equal(emails.length, 1, "both items, one email — the name matches whatever case it was typed in");
  const m = emails[0];
  assert.equal(m.name, "Ana Ruiz", "the directory's spelling, for the greeting");
  assert.equal(m.to, "ana.ruiz@gov.ab.ca");
  assert.equal(m.subject, "Assigned to you: 2 items (Mammoths)");
  assert.match(m.html, /Hi Ana,/, "greets the person by first name");
  assert.match(m.html, /Spencer Baraki assigned you <strong>2 items<\/strong> on Mammoths\./);
  assert.match(m.html, /Fabric samples/);
  assert.match(m.html, /Design gate · Mammoths/, "the meta line reads gate and project");
  assert.match(m.html, /Due Dec 1, 2026 \(in 6 days\)/);
  assert.match(m.html, /Crates/);
  assert.match(m.html, /Design · Mammoths/, "a milestone's context is its phase");
  assert.match(m.html, /href="https:\/\/apps\.example\?work=1#\/\?work=1"/, "the button opens My hub on the roadmap");
  assert.match(m.html, />Open<\/a>/);
  assert.ok(!m.html.includes("Reply to this email"), "omits reply hint line");
  assert.ok(!m.html.includes("Assignment notice"), "header omits assignment notice copy");
  assert.ok(!m.html.includes("Classification:"), "footer is omitted");
});

test("assignmentNotices: the button opens the item when there is one, and is left out without the app's address", () => {
  const one = notice(change({
    creates: [{
      collection: "gateCriteria",
      record: {
        id: "r2",
        name: "Fabric samples",
        gateId: "g",
        due: "2026-11-28",
        category: "Document",
        description: "Confirm final weave and fire-rating certificate.",
        documentUrl: "https://sp.example/sites/exhibitions/Fabric_Specs.pdf",
        assignee: "Ana Ruiz"
      }
    }]
  }), { appUrl: "https://apps.example/", assignedBy: "Spencer Baraki" });
  assert.match(one.emails[0].html, /Spencer Baraki assigned you a new item\./);
  assert.ok(!one.emails[0].html.includes(">Work<"), "omits Work pill");
  assert.ok(!one.emails[0].html.includes(">Document<"), "omits category pill");
  assert.match(one.emails[0].html, /Due<\/td>.*Nov 28, 2026.*in 3 days · Gate due Dec 1, 2026/s, "uses item due date and notes gate due date when different");
  assert.match(one.emails[0].html, /Confirm final weave and fire-rating certificate\./);
  assert.match(one.emails[0].html, /Fabric_Specs\.pdf/);
  assert.match(one.emails[0].html, /href="https:\/\/apps\.example\?work=1#\/\?work=1"/, "one item: the single CTA button opens My hub on the roadmap");
  assert.match(one.emails[0].html, />Open<\/a>/);
  assert.ok(!one.emails[0].html.includes("View all in My hub"), "omits secondary View all link");
  assert.ok(!one.emails[0].html.includes("Reply to this email"), "omits reply hint line");

  const bare = notice(change({ creates: [{ collection: "gateCriteria", record: { id: "r2", name: "Fabric samples", gateId: "g", assignee: "Ana Ruiz" } }] }));
  assert.ok(!bare.emails[0].html.includes("href="), "no app address set: no button, no link");
  assert.match(bare.emails[0].html, /in My hub on the roadmap/, "the closing line says where to look instead");
});

test("assignmentNotices: someone with no directory address is named, not emailed; your own work reaches you too", () => {
  const c = change({ creates: [
    { collection: "milestones", record: { id: "m2", name: "Paint", phaseId: "ph", assignee: "Cara Vey" } },
    { collection: "milestones", record: { id: "m3", name: "Labels", phaseId: "ph", assignee: "Ben Ode" } },
    { collection: "milestones", record: { id: "m4", name: "Do it myself", phaseId: "ph", assignee: "Sana Iqbal" } }
  ] });
  const { emails, noEmail } = notice(c);
  assert.deepEqual(noEmail, ["Cara Vey"]);
  assert.deepEqual(emails.map((x) => x.to), ["ben.ode@gov.ab.ca", "sana.iqbal@gov.ab.ca"]);
  const mine = emails.find((x) => x.name === "Sana Iqbal")!;
  assert.match(mine.html, /Do it myself/, "work you assigned yourself is emailed to you (the self-test)");
  assert.match(mine.html, /You have a new assignment\./);
});

test("noticeSubject and dev: one item names project and task; DEV emails say so in the subject", () => {
  const w = { kind: "requirement" as const, name: "Final drawings", project: "Mammoths", open: "#/?gate=g" };
  assert.equal(noticeSubject([w]), "Assigned to you: Mammoths - Final drawings");
  assert.equal(noticeSubject([w], true), "[DEV] Assigned to you: Mammoths - Final drawings");
  const { emails } = notice(change({ creates: [{ collection: "milestones", record: { id: "m2", name: "Paint", phaseId: "ph", assignee: "Ana Ruiz" } }] }), { dev: true });
  assert.match(emails[0].subject, /^\[DEV\] /);
});

test("userByName: the directory lookup the email needs, by name, ignoring case and edges", () => {
  assert.equal(userByName(USERS, "ana ruiz")?.email, "ana.ruiz@gov.ab.ca");
  assert.equal(userByName(USERS, " Ana Ruiz ")?.id, "u1");
  assert.equal(userByName(USERS, "Nobody"), undefined);
});

test("openLink: always includes work=1 so My Work sidebar opens", () => {
  assert.equal(openLink("https://apps.example/", "#/?gate=g1"), "https://apps.example?gate=g1&work=1#/?gate=g1&work=1");
  assert.equal(openLink("https://apps.example/", ""), "https://apps.example?work=1#/?work=1");
  assert.equal(
    openLink("https://apps.powerapps.com/play/e/env-1/app/app-1?tenantId=t1#/", "#/?work=1&gate=g1"),
    "https://apps.powerapps.com/play/e/env-1/app/app-1?tenantId=t1&work=1&gate=g1#/?work=1&gate=g1"
  );
});

test("subtask assignments (acceptanceCriteria) notify their assignee and link to the parent deliverable", () => {
  const c = change({
    creates: [{
      collection: "acceptanceCriteria",
      record: { id: "sub1", name: "Send RFQ to fabricator", requirementId: "r", phaseId: "ph", assignee: "Ana Ruiz", due: "2026-12-01" }
    }]
  });
  const assigned = newlyAssigned(data(), c);
  assert.equal(assigned.length, 1);
  assert.equal(assigned[0].work.open, "#/?work=1&workplan=r");
  assert.equal(assigned[0].work.partOf, "Final drawings · Design");
  const { emails } = notice(c, { appUrl: "https://apps.example/" });
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to, "ana.ruiz@gov.ab.ca");
  assert.match(emails[0].subject, /Send RFQ to fabricator/);
  assert.ok(emails[0].html.includes("Final drawings"));
});
