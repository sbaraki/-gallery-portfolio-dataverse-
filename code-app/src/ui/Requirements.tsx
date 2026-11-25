/** A gate's requirements, each a deliverable with acceptance criteria. The team submits a requirement (with a link to
 *  the document); admins check its criteria, then accept, return or waive it, and shape the list. Used in the gate
 *  panel (the most-read surface in the app) and on the project's Plan tab. Rules: domain/requirements.ts (workflow,
 *  criteria) and domain/setup.ts (adding, wording, ordering, removing requirements).
 *
 *  Layout: one row per requirement — open/close, status, name with one line of who/when/why, and on the right its
 *  criteria progress and owner. Opened, it shows the deliverable (document, submission, review note), the checklist
 *  it must satisfy, and only the actions that apply now. */
import { Button, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Textarea, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDown16Regular, ArrowUp16Regular, Checkmark12Filled, Checkmark16Regular, CheckmarkCircle16Filled, ChevronDown16Regular,
  ChevronRight16Regular, Circle16Regular, Delete16Regular, Dismiss12Filled, Dismiss16Regular, DismissCircle16Filled, Document20Regular,
  DocumentArrowUp16Regular, Edit16Regular, MoreHorizontal16Regular, Note16Regular, Subtract12Filled, SubtractCircle16Filled
} from "@fluentui/react-icons";
import { useState, type ReactNode } from "react";
import { CHECK_LABEL, CheckStatus, CRITERION_LABEL, CriterionStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  addCheck, checkCriterion, checksOf, describeRequirement, isSettled, moveCheck, removeCheck, renameCheck, reopenRequirement, requirementActions,
  requirementLine, requirementProgress, reviewRequirement, submitRequirement, waiveRequirement
} from "../domain/requirements.ts";
import { addCriterion, assignableNames, assignCriterion, moveCriterion, removeCriterion, renameCriterion } from "../domain/setup.ts";
import { gateName } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { AcceptanceCriterion, Gate, GateRequirement } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { CriteriaBar } from "./GateMark.tsx";
import { AssignMenu, type Run } from "./PlanTab.tsx";

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
/** Who is signed in, by display name: requirements are assigned by name. */
export const myName = (ctx: Ctx): string | undefined => ctx.user ?? ctx.me.name ?? undefined;
/** Assigned to me and still mine to deliver (open or returned; not waiting on a reviewer, not settled). */
export const isMineToDeliver = (r: GateRequirement, me: string | undefined) =>
  !isSettled(r) && r.status !== CriterionStatus.Submitted && same(r.assignee, me);

