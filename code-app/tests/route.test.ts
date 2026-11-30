import test from "node:test";
import assert from "node:assert/strict";
import { assignmentInspector, formatRoute, inspectorOfRoute, parseRoute, projectOfRoute, routeFromQuery, withoutInspector, withOpen } from "../src/ui/route.ts";

test("route: roadmap filters round-trip through the link, alongside a selection", () => {
  const r = { view: "roadmap" as const, filter: { site: "loc 1", gallery: "g/2" }, select: { type: "gate" as const, id: "gt-9" } };
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(formatRoute({ view: "roadmap" }), "#/");
  assert.deepEqual(parseRoute("#/?gate=x"), { view: "roadmap", select: { type: "gate", id: "x" } });
  assert.deepEqual(parseRoute("#/?f.project=p1"), { view: "roadmap", filter: { project: "p1" } }, "a filter alone opens nothing");
  assert.deepEqual(parseRoute(formatRoute({ view: "portfolio", filter: { site: "s1" } })), { view: "portfolio", filter: { site: "s1" } }, "the portfolio carries the filter too");
  assert.equal(formatRoute({ view: "portfolio" }), "#/portfolio");
});

test("route: records open over the screen you were on, and older links still land", () => {
  const onPortfolio = { view: "portfolio" as const, select: { type: "project" as const, id: "p1", tab: "spending" as const } };
  assert.equal(formatRoute(onPortfolio), "#/portfolio?project=p1&tab=spending");
  assert.deepEqual(parseRoute(formatRoute(onPortfolio)), onPortfolio);
  assert.deepEqual(parseRoute("#/?project=p1"), { view: "roadmap", select: { type: "project", id: "p1" } }, "Overview is the default tab");
  assert.equal(formatRoute({ view: "roadmap", select: { type: "project", id: "p1", tab: "overview" } }), "#/?project=p1");
  assert.deepEqual(parseRoute("#/project/p1/plan"), { view: "roadmap", select: { type: "project", id: "p1", tab: "plan" } }, "an old project link opens it over the roadmap");
  assert.deepEqual(parseRoute("#/project/p1"), { view: "roadmap", select: { type: "project", id: "p1" } });
  assert.deepEqual(parseRoute("#/portfolio/assignments?gate=g1"), { view: "portfolio", tab: "assignments", select: { type: "gate", id: "g1" } });
  assert.deepEqual(parseRoute("#/?phase=ph1&f.site=s"), { view: "roadmap", filter: { site: "s" }, select: { type: "phase", id: "ph1" } });
  assert.deepEqual(parseRoute("#/?project=p1&tab=nonsense"), { view: "roadmap", select: { type: "project", id: "p1" } }, "an unknown tab falls back to Overview");
});

test("route: withOpen preserves the underlying screen and layers inspector drawers over an open project", () => {
  const r = { view: "portfolio" as const, tab: "assignments" as const, filter: { site: "s" } };
  assert.deepEqual(withOpen(r, { type: "gate", id: "g" }), { ...r, select: { type: "gate", id: "g" } });
  assert.deepEqual(withOpen({ ...r, select: { type: "gate", id: "g" } }, undefined), r);
  assert.deepEqual(withOpen({ view: "settings" }, { type: "project", id: "p" }), { view: "settings", select: { type: "project", id: "p" } }, "from Settings, a record opens over Settings so Back returns there");

  // Layering an inspector drawer over an open project workspace:
  const inProj = { view: "roadmap" as const, select: { type: "project" as const, id: "p1", tab: "plan" as const } };
  const layered = withOpen(inProj, { type: "gate", id: "g1" });
  assert.deepEqual(layered, { view: "roadmap", select: { type: "project", id: "p1", tab: "plan", inspect: { type: "gate", id: "g1" } } });
  assert.equal(formatRoute(layered), "#/?project=p1&tab=plan&gate=g1");
  assert.deepEqual(parseRoute("#/?project=p1&tab=plan&gate=g1"), layered);

  // Switching to a Spending request or RAID inspector drawer over Portfolio:
  const reqOnPortfolio = withOpen({ view: "portfolio" }, { type: "request", id: "ex-1" });
  assert.equal(formatRoute(reqOnPortfolio), "#/portfolio?request=ex-1");
  assert.deepEqual(parseRoute("#/portfolio?request=ex-1"), reqOnPortfolio);

  const raidOnRoadmap = withOpen({ view: "roadmap", work: true }, { type: "raid", id: "r-9" });
  assert.equal(formatRoute(raidOnRoadmap), "#/?work=1&raid=r-9");
  assert.deepEqual(parseRoute("#/?work=1&raid=r-9"), raidOnRoadmap);
});

test("route: a deep link's query parameters open the record's modal (the emailed button's form)", () => {
  assert.deepEqual(routeFromQuery("?gate=g1"), { view: "roadmap", select: { type: "gate", id: "g1" } });
  assert.deepEqual(routeFromQuery("?phase=ph1"), { view: "roadmap", select: { type: "phase", id: "ph1" } });
  assert.deepEqual(routeFromQuery("?project=p1&tab=raid&item=x1"), { view: "roadmap", select: { type: "project", id: "p1", tab: "raid", item: "x1" } });
  assert.deepEqual(routeFromQuery("?view=assignments"), { view: "portfolio", tab: "assignments" });
  assert.deepEqual(routeFromQuery("?view=portfolio"), { view: "portfolio" });
  assert.equal(routeFromQuery(""), undefined, "no parameters: nothing to open");
  assert.equal(routeFromQuery("?source=dataverse"), undefined, "the host's own parameters stay out of the route");
});

