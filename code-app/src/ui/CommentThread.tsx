/** Comments UI: shared <CommentThread /> for inspectors/inline rows, plus <CommentCountBadge /> & <CommentToggle />. */
import { Button, Textarea, Tooltip } from "@fluentui/react-components";
import { Chat16Regular, Delete16Regular, Edit16Regular, Send16Regular } from "@fluentui/react-icons";
import { useEffect, useState } from "react";
import { tempId } from "../data/store.ts";
import { addComment, canDeleteComment, canEditComment, commentsFor, deleteComment, editComment } from "../domain/comments.ts";
import { fmtDay } from "../domain/dates.ts";
import type { Comment } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";

/** Quiet count pill shown on table rows (RAID, Spending) when an item has comments. */
export function CommentCountBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="gp-cmt-badge" title={`${count} comment${count === 1 ? "" : "s"}`} aria-label={`${count} comment${count === 1 ? "" : "s"}`}>
      <Chat16Regular aria-hidden="true" />
      <span>{count}</span>
    </span>
  );
}

/** Inline toggle button for Deliverable and Milestone rows inside inspectors. */
export function CommentToggle({ count, open, onClick, what }: { count: number; open: boolean; onClick(): void; what: string }) {
  return (
    <Tooltip content={open ? "Hide comments" : count > 0 ? `Comments (${count})` : "Add comment"} relationship="label">
      <button
        type="button"
        className={"gp-link-btn gp-cmt-toggle" + (open ? " is-open" : "") + (count > 0 ? " has-count" : "")}
        aria-expanded={open}
        aria-label={`${open ? "Hide" : "Show"} comments for ${what}${count > 0 ? ` (${count})` : ""}`}
        onClick={onClick}
      >
        <Chat16Regular aria-hidden="true" />
        {count > 0 && <span>{count}</span>}
      </button>
    </Tooltip>
  );
}

/** Comment list + composer for a work item (Gate, Deliverable, Milestone, RAID, or Spending request). */
export function CommentThread({ ctx, targetType, targetId, projectId, compact = false, heading }: {
  ctx: Ctx;
  targetType: number;
  targetId: string;
  projectId: string;
  compact?: boolean;
  heading?: string;
}) {
  const list = commentsFor(ctx.data.comments, targetType, targetId);
  const canPost = ctx.can("member", projectId);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; body: string }>();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string>();

  // Reset local composer/edit/confirm state when switching to a different work item.
  useEffect(() => {
    setDraft("");
    setEditing(undefined);
    setConfirmDeleteId(undefined);
  }, [targetType, targetId]);

  const post = () => {
    const out = addComment(targetType, targetId, projectId, draft, ctx.me, () => tempId("cmt"));
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(out.summary[0], out, "member", {
      onDone: (ok) => { if (ok) setDraft(""); }
    });
  };

  const saveEdit = (c: Comment) => {
    if (!editing) return;
    const out = editComment(c, editing.body);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    if (!out.patches.length) { setEditing(undefined); return; }
    ctx.apply(out.summary[0], out, "member", {
      onDone: (ok) => { if (ok) setEditing(undefined); }
    });
  };

  const remove = (c: Comment) => {
    const out = deleteComment(c);
    ctx.apply(out.summary[0], out, "admin", {
      onDone: (ok) => { if (ok) setConfirmDeleteId(undefined); }
    });
  };

  return (
    <div className={"gp-cmt-thread" + (compact ? " is-compact" : "")}>
      {heading && (
        <h3 className="gp-cmt-head">
          {heading}
          {list.length > 0 && <span className="gp-count">{list.length}</span>}
        </h3>
      )}
      {list.length > 0 ? (
        <ul className="gp-cmt-list">
          {list.map((c) => {
            const canEdit = canEditComment(ctx.role, c, ctx.me);
            const canDelete = canDeleteComment(ctx.role);
            const isEditing = editing?.id === c.id;
            const day = c.createdOn ? fmtDay(c.createdOn.slice(0, 10), true) : "";
            return (
              <li key={c.id} className="gp-cmt-item">
                <div className="gp-cmt-meta">
                  <span className="gp-cmt-author">{c.author || "Team member"}</span>
                  {day && <span className="gp-muted">{day}</span>}
                  {c.editedOn && <span className="gp-muted">(edited)</span>}
                  {(canEdit || canDelete) && !isEditing && (
                    <span className="gp-cmt-actions">
                      {confirmDeleteId === c.id ? (
                        <>
                          <button type="button" className="gp-link-btn gp-cmt-delconfirm" aria-label="Confirm delete comment" onClick={() => remove(c)}>Delete</button>
                          <button type="button" className="gp-link-btn" aria-label="Cancel delete" onClick={() => setConfirmDeleteId(undefined)}>Cancel</button>
                        </>
                      ) : (
                        <>
                          {canEdit && (
                            <Tooltip content="Edit comment" relationship="label">
                              <Button size="small" appearance="subtle" icon={<Edit16Regular />}
                                aria-label="Edit comment" onClick={() => setEditing({ id: c.id, body: c.body })} />
                            </Tooltip>
                          )}
                          {canDelete && (
                            <Tooltip content="Delete comment" relationship="label">
                              <Button size="small" appearance="subtle" icon={<Delete16Regular />}
                                aria-label="Delete comment" onClick={() => setConfirmDeleteId(c.id)} />
                            </Tooltip>
                          )}
                        </>
                      )}
                    </span>
                  )}
                </div>
                {isEditing ? (
                  <div className="gp-cmt-editbox">
                    <Textarea
                      size="small"
                      rows={2}
                      value={editing.body}
                      aria-label="Edit comment"
                      onChange={(_, d) => setEditing({ id: c.id, body: d.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && editing.body.trim()) { e.preventDefault(); saveEdit(c); }
                        if (e.key === "Escape") { e.stopPropagation(); setEditing(undefined); }
                      }}
                    />
                    <div className="gp-cmt-editbtns">
                      <Button size="small" appearance="primary" disabled={!editing.body.trim()} onClick={() => saveEdit(c)}>Save</Button>
                      <Button size="small" appearance="subtle" onClick={() => setEditing(undefined)}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <p className="gp-cmt-body">{c.body}</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        !compact && <p className="gp-muted gp-small">No comments yet.</p>
      )}
      {canPost && (
        <div className="gp-cmt-compose">
          <Textarea
            size="small"
            rows={compact ? 1 : 2}
            placeholder="Add a comment…"
            aria-label="Add a comment"
            value={draft}
            onChange={(_, d) => setDraft(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && draft.trim()) {
                e.preventDefault();
                post();
              }
            }}
          />
          <Tooltip content="Post comment (Ctrl+Enter)" relationship="label">
            <Button size="small" appearance="primary" icon={<Send16Regular />} disabled={!draft.trim()} onClick={post}>
              Post
            </Button>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
