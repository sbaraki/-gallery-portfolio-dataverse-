/** A gate's requirements, each with an optional checklist and reference links. Used in the gate panel and on the
 *  project's Plan tab. Rules: domain/requirements.ts (the requirement follows its checklist; links are references, no
 *  approval) and domain/setup.ts (adding, wording, ordering, removing).
 *
 *  Layout: one quiet row per requirement — status, name, owner — and under the name one line: its document link (or
 *  Add link, for the team), who confirmed it and when, and the checklist count. Each checklist item carries its own
 *  link. Everything rarer (waive, reopen, describe, checklist items, rename, remove; order on the Plan tab) sits in
 *  the row's ⋯ menu. */
import { Button, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDown16Regular, ArrowUndo16Regular, ArrowUp16Regular, Checkmark12Filled, Checkmark16Regular, CheckmarkCircle16Filled,
  ChevronDown12Regular, ChevronRight12Regular, Circle16Regular, Delete16Regular, Dismiss12Filled, DismissCircle16Filled, Document16Regular,
  Edit16Regular, Link16Regular, MoreHorizontal16Regular, Note16Regular, Open12Regular, Subtract12Filled, SubtractCircle16Filled, SubtractCircle16Regular
} from "@fluentui/react-icons";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { CHECK_LABEL, CheckStatus, CommentTarget, CRITERION_LABEL, CriterionStatus } from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { CommentThread, CommentToggle } from "./CommentThread.tsx";
import { fmtDay } from "../domain/dates.ts";
import {
  addCheck, checkCriterion, checksOf, describeRequirement, hasReferenceLink, isSettled, markRequirement, moveCheck, removeCheck, renameCheck, reopenRequirement,
  requirementActions, requirementProgress, setCheckLink, setRequirementLink, statusOf, waiveRequirement, type Actor
} from "../domain/requirements.ts";
import { addCriterion, assignableNames, assignCriterion, moveCriterion, removeCriterion, renameCriterion } from "../domain/setup.ts";
import { gateName, type Outcome } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { AcceptanceCriterion, Gate, GateRequirement } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { InlineText } from "./InlineEdit.tsx";
import { AssignMenu, type Run } from "./PlanTab.tsx";
import { ConfirmDialog } from "./setupForms.tsx";

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
/** Who is signed in, by display name: requirements are assigned by name. */
export const myName = (ctx: Ctx): string | undefined => ctx.user ?? ctx.me.name ?? undefined;
/** Assigned to me and not yet settled. */
export const isMineToDeliver = (r: GateRequirement, me: string | undefined) => !isSettled(r) && same(r.assignee, me);

export function Requirements({ ctx, gate, criteria, admin, decided, run, reorder = true }: {
  ctx: Ctx; gate: Gate; criteria: GateRequirement[]; admin: boolean; decided: boolean; run: Run;
  /** Offer Move up / Move down (the Plan tab); the gate panel leaves ordering to it. */
  reorder?: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);
  const add = (name: string) => {
    const out = addCriterion(gate, criteria, name, tempId);
    run(`Requirement added to ${gateName(gate)}`, out);
    if (!out.ok) return false;
  };
  return (
    <div className="gp-reqs">
      {!criteria.length && <p className="gp-reqs-empty">No requirements.</p>}
      {criteria.length > 0 && (
        <ul className="gp-req-list">
          {criteria.map((c, i) => (
            <RequirementRow key={c.id} ctx={ctx} gate={gate} r={c} first={i === 0} last={i === criteria.length - 1} all={criteria}
              admin={admin} editable={editable} reorder={reorder} team={team} run={run} />
          ))}
        </ul>
      )}
      {editable && (adding ? (
        <InlineText label="New requirement" showLabel saveLabel="Add" clearOnSave onSave={add} onCancel={() => setAdding(false)} />
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Requirement</Button>
      ))}
    </div>
  );
}

/** The inline form a row is showing, if any. */
type Mode = { kind: "waive" | "describe" | "rename"; text: string };

