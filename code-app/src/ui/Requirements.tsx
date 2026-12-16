/** Compact Workplan list for GatePanel + shared RefLink / linkName / safeHref / myName helpers.
 *  Clicking any item opens WorkplanItemDetails in the shared DetailsSheet — one unified flow. */
import { Checkbox } from "@fluentui/react-components";
import {
  Attach16Regular, CheckmarkCircle16Filled, Circle16Regular, DismissCircle16Filled,
  Document16Regular, Open12Regular, SubtractCircle16Filled, TaskListLtrRegular
} from "@fluentui/react-icons";
import { useEffect, useRef, useState } from "react";
import { CRITERION_LABEL, CriterionStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  isSettled, markRequirement, parseLabel, parseSuccessCriteriaItems,
  requirementActions, statusOf, type Actor
} from "../domain/requirements.ts";
import { gateName } from "../domain/stageGate.ts";
import type { Gate, GateRequirement } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { InlineText } from "./InlineEdit.tsx";
import type { Run } from "./PlanTab.tsx";
import type { InspectorOpen } from "./route.ts";

/** Who is signed in, by display name: workplan items are assigned by name. */
export const myName = (ctx: Ctx): string | undefined => ctx.me.name?.trim() || ctx.user?.trim() || undefined;

const reqClass = (status: number) =>
  status === CriterionStatus.Met ? "met" : status === CriterionStatus.NotMet ? "bad"
    : status === CriterionStatus.Waived ? "waived" : "open";

export function Requirements({
  ctx, gate, criteria, admin, run, onSelect, highlightId
}: {
  ctx: Ctx;
  gate: Gate;
  criteria: GateRequirement[];
  admin: boolean;
  run: Run;
  onSelect(next: InspectorOpen): void;
  highlightId?: string;
}) {
  const member = ctx.can("member", gate.projectId);
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };

  return (
    <div className="gp-reqs">
      {!criteria.length ? (
        <p className="gp-reqs-empty">No checklist items yet.</p>
      ) : (
        <ul className="gp-req-list">
          {criteria.map((r) => (
            <GateWorkplanRow
              key={r.id}
              ctx={ctx}
              gate={gate}
              r={r}
              admin={admin}
              member={member}
              who={who}
              run={run}
              highlighted={!!highlightId && r.id === highlightId}
              onOpen={() => onSelect({ type: "workplan", id: r.id })}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function GateWorkplanRow({ ctx, gate, r, admin, member, who, run, highlighted, onOpen }: {
  ctx: Ctx; gate: Gate; r: GateRequirement; admin: boolean; member: boolean; who: Actor; run: Run;
  highlighted: boolean; onOpen(): void;
}) {
  const rowRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [highlighted]);

  const status = statusOf(r);
  const settled = isSettled(r);
  const act = requirementActions(gate, r, { admin, member });
  const label = parseLabel(r.category);
  const sc = parseSuccessCriteriaItems(r.description);
  const scDone = sc.filter((c) => c.done).length;
  const late = !settled && !!r.due && r.due < ctx.today;

  return (
    <li ref={rowRef} className={"gp-req is-" + reqClass(status) + (highlighted ? " is-spot" : "")}>
      <div className="gp-req-row">
        <div className="gp-req-lead">
          {act.mark ? (
            <Checkbox
              className="gp-req-check"
              checked={status === CriterionStatus.Met}
              aria-label={status === CriterionStatus.Met ? `Mark ${r.name} incomplete` : `Mark ${r.name} complete`}
              onChange={(_, d) => run(d.checked ? `${r.name} complete` : `${r.name} reopened`, markRequirement(gate, r, !!d.checked, who))}
            />
          ) : (
            <span
              className={"gp-req-glyph is-" + reqClass(status)}
              role="img"
              aria-label={`${CRITERION_LABEL[status]} — ${gateName(gate)} decided (read only)`}
              title={`${CRITERION_LABEL[status]} — ${gateName(gate)} decided (read only)`}
            >
              {status === CriterionStatus.Met ? <CheckmarkCircle16Filled />
                : status === CriterionStatus.NotMet ? <DismissCircle16Filled />
                  : status === CriterionStatus.Waived ? <SubtractCircle16Filled />
                    : <Circle16Regular />}
            </span>
          )}
        </div>
        <div className="gp-req-body">
          <div className="gp-wp-title-line">
            {r.code && <span className="gp-comp-pill">{r.code}</span>}
            <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={onOpen}>
              <span className="gp-req-name">
                {status === CriterionStatus.NotMet && <span className="gp-ov-req-flag">Incomplete · </span>}
                {status === CriterionStatus.Waived && <span className="gp-muted">Waived · </span>}
                {r.name}
              </span>
            </button>
            {label.text && <span className={"gp-req-cat" + (label.tone ? ` is-tone-${label.tone}` : "")}>{label.text}</span>}
          </div>
          {(r.assignee || r.due || sc.length > 0) && (
            <div className="gp-td-sub gp-wp-indicators">
              {sc.length > 0 && (
                <span className="gp-wp-ind"><TaskListLtrRegular fontSize={14} aria-hidden="true" /> {scDone}/{sc.length}</span>
              )}
              {r.assignee && <span className="gp-wp-ind">{r.assignee}</span>}
              {r.due && (
                <span className={"gp-wp-ind" + (late ? " gp-cell-bad" : "")}>
                  {fmtDay(r.due, true)}{late ? " · late" : ""}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

/** A reference link on a workplan item: shows the file's short name when set; quiet "Add link" when empty. */
export function RefLink({ url, what, canEdit, onSave }: {
  url?: string; what: string; canEdit: boolean; label?: boolean; onSave(url: string): void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return (
      <InlineText initial={url ?? ""} label={`Reference link for ${what}`} optional
        placeholder="https://…" saveLabel="Save link"
        onSave={(v) => { onSave(v); setEditing(false); }} onCancel={() => setEditing(false)} />
    );
  }
  if (!url) {
    return canEdit ? (
      <button type="button" className="gp-req-chip gp-ref-add is-quiet" onClick={() => setEditing(true)} aria-label={`Add SPO link to ${what}`}>
        <Attach16Regular aria-hidden="true" />
        <span>Add SPO link</span>
      </button>
    ) : null;
  }
  const safe = safeHref(url);
  const text = linkName(url);
  return (
    <span className="gp-ref">
      <span className="gp-ref-link">
        {safe ? (
          <a href={safe} target="_blank" rel="noopener noreferrer" title={url}>
            <Document16Regular aria-hidden="true" /><span>{text}</span><Open12Regular aria-hidden="true" />
          </a>
        ) : (
          <span className="gp-muted" title={url}><Document16Regular aria-hidden="true" /> {text}</span>
        )}
      </span>
      {canEdit && (
        <button type="button" className="gp-link-btn gp-ref-edit" onClick={() => setEditing(true)} aria-label={`Edit link on ${what}`}>
          Edit
        </button>
      )}
    </span>
  );
}

/** Only http(s) links become clickable anchors. */
export function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch { return undefined; }
}

/** A link's readable short name: the file name at the end of the path, or the host when it's a root URL. */
export function linkName(url: string): string {
  try {
    const u = new URL(url.trim());
    const seg = u.pathname.split("/").filter(Boolean).pop();
    if (seg) return decodeURIComponent(seg);
    return u.hostname;
  } catch { return url; }
}
