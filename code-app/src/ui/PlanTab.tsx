/** A project's Workplan: one unified ledger table matching Spending and Log.
 *  Clicking any row opens its details, Success criteria, Edit form, and Updates in the shared right-side DetailsSheet. */
import {
  Button, Checkbox, Dropdown, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger,
  MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, CheckmarkCircle16Filled, ChevronDown16Regular, Circle16Regular, Clock12Regular,
  Comment16Regular, DismissCircle16Filled, Document16Regular, MoreHorizontal16Regular, Person16Regular,
  SubtractCircle16Filled, TaskListLtrRegular
} from "@fluentui/react-icons";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  BUILD_ROUTE_LABEL, CommentTarget, CRITERION_LABEL, CriterionStatus
} from "../domain/choices.ts";
import { isWorkplanItemOpen } from "../domain/components.ts";
import { fiscalLabel, fmtDay } from "../domain/dates.ts";
import { matchesSearch } from "../domain/list.ts";
import { itemUpdates } from "../domain/project.ts";
import {
  isSettled, markRequirement, parseLabel, parseSuccessCriteriaItems,
  requirementActions, statusOf, type Actor
} from "../domain/requirements.ts";
import {
  addCriterion, assignableNames, assignCriterion, clearBaseline, hasBaseline, setBaseline
} from "../domain/setup.ts";
import { gateName, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, GateRequirement, ISODay, Project, User } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { FindBox, ItemLink, money, Person } from "./bits.tsx";
import { inspectorOfRoute } from "./route.ts";
import { AddPhaseForm, ConfirmDialog, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { myName } from "./Requirements.tsx";

type Confirm = { title: string; body?: string; action: string; run(): void };
type StatusFilter = "open" | "done" | "all";
export type Run = (label: string, o: Outcome, need?: "customizer" | "admin" | "member") => void;

/** Apply a rules outcome through the shell, or explain the refusal. Shared by Workplan and the record modals. */
export const runner = (ctx: Ctx): Run => (label, out, need = "admin") => {
  if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
  if (out.patches.length || out.creates.length || out.removes?.length) ctx.apply(label, out, need);
};

/** Who is responsible: a quiet button showing the person (or "Assign"); the menu lists the project's team. */
export function AssignMenu({ value, team, users, canAssign, what, onAssign }: {
  value?: string; team: string[]; users?: readonly User[]; canAssign: boolean; what: string; onAssign(name: string | undefined): void;
}) {
  if (!canAssign) return value ? <span className="gp-assign is-ro"><Person name={value} users={users} size={16} /></span> : <span className="gp-muted">—</span>;
  const names = value && !team.includes(value) ? [...team, value] : team;
  return (
    <Menu checkedValues={{ who: [value ?? ""] }} onCheckedValueChange={(_, d) => onAssign(d.checkedItems[0] || undefined)}>
      <MenuTrigger disableButtonEnhancement>
        <Button size="small" appearance="subtle" className={"gp-assign" + (value ? "" : " is-empty")}
          aria-label={value ? `${what}: assigned to ${value}. Change` : `Assign ${what}`}>
          {value ? <Person name={value} users={users} size={16} /> : (
            <span className="gp-assign-empty">
              <Person16Regular aria-hidden="true" />
              <span>Assign</span>
            </span>
          )}
        </Button>
      </MenuTrigger>
      <MenuPopover><MenuList>
        {!team.length && <MenuItem disabled>No one on this project's team yet</MenuItem>}
        {names.map((n) => (
          <MenuItemRadio key={n} name="who" value={n} disabled={!team.includes(n)}>
            {team.includes(n) ? <Person name={n} users={users} size={16} /> : `${n} (not on the team)`}
          </MenuItemRadio>
        ))}
        {value && <MenuDivider />}
        {value && <MenuItemRadio name="who" value="">Unassigned</MenuItemRadio>}
      </MenuList></MenuPopover>
    </Menu>
  );
}

interface WorkplanRowData {
  item: GateRequirement;
  gate: Gate;
  phase: PhasePlan;
  decided: boolean;
}

export function PlanTab({ ctx, project, programme, alerts, onAddPhase, onEditGate: _onEditGate }: {
  ctx: Ctx; project: Project; programme: Programme; alerts?: ReactNode;
  onAddPhase?(): void; onEditGate?(gate: Gate): void;
}) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const canSchedule = ctx.can("customizer");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [phaseFilter, setPhaseFilter] = useState<string>("");
  const [search, setSearch] = useState("");
  const [addingItem, setAddingItem] = useState(false);
  const [addingPhase, setAddingPhase] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  const team = useMemo(() => assignableNames(data, project.id), [data, project.id]);
  const run = runner(ctx);

  const activeInsp = inspectorOfRoute(ctx.route);
  const openWorkplanId = activeInsp?.type === "workplan" ? activeInsp.id : undefined;

  const gatedPhases = useMemo(
    () => phases.filter((pl): pl is PhasePlan & { gate: Gate } => !!pl.gate),
    [phases]
  );

  const openGatedPhases = useMemo(
    () => gatedPhases.filter((pl) => !(pl.assessment?.open || pl.assessment?.state === "failed")),
    [gatedPhases]
  );

  const allRows = useMemo<WorkplanRowData[]>(() => {
    const out: WorkplanRowData[] = [];
    for (const pl of gatedPhases) {
      const g = pl.gate;
      const list = sortCriteria(data.gateCriteria.filter((c) => c.gateId === g.id));
      const decided = !!(pl.assessment?.open || pl.assessment?.state === "failed");
      for (const item of list) out.push({ item, gate: g, phase: pl, decided });
    }
    return out;
  }, [gatedPhases, data.gateCriteria]);

  const phaseScopedRows = useMemo(
    () => (phaseFilter ? allRows.filter((r) => r.phase.phase.id === phaseFilter) : allRows),
    [allRows, phaseFilter]
  );

  const counts = useMemo(() => {
    let open = 0;
    let done = 0;
    for (const r of phaseScopedRows) {
      if (isWorkplanItemOpen(r.item)) open++;
      else done++;
    }
    return { all: phaseScopedRows.length, open, done };
  }, [phaseScopedRows]);

  const visibleRows = useMemo(() => {
    return phaseScopedRows.filter((row) => {
      if (statusFilter === "open" && !isWorkplanItemOpen(row.item)) return false;
      if (statusFilter === "done" && isWorkplanItemOpen(row.item)) return false;
      if (search && !matchesSearch(search, [
        row.item.code, row.item.name, row.item.assignee, row.phase.phase.name,
        parseLabel(row.item.category).text,
        row.item.buildRoute !== undefined ? BUILD_ROUTE_LABEL[row.item.buildRoute] : undefined
      ])) return false;
      return true;
    });
  }, [phaseScopedRows, statusFilter, search]);

  const visibleOpenCount = useMemo(() => visibleRows.filter((r) => isWorkplanItemOpen(r.item)).length, [visibleRows]);
  const visibleEstimateTotal = useMemo(
    () => visibleRows.reduce((s, r) => s + (r.item.estimate ?? 0), 0),
    [visibleRows]
  );
  const showPhaseCol = !phaseFilter;
  const activePhaseName = gatedPhases.find((p) => p.phase.id === phaseFilter)?.phase.name;

  const baseline = () => {
    const out = setBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Set baseline?", action: "Set baseline", run: () => run("Baseline set", out, "customizer") });
  };
  const based = hasBaseline(project, phases.map((p) => p.phase));
  const unbaseline = () => {
    const out = clearBaseline(project, phases.map((p) => p.phase));
    if (!out.ok) { ctx.toast(out.reason, "info"); return; }
    setConfirm({ title: "Remove baseline?", action: "Remove baseline", run: () => run("Baseline removed", out, "customizer") });
  };

  const canAddItem = admin && openGatedPhases.length > 0;
  const defaultAddPhaseId = (phaseFilter && openGatedPhases.some((p) => p.phase.id === phaseFilter))
    ? phaseFilter
    : openGatedPhases[0]?.phase.id;

  return (
    <div className="gp-plan">
      <section className="gp-sb-section" aria-label="Workplan">
        <div className="gp-tab-filters">
          <div className="gp-seg" role="group" aria-label="Filter workplan items">
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")}>
              All <span className="gp-count">{counts.all}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "open"} onClick={() => setStatusFilter("open")}>
              Open <span className="gp-count">{counts.open}</span>
            </button>
            <button type="button" className="gp-seg-btn" aria-pressed={statusFilter === "done"} onClick={() => setStatusFilter("done")}>
              Complete <span className="gp-count">{counts.done}</span>
            </button>
          </div>

          {gatedPhases.length > 1 && (
            <Menu positioning="below-start">
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-spend-sort-btn">
                  Phase: {activePhaseName ?? "All"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ phase: [phaseFilter] }} onCheckedValueChange={(_, d) => setPhaseFilter(d.checkedItems[0] ?? "")}>
                  <MenuItemRadio name="phase" value="">All phases</MenuItemRadio>
                  <MenuDivider />
                  {gatedPhases.map((pl) => (
                    <MenuItemRadio key={pl.phase.id} name="phase" value={pl.phase.id}>{pl.phase.name}</MenuItemRadio>
                  ))}
                </MenuList>
              </MenuPopover>
            </Menu>
          )}

          {(allRows.length > 5 || search) && (
            <FindBox label="Find item" value={search} onChange={setSearch} />
          )}

          <div className="gp-tab-head-acts gp-tab-filters-end">
            {canSchedule && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content="Workplan actions" relationship="label">
                    <Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="Workplan actions" />
                  </Tooltip>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => onAddPhase ? onAddPhase() : setAddingPhase(true)}>Add phase</MenuItem>
                  {phases.length > 0 && <MenuItem onClick={() => setSavingTemplate(true)}>Save as template</MenuItem>}
                  {phases.length > 0 && <MenuItem onClick={baseline}>Set baseline</MenuItem>}
                  {based && <MenuItem onClick={unbaseline}>Remove baseline</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
            )}
            {canSchedule && phases.length === 0 && (
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onAddPhase ? onAddPhase() : setAddingPhase(true)}>Add phase</Button>
            )}
            {canAddItem && !addingItem && (
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => setAddingItem(true)}>Add item</Button>
            )}
          </div>
        </div>

        {alerts}
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}

        {addingItem && canAddItem && defaultAddPhaseId && (
          <WorkplanQuickAdd
            openPhases={openGatedPhases}
            defaultPhaseId={defaultAddPhaseId}
            allCriteria={data.gateCriteria}
            onSave={(gate, existing, name, due) => {
              const out = addCriterion(gate, existing, name, tempId, { due: (due || undefined) as ISODay | undefined });
              run(`Item added to ${gateName(gate)}`, out);
              return out.ok;
            }}
            onCancel={() => setAddingItem(false)}
          />
        )}

        {!phases.length ? (
          <div className="gp-empty"><p>No phases yet.</p></div>
        ) : visibleRows.length > 0 ? (
          <div className="gp-workplan-table-wrap">
            <table className="gp-ledger-table gp-workplan-table" aria-label="Workplan">
              <thead>
                <tr>
                  <th className="gp-wp-col-chk" aria-label="Complete" />
                  <th>Item</th>
                  {showPhaseCol && <th className="gp-col-md">Phase</th>}
                  <th className="gp-col-lg">Owner</th>
                  <th className="gp-col-md">Route</th>
                  <th className="gp-col-md">FY</th>
                  <th className="gp-col-num">Estimate</th>
                  <th className="gp-col-date">Due</th>
                  <th className="gp-col-act" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <WorkplanTableRow
                    key={row.item.id}
                    ctx={ctx}
                    row={row}
                    admin={admin}
                    team={team}
                    run={run}
                    showPhaseCol={showPhaseCol}
                    selected={openWorkplanId === row.item.id}
                  />
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td />
                  <td>
                    {visibleRows.length} {visibleRows.length === 1 ? "item" : "items"}
                    {visibleOpenCount > 0 && <span className="gp-muted"> · {visibleOpenCount} open</span>}
                  </td>
                  {showPhaseCol && <td className="gp-col-md" />}
                  <td className="gp-col-lg" />
                  <td className="gp-col-md" />
                  <td className="gp-col-md" />
                  <td className="gp-col-num gp-num">{visibleEstimateTotal > 0 ? money(visibleEstimateTotal) : ""}</td>
                  <td className="gp-col-date" />
                  <td className="gp-col-act" />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <p className="gp-empty">{allRows.length === 0 ? "No workplan items yet." : "Nothing matches."}</p>
        )}
      </section>

      {addingPhase && <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAddingPhase(false)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {editGate && <GateForm ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/* ----------------------------------------------------- Workplan table row */

const reqClass = (status: number) =>
  status === CriterionStatus.Met ? "met" : status === CriterionStatus.NotMet ? "bad"
    : status === CriterionStatus.Waived ? "waived" : "open";

function WorkplanTableRow({ ctx, row, admin, team, run, showPhaseCol, selected }: {
  ctx: Ctx;
  row: WorkplanRowData;
  admin: boolean;
  team: string[];
  run: Run;
  showPhaseCol: boolean;
  selected: boolean;
}) {
  const { item: r, gate, phase, decided } = row;
  const editable = admin && !decided;
  const member = ctx.can("member", gate.projectId);
  const status = statusOf(r);
  const settled = isSettled(r);
  const act = requirementActions(gate, r, { admin, member });
  const who: Actor = { by: myName(ctx) ?? "", today: ctx.today };

  const label = parseLabel(r.category);
  const successCriteria = parseSuccessCriteriaItems(r.description);
  const criteriaDone = successCriteria.filter((c) => c.done).length;
  const updatesCount = itemUpdates(ctx.data.comments, CommentTarget.Requirement, r.id).length;
  const late = !settled && !!r.due && r.due < ctx.today;
  const openDetail = () => ctx.open({ type: "workplan", id: r.id });

  return (
    <tr className={"gp-ledger-row gp-wp-row is-" + reqClass(status) + (settled ? " is-closed" : "") + (selected ? " is-selected" : "")}>
      <td className="gp-wp-col-chk">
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
      </td>

      <td className="gp-td-main">
        <div className="gp-wp-title-line">
          {r.code && <span className="gp-comp-pill">{r.code}</span>}
          <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={openDetail}>
            <span className="gp-sb-title">
              {status === CriterionStatus.NotMet && <span className="gp-ov-req-flag">Incomplete · </span>}
              {status === CriterionStatus.Waived && <span className="gp-muted">Waived · </span>}
              {r.name}
            </span>
          </button>
          {label.text && <span className={"gp-req-cat" + (label.tone ? ` is-tone-${label.tone}` : "")}>{label.text}</span>}
          {r.waitingOnExternal && (
            <span className="gp-req-cat is-ext" aria-label="Waiting on external">
              <Clock12Regular aria-hidden="true" /> External
            </span>
          )}
        </div>
        {(successCriteria.length > 0 || updatesCount > 0 || r.documentUrl) && (
          <div className="gp-td-sub gp-wp-indicators">
            {successCriteria.length > 0 && (
              <span className="gp-wp-ind"><TaskListLtrRegular fontSize={14} aria-hidden="true" /> {criteriaDone}/{successCriteria.length}</span>
            )}
            {r.documentUrl && (
              <span className="gp-wp-ind"><Document16Regular fontSize={14} aria-hidden="true" /> Link</span>
            )}
            {updatesCount > 0 && (
              <span className="gp-wp-ind"><Comment16Regular fontSize={14} aria-hidden="true" /> {updatesCount}</span>
            )}
          </div>
        )}
        <div className="gp-td-sub gp-only-sm">
          {[showPhaseCol ? phase.phase.name : undefined, r.assignee, r.buildRoute !== undefined ? BUILD_ROUTE_LABEL[r.buildRoute] : undefined, r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : undefined].filter(Boolean).join(" · ")}
        </div>
      </td>

      {showPhaseCol && (
        <td className="gp-col-md gp-muted gp-wp-col-phase">{phase.phase.name}</td>
      )}

      <td className="gp-col-lg gp-wp-col-owner">
        <AssignMenu
          value={r.assignee}
          team={team}
          users={ctx.users}
          canAssign={editable}
          what={r.name}
          onAssign={(whoName) => run(whoName ? `${r.name} assigned to ${whoName}` : `${r.name} unassigned`, assignCriterion(gate, r, team, whoName))}
        />
      </td>

      <td className="gp-col-md gp-wp-col-route">
        {r.buildRoute !== undefined ? (
          <span className={"gp-route-tag" + (r.buildRoute === 100000003 ? " is-tbd" : "")}>
            {BUILD_ROUTE_LABEL[r.buildRoute]}
          </span>
        ) : (
          <span className="gp-muted">—</span>
        )}
      </td>

      <td className="gp-col-md gp-num gp-muted gp-wp-col-fy">
        {r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : "—"}
      </td>

      <td className="gp-col-num gp-num gp-wp-col-est">
        {r.estimate !== undefined ? money(r.estimate) : <span className="gp-muted">—</span>}
      </td>

      <td className={"gp-col-date gp-num" + (late ? " gp-cell-bad" : " gp-muted")}>
        {r.due ? `${fmtDay(r.due, true)}${late ? " · late" : ""}` : "—"}
      </td>

      <td className="gp-col-act">
        <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "workplan", id: r.id }} label={r.name} />
      </td>
    </tr>
  );
}