function RequirementRow({ ctx, gate, r, first, last, all, admin, editable, reorder, team, run }: {
  ctx: Ctx; gate: Gate; r: GateRequirement; first: boolean; last: boolean; all: GateRequirement[];
  admin: boolean; editable: boolean; reorder: boolean; team: string[]; run: Run;
}) {
  const checks = checksOf(r, ctx.data.acceptanceCriteria);
  const p = requirementProgress(checks);
  const status = statusOf(r);
  const act = requirementActions(gate, r, checks, { admin, member: ctx.can("member", gate.projectId) });
  const [showChecks, setShowChecks] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [addingCheck, setAddingCheck] = useState(false);
  const cmtCount = commentCounts(ctx.data.comments, CommentTarget.Requirement).get(r.id) ?? 0;
  const [mode, setMode] = useState<Mode>();
  // A removal asks first, like its siblings: it cascades to the checklist and can't be undone.
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };
  const done = (label: string, out: Outcome) => {
    run(label, out);
    if (out.ok) setMode(undefined);
  };
  // The one line under the name: why it was waived (or, legacy, returned), or what the work is while it's open.
  const note = status === CriterionStatus.NotMet || status === CriterionStatus.Waived ? r.evidence : status === CriterionStatus.Pending ? r.description : undefined;
  // Who confirmed it, and when (the assignee's own name is implied).
  const when = isSettled(r) && r.reviewedOn ? fmtDay(r.reviewedOn, true) + (r.reviewedBy && !same(r.reviewedBy, r.assignee) ? ` · ${r.reviewedBy}` : "") : undefined;

  const save = (text: string) => {
    if (!mode) return;
    const out = mode.kind === "waive" ? waiveRequirement(gate, r, text, who.by, ctx.today)
      : mode.kind === "describe" ? describeRequirement(gate, r, text) : renameCriterion(gate, r, all, text);
    done(mode.kind === "waive" ? `${r.name} waived` : mode.kind === "describe" ? "Description saved" : "Requirement renamed", out);
    return out.ok ? undefined : false;
  };
  const form = mode && mode.kind !== "rename" && (
    <InlineText initial={mode.text} label={FORM[mode.kind].label} showLabel multiline={mode.kind === "describe"} optional={mode.kind === "describe"}
      saveLabel={FORM[mode.kind].button} onSave={save} onCancel={() => setMode(undefined)} />
  );

  return (
    <li className={"gp-req is-" + reqClass(status)}>
      <div className="gp-req-row">
        <span className={"gp-pill " + (hasReferenceLink(r) ? "is-info" : reqPill(status))}>
          {hasReferenceLink(r) ? "Link added" : CRITERION_LABEL[status]}
        </span>
        <div className="gp-req-main">
          {mode?.kind === "rename" ? (
            <InlineText initial={mode.text} label="Requirement name" onSave={save} onCancel={() => setMode(undefined)} />
          ) : <span className="gp-req-name">{r.name}</span>}
          {note && <span className={"gp-req-note" + (status === CriterionStatus.NotMet ? " is-bad" : "")}>{note}</span>}
          {form || (
            <span className="gp-req-line">
              <RefLink url={r.documentUrl} what={r.name} canEdit={act.link} label
                onSave={(url) => run(url ? `Link saved on ${r.name}` : `Link removed from ${r.name}`, setRequirementLink(gate, r, url), "member")} />
              {act.mark && status !== CriterionStatus.Met && (
                <Button size="small" appearance="transparent" className="gp-req-cta" icon={<Checkmark16Regular />}
                  aria-label={`Mark ${r.name} complete`}
                  onClick={() => run(`${r.name} complete`, markRequirement(gate, r, checks, true, who))}>Mark complete</Button>
              )}
              {when && <span className="gp-muted">{when}</span>}
              {checks.length > 0 && (
                <button type="button" className="gp-link-btn gp-req-checkcount" aria-expanded={showChecks} onClick={() => setShowChecks((v) => !v)}>
                  {showChecks ? <ChevronDown12Regular aria-hidden="true" /> : <ChevronRight12Regular aria-hidden="true" />}
                  Checklist {p.done} of {p.total}
                </button>
              )}
              <CommentToggle count={cmtCount} open={showComments} onClick={() => setShowComments((v) => !v)} what={r.name} />
            </span>
          )}
        </div>
        <span className="gp-req-side">
          <AssignMenu value={r.assignee} team={team} canAssign={editable} what={r.name}
            onAssign={(who) => run(who ? `${r.name} assigned to ${who}` : `${r.name} unassigned`, assignCriterion(gate, r, team, who))} />
          {!editable && act.waive && (
            /* An open condition of a gate passed with conditions: it can still be waived (or completed, above). */
            <MoreMenu what={r.name}>
              <MenuItem icon={<SubtractCircle16Regular />} onClick={() => setMode({ kind: "waive", text: "" })}>Waive</MenuItem>
            </MoreMenu>
          )}
          {editable && (
            <MoreMenu what={r.name}>
              {act.mark && status === CriterionStatus.Met && <MenuItem icon={<ArrowUndo16Regular />} onClick={() => run(`${r.name} reopened`, markRequirement(gate, r, checks, false, who))}>Mark incomplete</MenuItem>}
              {act.waive && <MenuItem icon={<SubtractCircle16Regular />} onClick={() => setMode({ kind: "waive", text: "" })}>Waive</MenuItem>}
              {act.reopen && <MenuItem icon={<ArrowUndo16Regular />} onClick={() => run(`${r.name} reopened`, reopenRequirement(gate, r, checks, who))}>Reopen</MenuItem>}
              {(act.waive || act.reopen || (act.mark && status === CriterionStatus.Met)) && <MenuDivider />}
              <MenuItem icon={<Edit16Regular />} onClick={() => setMode({ kind: "rename", text: r.name })}>Rename</MenuItem>
              {!isSettled(r) && <MenuItem icon={<Note16Regular />} onClick={() => setMode({ kind: "describe", text: r.description ?? "" })}>Description</MenuItem>}
              {act.shape && <MenuItem icon={<Add16Regular />} onClick={() => { setShowChecks(true); setAddingCheck(true); }}>Checklist item</MenuItem>}
              {reorder && <MenuDivider />}
              {reorder && <MenuItem icon={<ArrowUp16Regular />} disabled={first} onClick={() => run("Requirements reordered", moveCriterion(gate, all, r.id, -1))}>Move up</MenuItem>}
              {reorder && <MenuItem icon={<ArrowDown16Regular />} disabled={last} onClick={() => run("Requirements reordered", moveCriterion(gate, all, r.id, 1))}>Move down</MenuItem>}
              <MenuDivider />
              <MenuItem icon={<Delete16Regular />} onClick={() => setConfirmingRemove(true)}>Remove</MenuItem>
            </MoreMenu>
          )}
        </span>
      </div>
      {showChecks && (checks.length > 0 || addingCheck) && (
        <Checklist gate={gate} r={r} checks={checks} canCheck={act.check} canShape={act.shape} canLink={act.link} who={who} run={run}
          adding={addingCheck} onAdding={setAddingCheck} />
      )}
      {showComments && (
        <CommentThread ctx={ctx} targetType={CommentTarget.Requirement} targetId={r.id} projectId={gate.projectId} compact />
      )}
      {confirmingRemove && (
        <ConfirmDialog title={`Remove ${r.name}?`} action="Remove requirement"
          body="Removes its checklist too. Can't be undone."
          onCancel={() => setConfirmingRemove(false)}
          onConfirm={() => {
            setConfirmingRemove(false);
            run(`Requirement removed from ${gateName(gate)}`, removeCriterion(gate, r, ctx.data.acceptanceCriteria));
          }} />
      )}
    </li>
  );
}

