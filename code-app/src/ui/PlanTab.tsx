/** A project's Workplan: one unified ledger table matching Spending and Log.
 *  - Toolbar: .gp-seg filter (All | Open | Complete), Phase menu, FindBox (at SEARCH_FROM), actions + New item (opens DetailsSheet).
 *  - Table: full-width .gp-ledger-table with ShowAll/pageOf pagination, read-only Owner column, and DetailsSheet on click. */
import {
  Button, Checkbox, Menu, MenuDivider, MenuItem, MenuItemRadio, MenuList, MenuPopover, MenuTrigger,
  MessageBar, MessageBarBody, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, CheckmarkCircle16Filled, ChevronDown16Regular, Circle16Regular, Clock12Regular,
  Comment16Regular, Dismiss12Regular, DismissCircle16Filled, Document16Regular, MoreHorizontal16Regular, Open12Regular,
  Person16Regular, SubtractCircle16Filled, TaskListLtrRegular
} from "@fluentui/react-icons";
import { useMemo, useState, type ReactNode } from "react";
import {
  BUILD_ROUTE_LABEL, CommentTarget, CRITERION_LABEL, CriterionStatus
} from "../domain/choices.ts";
import { isWorkplanItemOpen } from "../domain/components.ts";
import { fiscalLabel, fmtDay } from "../domain/dates.ts";
import { matchesSearch, pageOf, SEARCH_FROM, TABLE_PAGE } from "../domain/list.ts";
import { itemUpdates } from "../domain/project.ts";
import {
  isSettled, markRequirement, parseLabel, parseSuccessCriteriaItems,
  requirementActions, statusOf, type Actor
} from "../domain/requirements.ts";
import { clearBaseline, hasBaseline, setBaseline } from "../domain/setup.ts";
import { gateName, sortCriteria, type Outcome, type PhasePlan, type Programme } from "../domain/stageGate.ts";
import type { Gate, GateRequirement, Project, User } from "../domain/types.ts";
import type { Ctx } from "./ctx.ts";
import { FindBox, ItemLink, money, Person, ShowAll, useShowAll } from "./bits.tsx";
import { inspectorOfRoute } from "./route.ts";
import { AddPhaseForm, ConfirmDialog, SaveTemplateDialog } from "./setupForms.tsx";
import { linkName, myName, safeHref } from "./Requirements.tsx";

type Confirm = { title: string; body?: string; action: string; run(): void };
export type WorkplanStatusFilter = "open" | "done" | "all";
export type WorkplanSort = "phase" | "due" | "estimate" | "name";
export type Run = (label: string, o: Outcome, need?: "customizer" | "admin" | "member") => void;

function phaseGroupStatus(pl: PhasePlan): { label: string; tone: "ok" | "warn" | "bad" | "info" | "muted" } {
  const s = pl.assessment?.state;
  if (s === "passed") return { label: "Passed", tone: "ok" };
  if (s === "conditional") return { label: "Passed with conditions", tone: "warn" };
  if (s === "failed") return { label: "Failed", tone: "bad" };
  if (s === "hold") return { label: "On hold", tone: "bad" };
  if (s === "overdue") return { label: "Overdue", tone: "bad" };
  if (s === "in-review") return { label: "In review", tone: "info" };
  if (pl.locked) return { label: "Locked", tone: "muted" };
  return { label: "Active", tone: "info" };
}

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
}