test("route: assignments ?mine=1 round-trips through the link", () => {
  const mine = { view: "portfolio" as const, tab: "assignments" as const, mine: true };
  assert.equal(formatRoute(mine), "#/portfolio/assignments?mine=1");
  assert.deepEqual(parseRoute(formatRoute(mine)), mine);
});

test("route: legacy peek links resolve directly to the full-page project workspace", () => {
  assert.deepEqual(parseRoute("#/?peek=p1"), { view: "roadmap", select: { type: "project", id: "p1" } });
  assert.deepEqual(parseRoute("#/?peek=p1&focus=spending"), { view: "roadmap", select: { type: "project", id: "p1", tab: "spending" } });
  assert.deepEqual(parseRoute("#/?peek=p1&focus=raid"), { view: "roadmap", select: { type: "project", id: "p1", tab: "raid" } });
  assert.deepEqual(parseRoute("#/?peek=p1&focus=unknown"), { view: "roadmap", select: { type: "project", id: "p1" } });
});

test("route: triage filter flags f.mine and f.attention round-trip", () => {
  const r = { view: "roadmap" as const, filter: { site: "s1", mine: true, attention: true } };
  assert.equal(formatRoute(r), "#/?f.site=s1&f.mine=1&f.attention=1");
  assert.deepEqual(parseRoute(formatRoute(r)), r);
});

test("route: assignments saved views round-trip and preserve open records and filters", () => {
  const needs = { view: "portfolio" as const, tab: "assignments" as const, assignView: "needs-approval" as const };
  assert.equal(formatRoute(needs), "#/portfolio/assignments?view=needs-approval");
  assert.deepEqual(parseRoute(formatRoute(needs)), needs);

  const raid = { view: "portfolio" as const, tab: "assignments" as const, assignView: "raid-alerts" as const, filter: { site: "s1" } };
  assert.equal(formatRoute(raid), "#/portfolio/assignments?f.site=s1&view=raid-alerts");
  assert.deepEqual(parseRoute(formatRoute(raid)), raid);

  assert.deepEqual(parseRoute("#/portfolio/assignments?view=unknown"), { view: "portfolio", tab: "assignments" });
  assert.deepEqual(withOpen(needs, { type: "project", id: "p1", tab: "spending" }), { ...needs, select: { type: "project", id: "p1", tab: "spending" } });

  assert.deepEqual(routeFromQuery("?view=needs-approval"), { view: "portfolio", tab: "assignments", assignView: "needs-approval" });
  assert.deepEqual(routeFromQuery("?view=raid-alerts"), { view: "portfolio", tab: "assignments", assignView: "raid-alerts" });
  assert.deepEqual(routeFromQuery("?view=assignments"), { view: "portfolio", tab: "assignments" });
});

test("route: My Work sidebar round-trips through hash and query deep links", () => {
  const work = { view: "roadmap" as const, work: true };
  assert.equal(formatRoute(work), "#/?work=1");
  assert.deepEqual(parseRoute(formatRoute(work)), work);
  assert.deepEqual(parseRoute("#/my-work"), work);

  const withGate = { view: "roadmap" as const, work: true, select: { type: "gate" as const, id: "g1" } };
  assert.equal(formatRoute(withGate), "#/?work=1&gate=g1");
  assert.deepEqual(parseRoute(formatRoute(withGate)), withGate);

  assert.deepEqual(routeFromQuery("?work=1"), work);
  assert.deepEqual(routeFromQuery("?view=my-work"), work);
  assert.deepEqual(routeFromQuery("?work=1&gate=g1"), withGate);
});

test("route: withoutInspector closes only the drawer while preserving an open project workspace", () => {
  const layered = parseRoute("#/?project=p1&tab=plan&gate=g1");
  assert.equal(projectOfRoute(layered)?.id, "p1");
  assert.deepEqual(inspectorOfRoute(layered), { type: "gate", id: "g1" });
  const closedDrawer = withoutInspector(layered);
  assert.equal(formatRoute(closedDrawer), "#/?project=p1&tab=plan");
  assert.equal(inspectorOfRoute(closedDrawer), undefined);
  assert.equal(projectOfRoute(closedDrawer)?.id, "p1");

  const standalone = parseRoute("#/portfolio?request=ex-2");
  assert.equal(formatRoute(withoutInspector(standalone)), "#/portfolio");

  const onSettings = parseRoute("#/settings?gallery=gal-1");
  assert.deepEqual(onSettings, { view: "settings", select: { type: "gallery", id: "gal-1" } });
  assert.equal(formatRoute(onSettings), "#/settings?gallery=gal-1");
  assert.equal(formatRoute(withoutInspector(onSettings)), "#/settings");
});

test("route: assignmentInspector maps every assignment target to its inspector drawer", () => {
  assert.deepEqual(assignmentInspector({ type: "gate", id: "g1" }), { type: "gate", id: "g1" });
  assert.deepEqual(assignmentInspector({ type: "phase", id: "ph1" }), { type: "phase", id: "ph1" });
  assert.deepEqual(assignmentInspector({ type: "project", id: "p1", tab: "raid", item: "r1" }), { type: "raid", id: "r1" });
  assert.deepEqual(assignmentInspector({ type: "project", id: "p1", tab: "spending", item: "e1" }), { type: "request", id: "e1" });
});