const FORM = {
  waive: { label: "Reason for waiving", button: "Waive" },
  describe: { label: "Description", button: "Save" }
} as const;

/** A reference link: the document's name (opens in a new tab), and for the team a way to add, change or clear it.
 *  `label`: the requirement's roomier "Add link" button; a checklist item gets the icon alone. */
function RefLink({ url, what, canEdit, label, onSave }: { url?: string; what: string; canEdit: boolean; label?: boolean; onSave(url: string): void }) {
  const [draft, setDraft] = useState<string>();
  if (draft !== undefined) return <LinkForm initial={draft} what={what} onSave={(u) => { onSave(u); setDraft(undefined); }} onCancel={() => setDraft(undefined)} />;
  return (
    <>
      {url && <DocChip url={url} />}
      {canEdit && (url ? (
        <Tooltip content="Change link" relationship="label">
          <Button size="small" appearance="subtle" className="gp-link-edit" icon={<Edit16Regular />} aria-label={`Change the link for ${what}`} onClick={() => setDraft(url)} />
        </Tooltip>
      ) : label ? (
        <Button size="small" appearance="transparent" className="gp-req-cta gp-req-addlink" icon={<Link16Regular />}
          aria-label={`Add a link for ${what}`} onClick={() => setDraft("")}>Add link</Button>
      ) : (
        <Tooltip content="Add link" relationship="label">
          <Button size="small" appearance="subtle" className="gp-link-edit" icon={<Link16Regular />} aria-label={`Add a link for ${what}`} onClick={() => setDraft("")} />
        </Tooltip>
      ))}
    </>
  );
}

