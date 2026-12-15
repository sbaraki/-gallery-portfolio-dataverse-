/** A project's Workplan: one unified list of deliverables and checklist items across phases.
 *  The top PhaseTrack bar handles phase status, dates, and gate decisions; Workplan focuses on the work. */
import {
  Button, Dropdown, Input, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger,
  MessageBar, MessageBarBody, Option, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, MoreHorizontal16Regular, Person16Regular } from "@fluentui/react-icons";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { isWorkplanItemOpen } from "../domain/components.ts";
import { addCriterion, assignableNames, clearBaseline, hasBaseline, setBaseline } from "../domain/setup.ts";
import { gateName, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import { tempId } from "../data/store.ts";
import type { Gate, GateRequirement, ISODay, Project, User } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { money, Person } from "./bits.tsx";
import { AddPhaseForm, ConfirmDialog, GateForm, SaveTemplateDialog } from "./setupForms.tsx";
import { ChecklistRow } from "./Requirements.tsx";

type Confirm = { title: string; body?: string; action: string; run(): void };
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
  if (!canAssign) return value ? <span className="gp-assign is-ro"><Person name={value} users={users} size={16} /></span> : null;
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

interface WorkplanRow {
  item: GateRequirement;
  gate: Gate;
  phase: PhasePlan;
  allInGate: GateRequirement[];
  indexInGate: number;
  decided: boolean;
}

export function PlanTab({ ctx, project, programme, alerts, onAddPhase, onEditGate: _onEditGate }: {
  ctx: Ctx; project: Project; programme: Programme; alerts?: ReactNode;
  onAddPhase?(): void; onEditGate?(gate: Gate): void;
}) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const canSchedule = ctx.can("customizer");
  const [phaseFilter, setPhaseFilter] = useState<string>();
  const [openOnly, setOpenOnly] = useState(false);
  const [addingItem, setAddingItem] = useState(false);
  const [addingPhase, setAddingPhase] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [editGate, setEditGate] = useState<Gate>();
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
  const team = useMemo(() => assignableNames(data, project.id), [data, project.id]);
  const run = runner(ctx);

  const gatedPhases = useMemo(
    () => phases.filter((pl): pl is PhasePlan & { gate: Gate } => !!pl.gate),
    [phases]
  );

  const openGatedPhases = useMemo(
    () => gatedPhases.filter((pl) => !(pl.assessment?.open || pl.assessment?.state === "failed")),
    [gatedPhases]
  );

  const allRows = useMemo<WorkplanRow[]>(() => {
    const out: WorkplanRow[] = [];
    for (const pl of gatedPhases) {
      const g = pl.gate;
      const list = sortCriteria(data.gateCriteria.filter((c) => c.gateId === g.id));
      const decided = !!(pl.assessment?.open || pl.assessment?.state === "failed");
      list.forEach((item, idx) => {
        out.push({ item, gate: g, phase: pl, allInGate: list, indexInGate: idx, decided });
      });
    }
    return out;
  }, [gatedPhases, data.gateCriteria]);

  const visibleRows = useMemo(() => {
    return allRows.filter((row) => {
      if (phaseFilter && row.phase.phase.id !== phaseFilter) return false;
      if (openOnly && !isWorkplanItemOpen(row.item)) return false;
      return true;
    });
  }, [allRows, phaseFilter, openOnly]);

  const visibleEstimateTotal = useMemo(
    () => visibleRows.reduce((s, r) => s + (r.item.estimate ?? 0), 0),
    [visibleRows]
  );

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
        <div className="gp-tab-head">
          <div className="gp-workplan-filters" role="group" aria-label="Filter workplan">
            <button
              type="button"
              className={"gp-comp-filter-pill" + (!phaseFilter ? " is-active" : "")}
              aria-pressed={!phaseFilter}
              onClick={() => setPhaseFilter(undefined)}
            >
              All <span className="gp-count">{allRows.length}</span>
            </button>
            {gatedPhases.map((pl) => {
              const count = allRows.filter((r) => r.phase.phase.id === pl.phase.id).length;
              return (
                <button
                  key={pl.phase.id}
                  type="button"
                  className={"gp-comp-filter-pill" + (phaseFilter === pl.phase.id ? " is-active" : "")}
                  aria-pressed={phaseFilter === pl.phase.id}
                  onClick={() => setPhaseFilter(phaseFilter === pl.phase.id ? undefined : pl.phase.id)}
                >
                  <span>{pl.phase.name}</span>
                  {count > 0 && <span className="gp-count">{count}</span>}
                </button>
              );
            })}
            <button
              type="button"
              className={"gp-comp-filter-pill" + (openOnly ? " is-active" : "")}
              aria-pressed={openOnly}
              onClick={() => setOpenOnly((v) => !v)}
            >
              Open only
            </button>
          </div>

          <div className="gp-tab-head-acts">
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
          <div className="gp-reqs">
            <ul className="gp-req-list">
              {visibleRows.map(({ item, gate, phase, allInGate, indexInGate, decided }) => (
                <ChecklistRow
                  key={item.id}
                  ctx={ctx}
                  gate={gate}
                  r={item}
                  first={indexInGate === 0}
                  last={indexInGate === allInGate.length - 1}
                  all={allInGate}
                  admin={admin}
                  editable={admin && !decided}
                  reorder={!!phaseFilter && !openOnly}
                  team={team}
                  run={run}
                  phaseBadge={!phaseFilter ? phase.phase.name : undefined}
                />
              ))}
            </ul>
            {visibleEstimateTotal > 0 && (
              <div className="gp-workplan-foot">
                <span className="gp-muted">Estimates total</span>
                <strong className="gp-num">{money(visibleEstimateTotal)}</strong>
              </div>
            )}
          </div>
        ) : (
          <p className="gp-empty">{allRows.length === 0 ? "No workplan items yet." : "No items match this filter."}</p>
        )}
      </section>

      {addingPhase && <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAddingPhase(false)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {editGate && <GateForm ctx={ctx} gate={editGate} onCancel={() => setEditGate(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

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