/* ----------------------------------------------------- Workplan quick-add */

function WorkplanQuickAdd({ openPhases, defaultPhaseId, allCriteria, onSave, onCancel }: {
  openPhases: (PhasePlan & { gate: Gate })[];
  defaultPhaseId: string;
  allCriteria: GateRequirement[];
  onSave(gate: Gate, existing: GateRequirement[], name: string, due: string): boolean;
  onCancel(): void;
}) {
  const [name, setName] = useState("");
  const [phaseId, setPhaseId] = useState(defaultPhaseId);
  const [due, setDue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const selected = openPhases.find((p) => p.phase.id === phaseId) ?? openPhases[0];

  const submit = () => {
    if (!name.trim() || !selected) return;
    const existing = allCriteria.filter((c) => c.gateId === selected.gate.id);
    if (onSave(selected.gate, existing, name, due)) {
      setName("");
      setDue("");
      inputRef.current?.focus();
    }
  };

  return (
    <form className="gp-check-quickadd gp-workplan-quickadd" aria-label="New workplan item" onSubmit={(e) => { e.preventDefault(); submit(); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <Input ref={inputRef} size="small" autoFocus className="gp-check-quickadd-name" placeholder="Workplan item" aria-label="Workplan item"
        value={name} onChange={(_, d) => setName(d.value)} />
      {openPhases.length > 1 && (
        <Dropdown
          size="small"
          className="gp-workplan-phase-pick"
          aria-label="Phase"
          value={selected?.phase.name ?? ""}
          selectedOptions={selected ? [selected.phase.id] : []}
          onOptionSelect={(_, d) => d.optionValue && setPhaseId(d.optionValue)}
        >
          {openPhases.map((p) => <Option key={p.phase.id} value={p.phase.id} text={p.phase.name}>{p.phase.name}</Option>)}
        </Dropdown>
      )}
      <Input size="small" type="date" className="gp-check-form-due" aria-label="Due date"
        value={due} onChange={(_, d) => setDue(d.value)} />
      <Button size="small" appearance="primary" type="submit" disabled={!name.trim()}>Add</Button>
      <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
    </form>
  );
}