function LinkForm({ initial, what, onSave, onCancel }: { initial: string; what: string; onSave(url: string): void; onCancel(): void }) {
  return (
    <InlineText initial={initial} label={`Document link for ${what}`} optional
      onSave={(t) => onSave(t)} onCancel={onCancel} />
  );
}

const DocChip = ({ url }: { url: string }) => (
  <a className="gp-req-doc" href={url} target="_blank" rel="noreferrer" title="Opens document in a new tab">
    <Document16Regular aria-hidden="true" />
    <span>{docName(url)}</span>
    <Open12Regular className="gp-ext-icon" aria-hidden="true" />
  </a>
);

/** What the work must include. Admins confirm each item with one click (click it again to clear it); the team adds
 *  each item's reference link. */
function Checklist({ gate, r, checks, canCheck, canShape, canLink, who, run, adding, onAdding }: {
  gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; canCheck: boolean; canShape: boolean; canLink: boolean; who: Actor; run: Run;
  adding: boolean; onAdding(v: boolean): void;
}) {
  const [editing, setEditing] = useState<{ id: string; field: "name" | "note" }>();
  const [linking, setLinking] = useState<string>();
  const [removing, setRemoving] = useState<string>();
  const saveLink = (c: AcceptanceCriterion, url: string) => {
    run(url ? `Link saved on ${c.name}` : `Link removed from ${c.name}`, setCheckLink(gate, c, url, r), "member");
    setLinking(undefined);
  };
  const add = (name: string) => {
    const out = addCheck(gate, r, checks, name, tempId);
    run(`Added to the checklist for ${r.name}`, out);
    if (!out.ok) return false;
  };
  const saveEdit = (c: AcceptanceCriterion, text: string) => {
    if (!editing) return;
    const out = editing.field === "name" ? renameCheck(gate, r, c, checks, text)
      : checkCriterion(gate, r, checks, c, c.status ?? CheckStatus.Open, { note: text, ...who });
    run(editing.field === "name" ? "Checklist item reworded" : "Note saved", out);
    if (!out.ok) return false;
    setEditing(undefined);
  };
  const set = (c: AcceptanceCriterion, s: number) => {
    const next = c.status === s ? CheckStatus.Open : s;
    run(`${c.name}: ${CHECK_LABEL[next]}`, checkCriterion(gate, r, checks, c, next, who));
    // Marking an item Incomplete asks for a note: it says what's missing.
    if (next === CheckStatus.NotMet && !c.note) setEditing({ id: c.id, field: "note" });
  };
  const edit = (c: AcceptanceCriterion, field: "name" | "note") => {
    const box = (
      <InlineText initial={field === "name" ? c.name : c.note ?? ""} label={field === "name" ? "Checklist item" : `Note on ${c.name}`}
        optional={field === "note"}
        onSave={(t) => saveEdit(c, t)} onCancel={() => setEditing(undefined)} />
    );
    return field === "name" ? <span className="gp-check-main">{box}</span> : box;
  };
  return (
    <div className="gp-checks">
      {checks.length > 0 && (
        <ul aria-label={`Checklist for ${r.name}`}>
          {checks.map((c, i) => (
            <li key={c.id} className={"is-" + checkClass(c.status)}>
              {canCheck ? <CheckToggle c={c} onSet={(s) => set(c, s)} /> : <CheckIcon status={c.status} />}
              {editing?.id === c.id && editing.field === "name" ? edit(c, "name") : (
                <span className="gp-check-main">
                  <span className="gp-check-name">{c.name}</span>
                  {editing?.id === c.id ? edit(c, "note") : c.note && <span className="gp-check-note">{c.note}</span>}
                  {linking === c.id ? <LinkForm initial={c.documentUrl ?? ""} what={c.name} onSave={(u) => saveLink(c, u)} onCancel={() => setLinking(undefined)} />
                    : c.documentUrl && (
                      <span className="gp-check-link">
                        <DocChip url={c.documentUrl} />
                        {canLink && (
                          <Tooltip content="Change link" relationship="label">
                            <Button size="small" appearance="subtle" className="gp-link-edit" icon={<Edit16Regular />} aria-label={`Change the link for ${c.name}`} onClick={() => setLinking(c.id)} />
                          </Tooltip>
                        )}
                      </span>
                    )}
                </span>
              )}
              {canLink && !c.documentUrl && linking !== c.id && (
                <Tooltip content="Add link" relationship="label">
                  <Button size="small" appearance="subtle" className="gp-link-edit gp-link-add" icon={<Link16Regular />} aria-label={`Add a link for ${c.name}`} onClick={() => setLinking(c.id)} />
                </Tooltip>
              )}
              {canShape && (
                <MoreMenu what={c.name}>
                  {canCheck && <MenuItem icon={<Note16Regular />} onClick={() => setEditing({ id: c.id, field: "note" })}>Note</MenuItem>}
                  <MenuItem icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, field: "name" })}>Rename</MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, -1))}>Move up</MenuItem>
                  <MenuItem icon={<ArrowDown16Regular />} disabled={i === checks.length - 1} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, 1))}>Move down</MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<Delete16Regular />} onClick={() => setRemoving(c.id)}>Remove</MenuItem>
                </MoreMenu>
              )}
              {/* Removes ask first like every other delete — one click destroys the item and its link. */}
              {removing === c.id && (
                <ConfirmDialog title={`Remove ${c.name}?`} action="Remove item" body="Can't be undone."
                  onCancel={() => setRemoving(undefined)}
                  onConfirm={() => {
                    setRemoving(undefined);
                    run(`Removed from the checklist for ${r.name}`, removeCheck(gate, r, checks, c, who));
                  }} />
              )}
            </li>
          ))}
        </ul>
      )}
      {canShape && (adding ? (
        <InlineText label="New checklist item" showLabel saveLabel="Add" clearOnSave onSave={add} onCancel={() => onAdding(false)} />
      ) : (
        <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => onAdding(true)}>Item</Button>
      ))}
    </div>
  );
}

