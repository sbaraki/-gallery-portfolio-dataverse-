import test from "node:test";
import assert from "node:assert/strict";
import { formatRoute, parseRoute, routeFromQuery, withOpen } from "../src/ui/route.ts";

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

test("route: withOpen changes only the record, never the screen behind it", () => {
  const r = { view: "portfolio" as const, tab: "assignments" as const, filter: { site: "s" } };
  assert.deepEqual(withOpen(r, { type: "gate", id: "g" }), { ...r, select: { type: "gate", id: "g" } });
  assert.deepEqual(withOpen({ ...r, select: { type: "gate", id: "g" } }, undefined), r);
  assert.deepEqual(withOpen({ view: "settings" }, { type: "project", id: "p" }), { view: "roadmap", select: { type: "project", id: "p" } }, "from Settings, a record opens over the roadmap");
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

test("route: project-peek round-trips with optional focus", () => {
  const plain = { view: "roadmap" as const, select: { type: "project-peek" as const, id: "p1" } };
  assert.equal(formatRoute(plain), "#/?peek=p1");
  assert.deepEqual(parseRoute(formatRoute(plain)), plain);
  const focused = { view: "roadmap" as const, select: { type: "project-peek" as const, id: "p1", focus: "spending" as const } };
  assert.equal(formatRoute(focused), "#/?peek=p1&focus=spending");
  assert.deepEqual(parseRoute(formatRoute(focused)), focused);
  assert.deepEqual(parseRoute("#/?peek=p1&focus=unknown"), plain);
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
