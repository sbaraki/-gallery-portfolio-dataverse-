/** Comments on work items (Gate, Deliverable, Milestone, RAID, Spending request). Pure, unit-tested. */
import type { Me, Role } from "./access.ts";
import type { Changes, Outcome } from "./stageGate.ts";
import type { Comment } from "./types.ts";

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Short summary for Dataverse's primary name column (muse_name). */
export function commentSummary(body: string): string {
  const oneLine = body.trim().replace(/\s+/g, " ");
  return oneLine.length > 80 ? oneLine.slice(0, 77) + "..." : oneLine;
}

/** Comments for a specific work item, oldest first. */
export function commentsFor(comments: Comment[], targetType: number, targetId: string): Comment[] {
  return comments
    .filter((c) => c.targetType === targetType && c.targetId === targetId)
    .sort((a, b) => (a.createdOn ?? "").localeCompare(b.createdOn ?? "") || a.id.localeCompare(b.id));
}

/** Count of comments per item ID for a given target type. */
export function commentCounts(comments: Comment[], targetType: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (const c of comments) {
    if (c.targetType === targetType) counts.set(c.targetId, (counts.get(c.targetId) ?? 0) + 1);
  }
  return counts;
}

/** True when this comment was posted by `me` (matches authorId first, falling back to display name). */
export function isOwnComment(c: Pick<Comment, "author" | "authorId">, me: Me): boolean {
  if (c.authorId) return same(c.authorId, me.id);
  return same(c.author, me.name);
}

/** Admins can edit any comment; members only their own. */
export function canEditComment(role: Role, c: Pick<Comment, "author" | "authorId">, me: Me): boolean {
  return role === "admin" || isOwnComment(c, me);
}

/** Deletes are admin-only (members have no Delete privilege in Dataverse). */
export function canDeleteComment(role: Role): boolean {
  return role === "admin";
}

/** Post a new comment on a work item. */
export function addComment(
  targetType: number,
  targetId: string,
  projectId: string,
  body: string,
  me: Me,
  newId: () => string,
  nowIso = new Date().toISOString()
): Outcome {
  const clean = body.trim();
  if (!clean) return { ok: false, reason: "Write a comment before posting." };
  if (!projectId) return { ok: false, reason: "Missing project." };
  return {
    ok: true,
    patches: [],
    creates: [{
      collection: "comments",
      record: {
        id: newId(),
        name: commentSummary(clean),
        body: clean,
        targetType,
        targetId,
        projectId,
        ...(me.name ? { author: me.name } : {}),
        ...(me.id ? { authorId: me.id } : {}),
        createdOn: nowIso
      }
    }],
    summary: ["Comment posted."]
  };
}

/** Edit an existing comment's body and stamp editedOn. */
export function editComment(c: Comment, body: string, nowIso = new Date().toISOString()): Outcome {
  const clean = body.trim();
  if (!clean) return { ok: false, reason: "Comment cannot be empty." };
  if (clean === c.body) return { ok: true, patches: [], creates: [], summary: [] };
  return {
    ok: true,
    patches: [{
      collection: "comments",
      id: c.id,
      set: { name: commentSummary(clean), body: clean, editedOn: nowIso },
      prev: { name: c.name, body: c.body, editedOn: c.editedOn }
    }],
    creates: [],
    summary: ["Comment updated."]
  };
}

/** Delete a comment. */
export function deleteComment(c: Comment): Changes {
  return {
    ok: true,
    patches: [],
    creates: [],
    removes: [{ collection: "comments", id: c.id }],
    summary: ["Comment deleted."]
  };
}
