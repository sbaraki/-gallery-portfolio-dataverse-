/** A gate's requirements, each with an optional checklist and reference links. Used in the gate panel and on the
 *  project's Plan tab. Rules: domain/requirements.ts (the requirement follows its checklist; links are references, no
 *  approval) and domain/setup.ts (adding, wording, ordering, removing).
 *
 *  Layout: one quiet row per requirement — status, name, owner — and under the name one line: its document link (or
 *  Add link, for the team), who confirmed it and when, and the checklist count. Each checklist item carries its own
 *  link. Everything rarer (waive, reopen, describe, checklist items, rename, remove; order on the Plan tab) sits in
 *  the row's ⋯ menu. */
import { Button, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDown16Regular, ArrowUndo16Regular, ArrowUp16Regular, Checkmark12Filled, Checkmark16Regular, CheckmarkCircle16Filled,
  ChevronDown12Regular, ChevronRight12Regular, Circle16Regular, Delete16Regular, Dismiss12Filled, DismissCircle16Filled, Document16Regular,
  Edit16Regular, Link16Regular, MoreHorizontal16Regular, Note16Regular, Subtract12Filled, SubtractCircle16Filled, SubtractCircle16Regular
} from "@fluentui/react-icons";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { CHECK_LABEL, CheckStatus, CRITERION_LABEL, CriterionStatus } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import {
  addCheck, checkCriterion, checksOf, describeRequirement, isSettled, markRequirement, moveCheck, removeCheck, renameCheck, reopenRequirement,
  requirementActions, requirementProgress, setCheckLink, setRequirementLink, statusOf, waiveRequirement, type Actor
} from "../domain/requirements.ts";
import { addCriterion, assignableNames, assignCriterion, moveCriterion, removeCriterion, renameCriterion } from "../domain/setup.ts";
import { gateName, type Outcome } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { AcceptanceCriterion, Gate, GateRequirement } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { AssignMenu, type Run } from "./PlanTab.tsx";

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
  const [draft, setDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);
  const add = () => {
    const out = addCriterion(gate, criteria, draft, tempId);
    run(`Requirement added to ${gateName(gate)}`, out);
    if (out.ok) setDraft("");
  };
  return (
    <div className="gp-reqs">
      {!criteria.length && <p className="gp-reqs-empty">None yet.</p>}
      {criteria.length > 0 && (
        <ul className="gp-req-list">
          {criteria.map((c, i) => (
            <RequirementRow key={c.id} ctx={ctx} gate={gate} r={c} first={i === 0} last={i === criteria.length - 1} all={criteria}
              admin={admin} editable={editable} reorder={reorder} team={team} run={run} />
          ))}
        </ul>
      )}
      {editable && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") setAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="Requirement" aria-label={`New requirement for ${gateName(gate)}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => setAdding(false)}>Done</Button>
        </form>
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
  const [addingCheck, setAddingCheck] = useState(false);
  const [mode, setMode] = useState<Mode>();
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };
  const done = (label: string, out: Outcome) => {
    run(label, out);
    if (out.ok) setMode(undefined);
  };
  // The one line under the name: why it was waived (or, legacy, returned), or what the work is while it's open.
  const note = status === CriterionStatus.NotMet || status === CriterionStatus.Waived ? r.evidence : status === CriterionStatus.Pending ? r.description : undefined;
  // Who confirmed it, and when (the assignee's own name is implied).
  const when = isSettled(r) && r.reviewedOn ? fmtDay(r.reviewedOn, true) + (r.reviewedBy && !same(r.reviewedBy, r.assignee) ? ` · ${r.reviewedBy}` : "") : undefined;

  const onForm = () => {
    if (!mode) return;
    if (mode.kind === "waive") done(`${r.name} waived`, waiveRequirement(gate, r, mode.text, who.by, ctx.today));
    else if (mode.kind === "describe") done("Description saved", describeRequirement(gate, r, mode.text));
    else { run("Requirement renamed", renameCriterion(gate, r, all, mode.text)); setMode(undefined); }
  };
  const form = mode && mode.kind !== "rename" && (
    <form className="gp-req-form" onSubmit={(e) => { e.preventDefault(); onForm(); }} onKeyDown={(e) => { if (e.key === "Escape") setMode(undefined); }}>
      <Input size="small" value={mode.text} autoFocus onChange={(_, d) => setMode({ ...mode, text: d.value })}
        placeholder={FORM[mode.kind].placeholder} aria-label={FORM[mode.kind].label} />
      <Button size="small" type="submit" appearance="primary">{FORM[mode.kind].button}</Button>
      <Button size="small" appearance="subtle" onClick={() => setMode(undefined)}>Cancel</Button>
    </form>
  );

  return (
    <li className={"gp-req is-" + reqClass(status)}>
      <div className="gp-req-row">
        <span className={"gp-pill " + reqPill(status)}>{CRITERION_LABEL[status]}</span>
        <div className="gp-req-main">
          {mode?.kind === "rename" ? (
            <Input size="small" value={mode.text} autoFocus aria-label="Requirement" onChange={(_, d) => setMode({ kind: "rename", text: d.value })} onBlur={onForm}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onForm(); } if (e.key === "Escape") setMode(undefined); }} />
          ) : <span className="gp-req-name">{r.name}</span>}
          {note && <span className={"gp-req-note" + (status === CriterionStatus.NotMet ? " is-bad" : "")}>{note}</span>}
          {form || (
            <span className="gp-req-line">
              <RefLink url={r.documentUrl} what={r.name} canEdit={act.link} label
                onSave={(url) => run(url ? `Link saved on ${r.name}` : `Link removed from ${r.name}`, setRequirementLink(gate, r, url), "member")} />
              {act.mark && status !== CriterionStatus.Met && (
                <Button size="small" appearance="transparent" className="gp-req-cta" icon={<Checkmark16Regular />}
                  onClick={() => run(`${r.name} met`, markRequirement(gate, r, checks, true, who))}>Mark met</Button>
              )}
              {when && <span className="gp-muted">{when}</span>}
              {checks.length > 0 && (
                <button type="button" className="gp-link-btn gp-req-checkcount" aria-expanded={showChecks} onClick={() => setShowChecks((v) => !v)}>
                  {showChecks ? <ChevronDown12Regular aria-hidden="true" /> : <ChevronRight12Regular aria-hidden="true" />}
                  Checklist {p.done} of {p.total}
                </button>
              )}
            </span>
          )}
        </div>
        <span className="gp-req-side">
          <AssignMenu value={r.assignee} team={team} canAssign={editable} what={r.name}
            onAssign={(who) => run(who ? `${r.name} assigned to ${who}` : `${r.name} unassigned`, assignCriterion(gate, r, team, who))} />
          {editable && (
            <MoreMenu what={r.name}>
              {act.mark && status === CriterionStatus.Met && <MenuItem icon={<ArrowUndo16Regular />} onClick={() => run(`${r.name} reopened`, markRequirement(gate, r, checks, false, who))}>Mark open</MenuItem>}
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
              <MenuItem icon={<Delete16Regular />} onClick={() => run(`Requirement removed from ${gateName(gate)}`, removeCriterion(gate, r, ctx.data.acceptanceCriteria))}>Remove</MenuItem>
            </MoreMenu>
          )}
        </span>
      </div>
      {showChecks && (checks.length > 0 || addingCheck) && (
        <Checklist gate={gate} r={r} checks={checks} canCheck={act.check} canShape={act.shape} canLink={act.link} who={who} run={run}
          adding={addingCheck} onAdding={setAddingCheck} />
      )}
    </li>
  );
}