export function Requirements({ ctx, gate, criteria, admin, decided, run }: {
  ctx: Ctx; gate: Gate; criteria: GateRequirement[]; admin: boolean; decided: boolean; run: Run;
}) {
  const me = myName(ctx);
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; name: string }>();
  /** The requirement whose description is being written (opened from its menu). */
  const [describing, setDescribing] = useState<string>();
  // Open by default: what someone has to act on — submitted (reviewers), returned, and what is assigned to me.
  const [open, setOpen] = useState<Set<string>>(() => new Set(criteria.filter((c) => !decided && (
    c.status === CriterionStatus.Submitted || c.status === CriterionStatus.NotMet || isMineToDeliver(c, me))).map((c) => c.id)));
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const add = () => {
    const out = addCriterion(gate, criteria, draft, tempId);
    run(`Requirement added to ${gateName(gate)}`, out);
    if (out.ok) {
      setDraft("");
      // A new requirement opens, ready for its criteria (under its temporary id, and its real one once saved).
      const id = out.creates[0]?.record.id;
      if (id) setOpen((s) => new Set(s).add(id).add(ctx.resolveId(id)));
    }
  };
  const saveName = () => {
    if (!editing) return;
    const c = criteria.find((x) => x.id === editing.id);
    if (c) run("Requirement renamed", renameCriterion(gate, c, criteria, editing.name));
    setEditing(undefined);
  };
  return (
    <div className="gp-reqs">
      {!criteria.length && <p className="gp-reqs-empty">No requirements yet.{editable ? " Add what has to be delivered to pass this gate." : ""}</p>}
      <ul className="gp-req-list">
        {criteria.map((c, i) => {
          const checks = checksOf(c, ctx.data.acceptanceCriteria);
          const p = requirementProgress(checks);
          const isOpen = open.has(c.id) || open.has(ctx.resolveId(c.id));
          const line = requirementLine(c);
          const mine = !decided && isMineToDeliver(c, me);
          return (
            <li key={c.id} className={"gp-req is-" + reqClass(c.status) + (isOpen ? " is-expanded" : "") + (mine ? " is-mine" : "")}>
              <div className="gp-req-row">
                <Button size="small" appearance="transparent" className="gp-req-twisty" icon={isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                  aria-expanded={isOpen} aria-controls={`req-${c.id}`} aria-label={`${isOpen ? "Hide" : "Show"} ${c.name}`} onClick={() => toggle(c.id)} />
                <span className={"gp-pill " + reqPill(c.status)}>{CRITERION_LABEL[c.status ?? CriterionStatus.Pending]}</span>
                {editing?.id === c.id ? (
                  <Input size="small" className="gp-req-main" value={editing.name} autoFocus aria-label="Requirement"
                    onChange={(_, d) => setEditing({ id: c.id, name: d.value })} onBlur={saveName}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveName(); } if (e.key === "Escape") setEditing(undefined); }} />
                ) : (
                  <span className="gp-req-main">
                    <button type="button" className="gp-req-name" onClick={() => toggle(c.id)}>
                      {c.name}{mine && <span className="gp-you">You</span>}
                    </button>
                    {line && <span className={"gp-req-line" + (c.status === CriterionStatus.NotMet ? " is-bad" : "")}>{line}</span>}
                  </span>
                )}
                <span className="gp-req-side">
                  {p.total > 0 && (
                    <Tooltip content={`${p.done} of ${p.total} checklist items met${p.notMet ? `, ${p.notMet} not met` : ""}`} relationship="label">
                      <span className="gp-req-meter" tabIndex={0}>
                        <CriteriaBar className="gp-req-bar" met={p.met} waived={p.notApplicable} notMet={p.notMet} pending={p.open} />
                        <span>{p.done}/{p.total}</span>
                      </span>
                    </Tooltip>
                  )}
                  <AssignMenu value={c.assignee} team={team} canAssign={editable} what={c.name}
                    onAssign={(who) => run(who ? `${c.name} assigned to ${who}` : `${c.name} unassigned`, assignCriterion(gate, c, team, who))} />
                  {editable && (
                    <MoreMenu what={c.name}>
                      <MenuItem icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, name: c.name })}>Rename</MenuItem>
                      {!isSettled(c) && <MenuItem icon={<Note16Regular />} onClick={() => { setOpen((s) => new Set(s).add(c.id)); setDescribing(c.id); }}>
                        {c.description ? "Edit description" : "Describe the deliverable"}</MenuItem>}
                      <MenuDivider />
                      <MenuItem icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, -1))}>Move up</MenuItem>
                      <MenuItem icon={<ArrowDown16Regular />} disabled={i === criteria.length - 1} onClick={() => run("Requirements reordered", moveCriterion(gate, criteria, c.id, 1))}>Move down</MenuItem>
                      <MenuDivider />
                      <MenuItem icon={<Delete16Regular />} onClick={() => run(`Requirement removed from ${gateName(gate)}`, removeCriterion(gate, c, ctx.data.acceptanceCriteria))}>Remove</MenuItem>
                    </MoreMenu>
                  )}
                </span>
              </div>
              {isOpen && <RequirementBody ctx={ctx} gate={gate} r={c} checks={checks} admin={admin} run={run}
                describing={describing === c.id} onDescribed={() => setDescribing(undefined)} />}
            </li>
          );
        })}
      </ul>
      {editable && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="e.g. Final design documentation delivered" aria-label={`New requirement for ${gateName(gate)}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Done</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Requirement</Button>
      ))}
    </div>
  );
}

type Mode = { kind: "submit" | "return" | "waive" | "describe"; text: string };

/** One requirement opened up: the deliverable, the checklist it must satisfy, and what can be done next. */
function RequirementBody({ ctx, gate, r, checks, admin, run, describing, onDescribed }: {
  ctx: Ctx; gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; admin: boolean; run: Run; describing: boolean; onDescribed(): void;
}) {
  const [mode, setModeState] = useState<Mode | undefined>(() => describing ? { kind: "describe", text: r.description ?? "" } : undefined);
  const setMode = (m: Mode | undefined) => { setModeState(m); if (!m) onDescribed(); };
  // Opened from the row's menu while already open: start writing.
  if (describing && mode?.kind !== "describe") setModeState({ kind: "describe", text: r.description ?? "" });
  const act = requirementActions(gate, r, { admin, member: ctx.can("member", gate.projectId) });
  const by = myName(ctx) ?? "";
  const p = requirementProgress(checks);
  const status = r.status ?? CriterionStatus.Pending;
  const finish = (label: string, out: ReturnType<typeof submitRequirement>, need: "admin" | "member" = "admin") => {
    run(label, out, need);
    if (out.ok) setMode(undefined);
  };
  const submitLabel = status === CriterionStatus.Submitted ? "Update submission" : status === CriterionStatus.NotMet ? "Resubmit" : "Submit for review";
  // The one action this requirement is waiting on gets the primary button; everything else is secondary.
  const reviewing = act.accept && status === CriterionStatus.Submitted;
  const showDoc = !!r.documentUrl || !isSettled(r);
  const meta = [
    r.submittedOn && `Submitted ${fmtDay(r.submittedOn, true)}${r.submittedBy ? ` by ${r.submittedBy}` : ""}`,
    r.reviewedOn && `${status === CriterionStatus.Waived ? "Waived" : status === CriterionStatus.NotMet ? "Returned" : "Reviewed"} ${fmtDay(r.reviewedOn, true)}${r.reviewedBy ? ` by ${r.reviewedBy}` : ""}`
  ].filter(Boolean).join(" · ");

  return (
    <div className="gp-req-body" id={`req-${r.id}`}>
      {mode?.kind === "describe" ? (
        <form className="gp-req-form" onSubmit={(e) => { e.preventDefault(); finish("Description saved", describeRequirement(gate, r, mode.text)); }}
          onKeyDown={(e) => { if (e.key === "Escape") setMode(undefined); }}>
          <Textarea size="small" value={mode.text} autoFocus rows={2} resize="vertical" aria-label="What the deliverable is"
            placeholder="What the deliverable is, in a sentence or two" onChange={(_, d) => setMode({ kind: "describe", text: d.value })} />
          <span className="gp-req-form-btns">
            <Button size="small" type="submit" appearance="primary">Save</Button>
            <Button size="small" appearance="subtle" onClick={() => setMode(undefined)}>Cancel</Button>
          </span>
        </form>
      ) : r.description && <p className="gp-req-desc">{r.description}</p>}

      {showDoc && (
        r.documentUrl ? (
          <a className="gp-doc" href={r.documentUrl} target="_blank" rel="noreferrer">
            <Document20Regular aria-hidden="true" />
            <span className="gp-doc-text"><b>{docName(r.documentUrl)}</b><span>{docWhere(r.documentUrl)}</span></span>
          </a>
        ) : <div className="gp-doc is-empty"><Document20Regular aria-hidden="true" /><span>No document submitted yet</span></div>
      )}
      {meta && <p className="gp-req-meta">{meta}</p>}
      {r.evidence && (
        <blockquote className={"gp-note is-" + reqClass(status)}>
          <span className="gp-note-label">{status === CriterionStatus.Waived ? "Why it was waived" : status === CriterionStatus.NotMet ? "What's missing" : "Review note"}</span>
          {r.evidence}
        </blockquote>
      )}

      <Checklist gate={gate} r={r} checks={checks} canCheck={act.check} canShape={act.shape} run={run} />

      {mode && mode.kind !== "describe" ? (
        <form className="gp-req-form" onSubmit={(e) => {
          e.preventDefault();
          if (mode.kind === "submit") finish(`${r.name} submitted`, submitRequirement(gate, r, { documentUrl: mode.text }, by, ctx.today), "member");
          else if (mode.kind === "return") finish(`${r.name} returned`, reviewRequirement(gate, r, checks, { outcome: "return", note: mode.text }, by, ctx.today));
          else finish(`${r.name} waived`, waiveRequirement(gate, r, mode.text, by, ctx.today));
        }} onKeyDown={(e) => { if (e.key === "Escape") setMode(undefined); }}>
          <span className="gp-req-form-label">{mode.kind === "submit" ? "Link to the document" : mode.kind === "return" ? "What's missing?" : "Why waive it?"}</span>
          <Input size="small" value={mode.text} autoFocus onChange={(_, d) => setMode({ ...mode, text: d.value })}
            placeholder={mode.kind === "submit" ? "https://… (optional)" : mode.kind === "return" ? (p.notMet ? "Optional: the items marked Not met say it" : "Say what to fix") : "The reason goes on the record"}
            aria-label={mode.kind === "submit" ? "Document link" : mode.kind === "return" ? "Reason for returning" : "Reason for waiving"} />
          <span className="gp-req-form-btns">
            <Button size="small" type="submit" appearance="primary">{mode.kind === "submit" ? submitLabel : mode.kind === "return" ? "Return" : "Waive"}</Button>
            <Button size="small" appearance="subtle" onClick={() => setMode(undefined)}>Cancel</Button>
          </span>
        </form>
      ) : (act.submit || act.accept || act.return || act.waive || act.reopen) && (
        <div className="gp-req-actions">
          {act.accept && (
            <Tooltip content={p.complete ? (p.total ? "Everything on the checklist is met" : "Accept on your judgement: it has no checklist") : `Go through the checklist first: ${p.done} of ${p.total} done`} relationship="description">
              <Button size="small" appearance={reviewing ? "primary" : "secondary"} icon={<Checkmark16Regular />} disabledFocusable={!p.complete}
                onClick={() => run(`${r.name} accepted`, reviewRequirement(gate, r, checks, { outcome: "accept" }, by, ctx.today))}>Accept</Button>
            </Tooltip>
          )}
          {act.return && <Button size="small" icon={<Dismiss16Regular />} onClick={() => setMode({ kind: "return", text: "" })}>Return</Button>}
          {act.submit && !(admin && status === CriterionStatus.Submitted) && (
            <Button size="small" appearance={reviewing || admin ? "secondary" : "primary"} icon={<DocumentArrowUp16Regular />}
              onClick={() => setMode({ kind: "submit", text: r.documentUrl ?? "" })}>{submitLabel}</Button>
          )}
          <span className="gp-spacer" />
          {act.waive && <Button size="small" appearance="subtle" onClick={() => setMode({ kind: "waive", text: "" })}>Waive</Button>}
          {act.reopen && <Button size="small" appearance="subtle" onClick={() => run(`${r.name} reopened`, reopenRequirement(gate, r))}>Reopen</Button>}
        </div>
      )}
    </div>
  );
}

/** What the deliverable must include. Reviewers set each check with one click (click it again to clear it). */
function Checklist({ gate, r, checks, canCheck, canShape, run }: {
  gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; canCheck: boolean; canShape: boolean; run: Run;
}) {
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<{ id: string; field: "name" | "note"; text: string }>();
  const p = requirementProgress(checks);
  if (!checks.length && !canShape) return null;
  const add = () => {
    const out = addCheck(gate, r, checks, draft, tempId);
    run(`Added to the checklist for ${r.name}`, out);
    if (out.ok) setDraft("");
  };
  const saveEdit = () => {
    const c = checks.find((x) => x.id === editing?.id);
    if (c && editing) run(editing.field === "name" ? "Checklist item reworded" : "Note saved", editing.field === "name"
      ? renameCheck(gate, r, c, checks, editing.text) : checkCriterion(gate, r, c, c.status ?? CheckStatus.Open, editing.text));
    setEditing(undefined);
  };
  const set = (c: AcceptanceCriterion, s: number) => {
    const next = c.status === s ? CheckStatus.Open : s;
    run(`${c.name}: ${CHECK_LABEL[next]}`, checkCriterion(gate, r, c, next));
    // Marking a criterion Not met asks for a note: it tells the team what to fix.
    if (next === CheckStatus.NotMet && !c.note) setEditing({ id: c.id, field: "note", text: "" });
  };
  return (
    <section className="gp-checks" aria-label={`Checklist for ${r.name}`}>
      {checks.length > 0 && <h4>Must include<span className="gp-count">{p.done} of {p.total}</span></h4>}
      <ul>
        {checks.map((c, i) => (
          <li key={c.id} className={"is-" + checkClass(c.status)}>
            {canCheck ? <CheckToggle c={c} onSet={(s) => set(c, s)} /> : <CheckIcon status={c.status} />}
            {editing?.id === c.id && editing.field === "name" ? (
              <Input size="small" className="gp-check-main" value={editing.text} autoFocus aria-label="Checklist item"
                onChange={(_, d) => setEditing({ ...editing, text: d.value })} onBlur={saveEdit}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(); } if (e.key === "Escape") setEditing(undefined); }} />
            ) : (
              <span className="gp-check-main">
                <span className="gp-check-name">{c.name}</span>
                {editing?.id === c.id ? (
                  <Input size="small" value={editing.text} autoFocus aria-label={`Note on ${c.name}`} placeholder="What's missing or wrong"
                    onChange={(_, d) => setEditing({ ...editing, text: d.value })} onBlur={saveEdit}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(); } if (e.key === "Escape") setEditing(undefined); }} />
                ) : c.note && <span className="gp-check-note">{c.note}</span>}
              </span>
            )}
            {canShape && (
              <MoreMenu what={c.name}>
                {canCheck && <MenuItem icon={<Note16Regular />} onClick={() => setEditing({ id: c.id, field: "note", text: c.note ?? "" })}>{c.note ? "Edit note" : "Add note"}</MenuItem>}
                <MenuItem icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, field: "name", text: c.name })}>Reword</MenuItem>
                <MenuDivider />
                <MenuItem icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, -1))}>Move up</MenuItem>
                <MenuItem icon={<ArrowDown16Regular />} disabled={i === checks.length - 1} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, 1))}>Move down</MenuItem>
                <MenuDivider />
                <MenuItem icon={<Delete16Regular />} onClick={() => run(`Removed from the checklist for ${r.name}`, removeCheck(gate, r, c))}>Remove</MenuItem>
              </MoreMenu>
            )}
          </li>
        ))}
      </ul>
      {canShape && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="e.g. Floor plan and elevations at 1:50" aria-label={`New checklist item for ${r.name}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Done</Button>
        </form>
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>{checks.length ? "Item" : "Add what it must include"}</Button>
      ))}
    </section>
  );
}

