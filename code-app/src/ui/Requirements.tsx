/** A gate's requirements, each a deliverable with acceptance criteria. The team submits a requirement (with a link to
 *  the document); admins check its criteria, then accept, return or waive it, and shape the list. Rules:
 *  domain/requirements.ts (workflow, criteria) and domain/setup.ts (adding, wording, ordering, removing requirements). */
import { Button, Dropdown, Input, Option, Textarea, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDown16Regular, ArrowUp16Regular, Checkmark16Regular, ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, Dismiss16Regular,
  DocumentArrowUp16Regular, Edit16Regular, Note16Regular, Open16Regular
} from "@fluentui/react-icons";
import { useState } from "react";
import { CHECK_LABEL, CheckStatus, CRITERION_LABEL, CriterionStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  addCheck, checkCriterion, checksOf, describeRequirement, isSettled, moveCheck, removeCheck, renameCheck, reopenRequirement, requirementActions, requirementLine,
  requirementProgress, reviewRequirement, submitRequirement, waiveRequirement
} from "../domain/requirements.ts";
import { addCriterion, assignableNames, assignCriterion, moveCriterion, removeCriterion, renameCriterion } from "../domain/setup.ts";
import { gateName } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { AcceptanceCriterion, Gate, GateRequirement } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { AssignMenu, type Run } from "./PlanTab.tsx";