const FORM = {
  waive: { label: "Reason", placeholder: "Reason", button: "Waive" },
  describe: { label: "Description", placeholder: "Description", button: "Save" }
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
        <Button size="small" appearance="transparent" className="gp-req-cta gp-req-addlink" icon={<Link16Regular />} onClick={() => setDraft("")}>Add link</Button>
      ) : (
        <Tooltip content="Add link" relationship="label">
          <Button size="small" appearance="subtle" className="gp-link-edit" icon={<Link16Regular />} aria-label={`Add a link for ${what}`} onClick={() => setDraft("")} />
        </Tooltip>
      ))}
    </>
  );
}

function LinkForm({ initial, what, onSave, onCancel }: { initial: string; what: string; onSave(url: string): void; onCancel(): void }) {
  const [text, setText] = useState(initial);
  return (
    <form className="gp-req-form gp-link-form" onSubmit={(e) => { e.preventDefault(); onSave(text); }} onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}>
      <Input size="small" type="url" value={text} autoFocus onChange={(_, d) => setText(d.value)} placeholder="https://… (empty removes it)"
        aria-label={`Document link for ${what}`} />
      <Button size="small" type="submit" appearance="primary">Save</Button>
      <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
    </form>
  );
}

const DocChip = ({ url }: { url: string }) => (
  <a className="gp-req-doc" href={url} target="_blank" rel="noreferrer" title={url}>
    <Document16Regular aria-hidden="true" />{docName(url)}
  </a>
);

/** What the work must include. Admins confirm each item with one click (click it again to clear it); the team adds
 *  each item's reference link. */