/** A row's less frequent tools, behind one quiet button. */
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
  { s: CheckStatus.Met, label: "Complete", icon: <Checkmark12Filled /> },
  { s: CheckStatus.NotMet, label: "Incomplete", icon: <Dismiss12Filled /> },
  { s: CheckStatus.NotApplicable, label: "Not applicable", icon: <Subtract12Filled /> }
];

/** Complete / Incomplete / N/A in one click each, as a radio group; the chosen one is filled. Clicking it again clears it. */
function CheckToggle({ c, onSet }: { c: AcceptanceCriterion; onSet(s: number): void }) {
  // One tab stop per item (the chosen option, else the first). Arrow keys only move between the three; Space, Enter
  // or a click picks. (Picking on arrival would write a status at every stop.)
  const current = Math.max(0, TOGGLES.findIndex((t) => t.s === c.status));
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const radios = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]"));
    const at = Math.max(0, radios.indexOf(document.activeElement as HTMLElement));
    const next = radios[(at + step + radios.length) % radios.length];
    radios.forEach((r) => { r.tabIndex = r === next ? 0 : -1; });
    next?.focus();
  };
  return (
    <span className="gp-check-toggle" role="radiogroup" aria-label={c.name} onKeyDown={onKey}>
      {TOGGLES.map((t, i) => {
        const on = c.status === t.s;
        return (
          <Tooltip key={t.s} content={t.label} relationship="label">
            <button type="button" role="radio" aria-checked={on} tabIndex={i === current ? 0 : -1}
              className={"gp-ct is-" + checkClass(t.s) + (on ? " is-on" : "")} onClick={() => onSet(t.s)}>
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

const reqClass = (s?: number) => s === CriterionStatus.Met ? "met" : s === CriterionStatus.NotMet ? "notmet" : s === CriterionStatus.Waived ? "waived" : "open";
export const reqPill = (s?: number) => s === CriterionStatus.Met ? "is-ok" : s === CriterionStatus.NotMet ? "is-bad" : s === CriterionStatus.Waived ? "is-warn" : "is-neutral";
const checkClass = (s?: number) => s === CheckStatus.Met ? "met" : s === CheckStatus.NotMet ? "notmet" : s === CheckStatus.NotApplicable ? "na" : "open";
