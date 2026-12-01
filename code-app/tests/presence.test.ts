import test from "node:test";
import assert from "node:assert/strict";
import {
  formatPresenceRecency,
  getInitials,
  getPresenceToneIndex,
  isPresenceActive,
  partitionPresence,
  resolveActiveOthers,
  type PresenceRecord,
} from "../src/domain/presence.ts";

const NOW = Date.parse("2026-12-01T15:00:00.000Z");

test("getInitials handles standard, parenthetical, Last-First, single-word, email, and empty inputs", () => {
  assert.equal(getInitials("Maya Chen"), "MC");
  assert.equal(getInitials("Maya Chen (PMO)"), "MC");
  assert.equal(getInitials("  Maya   A.   Chen  "), "MC");
  assert.equal(getInitials("Chen, Maya"), "MC");
  assert.equal(getInitials("Chen, Maya (Curator)"), "MC");
  assert.equal(getInitials("Cher"), "CH");
  assert.equal(getInitials("", "m.chen@museum.org"), "MC");
  assert.equal(getInitials("", "alex_rivera@museum.org"), "AR");
  assert.equal(getInitials("", "solo@museum.org"), "SO");
  assert.equal(getInitials("", ""), "?");
});

test("isPresenceActive respects TTL and small future clock skew", () => {
  assert.equal(isPresenceActive("2026-12-01T15:00:00.000Z", NOW), true);
  assert.equal(isPresenceActive("2026-12-01T14:58:00.000Z", NOW), true); // exactly 120s
  assert.equal(isPresenceActive("2026-12-01T14:57:59.999Z", NOW), false); // >120s
  assert.equal(isPresenceActive("2026-12-01T15:00:45.000Z", NOW), true); // +45s clock skew
  assert.equal(isPresenceActive("2026-12-01T15:02:00.000Z", NOW), false); // +120s too far in future
  assert.equal(isPresenceActive("not-a-date", NOW), false);
});

test("resolveActiveOthers excludes self, drops stale, dedupes keeping freshest, and sorts alphabetically", () => {
  const records: PresenceRecord[] = [
    { id: "1", userObjectId: "self-id", displayName: "Self User", email: "self@m.org", lastSeen: "2026-12-01T14:59:50.000Z" },
    { id: "2", userObjectId: "u-stale", displayName: "Stale User", email: "stale@m.org", lastSeen: "2026-12-01T14:55:00.000Z" },
    { id: "3", userObjectId: "u-zoe", displayName: "Zoe Patel", email: "zoe@m.org", lastSeen: "2026-12-01T14:59:10.000Z" },
    { id: "4", userObjectId: "u-maya", displayName: "Maya Chen", email: "maya@m.org", lastSeen: "2026-12-01T14:58:30.000Z" },
    { id: "5", userObjectId: "U-MAYA", displayName: "Maya Chen", email: "maya@m.org", lastSeen: "2026-12-01T14:59:45.000Z" },
  ];

  const active = resolveActiveOthers(records, "SELF-ID", NOW);
  assert.equal(active.length, 2);
  assert.equal(active[0].displayName, "Maya Chen");
  assert.equal(active[0].lastSeen, "2026-12-01T14:59:45.000Z");
  assert.equal(active[0].initials, "MC");
  assert.equal(active[1].displayName, "Zoe Patel");
  assert.equal(active[1].initials, "ZP");
});

test("partitionPresence splits visible and overflow users", () => {
  const records: PresenceRecord[] = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    userObjectId: `u-${i}`,
    displayName: `User ${String.fromCharCode(65 + i)}`,
    email: `u${i}@m.org`,
    lastSeen: "2026-12-01T14:59:50.000Z",
  }));
  const users = resolveActiveOthers(records, null, NOW);
  const { visible, overflow } = partitionPresence(users, 4);
  assert.equal(visible.length, 4);
  assert.equal(overflow.length, 2);
  assert.deepEqual(visible.map((u) => u.displayName), ["User A", "User B", "User C", "User D"]);
  assert.deepEqual(overflow.map((u) => u.displayName), ["User E", "User F"]);
});

test("getPresenceToneIndex is deterministic across casing and stays in palette bounds", () => {
  const t1 = getPresenceToneIndex("abc-123", 6);
  const t2 = getPresenceToneIndex("ABC-123", 6);
  assert.equal(t1, t2);
  assert.ok(t1 >= 0 && t1 < 6);
});

test("formatPresenceRecency formats sub-minute and minute-level recency", () => {
  assert.equal(formatPresenceRecency("2026-12-01T14:59:30.000Z", NOW), "Active now");
  assert.equal(formatPresenceRecency("2026-12-01T15:00:05.000Z", NOW), "Active now");
  assert.equal(formatPresenceRecency("2026-12-01T14:59:00.000Z", NOW), "Active 1m ago");
  assert.equal(formatPresenceRecency("2026-12-01T14:58:05.000Z", NOW), "Active 1m ago");
  assert.equal(formatPresenceRecency("2026-12-01T14:58:00.000Z", NOW), "Active 2m ago");
});