/** A row's less frequent tools, behind one quiet button: they take no room until wanted. */
function MoreMenu({ what, children }: { what: string; children: ReactNode }) {
  return (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content="More" relationship="label">
          <Button size="small" appearance="subtle" className="gp-more" icon={<MoreHorizontal16Regular />} aria-label={`More for ${what}`} />
        </Tooltip>
      </MenuTrigger>
      <MenuPopover><MenuList>{children}</MenuList></MenuPopover>
    </Menu>
  );
}

const TOGGLES = [
  { s: CheckStatus.Met, label: "Met", icon: <Checkmark12Filled /> },
  { s: CheckStatus.NotMet, label: "Not met", icon: <Dismiss12Filled /> },
  { s: CheckStatus.NotApplicable, label: "Not applicable", icon: <Subtract12Filled /> }
];

/** Met / Not met / N/A in one click each, as a radio group; the chosen one is filled. Clicking it again clears it. */
function CheckToggle({ c, onSet }: { c: AcceptanceCriterion; onSet(s: number): void }) {
  return (
    <span className="gp-check-toggle" role="radiogroup" aria-label={`Check: ${c.name}`}>
      {TOGGLES.map((t) => {
        const on = c.status === t.s;
        return (
          <Tooltip key={t.s} content={on ? `${t.label} (click to clear)` : t.label} relationship="label">
            <button type="button" role="radio" aria-checked={on} className={"gp-ct is-" + checkClass(t.s) + (on ? " is-on" : "")} onClick={() => onSet(t.s)}>
              {t.icon}
            </button>
          </Tooltip>
        );
      })}
    </span>
  );
}

