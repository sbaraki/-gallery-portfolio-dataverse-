/* Comments on work items: filtering, counts, ownership, add/edit/delete, and member access boundaries. */
import test from "node:test";
import assert from "node:assert/strict";
import { CommentTarget } from "../src/domain/choices.ts";
import { addComment, canDeleteComment, canEditComment, commentCounts, commentsFor, deleteComment, editComment } from "../src/domain/comments.ts";
import { mayApply } from "../src/domain/access.ts";
import { normalizePortfolio } from "../src/domain/types.ts";

let seq = 0;
const newId = () => `cmt-${++seq}`;
const avery = { id: "u-avery", name: "Avery Chen" };
const marcus = { id: "u-marcus", name: "Marcus Webb" };

test("commentsFor sorts oldest-first and filters by targetType + targetId", () => {
  const list = [
    { id: "c2", name: "Second", body: "Second", targetType: CommentTarget.Gate, targetId: "g1", projectId: "p1", createdOn: "2026-12-01T12:00:00Z" },
    { id: "c1", name: "First", body: "First", targetType: CommentTarget.Gate, targetId: "g1", projectId: "p1", createdOn: "2026-12-01T09:00:00Z" },
    { id: "c3", name: "Other", body: "Other", targetType: CommentTarget.Raid, targetId: "g1", projectId: "p1", createdOn: "2026-12-01T08:00:00Z" }
  ];
  assert.deepEqual(commentsFor(list, CommentTarget.Gate, "g1").map((c) => c.id), ["c1", "c2"]);
  assert.equal(commentCounts(list, CommentTarget.Gate).get("g1"), 2);
  assert.equal(commentCounts(list, CommentTarget.Raid).get("g1"), 1);
});

test("addComment, editComment, deleteComment validate and produce clean changes", () => {
  assert.equal(addComment(CommentTarget.Gate, "g1", "p1", "   ", avery, newId).ok, false);
  const posted = addComment(CommentTarget.Deliverable, "d1", "p1", "  Needs final sign-off  ", avery, newId, "2026-12-01T10:00:00Z");
  assert.ok(posted.ok);
  assert.equal(posted.creates[0].collection, "comments");
  assert.equal(posted.creates[0].record.body, "Needs final sign-off");
  assert.equal(posted.creates[0].record.authorId, "u-avery");

  const c = posted.creates[0].record as never;
  assert.equal(editComment(c, "   ").ok, false);
  const unchanged = editComment(c, "Needs final sign-off");
  assert.ok(unchanged.ok && unchanged.patches.length === 0);

  const edited = editComment(c, "Updated note", "2026-12-01T11:00:00Z");
  assert.ok(edited.ok && edited.patches.length === 1);
  assert.equal(edited.patches[0].set.body, "Updated note");
  assert.equal(edited.patches[0].set.editedOn, "2026-12-01T11:00:00Z");

  const del = deleteComment(c);
  assert.deepEqual(del.removes, [{ collection: "comments", id: (c as { id: string }).id }]);
});

test("comment permissions: members post on assigned projects and edit/delete only their own; admins everywhere", () => {
  const c1 = { id: "c1", name: "Mine", body: "Mine", targetType: CommentTarget.Raid, targetId: "r1", projectId: "p1", author: "Avery Chen", authorId: "u-avery" };
  const c2 = { id: "c2", name: "Theirs", body: "Theirs", targetType: CommentTarget.Raid, targetId: "r1", projectId: "p1", author: "Marcus Webb", authorId: "u-marcus" };
  const d = normalizePortfolio({
    projects: [{ id: "p1", name: "P1", galleryId: "g" }, { id: "p2", name: "P2", galleryId: "g" }],
    projectMembers: [{ id: "m1", projectId: "p1", userId: "u-avery", name: "Avery Chen" }],
    comments: [c1, c2]
  } as never);

  assert.equal(canEditComment("member", c1, avery), true);
  assert.equal(canEditComment("member", c2, avery), false);
  assert.equal(canEditComment("admin", c2, avery), true);
  assert.equal(canDeleteComment("member"), false);
  assert.equal(canDeleteComment("admin"), true);

  const addMine = addComment(CommentTarget.Raid, "r1", "p1", "Hello", avery, newId);
  const addOtherProj = addComment(CommentTarget.Raid, "r2", "p2", "Hello", avery, newId);
  assert.ok(addMine.ok && mayApply("member", d, addMine, avery, "member"));
  assert.ok(addOtherProj.ok && !mayApply("member", d, addOtherProj, avery, "member"), "cannot comment on unassigned project");

  const editOwn = editComment(c1, "Edited");
  const editOther = editComment(c2, "Edited");
  assert.ok(editOwn.ok && mayApply("member", d, editOwn, avery, "member"));
  assert.ok(editOther.ok && !mayApply("member", d, editOther, avery, "member"), "member cannot edit someone else's comment");
  assert.ok(editOther.ok && mayApply("admin", d, editOther, marcus, "member"), "admin can edit any comment");

  assert.ok(!mayApply("member", d, deleteComment(c1), avery, "member"), "member cannot delete (no Dataverse Delete privilege)");
  assert.ok(!mayApply("member", d, deleteComment(c2), avery, "member"), "member cannot delete someone else's comment");
  assert.ok(mayApply("admin", d, deleteComment(c2), avery, "admin"), "admin can delete any comment");
});
