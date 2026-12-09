import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addPersonalTask, parseQuickTask, removePersonalTask, sortPersonalTasks, togglePersonalTaskDone, togglePersonalTaskPinned, updatePersonalTask
} from "../src/domain/personalTasks.ts";
import { mayApply } from "../src/domain/access.ts";
import { normalizePortfolio, type PersonalTask } from "../src/domain/types.ts";

describe("personalTasks", () => {
  const today = "2026-12-09";

  it("parses power-user inline due tokens out of quick-capture text", () => {
    assert.deepEqual(parseQuickTask("Call fabricator due:today", today), {
      name: "Call fabricator", due: "2026-12-09", pinned: true
    });
    assert.deepEqual(parseQuickTask("Email registrar due:tomorrow", today), {
      name: "Email registrar", due: "2026-12-10", pinned: undefined
    });
    assert.deepEqual(parseQuickTask("Review crate spec due:2026-12-20", today), {
      name: "Review crate spec", due: "2026-12-20", pinned: undefined
    });
    assert.deepEqual(parseQuickTask("Plain reminder", today), {
      name: "Plain reminder", due: undefined, pinned: undefined
    });
  });

  it("sorts pinned first, then overdue, then soonest due, then undated", () => {
    const list: PersonalTask[] = [
      { id: "1", name: "Undated", done: false },
      { id: "2", name: "Later", due: "2026-12-20", done: false },
      { id: "3", name: "Overdue", due: "2026-12-05", done: false },
      { id: "4", name: "Pinned", pinned: true, done: false },
      { id: "5", name: "Finished", done: true, doneOn: "2026-12-08" }
    ];
    const { open, done } = sortPersonalTasks(list, today);
    assert.deepEqual(open.map((t) => t.id), ["4", "3", "2", "1"]);
    assert.deepEqual(done.map((t) => t.id), ["5"]);
  });

  it("creates, updates, toggles, and deletes personal tasks cleanly", () => {
    const created = addPersonalTask({ name: "  Check lighting  ", due: "2026-12-10", pinned: true, projectId: "prj-1" }, "pt-1");
    assert.equal(created.ok, true);
    if (!created.ok) return;
    assert.equal(created.creates[0].collection, "personalTasks");
    assert.equal(created.creates[0].record.name, "Check lighting");

    const task: PersonalTask = { id: "pt-1", name: "Check lighting", due: "2026-12-10", pinned: true, done: false, projectId: "prj-1" };
    const upd = updatePersonalTask(task, { name: "Check gallery lighting", due: undefined, notes: "LED 3000K" });
    assert.equal(upd.ok, true);
    if (upd.ok) {
      assert.equal(upd.patches[0].set.name, "Check gallery lighting");
      assert.equal(upd.patches[0].set.due, undefined);
      assert.equal(upd.patches[0].set.notes, "LED 3000K");
    }

    const toggled = togglePersonalTaskDone(task, today);
    assert.equal(toggled.patches[0].set.done, true);
    assert.equal(toggled.patches[0].set.doneOn, today);

    const unpinned = togglePersonalTaskPinned(task);
    assert.equal(unpinned.patches[0].set.pinned, false);

    const removed = removePersonalTask(task);
    assert.deepEqual(removed.removes, [{ collection: "personalTasks", id: "pt-1" }]);
  });

  it("allows members (not just admins) to create, edit, and delete their own personalTasks", () => {
    const empty = normalizePortfolio({});
    const me = { id: "u-member", name: "Sam" };
    const created = addPersonalTask({ name: "My note" }, "pt-1");
    assert.equal(created.ok, true);
    if (created.ok) assert.equal(mayApply("member", empty, created, me, "member"), true);

    const removed = removePersonalTask({ id: "pt-1", name: "My note" });
    assert.equal(mayApply("member", empty, removed, me, "member"), true);
  });
});
