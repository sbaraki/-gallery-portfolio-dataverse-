import test from "node:test";
import assert from "node:assert/strict";
import { formatRoute, parseRoute } from "../src/ui/route.ts";

test("route: roadmap filters round-trip through the link, alongside a selection", () => {
  const r = { view: "roadmap" as const, filter: { site: "loc 1", gallery: "g/2" }, select: { type: "gate" as const, id: "gt-9" } };
  assert.deepEqual(parseRoute(formatRoute(r)), r);
  assert.equal(formatRoute({ view: "roadmap" }), "#/");
  assert.deepEqual(parseRoute("#/?gate=x"), { view: "roadmap", select: { type: "gate", id: "x" } });
  assert.deepEqual(parseRoute("#/?f.project=p1"), { view: "roadmap", filter: { project: "p1" } }, "a filter alone opens nothing");
  assert.deepEqual(parseRoute(formatRoute({ view: "portfolio", filter: { site: "s1" } })), { view: "portfolio", filter: { site: "s1" } }, "the portfolio carries the filter too");
  assert.equal(formatRoute({ view: "portfolio" }), "#/portfolio");
});