export function PlanTab({
  ctx, project, programme, alerts,
  filter: propFilter, onFilter, phaseFilter: propPhase, onPhaseFilter, search: propSearch, onSearch,
  onAddPhase, onNewItem
}: {
  ctx: Ctx; project: Project; programme: Programme; alerts?: ReactNode;
  filter?: WorkplanStatusFilter; onFilter?(f: WorkplanStatusFilter): void;
  phaseFilter?: string; onPhaseFilter?(p: string): void;
  search?: string; onSearch?(s: string): void;
  onAddPhase?(): void; onNewItem?(defaultPhaseId?: string): void;
}) {
  const { data } = ctx;
  const admin = ctx.can("admin");
  const canSchedule = ctx.can("customizer");
  const [localFilter, setLocalFilter] = useState<WorkplanStatusFilter>("all");
  const statusFilter = onFilter ? (propFilter ?? "all") : localFilter;
  const setStatusFilter = onFilter ?? setLocalFilter;
  const [localPhase, setLocalPhase] = useState("");
  const phaseFilter = onPhaseFilter ? (propPhase ?? "") : localPhase;
  const setPhaseFilter = onPhaseFilter ?? setLocalPhase;
  const [localSearch, setLocalSearch] = useState("");
  const search = onSearch ? (propSearch ?? "") : localSearch;
  const setSearch = onSearch ?? setLocalSearch;
  const [sort, setSort] = useState<WorkplanSort>("phase");

  const [addingPhase, setAddingPhase] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>();
  const phases = programme.phases;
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
      for (const item of list) out.push({ item, gate: g, phase: pl });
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
    const filtered = phaseScopedRows.filter((row) => {
      if (statusFilter === "open" && !isWorkplanItemOpen(row.item)) return false;
      if (statusFilter === "done" && isWorkplanItemOpen(row.item)) return false;
      if (search && !matchesSearch(search, [
        row.item.code, row.item.name, row.item.assignee, row.phase.phase.name,
        parseLabel(row.item.category).text,
        row.item.buildRoute !== undefined ? BUILD_ROUTE_LABEL[row.item.buildRoute] : undefined
      ])) return false;
      return true;
    });
    if (sort === "phase") return filtered;
    const copy = [...filtered];
    if (sort === "due") {
      copy.sort((a, b) => (a.item.due ?? "9999-99-99").localeCompare(b.item.due ?? "9999-99-99") || a.item.name.localeCompare(b.item.name));
    } else if (sort === "estimate") {
      copy.sort((a, b) => (b.item.estimate ?? -1) - (a.item.estimate ?? -1) || a.item.name.localeCompare(b.item.name));
    } else if (sort === "name") {
      copy.sort((a, b) => a.item.name.localeCompare(b.item.name));
    }
    return copy;
  }, [phaseScopedRows, statusFilter, search, sort]);

  const [showAll, onShowAll] = useShowAll(statusFilter, phaseFilter, search, sort);
  const { shown, more } = pageOf(visibleRows, showAll, TABLE_PAGE);

  const groupedByPhase = sort === "phase" && !phaseFilter;
  const phaseGroups = useMemo(() => {
    if (!groupedByPhase) return [];
    const groups: { phase: PhasePlan; gate: Gate; rows: WorkplanRowData[] }[] = [];
    const byId = new Map<string, { phase: PhasePlan; gate: Gate; rows: WorkplanRowData[] }>();
    for (const row of shown) {
      let g = byId.get(row.phase.phase.id);
      if (!g) {
        g = { phase: row.phase, gate: row.gate, rows: [] };
        byId.set(row.phase.phase.id, g);
        groups.push(g);
      }
      g.rows.push(row);
    }
    return groups;
  }, [groupedByPhase, shown]);

  const visibleOpenCount = useMemo(() => visibleRows.filter((r) => isWorkplanItemOpen(r.item)).length, [visibleRows]);
  const visibleEstimateTotal = useMemo(
    () => visibleRows.reduce((s, r) => s + (r.item.estimate ?? 0), 0),
    [visibleRows]
  );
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

  const canAddItem = admin && openGatedPhases.length > 0 && !!onNewItem;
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

          {activePhaseName && (
            <button type="button" className="gp-filter-chip" onClick={() => setPhaseFilter("")}>
              {activePhaseName} <Dismiss12Regular aria-hidden="true" />
            </button>
          )}

          {(allRows.length > SEARCH_FROM || search) && (
            <FindBox label="Find" value={search} onChange={setSearch} />
          )}

          {visibleRows.length > 1 && (
            <Menu positioning="below-end">
              <MenuTrigger disableButtonEnhancement>
                <Button size="small" appearance="subtle" icon={<ChevronDown16Regular />} iconPosition="after" className="gp-spend-sort-btn">
                  Sort: {sort === "phase" ? "Phase" : sort === "due" ? "Due" : sort === "estimate" ? "Estimate" : "Name (A–Z)"}
                </Button>
              </MenuTrigger>
              <MenuPopover>
                <MenuList checkedValues={{ sort: [sort] }} onCheckedValueChange={(_, d) => setSort(d.checkedItems[0] as WorkplanSort)}>
                  <MenuItemRadio name="sort" value="phase">Phase order</MenuItemRadio>
                  <MenuItemRadio name="sort" value="due">Due date</MenuItemRadio>
                  <MenuItemRadio name="sort" value="estimate">Largest estimate</MenuItemRadio>
                  <MenuItemRadio name="sort" value="name">Name (A–Z)</MenuItemRadio>
                </MenuList>
              </MenuPopover>
            </Menu>
          )}

          <div className="gp-tab-head-acts gp-tab-filters-end">
            {based && <span className="gp-wp-baseline-tag">Baseline set</span>}
            {canSchedule && phases.length > 0 && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Tooltip content="Workplan actions" relationship="label">
                    <Button size="small" appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="Workplan actions" />
                  </Tooltip>
                </MenuTrigger>
                <MenuPopover><MenuList>
                  <MenuItem onClick={() => onAddPhase ? onAddPhase() : setAddingPhase(true)}>Add phase</MenuItem>
                  <MenuItem onClick={() => setSavingTemplate(true)}>Save as template</MenuItem>
                  <MenuItem onClick={baseline}>Set baseline</MenuItem>
                  {based && <MenuItem onClick={unbaseline}>Remove baseline</MenuItem>}
                </MenuList></MenuPopover>
              </Menu>
            )}
            {canSchedule && phases.length === 0 && (
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onAddPhase ? onAddPhase() : setAddingPhase(true)}>Add phase</Button>
            )}
            {canAddItem && (
              <Button size="small" appearance="primary" icon={<Add16Regular />} onClick={() => onNewItem(defaultAddPhaseId)}>New item</Button>
            )}
          </div>
        </div>

        {alerts}
        {programme.warnings.length > 0 && (
          <MessageBar intent="warning" layout="multiline" className="gp-plan-warn">
            <MessageBarBody>{programme.warnings.map((w) => <div key={w}>{w}</div>)}</MessageBarBody>
          </MessageBar>
        )}

        {!phases.length ? (
          <p className="gp-empty">No phases yet.</p>
        ) : shown.length > 0 ? (
          <>
            <div className="gp-workplan-table-wrap">
              <table className="gp-ledger-table gp-workplan-table" aria-label="Workplan">
                <thead>
                  <tr>
                    <th className="gp-wp-col-chk" aria-label="Complete" />
                    <th>Item</th>
                    <th className="gp-col-lg gp-wp-col-owner">Owner</th>
                    <th className="gp-col-md gp-wp-col-link">Link</th>
                    <th className="gp-col-md gp-wp-col-route">Build plan</th>
                    <th className="gp-col-md gp-wp-col-fy">FY</th>
                    <th className="gp-col-num gp-wp-col-est">Estimate</th>
                    <th className="gp-col-date">Due</th>
                    <th className="gp-col-act" aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {groupedByPhase ? phaseGroups.flatMap((grp) => {
                    const st = phaseGroupStatus(grp.phase);
                    const openN = grp.rows.filter((r) => isWorkplanItemOpen(r.item)).length;
                    return [
                      <tr key={`grp:${grp.phase.phase.id}`} className="gp-sheet-grouphead gp-wp-grouphead">
                        <td colSpan={9}>
                          <div className="gp-wp-groupbar">
                            <button
                              type="button"
                              className="gp-wp-group-btn"
                              onClick={() => ctx.open({ type: "gate", id: grp.gate.id })}
                            >
                              <span className="gp-sc-strong">{grp.phase.phase.name}</span>
                              <span className={"gp-wp-gate-pill is-" + st.tone}>{st.label}</span>
                            </button>
                            <span className="gp-muted gp-wp-group-meta">
                              {grp.rows.length} {grp.rows.length === 1 ? "item" : "items"}
                              {openN > 0 ? ` · ${openN} open` : ""}
                            </span>
                          </div>
                        </td>
                      </tr>,
                      ...grp.rows.map((row) => (
                        <WorkplanTableRow
                          key={row.item.id}
                          ctx={ctx}
                          row={row}
                          run={run}
                          showPhaseSub={false}
                          selected={openWorkplanId === row.item.id}
                        />
                      ))
                    ];
                  }) : shown.map((row) => (
                    <WorkplanTableRow
                      key={row.item.id}
                      ctx={ctx}
                      row={row}
                      run={run}
                      showPhaseSub={!phaseFilter}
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
                    <td className="gp-col-lg" />
                    <td className="gp-col-md" />
                    <td className="gp-col-md" />
                    <td className="gp-col-md" />
                    <td className="gp-col-num gp-num">{visibleEstimateTotal > 0 ? money(visibleEstimateTotal) : ""}</td>
                    <td className="gp-col-date" />
                    <td className="gp-col-act" />
                  </tr>
                </tfoot>
              </table>
            </div>
            <ShowAll more={more} total={visibleRows.length} onShow={onShowAll} />
          </>
        ) : (
          <p className="gp-empty">{search ? "Nothing matches." : allRows.length === 0 ? "Nothing here." : "Nothing matches."}</p>
        )}
      </section>

      {addingPhase && <AddPhaseForm ctx={ctx} project={project} onCancel={() => setAddingPhase(false)} />}
      {savingTemplate && <SaveTemplateDialog ctx={ctx} project={project} onCancel={() => setSavingTemplate(false)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
    </div>
  );
}

/* ----------------------------------------------------- Workplan table row */

const reqClass = (status: number) =>
  status === CriterionStatus.Met ? "met" : status === CriterionStatus.NotMet ? "bad"
    : status === CriterionStatus.Waived ? "waived" : "open";

function WorkplanTableRow({ ctx, row, run, showPhaseSub, selected }: {
  ctx: Ctx;
  row: WorkplanRowData;
  run: Run;
  showPhaseSub: boolean;
  selected: boolean;
}) {
  const { item: r, gate, phase } = row;
  const admin = ctx.can("admin");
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
  const docHref = r.documentUrl ? safeHref(r.documentUrl) : undefined;
  const docLabel = r.documentUrl ? linkName(r.documentUrl) : undefined;
  const openDetail = () => ctx.open({ type: "workplan", id: r.id });
  const rowAriaLabel = [
    r.code ? `${r.code} ${r.name}` : r.name,
    phase.phase.name,
    CRITERION_LABEL[status],
    r.due ? `due ${fmtDay(r.due, true)}` : undefined
  ].filter(Boolean).join(", ");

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
      </td>

      <td className="gp-td-main">
        <div className="gp-wp-title-line">
          {r.code && <span className="gp-comp-pill">{r.code}</span>}
          <button type="button" className="gp-sb-rowbtn gp-ledger-title-btn" onClick={openDetail} aria-label={rowAriaLabel}>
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
        {(showPhaseSub || successCriteria.length > 0 || updatesCount > 0) && (
          <div className="gp-td-sub gp-wp-indicators">
            {showPhaseSub && <span className="gp-wp-ind">{phase.phase.name}</span>}
            {successCriteria.length > 0 && (
              <span className="gp-wp-ind"><TaskListLtrRegular fontSize={14} aria-hidden="true" /> {criteriaDone}/{successCriteria.length}</span>
            )}
            {updatesCount > 0 && (
              <span className="gp-wp-ind"><Comment16Regular fontSize={14} aria-hidden="true" /> {updatesCount}</span>
            )}
          </div>
        )}
        <div className="gp-td-sub gp-only-sm">
          {[phase.phase.name, r.assignee, r.buildRoute !== undefined ? BUILD_ROUTE_LABEL[r.buildRoute] : undefined, r.targetFy !== undefined ? fiscalLabel(r.targetFy, true) : undefined].filter(Boolean).join(" · ")}
        </div>
      </td>

      <td className="gp-col-lg gp-wp-col-owner">
        {r.assignee ? <Person name={r.assignee} users={ctx.users} size={16} className="gp-muted" /> : <span className="gp-muted">—</span>}
      </td>

      <td className="gp-col-md gp-wp-col-link">
        {docHref ? (
          <a
            className="gp-wp-doc-link"
            href={docHref}
            target="_blank"
            rel="noopener noreferrer"
            title={`${docLabel} (${r.documentUrl})`}
          >
            <Document16Regular aria-hidden="true" />
            <span>{docLabel}</span>
            <Open12Regular aria-hidden="true" />
          </a>
        ) : (
          <span className="gp-muted">—</span>
        )}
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

      <td className={"gp-col-date" + (late ? " gp-cell-bad" : " gp-muted")}>
        {r.due ? `${fmtDay(r.due, true)}${late ? " · late" : ""}` : "—"}
      </td>

      <td className="gp-col-act">
        <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "workplan", id: r.id }} label={r.name} />
      </td>
    </tr>
  );
}