export function Requirements({ ctx, gate, criteria, admin, decided, run }: {
  ctx: Ctx; gate: Gate; criteria: GateRequirement[]; admin: boolean; decided: boolean; run: Run;
}) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  // Submitted and returned requirements open by default: they are the ones someone has to act on.
  const [open, setOpen] = useState<Set<string>>(() => new Set(criteria.filter((c) => c.status === CriterionStatus.Submitted || c.status === CriterionStatus.NotMet).map((c) => c.id)));
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const add = () => {
    const out = addCriterion(gate, criteria, draft, tempId);
    run(`Requirement added to ${gateName(gate)}`, out);
    if (out.ok) { setDraft(""); setAdding(false); }
  };
  const saveName = () => {
    if (!editing) return;
    const c = criteria.find((x) => x.id === editing.id);
    if (c) run("Requirement renamed", renameCriterion(gate, c, criteria, editing.name));
    setEditing(undefined);
  };
  return (
    <div className="gp-plan-crit gp-reqs">
      {!criteria.length && <p className="gp-muted gp-small">No requirements yet.</p>}
      <ul>
        {criteria.map((c, i) => {
          const checks = checksOf(c, ctx.data.acceptanceCriteria);
          const isOpen = open.has(c.id);
          return (
            <li key={c.id} className={"gp-req" + (isOpen ? " is-open" : "")}>
              <div className="gp-req-row">
                <Button size="small" appearance="transparent" className="gp-req-twisty" icon={isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                  aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${c.name}`} onClick={() => toggle(c.id)} />
                <span className={"gp-pill " + reqPill(c.status)}>{CRITERION_LABEL[c.status ?? CriterionStatus.Pending]}</span>
                {editing?.id === c.id ? (
                  <Input size="small" className="gp-crit-name" value={editing.name} autoFocus aria-label="Requirement"
                    onChange={(_, d) => setEditing({ id: c.id, name: d.value })} onBlur={saveName}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); } if (e.key === "Escape") setEditing(undefined); }} />
                ) : (
                  <span className="gp-crit-name">
                    <button type="button" className="gp-req-name" onClick={() => toggle(c.id)}>{c.name}</button>
                    <span className="gp-cell-sub">{requirementLine(c, checks)}</span>
                    <AssignMenu value={c.assignee} team={team} canAssign={editable} what={c.name}
                      onAssign={(who) => run(who ? `${c.name} assigned to ${who}` : `${c.name} unassigned`, assignCriterion(gate, c, team, who))} />
                  </span>
                )}
                {editable && (
                  <span className="gp-crit-tools">
                    <Tooltip content="Rename" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, name: c.name })} /></Tooltip>
                    <Tooltip content="Move up" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, -1))} /></Tooltip>
                    <Tooltip content="Move down" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} disabled={i === criteria.length - 1} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, 1))} /></Tooltip>
                    <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => run(`Requirement removed from ${gateName(gate)}`, removeCriterion(gate, c, ctx.data.acceptanceCriteria))} /></Tooltip>
                  </span>
                )}
              </div>
              {isOpen && <RequirementBody ctx={ctx} gate={gate} r={c} checks={checks} admin={admin} run={run} />}
            </li>
          );
        })}
      </ul>
      {editable && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="Requirement, e.g. Final design documentation delivered" aria-label={`New requirement for ${gateName(gate)}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Requirement</Button>
      ))}
    </div>
  );
}

type Mode = { kind: "submit" | "return" | "waive" | "describe"; text: string };

/** One requirement opened up: what it is, the document, its acceptance criteria, and what can be done next. */
function RequirementBody({ ctx, gate, r, checks, admin, run }: {
  ctx: Ctx; gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; admin: boolean; run: Run;
}) {
  const [mode, setMode] = useState<Mode>();
  const act = requirementActions(gate, r, { admin, member: ctx.can("member", gate.projectId) });
  const by = ctx.user ?? ctx.me.name ?? "";
  const p = requirementProgress(checks);
  const finish = (label: string, out: ReturnType<typeof submitRequirement>, need: "admin" | "member" = "admin") => {
    run(label, out, need);
    if (out.ok) setMode(undefined);
  };
  const submit = () => finish(`${r.name} submitted`, submitRequirement(gate, r, { documentUrl: mode?.text }, by, ctx.today), "member");
  return (
    <div className="gp-req-body">
      {mode?.kind === "describe" ? (
        <form className="gp-req-form" onSubmit={(e) => { e.preventDefault(); finish("Description saved", describeRequirement(gate, r, mode.text)); }}>
          <Textarea size="small" value={mode.text} autoFocus rows={2} resize="vertical" aria-label="What the deliverable is"
            onChange={(_, d) => setMode({ kind: "describe", text: d.value })} />
          <span className="gp-req-form-btns">
            <Button size="small" type="submit" appearance="primary">Save</Button>
            <Button size="small" appearance="subtle" onClick={() => setMode(undefined)}>Cancel</Button>
          </span>
        </form>
      ) : (r.description || act.shape) && (
        <p className="gp-req-desc">
          {r.description}
          {act.shape && <Button size="small" appearance="transparent" icon={<Edit16Regular />} onClick={() => setMode({ kind: "describe", text: r.description ?? "" })}>
            {r.description ? "Edit" : "Describe the deliverable"}</Button>}
        </p>
      )}

      <dl className="gp-req-facts">
        {(r.documentUrl || !isSettled(r)) && <><dt>Document</dt>
          <dd>{r.documentUrl
            ? <a href={r.documentUrl} target="_blank" rel="noreferrer" className="gp-req-doc"><Open16Regular aria-hidden="true" />{docName(r.documentUrl)}</a>
            : <span className="gp-muted">Not submitted yet</span>}</dd></>}
        {r.submittedOn && <><dt>Submitted</dt><dd>{fmtDay(r.submittedOn)}{r.submittedBy ? ` · ${r.submittedBy}` : ""}</dd></>}
        {r.reviewedOn && <><dt>{r.status === CriterionStatus.Waived ? "Waived" : "Reviewed"}</dt><dd>{fmtDay(r.reviewedOn)}{r.reviewedBy ? ` · ${r.reviewedBy}` : ""}</dd></>}
        {r.evidence && <><dt>Note</dt><dd>{r.evidence}</dd></>}
      </dl>

      <Checks gate={gate} r={r} checks={checks} canCheck={act.check} canShape={act.shape} run={run} />

      {mode && mode.kind !== "describe" ? (
        <form className="gp-req-form" onSubmit={(e) => {
          e.preventDefault();
          if (mode.kind === "submit") submit();
          else if (mode.kind === "return") finish(`${r.name} returned`, reviewRequirement(gate, r, checks, { outcome: "return", note: mode.text }, by, ctx.today));
          else finish(`${r.name} waived`, waiveRequirement(gate, r, mode.text, by, ctx.today));
        }} onKeyDown={(e) => { if (e.key === "Escape") setMode(undefined); }}>
          <Input size="small" value={mode.text} autoFocus onChange={(_, d) => setMode({ ...mode, text: d.value })}
            placeholder={mode.kind === "submit" ? "Link to the document (https://…), optional" : mode.kind === "return" ? "What's missing" : "Why it is waived"}
            aria-label={mode.kind === "submit" ? "Document link" : mode.kind === "return" ? "Reason for returning" : "Reason for waiving"} />
          <span className="gp-req-form-btns">
            <Button size="small" type="submit" appearance="primary">{mode.kind === "submit" ? "Submit" : mode.kind === "return" ? "Return" : "Waive"}</Button>
            <Button size="small" appearance="subtle" onClick={() => setMode(undefined)}>Cancel</Button>
          </span>
        </form>
      ) : (
        <div className="gp-req-actions">
          {act.submit && (
            <Button size="small" appearance={admin ? "secondary" : "primary"} icon={<DocumentArrowUp16Regular />} onClick={() => setMode({ kind: "submit", text: r.documentUrl ?? "" })}>
              {r.status === CriterionStatus.Submitted ? "Update submission" : r.status === CriterionStatus.NotMet ? "Resubmit" : "Submit for review"}
            </Button>
          )}
          {act.accept && (
            <Tooltip content={p.complete ? "Every criterion is met" : `Check every criterion first (${p.done}/${p.total})`} relationship="description">
              <Button size="small" appearance="primary" icon={<Checkmark16Regular />} disabledFocusable={!p.complete}
                onClick={() => run(`${r.name} accepted`, reviewRequirement(gate, r, checks, { outcome: "accept" }, by, ctx.today))}>Accept</Button>
            </Tooltip>
          )}
          {act.return && <Button size="small" icon={<Dismiss16Regular />} onClick={() => setMode({ kind: "return", text: "" })}>Return</Button>}
          {act.waive && <Button size="small" appearance="subtle" onClick={() => setMode({ kind: "waive", text: "" })}>Waive</Button>}
          {act.reopen && <Button size="small" appearance="subtle" onClick={() => run(`${r.name} reopened`, reopenRequirement(gate, r))}>Reopen</Button>}
        </div>
      )}
    </div>
  );
}

/** A requirement's acceptance criteria: what the deliverable must include. Reviewers check each one. */
function Checks({ gate, r, checks, canCheck, canShape, run }: {
  gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; canCheck: boolean; canShape: boolean; run: Run;
}) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; field: "name" | "note"; text: string }>();
  const p = requirementProgress(checks);
  if (!checks.length && !canShape) return null;
  const add = () => {
    const out = addCheck(gate, r, checks, draft, tempId);
    run(`Criterion added to ${r.name}`, out);
    if (out.ok) setDraft("");
  };
  const saveEdit = () => {
    const c = checks.find((x) => x.id === editing?.id);
    if (c && editing) run(editing.field === "name" ? "Criterion renamed" : "Note saved", editing.field === "name"
      ? renameCheck(gate, r, c, checks, editing.text) : checkCriterion(gate, r, c, c.status ?? CheckStatus.Open, editing.text));
    setEditing(undefined);
  };
  return (
    <div className="gp-checks">
      <h4>Must include {checks.length > 0 && <span className="gp-count">{p.done}/{p.total}</span>}</h4>
      {!checks.length && <p className="gp-muted gp-small">No acceptance criteria: accepted on the reviewer's judgement.</p>}
      <ul>
        {checks.map((c, i) => (
          <li key={c.id}>
            {canCheck ? (
              <Dropdown size="small" className={"gp-crit-status gp-check-status is-" + checkClass(c.status)} aria-label={`Check: ${c.name}`}
                value={CHECK_LABEL[c.status ?? CheckStatus.Open]} selectedOptions={[String(c.status ?? CheckStatus.Open)]}
                onOptionSelect={(_, d) => d.optionValue && run(`${c.name}: ${CHECK_LABEL[Number(d.optionValue)]}`, checkCriterion(gate, r, c, Number(d.optionValue)))}>
                {Object.entries(CHECK_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
              </Dropdown>
            ) : <span className={"gp-pill " + checkPill(c.status)}>{CHECK_LABEL[c.status ?? CheckStatus.Open]}</span>}
            {editing?.id === c.id ? (
              <Input size="small" className="gp-crit-name" value={editing.text} autoFocus aria-label={editing.field === "name" ? "Criterion" : `Note on ${c.name}`}
                placeholder={editing.field === "note" ? "Reviewer's note" : undefined}
                onChange={(_, d) => setEditing({ ...editing, text: d.value })} onBlur={saveEdit}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(); } if (e.key === "Escape") setEditing(undefined); }} />
            ) : (
              <span className="gp-crit-name">{c.name}{c.note && <span className="gp-cell-sub">{c.note}</span>}</span>
            )}
            {canShape && (
              <span className="gp-crit-tools">
                {canCheck && <Tooltip content="Note" relationship="label"><Button size="small" appearance="subtle" icon={<Note16Regular />} onClick={() => setEditing({ id: c.id, field: "note", text: c.note ?? "" })} /></Tooltip>}
                <Tooltip content="Reword" relationship="label"><Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, field: "name", text: c.name })} /></Tooltip>
                <Tooltip content="Move up" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Criteria reordered", moveCheck(gate, r, checks, c.id, -1))} /></Tooltip>
                <Tooltip content="Move down" relationship="label"><Button size="small" appearance="subtle" icon={<ArrowDown16Regular />} disabled={i === checks.length - 1} onClick={() => run("Criteria reordered", moveCheck(gate, r, checks, c.id, 1))} /></Tooltip>
                <Tooltip content="Remove" relationship="label"><Button size="small" appearance="subtle" icon={<Delete16Regular />} onClick={() => run(`Criterion removed from ${r.name}`, removeCheck(gate, r, c))} /></Tooltip>
              </span>
            )}
          </li>
        ))}
      </ul>
      {canShape && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="e.g. Floor plan and elevations at 1:50" aria-label={`New criterion for ${r.name}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Done</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Criterion</Button>
      ))}
    </div>
  );
}

/** "Final-design-package.pdf" from a SharePoint link; the host when there is no file name. */
function docName(url: string): string {
  try {
    const u = new URL(url);
    const last = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "");
    return last || u.host;
  } catch { return url; }
}

export const reqPill = (s?: number) => s === CriterionStatus.Met ? "is-ok" : s === CriterionStatus.NotMet ? "is-bad" : s === CriterionStatus.Waived ? "is-warn"
  : s === CriterionStatus.Submitted ? "is-info" : "is-neutral";
const checkClass = (s?: number) => s === CheckStatus.Met ? "met" : s === CheckStatus.NotMet ? "notmet" : s === CheckStatus.NotApplicable ? "waived" : "pending";
const checkPill = (s?: number) => s === CheckStatus.Met ? "is-ok" : s === CheckStatus.NotMet ? "is-bad" : "is-neutral";