function Checklist({ gate, r, checks, canCheck, canShape, canLink, who, run, adding, onAdding }: {
  gate: Gate; r: GateRequirement; checks: AcceptanceCriterion[]; canCheck: boolean; canShape: boolean; canLink: boolean; who: Actor; run: Run;
  adding: boolean; onAdding(v: boolean): void;
}) {
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState<{ id: string; field: "name" | "note"; text: string }>();
  const [linking, setLinking] = useState<string>();
  const saveLink = (c: AcceptanceCriterion, url: string) => {
    run(url ? `Link saved on ${c.name}` : `Link removed from ${c.name}`, setCheckLink(gate, c, url), "member");
    setLinking(undefined);
  };
  const add = () => {
    const out = addCheck(gate, r, checks, draft, tempId);
    run(`Added to the checklist for ${r.name}`, out);
    if (out.ok) setDraft("");
  };
  const saveEdit = () => {
    const c = checks.find((x) => x.id === editing?.id);
    if (c && editing) run(editing.field === "name" ? "Checklist item reworded" : "Note saved", editing.field === "name"
      ? renameCheck(gate, r, c, checks, editing.text) : checkCriterion(gate, r, checks, c, c.status ?? CheckStatus.Open, { note: editing.text, ...who }));
    setEditing(undefined);
  };
  const set = (c: AcceptanceCriterion, s: number) => {
    const next = c.status === s ? CheckStatus.Open : s;
    run(`${c.name}: ${CHECK_LABEL[next]}`, checkCriterion(gate, r, checks, c, next, who));
    // Marking an item Not met asks for a note: it says what's missing.
    if (next === CheckStatus.NotMet && !c.note) setEditing({ id: c.id, field: "note", text: "" });
  };
  const edit = (c: AcceptanceCriterion, field: "name" | "note") => (
    <Input size="small" className={field === "name" ? "gp-check-main" : undefined} value={editing!.text} autoFocus
      aria-label={field === "name" ? "Checklist item" : `Note on ${c.name}`} placeholder={field === "note" ? "What's missing" : undefined}
      onChange={(_, d) => setEditing({ ...editing!, text: d.value })} onBlur={saveEdit}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveEdit(); } if (e.key === "Escape") setEditing(undefined); }} />
  );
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
                  {canCheck && <MenuItem icon={<Note16Regular />} onClick={() => setEditing({ id: c.id, field: "note", text: c.note ?? "" })}>Note</MenuItem>}
                  <MenuItem icon={<Edit16Regular />} onClick={() => setEditing({ id: c.id, field: "name", text: c.name })}>Rename</MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<ArrowUp16Regular />} disabled={i === 0} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, -1))}>Move up</MenuItem>
                  <MenuItem icon={<ArrowDown16Regular />} disabled={i === checks.length - 1} onClick={() => run("Checklist reordered", moveCheck(gate, r, checks, c.id, 1))}>Move down</MenuItem>
                  <MenuDivider />
                  <MenuItem icon={<Delete16Regular />} onClick={() => run(`Removed from the checklist for ${r.name}`, removeCheck(gate, r, checks, c, who))}>Remove</MenuItem>
                </MoreMenu>
              )}
            </li>
          ))}
        </ul>
      )}
      {canShape && (adding ? (
        <form className="gp-crit-add" onSubmit={(e) => { e.preventDefault(); add(); }} onKeyDown={(e) => { if (e.key === "Escape") onAdding(false); }}>
          <Input size="small" value={draft} autoFocus onChange={(_, d) => setDraft(d.value)} placeholder="Checklist item" aria-label={`New checklist item for ${r.name}`} />
          <Button size="small" type="submit" appearance="primary" disabled={!draft.trim()}>Add</Button>
          <Button size="small" appearance="subtle" onClick={() => onAdding(false)}>Done</Button>
        </form>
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
  { s: CheckStatus.Met, label: "Met", icon: <Checkmark12Filled /> },
  { s: CheckStatus.NotMet, label: "Not met", icon: <Dismiss12Filled /> },
  { s: CheckStatus.NotApplicable, label: "Not applicable", icon: <Subtract12Filled /> }
];

/** Met / Not met / N/A in one click each, as a radio group; the chosen one is filled. Clicking it again clears it. */
function CheckToggle({ c, onSet }: { c: AcceptanceCriterion; onSet(s: number): void }) {
  // One tab stop per item (the chosen option, else the first); arrow keys move between the three and pick.
  const current = Math.max(0, TOGGLES.findIndex((t) => t.s === c.status));
  const onKey = (e: KeyboardEvent<HTMLSpanElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (current + step + TOGGLES.length) % TOGGLES.length;
    onSet(TOGGLES[next].s);
    e.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")[next]?.focus();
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
