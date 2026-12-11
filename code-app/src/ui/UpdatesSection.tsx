/** Shared append-only Updates section for any work item (Gate, Requirement, Log item, Spending request). */
import { Button, Textarea } from "@fluentui/react-components";
import { Delete16Regular } from "@fluentui/react-icons";
import { useState } from "react";
import { tempId } from "../data/store.ts";
import { fmtDay, isISODay, todayISO } from "../domain/dates.ts";
import { addItemUpdate, itemUpdates, removeItemUpdate, type UpdateTarget } from "../domain/project.ts";
import type { ISODay } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";

function fmtUpdateDate(createdOn: string | undefined, today: ISODay): string {
  if (!createdOn) return fmtDay(today, true);
  let day: ISODay | undefined;
  const parsed = isISODay(createdOn) ? undefined : new Date(createdOn);
  if (isISODay(createdOn)) {
    day = createdOn;
  } else if (parsed && !Number.isNaN(parsed.getTime())) {
    day = todayISO(parsed);
  } else {
    const prefix = String(createdOn).slice(0, 10);
    if (isISODay(prefix)) day = prefix;
  }
  if (!day) return fmtDay(today, true);
  return fmtDay(day, day.slice(0, 4) === today.slice(0, 4));
}

export function UpdatesSection({
  ctx,
  target,
  compact = false
}: {
  ctx: Ctx;
  target: UpdateTarget;
  compact?: boolean;
}) {
  const [updateDraft, setUpdateDraft] = useState("");
  const [confirmDeleteUpdateId, setConfirmDeleteUpdateId] = useState<string>();

  const canWork = ctx.can("member", target.projectId);
  const isAdmin = ctx.can("admin");
  const updates = itemUpdates(ctx.data.comments, target.targetType, target.targetId);

  const logUpdate = () => {
    const out = addItemUpdate(
      target,
      updateDraft,
      { name: ctx.user ?? ctx.me.name, id: ctx.me.id },
      () => tempId("upd")
    );
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply("Update logged", out, "member", {
      onDone: (ok) => { if (ok) setUpdateDraft(""); }
    });
  };

  const body = (
    <>
      {!compact && (
        <h3>
          Updates
          {updates.length > 0 && <span className="gp-update-count">{updates.length}</span>}
        </h3>
      )}
      {canWork && (
        <div className="gp-update-compose">
          <Textarea
            size="small"
            resize="vertical"
            rows={2}
            placeholder="Add an update…"
            aria-label={`Add an update on ${target.name}`}
            value={updateDraft}
            onChange={(_, d) => setUpdateDraft(d.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && updateDraft.trim()) {
                e.preventDefault();
                logUpdate();
              }
            }}
          />
          <div className="gp-update-compose-foot">
            <span className="gp-muted">Ctrl+Enter to log</span>
            <Button size="small" appearance="secondary" disabled={!updateDraft.trim()} onClick={logUpdate}>
              Log update
            </Button>
          </div>
        </div>
      )}
      {updates.length > 0 ? (
        <ul className="gp-update-list">
          {updates.map((u) => {
            const confirming = confirmDeleteUpdateId === u.id;
            return (
              <li key={u.id} className="gp-update-row">
                <div className="gp-update-head">
                  <span className="gp-update-meta">
                    {fmtUpdateDate(u.createdOn, ctx.today)}
                    {u.author ? ` · ${u.author}` : ""}
                  </span>
                  {isAdmin && (confirming ? (
                    <span className="gp-update-confirm">
                      <Button
                        size="small"
                        appearance="subtle"
                        onClick={() => {
                          setConfirmDeleteUpdateId(undefined);
                          ctx.apply("Update deleted", removeItemUpdate(u), "admin", { final: true });
                        }}
                      >
                        Delete
                      </Button>
                      <Button size="small" appearance="subtle" onClick={() => setConfirmDeleteUpdateId(undefined)}>
                        Cancel
                      </Button>
                    </span>
                  ) : (
                    <Button
                      size="small"
                      appearance="subtle"
                      className="gp-update-del"
                      icon={<Delete16Regular />}
                      aria-label="Delete update"
                      onClick={() => setConfirmDeleteUpdateId(u.id)}
                    />
                  ))}
                </div>
                <p className="gp-update-body">{u.body}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="gp-muted">No updates yet.</p>
      )}
    </>
  );

  if (compact) {
    return <div className="gp-req-updates">{body}</div>;
  }

  return <section className="gp-sec gp-sec-rule">{body}</section>;
}
