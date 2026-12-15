/** A phase's unified checklist: every item that must be settled before its gate closes (documents, actions,
 *  meetings/reviews, key dates). Dated items automatically appear as checkpoints on the phase's timeline bar.
 *  Rules: domain/requirements.ts (confirming, waiving, reference links) and domain/setup.ts (adding, editing, ordering, removing). */
import { Button, Checkbox, Dropdown, Input, Menu, MenuDivider, MenuItem, MenuList, MenuPopover, MenuTrigger, Option, Popover, PopoverSurface, PopoverTrigger, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDown16Regular, ArrowUndo16Regular, ArrowUp16Regular, Attach16Regular, CalendarLtr16Regular,
  CheckmarkCircle16Filled, Circle16Regular, Clock12Regular, Comment16Regular, Delete16Regular, Dismiss12Regular,
  DismissCircle16Filled, Document16Regular, Edit16Regular, MoreHorizontal16Regular, Open12Regular,
  SubtractCircle16Filled, SubtractCircle16Regular, TaskListLtrRegular
} from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BUILD_ROUTE_LABEL, BUILD_ROUTE_ORDER, CommentTarget, CRITERION_LABEL, CriterionStatus, RAID_TYPE_LABEL, RaidType } from "../domain/choices.ts";
import { appendDdHandoffCriteria, applyDdHandoffCriteria, DD_HANDOFF_CRITERIA, isWorkplanItemOpen } from "../domain/components.ts";
import { fiscalLabel, fmtDay } from "../domain/dates.ts";
import { fiscalYearChoices, isOpenRaid, isRaidAlert, itemUpdates } from "../domain/project.ts";
import {
  formatLabel, formatSuccessCriteriaItems, isSettled, LABEL_TONES, markRequirement, markRequirementIncomplete,
  parseLabel, parseSuccessCriteriaItems, reopenRequirement, requirementActions, setRequirementExternal,
  setRequirementLink, statusOf, toggleSuccessCriterion, waiveRequirement, type Actor, type LabelTone, type SuccessCriterionItem
} from "../domain/requirements.ts";
import { addCriterion, assignableNames, assignCriterion, moveCriterion, removeCriterion, updateCriterionDetails } from "../domain/setup.ts";
import { gateName, type Outcome } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, GateRequirement, ISODay } from "../domain/types.ts";
import { ItemLink, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { InlineText } from "./InlineEdit.tsx";
import { AssignMenu, type Run } from "./PlanTab.tsx";
import { ConfirmDialog } from "./setupForms.tsx";
import { UpdatesSection } from "./UpdatesSection.tsx";

const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
/** Who is signed in, by display name: checklist items are assigned by name. */
export const myName = (ctx: Ctx): string | undefined => ctx.user ?? ctx.me.name ?? undefined;
/** Assigned to me and not yet settled. */
export const isMineToDeliver = (r: GateRequirement, me: string | undefined) => !isSettled(r) && same(r.assignee, me);

export function Requirements({ ctx, gate, criteria, admin, decided, run, reorder = true, footerEnd, highlightId }: {
  ctx: Ctx; gate: Gate; criteria: GateRequirement[]; admin: boolean; decided: boolean; run: Run;
  /** Offer Move up / Move down; the gate panel leaves ordering to it. */
  reorder?: boolean;
  /** Optional quiet action aligned opposite "+ Checklist item" in the checklist footer. */
  footerEnd?: ReactNode;
  /** Optional checklist item id to highlight and scroll into view (deep link). */
  highlightId?: string;
}) {
  const [adding, setAdding] = useState(false);
  const [openOnly, setOpenOnly] = useState(false);
  const editable = admin && !decided;
  const team = assignableNames(ctx.data, gate.projectId);

  const visibleCriteria = useMemo(() => {
    return openOnly ? criteria.filter(isWorkplanItemOpen) : criteria;
  }, [criteria, openOnly]);

  const add = (draft: ItemDraft) => {
    const out = addCriterion(gate, criteria, draft.name, tempId, {
      due: (draft.due || undefined) as ISODay | undefined,
      category: draft.category || undefined,
      description: draft.description || undefined,
      code: draft.code || undefined,
      buildRoute: draft.buildRoute,
      estimate: draft.estimate,
      targetFy: draft.targetFy
    });
    run(`Item added to ${gateName(gate)}`, out);
    return out.ok;
  };
  return (
    <div className="gp-reqs">
      {criteria.length > 1 && (
        <div className="gp-req-filter-strip" role="group" aria-label="Filter checklist">
          <button
            type="button"
            className={"gp-comp-filter-pill gp-open-only-btn" + (openOnly ? " is-active" : "")}
            aria-pressed={openOnly}
            onClick={() => setOpenOnly((v) => !v)}
          >
            Open only
          </button>
        </div>
      )}
      {!criteria.length && <p className="gp-reqs-empty">No checklist items yet.</p>}
      {criteria.length > 0 && !visibleCriteria.length && (
        <p className="gp-reqs-empty">No open items.</p>
      )}
      {visibleCriteria.length > 0 && (
        <ul className="gp-req-list">
          {visibleCriteria.map((c, i) => (
            <ChecklistRow key={c.id} ctx={ctx} gate={gate} r={c} first={i === 0} last={i === visibleCriteria.length - 1} all={criteria}
              admin={admin} editable={editable} reorder={reorder && !openOnly} team={team}
              run={run} highlighted={!!highlightId && c.id === highlightId} />
          ))}
        </ul>
      )}
      {editable && adding ? (
        <QuickAddChecklistItem
          onSave={add}
          onCancel={() => setAdding(false)}
        />
      ) : (editable || footerEnd) && (
        <div className="gp-reqs-foot">
          {editable && (
            <Button size="small" appearance="subtle" className="gp-add-inline" icon={<Add16Regular />} onClick={() => setAdding(true)}>Checklist item</Button>
          )}
          {footerEnd && <span className="gp-reqs-foot-end">{footerEnd}</span>}
        </div>
      )}
    </div>
  );
}

export type ItemDraft = {
  name: string; category: string; due: string; description: string;
  code?: string; buildRoute?: number; estimate?: number; targetFy?: number;
};

/** Lightweight 1-line quick-add for adding checklist items inline. */
export function QuickAddChecklistItem({ onSave, onCancel }: {
  onSave(d: ItemDraft): boolean; onCancel(): void;
}) {
  const [name, setName] = useState("");
  const [due, setDue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submit = () => {
    if (!name.trim()) return;
    if (onSave({ name, category: "", due, description: "" })) {
      setName("");
      setDue("");
      inputRef.current?.focus();
    }
  };
  return (
    <form className="gp-check-quickadd" aria-label="New checklist item" onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <Input ref={inputRef} size="small" autoFocus className="gp-check-quickadd-name" placeholder="Checklist item" aria-label="Checklist item"
        value={name} onChange={(_, d) => setName(d.value)} />
      <Input size="small" type="date" className="gp-check-form-due" aria-label="Due date"
        value={due} onChange={(_, d) => setDue(d.value)} />
      <Button size="small" appearance="primary" type="submit" disabled={!name.trim()}>Add</Button>
      <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
    </form>
  );
}

export function ChecklistItemForm({ initial, title, saveLabel, clearOnSave, today, onSave, onCancel }: {
  initial?: ItemDraft; title: string; saveLabel: string; clearOnSave?: boolean; today: ISODay;
  onSave(d: ItemDraft): boolean; onCancel(): void;
}) {
  const initLabel = parseLabel(initial?.category);
  const [draft, setDraft] = useState<ItemDraft>(() => ({
    name: initial?.name ?? "",
    category: initLabel.text,
    due: initial?.due ?? "",
    description: initial?.description ?? "",
    code: initial?.code ?? "",
    buildRoute: initial?.buildRoute,
    estimate: initial?.estimate,
    targetFy: initial?.targetFy
  }));
  const [estimateRaw, setEstimateRaw] = useState(initial?.estimate !== undefined ? String(initial.estimate) : "");
  const [labelTone, setLabelTone] = useState<LabelTone | undefined>(initLabel.tone);
  const [swatchOpen, setSwatchOpen] = useState(false);
  const [criteria, setCriteria] = useState<SuccessCriterionItem[]>(() => parseSuccessCriteriaItems(initial?.description));
  const [pendingCriterion, setPendingCriterion] = useState("");
  const criterionInputRef = useRef<HTMLInputElement | null>(null);
  const fyChoices = fiscalYearChoices(today, draft.targetFy ?? 2026);

  const appendCriteria = (raw: string) => {
    const parsed = parseSuccessCriteriaItems(raw);
    if (!parsed.length) return;
    setCriteria((prev) => [...prev, ...parsed]);
    setPendingCriterion("");
    criterionInputRef.current?.focus();
  };

  const updateCriterion = (index: number, value: string) => {
    setCriteria((prev) => prev.map((item, i) => (i === index ? { ...item, text: value } : item)));
  };

  const removeCriterionAt = (index: number) => {
    setCriteria((prev) => prev.filter((_, i) => i !== index));
  };

  const submit = () => {
    if (!draft.name.trim()) return;
    const extra = pendingCriterion.trim() ? parseSuccessCriteriaItems(pendingCriterion) : [];
    const description = formatSuccessCriteriaItems([...criteria, ...extra]) ?? "";
    const category = formatLabel(draft.category, labelTone) ?? "";
    const parsedEst = estimateRaw.trim() ? Number(estimateRaw.replace(/[$,\s]/g, "")) : undefined;
    if (onSave({ ...draft, category, description, estimate: parsedEst })) {
      if (clearOnSave) {
        setDraft({ name: "", category: "", due: "", description: "", code: "" });
        setEstimateRaw("");
        setLabelTone(undefined);
        setCriteria([]);
        setPendingCriterion("");
      }
    }
  };
  const activeSwatch = LABEL_TONES.find((t) => t.tone === labelTone);
  return (
    <form className="gp-check-form" aria-label={title} onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <Input size="small" autoFocus placeholder="Item" aria-label="Checklist item"
        value={draft.name} onChange={(_, d) => setDraft({ ...draft, name: d.value })} />
      <div className="gp-check-form-meta">
        <div className="gp-check-form-catwrap">
          <Input size="small" className="gp-check-form-cat" placeholder="Label" aria-label="Label"
            value={draft.category} onChange={(_, d) => setDraft({ ...draft, category: d.value })} />
          <Popover open={swatchOpen} onOpenChange={(_, d) => setSwatchOpen(d.open)} positioning="below-end">
            <PopoverTrigger disableButtonEnhancement>
              <Tooltip content={activeSwatch ? `Label colour: ${activeSwatch.label}` : "Label colour"} relationship="label">
                <button
                  type="button"
                  className={"gp-swatch-btn" + (activeSwatch ? " has-tone" : "")}
                  aria-label="Choose label colour"
                  style={activeSwatch ? { "--gp-swatch": activeSwatch.swatch } as React.CSSProperties : undefined}
                >
                  <span className="gp-swatch-dot" aria-hidden="true" />
                </button>
              </Tooltip>
            </PopoverTrigger>
            <PopoverSurface className="gp-swatch-pop" aria-label="Label colour swatches">
              <button
                type="button"
                className={"gp-swatch-opt is-none" + (!labelTone ? " is-selected" : "")}
                aria-label="Default (neutral)"
                title="Default"
                onClick={() => { setLabelTone(undefined); setSwatchOpen(false); }}
              />
              {LABEL_TONES.map((t) => (
                <button
                  key={t.tone}
                  type="button"
                  className={"gp-swatch-opt" + (labelTone === t.tone ? " is-selected" : "")}
                  aria-label={t.label}
                  title={t.label}
                  style={{ "--gp-swatch": t.swatch } as React.CSSProperties}
                  onClick={() => { setLabelTone(t.tone); setSwatchOpen(false); }}
                />
              ))}
            </PopoverSurface>
          </Popover>
        </div>
        <Input size="small" type="date" className="gp-check-form-due" aria-label="Due date"
          value={draft.due} onChange={(_, d) => setDraft({ ...draft, due: d.value })} />
      </div>
      <div className="gp-check-form-grid">
        <Input size="small" placeholder="ID (e.g. CR-01)" aria-label="ID"
          value={draft.code ?? ""} onChange={(_, d) => setDraft({ ...draft, code: d.value })} />
        <Dropdown
          size="small"
          aria-label="Build route"
          placeholder="Build route"
          value={draft.buildRoute !== undefined ? (BUILD_ROUTE_LABEL[draft.buildRoute] ?? "") : ""}
          selectedOptions={draft.buildRoute !== undefined ? [String(draft.buildRoute)] : [""]}
          onOptionSelect={(_, d) => setDraft({ ...draft, buildRoute: d.optionValue ? Number(d.optionValue) : undefined })}
        >
          <Option value="">No build route</Option>
          {BUILD_ROUTE_ORDER.map((v) => <Option key={v} value={String(v)} text={BUILD_ROUTE_LABEL[v]}>{BUILD_ROUTE_LABEL[v]}</Option>)}
        </Dropdown>
        <Dropdown
          size="small"
          aria-label="Target FY"
          placeholder="Target FY"
          value={draft.targetFy !== undefined ? fiscalLabel(draft.targetFy) : ""}
          selectedOptions={draft.targetFy !== undefined ? [String(draft.targetFy)] : [""]}
          onOptionSelect={(_, d) => setDraft({ ...draft, targetFy: d.optionValue ? Number(d.optionValue) : undefined })}
        >
          <Option value="">No target FY</Option>
          {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
        </Dropdown>
        <Input size="small" inputMode="decimal" contentBefore="$" placeholder="Estimate" aria-label="Estimate"
          value={estimateRaw} onChange={(_, d) => setEstimateRaw(d.value)} />
      </div>
      <div className="gp-sc-builder">
        <div className="gp-sc-form-head">
          <span className="gp-sc-form-label">Success criteria</span>
          <Button
            size="small"
            appearance="subtle"
            type="button"
            className="gp-sc-dd-btn"
            onClick={() => setCriteria((prev) => appendDdHandoffCriteria(prev))}
          >
            + Success criteria
          </Button>
        </div>
        {criteria.length > 0 && (
          <ul className="gp-sc-edit-list">
            {criteria.map((item, idx) => (
              <li key={idx} className="gp-sc-edit-row">
                <span className="gp-sc-dot" aria-hidden="true" />
                <input
                  type="text"
                  className="gp-sc-edit-input"
                  aria-label={`Success criterion ${idx + 1}`}
                  value={item.text}
                  onChange={(e) => updateCriterion(idx, e.target.value)}
                  onBlur={(e) => { if (!e.target.value.trim()) removeCriterionAt(idx); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") { e.preventDefault(); criterionInputRef.current?.focus(); }
                    if (e.key === "Backspace" && !item.text) { e.preventDefault(); removeCriterionAt(idx); }
                  }}
                />
                <button
                  type="button"
                  className="gp-sc-remove"
                  aria-label={`Remove success criterion ${idx + 1}`}
                  onClick={() => removeCriterionAt(idx)}
                >
                  <Dismiss12Regular aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="gp-sc-add-row">
          <Input
            ref={criterionInputRef}
            size="small"
            className="gp-sc-add-input"
            placeholder="Add criteria"
            aria-label="Add criteria"
            value={pendingCriterion}
            onChange={(_, d) => setPendingCriterion(d.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && pendingCriterion.trim()) {
                e.preventDefault();
                appendCriteria(pendingCriterion);
              }
            }}
            onPaste={(e) => {
              const text = e.clipboardData.getData("text");
              if (/\r?\n/.test(text)) {
                e.preventDefault();
                appendCriteria(text);
              }
            }}
          />
          <Button
            size="small"
            appearance="subtle"
            type="button"
            className="gp-sc-add-btn"
            icon={<Add16Regular />}
            aria-label="Add criterion"
            disabled={!pendingCriterion.trim()}
            onClick={() => appendCriteria(pendingCriterion)}
          />
        </div>
      </div>
      <div className="gp-check-form-acts">
        <Button size="small" appearance="primary" type="submit" disabled={!draft.name.trim()}>{saveLabel}</Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

export function ChecklistRow({ ctx, gate, r, first, last, all, admin, editable, reorder, team, run, highlighted, phaseBadge }: {
  ctx: Ctx; gate: Gate; r: GateRequirement; first: boolean; last: boolean; all: GateRequirement[];
  admin: boolean; editable: boolean; reorder: boolean; team: string[];
  run: Run; highlighted?: boolean; phaseBadge?: string;
}) {
  const rowRef = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    if (highlighted) rowRef.current?.scrollIntoView?.({ block: "center", inline: "nearest" });
  }, [highlighted]);
  const [showCriteria, setShowCriteria] = useState(false);
  const status = statusOf(r);
  const settled = isSettled(r);
  const member = ctx.can("member", gate.projectId);
  const act = requirementActions(gate, r, { admin, member });
  const linkedRaid = ctx.data.raidItems.filter((x) => x.criterionId === r.id);
  const linkedAlert = linkedRaid.some((x) => isRaidAlert(x, ctx.today));
  const linkedOpen = linkedRaid.some(isOpenRaid);
  const linkedLabel = linkedRaid.length === 1
    ? `1 ${(RAID_TYPE_LABEL[linkedRaid[0].type ?? RaidType.Risk] ?? "log item").toLowerCase()}`
    : `${linkedRaid.length} log items`;
  const [editing, setEditing] = useState(false);
  const [waiving, setWaiving] = useState(false);
  const [markingIncomplete, setMarkingIncomplete] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [showUpdates, setShowUpdates] = useState(false);
  const updatesCount = itemUpdates(ctx.data.comments, CommentTarget.Requirement, r.id).length;
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };

  const done = (label: string, out: Outcome) => {
    run(label, out);
    if (out.ok) { setEditing(false); setWaiving(false); setMarkingIncomplete(false); }
  };

  const reviewNote = status === CriterionStatus.NotMet || status === CriterionStatus.Waived ? r.evidence : undefined;
  const successCriteria = parseSuccessCriteriaItems(r.description);
  const criteriaDone = successCriteria.filter((c) => c.done).length;
  const canCheckCriteria = act.mark || act.link;
  const label = parseLabel(r.category);
  const when = settled && r.reviewedOn
    ? fmtDay(r.reviewedOn, true) + (r.reviewedBy && !same(r.reviewedBy, r.assignee) ? ` · ${r.reviewedBy}` : "")
    : undefined;
  const late = !settled && !!r.due && r.due < ctx.today;

  const hasAllDdCriteria = DD_HANDOFF_CRITERIA.every((t) =>
    successCriteria.some((s) => s.text.trim().toLowerCase() === t.toLowerCase())
  );

  if (editing) {
    return (
      <li className="gp-req is-editing">
        <ChecklistItemForm
          title={`Edit ${r.name}`}
          saveLabel="Save"
          today={ctx.today}
          initial={{
            name: r.name, category: r.category ?? "", due: r.due ?? "", description: r.description ?? "",
            code: r.code ?? "", buildRoute: r.buildRoute, estimate: r.estimate, targetFy: r.targetFy
          }}
          onSave={(d) => {
            const out = updateCriterionDetails(gate, r, all, {
              name: d.name,
              due: (d.due || undefined) as ISODay | undefined,
              category: d.category || undefined,
              description: d.description || undefined,
              code: d.code || undefined,
              buildRoute: d.buildRoute,
              estimate: d.estimate,
              targetFy: d.targetFy
            });
            done("Item saved", out);
            return out.ok;
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  const hasAside = !!(r.due || r.assignee || editable);
  return (
    <li ref={rowRef} className={"gp-req is-" + reqClass(status) + (highlighted ? " is-highlighted" : "")}>
      <div className="gp-req-row">
        {act.mark ? (
          <Checkbox
            className="gp-req-check"
            checked={status === CriterionStatus.Met}
            aria-label={status === CriterionStatus.Met ? `Mark ${r.name} incomplete` : `Mark ${r.name} complete`}
            onChange={(_, d) => run(d.checked ? `${r.name} complete` : `${r.name} reopened`, markRequirement(gate, r, !!d.checked, who))}
          />
        ) : (
          <span className={"gp-req-glyph is-" + reqClass(status)} role="img" aria-label={CRITERION_LABEL[status]} title={CRITERION_LABEL[status]}>
            {status === CriterionStatus.Met ? <CheckmarkCircle16Filled />
              : status === CriterionStatus.NotMet ? <DismissCircle16Filled />
                : status === CriterionStatus.Waived ? <SubtractCircle16Filled />
                  : <Circle16Regular />}
          </span>
        )}
        <div className="gp-req-main">
          <div className={"gp-req-head" + (hasAside ? " has-aside" : "")}>
            <div className="gp-req-title">
              {r.code && <span className="gp-comp-pill">{r.code}</span>}
              <span className="gp-req-name">
                {status === CriterionStatus.NotMet && <span className="gp-ov-req-flag">Incomplete · </span>}
                {status === CriterionStatus.Waived && <span className="gp-muted">Waived · </span>}
                {r.name}
              </span>
              {phaseBadge && <span className="gp-req-cat">{phaseBadge}</span>}
              {label.text && <span className={"gp-req-cat" + (label.tone ? ` is-tone-${label.tone}` : "")}>{label.text}</span>}
              {r.buildRoute !== undefined && <span className="gp-route-tag">{BUILD_ROUTE_LABEL[r.buildRoute]}</span>}
              {r.targetFy !== undefined && <span className="gp-req-cat">{fiscalLabel(r.targetFy, true)}</span>}
              {r.estimate !== undefined && <span className="gp-req-cat gp-num">{money(r.estimate)}</span>}
              {r.waitingOnExternal && (
                <span className="gp-req-cat is-ext" aria-label="Waiting on external">
                  <Clock12Regular aria-hidden="true" /> External
                </span>
              )}
            </div>
            <div className="gp-req-aside">
              {r.due && (
                <span className={"gp-req-due" + (late ? " is-late" : "")} title={late ? "Overdue" : "Due date"}>
                  <CalendarLtr16Regular aria-hidden="true" />
                  <span>{fmtDay(r.due, true)}{late && " · late"}</span>
                </span>
              )}
              <AssignMenu value={r.assignee} team={team} users={ctx.users} canAssign={editable} what={r.name}
                onAssign={(who) => run(who ? `${r.name} assigned to ${who}` : `${r.name} unassigned`, assignCriterion(gate, r, team, who))} />
              <div className="gp-req-tools">
                <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "gate", id: gate.id, item: r.id }} label={r.name} />
                {!editable && (act.mark || act.waive || act.reopen) && (
                  <MoreMenu what={r.name}>
                    {act.mark && status !== CriterionStatus.NotMet && (
                      <MenuItem icon={<DismissCircle16Filled />} onClick={() => setMarkingIncomplete(true)}>Flag incomplete</MenuItem>
                    )}
                    {act.mark && (
                      <MenuItem icon={<Clock12Regular />} onClick={() => run(r.waitingOnExternal ? `${r.name} external cleared` : `${r.name} waiting on external`, setRequirementExternal(gate, r, !r.waitingOnExternal))}>
                        {r.waitingOnExternal ? "Clear waiting on external" : "Waiting on external"}
                      </MenuItem>
                    )}
                    {act.waive && <MenuItem icon={<SubtractCircle16Regular />} onClick={() => setWaiving(true)}>Waive</MenuItem>}
                    {act.reopen && <MenuItem icon={<ArrowUndo16Regular />} onClick={() => run(`${r.name} reopened`, reopenRequirement(gate, r, who))}>Reopen</MenuItem>}
                  </MoreMenu>
                )}
                {editable && (
                  <MoreMenu what={r.name}>
                    <MenuItem icon={<Edit16Regular />} onClick={() => setEditing(true)}>Edit</MenuItem>
                    {!hasAllDdCriteria && (
                      <MenuItem icon={<TaskListLtrRegular />} onClick={() => {
                        const out = applyDdHandoffCriteria(gate, r);
                        run(`Success criteria added to ${r.name}`, out);
                        if (out.ok) setShowCriteria(true);
                      }}>Success criteria</MenuItem>
                    )}
                    {reorder && !first && <MenuItem icon={<ArrowUp16Regular />} onClick={() => run(`${r.name} moved up`, moveCriterion(gate, all, r.id, -1))}>Move up</MenuItem>}
                    {reorder && !last && <MenuItem icon={<ArrowDown16Regular />} onClick={() => run(`${r.name} moved down`, moveCriterion(gate, all, r.id, 1))}>Move down</MenuItem>}
                    {act.mark && status !== CriterionStatus.NotMet && (
                      <MenuItem icon={<DismissCircle16Filled />} onClick={() => setMarkingIncomplete(true)}>Flag incomplete</MenuItem>
                    )}
                    {act.mark && (
                      <MenuItem icon={<Clock12Regular />} onClick={() => run(r.waitingOnExternal ? `${r.name} external cleared` : `${r.name} waiting on external`, setRequirementExternal(gate, r, !r.waitingOnExternal))}>
                        {r.waitingOnExternal ? "Clear waiting on external" : "Waiting on external"}
                      </MenuItem>
                    )}
                    {act.waive && <MenuItem icon={<SubtractCircle16Regular />} onClick={() => setWaiving(true)}>Waive</MenuItem>}
                    {act.reopen && <MenuItem icon={<ArrowUndo16Regular />} onClick={() => run(`${r.name} reopened`, reopenRequirement(gate, r, who))}>Reopen</MenuItem>}
                    <MenuDivider />
                    <MenuItem icon={<Delete16Regular />} onClick={() => setConfirmingRemove(true)}>Remove</MenuItem>
                  </MoreMenu>
                )}
              </div>
            </div>
          </div>
          {reviewNote && <span className={"gp-req-note" + (status === CriterionStatus.NotMet ? " is-bad" : "")}>{reviewNote}</span>}
          {waiving ? (
            <InlineText initial="" label="Why it is waived" showLabel saveLabel="Waive"
              onSave={(text) => {
                const out = waiveRequirement(gate, r, text, who.by, ctx.today);
                done(`${r.name} waived`, out);
                return out.ok ? undefined : false;
              }}
              onCancel={() => setWaiving(false)} />
          ) : markingIncomplete ? (
            <InlineText initial={r.evidence ?? ""} label="Review note (optional)" showLabel saveLabel="Mark incomplete"
              onSave={(text) => {
                const out = markRequirementIncomplete(gate, r, text, who);
                done(`${r.name} marked incomplete`, out);
                return out.ok ? undefined : false;
              }}
              onCancel={() => setMarkingIncomplete(false)} />
          ) : (
            <div className="gp-req-meta">
              <RefLink url={r.documentUrl} what={r.name} canEdit={act.link} label
                onSave={(url) => run(url ? `Link saved on ${r.name}` : `Link removed from ${r.name}`, setRequirementLink(gate, r, url), "member")} />
              {successCriteria.length > 0 && (
                <button
                  type="button"
                  className={"gp-req-chip gp-sc-toggle" + (showCriteria ? " is-open" : "") + (criteriaDone === successCriteria.length ? " is-done" : "")}
                  aria-expanded={showCriteria}
                  onClick={() => setShowCriteria((v) => !v)}
                >
                  <TaskListLtrRegular fontSize={16} aria-hidden="true" />
                  <span>Criteria {criteriaDone}/{successCriteria.length}</span>
                </button>
              )}
              {linkedRaid.length === 1 && (
                <button
                  type="button"
                  className={"gp-req-cat gp-req-raidlink" + (linkedAlert ? " is-bad" : linkedOpen ? "" : " is-closed")}
                  title={linkedRaid[0].name}
                  onClick={() => ctx.open({ type: "raid", id: linkedRaid[0].id })}
                >
                  {linkedLabel}
                </button>
              )}
              {linkedRaid.length > 1 && (
                <Menu>
                  <MenuTrigger disableButtonEnhancement>
                    <button
                      type="button"
                      className={"gp-req-cat gp-req-raidlink" + (linkedAlert ? " is-bad" : linkedOpen ? "" : " is-closed")}
                    >
                      {linkedLabel}
                    </button>
                  </MenuTrigger>
                  <MenuPopover>
                    <MenuList>
                      {linkedRaid.map((x) => (
                        <MenuItem key={x.id} onClick={() => ctx.open({ type: "raid", id: x.id })}>
                          {RAID_TYPE_LABEL[x.type ?? RaidType.Risk] ?? "Log"}: {x.name}
                        </MenuItem>
                      ))}
                    </MenuList>
                  </MenuPopover>
                </Menu>
              )}
              {(updatesCount > 0 || member) && (
                <button
                  type="button"
                  className={"gp-req-chip gp-req-upd-btn" + (updatesCount > 0 ? " has-count" : " is-quiet") + (showUpdates ? " is-open" : "")}
                  aria-expanded={showUpdates}
                  onClick={() => setShowUpdates((v) => !v)}
                >
                  <Comment16Regular aria-hidden="true" />
                  <span>{updatesCount > 0 ? `${updatesCount} ${updatesCount === 1 ? "update" : "updates"}` : "Updates"}</span>
                </button>
              )}
              {when && <span className="gp-req-when">{when}</span>}
            </div>
          )}
          {successCriteria.length > 0 && showCriteria && (
            <div className={"gp-sc" + (settled ? " is-muted" : "")}>
              <div className="gp-sc-head">
                <span className="gp-sc-label">
                  Success criteria
                  <span className="gp-sc-count" aria-label={`${criteriaDone} of ${successCriteria.length} criteria complete`}>
                    {criteriaDone}/{successCriteria.length}
                  </span>
                </span>
                {editable && !hasAllDdCriteria && (
                  <button
                    type="button"
                    className="gp-link-btn gp-sc-dd-inline"
                    onClick={() => run(`Success criteria added to ${r.name}`, applyDdHandoffCriteria(gate, r))}
                  >
                    + Success criteria
                  </button>
                )}
              </div>
              <ul className="gp-sc-list">
                {successCriteria.map((item, idx) => (
                  <li key={idx} className={"gp-sc-item" + (item.done ? " is-done" : "")}>
                    {canCheckCriteria ? (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={item.done}
                        className="gp-sc-check"
                        onClick={() => run(
                          item.done ? `Unchecked criterion on ${r.name}` : `Checked criterion on ${r.name}`,
                          toggleSuccessCriterion(gate, r, idx),
                          act.mark ? "admin" : "member"
                        )}
                      >
                        <span className="gp-sc-box" aria-hidden="true">
                          {item.done ? <CheckmarkCircle16Filled /> : <Circle16Regular />}
                        </span>
                        <span className="gp-sc-text">{item.text}</span>
                      </button>
                    ) : (
                      <span className="gp-sc-static">
                        <span className="gp-sc-box" aria-hidden="true">
                          {item.done ? <CheckmarkCircle16Filled /> : <Circle16Regular />}
                        </span>
                        <span className="gp-sc-text">{item.text}</span>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {showUpdates && (
            <UpdatesSection
              ctx={ctx}
              target={{ targetType: CommentTarget.Requirement, targetId: r.id, projectId: gate.projectId, name: r.name }}
              compact
            />
          )}
        </div>
      </div>
      {confirmingRemove && (
        <ConfirmDialog title={`Remove "${r.name}"?`} action="Remove"
          body="Removes this item from the phase checklist. Can't be undone."
          onCancel={() => setConfirmingRemove(false)}
          onConfirm={() => { setConfirmingRemove(false); run(`${r.name} removed`, removeCriterion(gate, r)); }} />
      )}
    </li>
  );
}

/** A reference link on a checklist item: shows the file's short name when set; quiet "Add link" when empty. */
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
      <button type="button" className="gp-req-chip gp-ref-add is-quiet" onClick={() => setEditing(true)} aria-label={`Add link to ${what}`}>
        <Attach16Regular aria-hidden="true" />
        <span>Add link</span>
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

export function MoreMenu({ what, children }: { what: string; children: ReactNode }) {
  return (
    <Menu positioning="below-end">
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className="gp-more" icon={<MoreHorizontal16Regular />} aria-label={`More actions for ${what}`} />
      </MenuTrigger>
      <MenuPopover><MenuList>{children}</MenuList></MenuPopover>
    </Menu>
  );
}

const reqClass = (status: number) =>
  status === CriterionStatus.Met ? "met" : status === CriterionStatus.NotMet ? "bad"
    : status === CriterionStatus.Waived ? "waived" : "open";

/** Only http(s) links become clickable anchors. */
function safeHref(url: string): string | undefined {
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch { return undefined; }
}

/** A link's readable short name: the file name at the end of the path, or the host when it's a root URL. */
function linkName(url: string): string {
  try {
    const u = new URL(url.trim());
    const seg = u.pathname.split("/").filter(Boolean).pop();
    if (seg) return decodeURIComponent(seg);
    return u.hostname;
  } catch { return url; }
}