function CheckIcon({ status }: { status?: number }) {
  const label = CHECK_LABEL[status ?? CheckStatus.Open];
  const icon = status === CheckStatus.Met ? <CheckmarkCircle16Filled /> : status === CheckStatus.NotMet ? <DismissCircle16Filled />
    : status === CheckStatus.NotApplicable ? <SubtractCircle16Filled /> : <Circle16Regular />;
  return <span className={"gp-check-icon is-" + checkClass(status)} role="img" aria-label={label} title={label}>{icon}</span>;
}

/** "Final-design-package.pdf" from a SharePoint link; the host when there is no file name. */
function docName(url: string): string {
  try {
    const u = new URL(url);
    return decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() ?? "") || u.host;
  } catch { return url; }
}
/** Where it lives: "SharePoint · exhibitions › SGA › Design". */
function docWhere(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const host = /sharepoint\.com$/i.test(u.hostname) ? "SharePoint" : u.hostname;
    const folders = parts.slice(0, -1).filter((x) => !/^(sites|teams|Shared Documents)$/i.test(x));
    return [host, folders.slice(-3).join(" › ")].filter(Boolean).join(" · ");
  } catch { return ""; }
}

const reqClass = (s?: number) => s === CriterionStatus.Met ? "met" : s === CriterionStatus.NotMet ? "notmet" : s === CriterionStatus.Waived ? "waived"
  : s === CriterionStatus.Submitted ? "submitted" : "open";
export const reqPill = (s?: number) => s === CriterionStatus.Met ? "is-ok" : s === CriterionStatus.NotMet ? "is-bad" : s === CriterionStatus.Waived ? "is-warn"
  : s === CriterionStatus.Submitted ? "is-info" : "is-neutral";
const checkClass = (s?: number) => s === CheckStatus.Met ? "met" : s === CheckStatus.NotMet ? "notmet" : s === CheckStatus.NotApplicable ? "na" : "open";
