/** Portfolio → Assignments: everyone's work across projects in one list — gate decisions, requirements, milestones,
 *  RAID items and spending requests — with status views, admin saved views (Needs approval, RAID alerts), filter
 *  popover with removable chips, and inline triage actions. Rules: domain/assignments.ts. */
import {
  Button, Dropdown, Option, OptionGroup, Popover, PopoverSurface, PopoverTrigger,
  Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow
} from "@fluentui/react-components";
import { Dismiss12Regular, Filter16Regular } from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { myProjectIds } from "../domain/access.ts";
import {
  assignmentCounts, assignments, dueText, filterAssignments, KIND_LABEL, KIND_PLURAL, owners, STATUS_TABS,
  type Assignment, type AssignmentKind, type OwnerFilter, type OwnerLoad, type StatusFilter
} from "../domain/assignments.ts";
import { PRIORITY_LABEL, Priority, RAID_TYPE_LABEL } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { matchesSearch, pageOf, TABLE_PAGE } from "../domain/list.ts";
import { approvalActions, budgetOf, nextReference, projectView, spentOf, type ProjectView } from "../domain/project.ts";
import { isFiltered } from "../domain/roadmap.ts";
import { indexPortfolio, planProject, type GateState } from "../domain/stageGate.ts";
import type { Expense, ExpenseLine, Portfolio } from "../domain/types.ts";
import { FindBox, ShowAll, money, rowActivate, useShowAll } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { ExpenseForm, ExpenseLineForm } from "./forms.tsx";
import { GateMark } from "./GateMark.tsx";
import { RequestMenu } from "./RequestMenu.tsx";
import { myName } from "./Requirements.tsx";
import type { AssignmentsView } from "./route.ts";
import { category, DecisionDialogs, RequestPanel, StageCell } from "./SpendingTab.tsx";

/** Every assignment in the (filtered or unfiltered) portfolio. */
export function useAssignments(ctx: Ctx, data: Portfolio): Assignment[] {
  return useMemo(() => {
    const ix = indexPortfolio(data);
    return assignments(data, data.projects.map((p) => planProject(p, ix, ctx.today)), ctx.today);
  }, [data, ctx.today]);
}

type StatusTab = Exclude<StatusFilter, "all">;
type AssignTab = StatusTab | AssignmentsView;

const KINDS: AssignmentKind[] = ["gate", "requirement", "milestone", "raid", "request"];
const STATE_PILL: Record<Assignment["state"], string> = { todo: "is-neutral", review: "is-info", returned: "is-bad", done: "is-ok" };
const GATE_PILL: Partial<Record<GateState, string>> = { hold: "is-bad", failed: "is-bad", overdue: "is-bad", passed: "is-ok", conditional: "is-ok" };
const VIEW_LABEL: Record<AssignTab, string> = {
  todo: "To do", overdue: "Overdue", review: "Waiting", done: "Done",
  "needs-approval": "Needs approval", "raid-alerts": "RAID alerts"
};
/** What an empty list says, per status tab: each names its own state instead of a bare "None." */
const EMPTY_TAB: Record<StatusTab, string> = { todo: "Nothing to do.", overdue: "Nothing overdue.", review: "Nothing waiting.", done: "Nothing done yet." };

/** Work that leads to a gate sits under the gate's row, when the gate is in the list too; the rest stands alone. */
function grouped(rows: Assignment[]): { row: Assignment; child: boolean }[] {
  const gates = new Set(rows.filter((x) => x.kind === "gate").map((x) => x.gateId));
  const groups = new Map<string, Assignment[]>();
  for (const x of rows) {
    const key = x.gateId && gates.has(x.gateId) ? "g:" + x.gateId : x.key;
    groups.set(key, [...(groups.get(key) ?? []), x]);
  }
  return [...groups.values()].flatMap((g) => {
    const head = g.find((x) => x.kind === "gate");
    return head ? [{ row: head, child: false }, ...g.filter((x) => x !== head).map((row) => ({ row, child: true }))] : g.map((row) => ({ row, child: false }));
  });
}

export function AssignmentsTab({
  ctx, list, unfiltered, assignView, mine
}: {
  ctx: Ctx; list: Assignment[]; unfiltered: Assignment[]; assignView?: AssignmentsView; mine?: boolean;
}) {
  const me = myName(ctx);
  const isAdmin = ctx.can("admin");
  const [stored, setStatus] = useRemembered<StatusTab>("gp.assign.status", "todo");
  const status: StatusTab = (STATUS_TABS as string[]).includes(stored) ? stored : "todo";
  const activeView: AssignTab = isAdmin && assignView ? assignView : status;
  const isAdminView = activeView === "needs-approval" || activeView === "raid-alerts";

  const [who, setWho] = useRemembered<string>("gp.assign.who", "all");
  useEffect(() => {
    if (mine && me) setWho("me");
  }, [mine, me, setWho]);
  useEffect(() => {
    if (assignView) setWho("all");
  }, [assignView, setWho]);

  const [kind, setKind] = useRemembered<string>("gp.assign.kind", "all");
  const [search, setSearch] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);

  const [deciding, setDeciding] = useState<{ expense: Expense; kind: "draft" | "approve" | "return"; project: ProjectView }>();
  const [openReq, setOpenReq] = useState<{ expenseId: string; projectId: string }>();
  const [expEdit, setExpEdit] = useState<{ expense: Expense; projectId: string }>();
  const [lineEdit, setLineEdit] = useState<{ expense: Expense; line?: ExpenseLine }>();

  const tabListRef = useRef<HTMLDivElement>(null);
  const adminChipsRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!assignView && !mine) return;
    const raf = requestAnimationFrame(() => {
      const active = document.activeElement;
      const home = tabListRef.current?.contains(active) || adminChipsRef.current?.contains(active);
      if (!active || active === document.body || !home) {
        // An admin view lands on its chip (the tabs stay the four status views); a member landing on their tab.
        const el = isAdmin && assignView
          ? (adminChipsRef.current?.querySelector<HTMLElement>("button[aria-pressed=\"true\"]")
            ?? adminChipsRef.current?.querySelector<HTMLElement>("button"))
          : tabListRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
        el?.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [assignView, mine, isAdmin]);

  const owner: OwnerFilter = who === "all" ? { kind: "all" } : who === "none" ? { kind: "none" } : { kind: "person", name: who === "me" ? me ?? "" : who };
  const kinds = !isAdminView && KINDS.includes(kind as AssignmentKind) ? [kind as AssignmentKind] : undefined;

  const { people, approvers } = useMemo(() => owners(isAdminView ? unfiltered : list), [isAdminView, unfiltered, list]);

  // Admin saved views read the unfiltered portfolio so a roadmap filter never hides pending approvals or RAID alerts.
  const needsApprovalAll = useMemo(
    () => unfiltered.filter((x) => x.kind === "request" && x.state === "review"),
    [unfiltered]
  );
  const raidAlertsAll = useMemo(
    () => unfiltered.filter((x) => x.kind === "raid" && !!x.alert),
    [unfiltered]
  );

  // The counts on the 4 status tabs follow the person and kind chosen, so "Overdue 3" means theirs.
  const scoped = useMemo(() => filterAssignments(list, { status: "all", owner, kinds }), [list, who, kind, me, isAdminView]);
  const counts = assignmentCounts(scoped);

  const baseRows = useMemo(() => {
    if (activeView === "needs-approval") return filterAssignments(needsApprovalAll, { status: "all", owner });
    if (activeView === "raid-alerts") return filterAssignments(raidAlertsAll, { status: "all", owner });
    return filterAssignments(scoped, { status: activeView, owner: { kind: "all" } });
  }, [activeView, needsApprovalAll, raidAlertsAll, scoped, owner]);

  const rows = useMemo(
    () => grouped(baseRows.filter((x) => matchesSearch(search, [x.name, x.project, x.partOf, x.owner]))),
    [baseRows, search]
  );
  const [showAll, onShowAll] = useShowAll(activeView, who, kind, search, ctx.filter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);

  const expenseById = useMemo(() => new Map(ctx.data.expenses.map((e) => [e.id, e])), [ctx.data.expenses]);
  const raidById = useMemo(() => new Map(ctx.data.raidItems.map((r) => [r.id, r])), [ctx.data.raidItems]);
  const lineCountByExpense = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of ctx.data.expenseLines) m.set(l.expenseId, (m.get(l.expenseId) ?? 0) + 1);
    return m;
  }, [ctx.data.expenseLines]);
  const projectViews = useMemo(() => {
    const m = new Map<string, ProjectView>();
    for (const p of ctx.data.projects) m.set(p.id, projectView(ctx.data, p, ctx.today));
    return m;
  }, [ctx.data, ctx.today]);
  // The viewer's own projects: what the empty state offers when nothing is assigned to them.
  const myProjects = useMemo(() => {
    const ids = myProjectIds(ctx.data, ctx.me);
    return ctx.data.projects.filter((p) => ids.has(p.id));
  }, [ctx.data, ctx.me]);

  const whoText = who === "all" ? "Everyone" : who === "none" ? "Unassigned" : who === "me" ? `Me${me ? ` (${me})` : ""}` : who;
  const kindText = kinds ? KIND_PLURAL[kinds[0]] : "All kinds";
  const activeFilters = (who !== "all" ? 1 : 0) + (kinds ? 1 : 0);
  const showActionsCol = activeView === "needs-approval" || (isAdmin && shown.some(({ row }) => row.kind === "request"));

  const onSelectView = (v: AssignTab) => {
    const f = isFiltered(ctx.filter) ? ctx.filter : undefined;
    if (v === "needs-approval" || v === "raid-alerts") {
      ctx.go({ view: "portfolio", tab: "assignments", assignView: v, filter: f });
    } else {
      setStatus(v);
      if (assignView) ctx.go({ view: "portfolio", tab: "assignments", filter: f });
    }
  };

  return (
    <>
      {isAdminView && (isFiltered(ctx.filter) || who !== "all") && (
        <div className="gp-scope-banner" role="note">
          {/* The admin views read the unfiltered portfolio; the Who filter is the one that still narrows them. */}
          <span><b>All-portfolio {VIEW_LABEL[activeView].toLowerCase()}</b> — showing work across every site so your filter never hides waiting items{who !== "all" && "; your Who filter still applies"}.</span>
          {isFiltered(ctx.filter) && <Button size="small" appearance="subtle" onClick={() => ctx.setFilter({})}>Clear filter</Button>}
        </div>
      )}
      <section className="gp-panel gp-panel-flush gp-assignments" aria-label="Assignments">
        <div className="gp-tabletools">
          <TabList ref={tabListRef} size="small" selectedValue={activeView} onTabSelect={(_, d) => onSelectView(d.value as AssignTab)} aria-label="Saved views">
            {/* Each counted tab announces label and count as one string; the visible count is presentation of it. */}
            {STATUS_TABS.map((t) => (
              <Tab key={t} value={t} aria-label={`${VIEW_LABEL[t as StatusTab]}, ${counts[t as keyof typeof counts]}`}>
                {VIEW_LABEL[t as StatusTab]} <span className="gp-tabcount" aria-hidden="true">{counts[t as keyof typeof counts]}</span>
              </Tab>
            ))}
          </TabList>
          <span className="gp-spacer" />
          {/* The admin views are apart from the tabs on purpose: quiet count chips (the roadmap strip's pattern),
              not a fifth and sixth tab — their scope differs (they read the unfiltered portfolio). */}
          {isAdmin && (
            <span className="gp-assign-adminviews" ref={adminChipsRef} role="group" aria-label="Admin saved views">
              {(["needs-approval", "raid-alerts"] as const).map((v) => {
                const n = v === "needs-approval" ? needsApprovalAll.length : raidAlertsAll.length;
                return (
                  <button key={v} type="button" className={"gp-strip-navchip" + (activeView === v ? " is-selected" : "")}
                    aria-pressed={activeView === v} aria-label={`${VIEW_LABEL[v]}, ${n}`} onClick={() => onSelectView(v)}>
                    {VIEW_LABEL[v]} <span className={"gp-tabcount" + (n ? (v === "needs-approval" ? " is-due" : " is-bad") : "")} aria-hidden="true">{n}</span>
                  </button>
                );
              })}
            </span>
          )}
          <span className="gp-spacer" />
          <Popover open={filterOpen} onOpenChange={(_, d) => setFilterOpen(d.open)} positioning="below-end">
            <PopoverTrigger disableButtonEnhancement>
              <Button appearance="subtle" size="small" icon={<Filter16Regular />}
                className={"gp-view-trigger" + (activeFilters > 0 ? " has-custom" : "")}>
                Filter{activeFilters > 0 ? ` (${activeFilters})` : ""}
              </Button>
            </PopoverTrigger>
            <PopoverSurface className="gp-viewpop" aria-label="Filter assignments">
              <div className="gp-viewpop-sec">
                <span className="gp-viewpop-label" id="gp-assign-who-label">Who</span>
                <Dropdown size="small" className="gp-filter" aria-labelledby="gp-assign-who-label" value={whoText} selectedOptions={[who]}
                  button={{ children: <span className="gp-filter-value">{whoText}</span> }}
                  onOptionSelect={(_, d) => setWho(d.optionValue ?? "all")}>
                  <Option value="all" text="Everyone">Everyone</Option>
                  {me && <Option value="me" text={`Me (${me})`}>Me ({me})</Option>}
                  <Option value="none" text="Unassigned">Unassigned</Option>
                  {people.length > 0 && <OptionGroup label="People">{people.map((p) => <OwnerOption key={p.name} o={p} />)}</OptionGroup>}
                  {approvers.length > 0 && <OptionGroup label="Approvers">{approvers.map((a) => <OwnerOption key={a.name} o={a} />)}</OptionGroup>}
                </Dropdown>
              </div>
              {!isAdminView && (
                <div className="gp-viewpop-sec">
                  <span className="gp-viewpop-label" id="gp-assign-kind-label">Kind</span>
                  <Dropdown size="small" className="gp-filter" aria-labelledby="gp-assign-kind-label" value={kindText} selectedOptions={[kinds ? kind : "all"]}
                    button={{ children: <span className="gp-filter-value">{kindText}</span> }}
                    onOptionSelect={(_, d) => setKind(d.optionValue ?? "all")}>
                    <Option value="all" text="All kinds">All kinds</Option>
                    {KINDS.map((k) => <Option key={k} value={k} text={KIND_PLURAL[k]}>{KIND_PLURAL[k]}</Option>)}
                  </Dropdown>
                </div>
              )}
              {activeFilters > 0 && (
                <div className="gp-viewpop-sec">
                  <Button appearance="subtle" size="small" className="gp-viewpop-btn"
                    onClick={() => { setWho("all"); setKind("all"); setFilterOpen(false); }}>
                    Clear filters
                  </Button>
                </div>
              )}
            </PopoverSurface>
          </Popover>
          <FindBox label="Find an assignment" value={search} onChange={setSearch} />
        </div>
        {activeFilters > 0 && (
          <div className="gp-filter-chips" role="group" aria-label="Active assignment filters">
            {who !== "all" && (
              <span className="gp-filter-chip">
                <span className="gp-filter-chip-k">Who:</span> {whoText}
                <button type="button" className="gp-filter-chip-x" aria-label={`Remove filter: Who = ${whoText}`} onClick={() => setWho("all")}>
                  <Dismiss12Regular aria-hidden="true" />
                </button>
              </span>
            )}
            {kinds && (
              <span className="gp-filter-chip">
                <span className="gp-filter-chip-k">Kind:</span> {kindText}
                <button type="button" className="gp-filter-chip-x" aria-label={`Remove filter: Kind = ${kindText}`} onClick={() => setKind("all")}>
                  <Dismiss12Regular aria-hidden="true" />
                </button>
              </span>
            )}
          </div>
        )}
        <Table size="small" aria-label={`Assignments — ${VIEW_LABEL[activeView]}`} className="gp-table gp-table-flat">
          <TableHeader><TableRow>
            <TableHeaderCell>{activeView === "needs-approval" ? "Request" : activeView === "raid-alerts" ? "Item" : "Assignment"}</TableHeaderCell>
            <TableHeaderCell className="gp-col-l">Project</TableHeaderCell>
            <TableHeaderCell className="gp-col-l gp-col-who">Assigned to</TableHeaderCell>
            <TableHeaderCell className={"gp-col-m" + (activeView === "needs-approval" ? " gp-num" : "")}>
              {activeView === "needs-approval" ? "Commitment" : "Due"}
            </TableHeaderCell>
            <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
            {showActionsCol && <TableHeaderCell className="gp-col-act"><span className="gp-sr-only">Actions</span></TableHeaderCell>}
          </TableRow></TableHeader>
          <TableBody>
            {shown.map(({ row: x, child }) => {
              const exp = x.kind === "request" && x.target.type === "project" ? expenseById.get(x.target.item) : undefined;
              const raidItem = x.kind === "raid" && x.target.type === "project" ? raidById.get(x.target.item) : undefined;
              const pv = projectViews.get(x.projectId);
              const openRow = () => {
                if (exp) { setOpenReq({ expenseId: exp.id, projectId: x.projectId }); return; }
                ctx.open(x.target);
              };
              const late = x.overdue && x.state !== "done";
              // A requirement under its gate shares the gate's date: said once, on the gate's row.
              const ownDate = !(child && x.kind === "requirement");
              const lines = exp ? lineCountByExpense.get(exp.id) ?? 0 : 0;
              const sub = exp
                ? [category(exp), exp.vendor, lines ? `${lines} expense${lines === 1 ? "" : "s"}` : undefined, exp.justification].filter(Boolean).join(" · ") || x.partOf
                : raidItem && activeView === "raid-alerts"
                  ? [RAID_TYPE_LABEL[raidItem.type ?? 100000000], raidItem.details].filter(Boolean).join(" · ")
                  : [x.kind === "gate" ? undefined : KIND_LABEL[x.kind], child ? undefined : x.partOf, x.progress].filter(Boolean).join(" · ");
              const reqActs = exp && isAdmin ? approvalActions(exp).filter((a) => a.key === "draft" || a.key === "approve") : [];
              const canReturn = !!exp && isAdmin && approvalActions(exp).some((a) => a.key === "return");
              return (
                <TableRow key={x.key} className={"gp-row-link" + (x.state === "done" ? " is-closed" : "") + (child ? " is-child" : "")}
                  tabIndex={0} onClick={openRow} onKeyDown={rowActivate(openRow)}
                  aria-label={`${KIND_LABEL[x.kind]}: ${x.name}, ${x.project}${late ? ", overdue" : ""}${x.overBudget ? ", over budget" : ""}`}>
                  <TableCell>
                    <span className="gp-cell-main gp-assign-name">
                      {x.kind === "gate" && x.gateState && <GateMark state={x.gateState} size={14} />}
                      {x.name}
                    </span>
                    <span className="gp-cell-sub">{sub}</span>
                  </TableCell>
                  <TableCell className="gp-cell-quiet">{child ? "" : x.project}</TableCell>
                  <TableCell className="gp-cell-who">
                    {x.owner ? (x.approver ? <span className="gp-cell-quiet-text">{x.owner}</span> : <span className="gp-assignee">{x.owner}</span>) : <span className="gp-muted">Unassigned</span>}
                  </TableCell>
                  <TableCell className={"gp-nowrap" + (x.kind === "request" ? " gp-num" + (x.overBudget ? " gp-cell-bad" : "") : late && ownDate ? " gp-cell-bad" : "")}>
                    {x.kind === "request"
                      ? money(x.amount ?? 0)
                      : ownDate && x.due
                        ? <>{fmtDay(x.due, true)}{x.state !== "done" && <span className="gp-cell-sub">{x.when ?? dueText(x.due, ctx.today)}</span>}</>
                        : null}
                  </TableCell>
                  <TableCell>
                    {exp ? (
                      <StageCell e={exp} today={ctx.today} />
                    ) : raidItem && activeView === "raid-alerts" ? (
                      <>
                        <span className={"gp-pill " + (raidItem.priority === Priority.High ? "is-bad" : raidItem.priority === Priority.Medium ? "is-warn" : "is-neutral")}>
                          {PRIORITY_LABEL[raidItem.priority ?? 0] ?? "—"}
                        </span>
                        <span className="gp-cell-sub">{x.status}</span>
                      </>
                    ) : (
                      <span className={"gp-pill " + ((x.gateState && GATE_PILL[x.gateState]) ?? STATE_PILL[x.state])}>{x.status}</span>
                    )}
                  </TableCell>
                  {showActionsCol && (
                    <TableCell className="gp-col-act">
                      {exp && pv && isAdmin && (
                        <span className="gp-queue-acts" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}>
                          {reqActs.map((a) => (
                            <Button key={a.key} size="small" appearance="primary"
                              onClick={() => setDeciding({ expense: exp, kind: a.key as "draft" | "approve", project: pv })}>{a.label}</Button>
                          ))}
                          <RequestMenu ctx={ctx} view={pv} e={exp}
                            onOpen={() => setOpenReq({ expenseId: exp.id, projectId: x.projectId })}
                            onReturn={canReturn ? () => setDeciding({ expense: exp, kind: "return", project: pv }) : undefined} />
                        </span>
                      )}
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {/* An empty list of the viewer's own work orients instead of dead-ending: where their projects are, and
            what shows up here. Every other empty list names its own state. */}
        {!rows.length && (who === "me" && !search && !isAdminView && status !== "done" ? (
          <div className="gp-empty gp-empty-work" role="status">
            <p className="gp-empty-title">Nothing is assigned to you right now.</p>
            {myProjects.length > 0 && (
              <p className="gp-empty-projects">
                Your projects:{" "}
                {myProjects.map((p, i) => (
                  <Fragment key={p.id}>
                    {i > 0 && <span aria-hidden="true"> · </span>}
                    <button type="button" className="gp-link-btn" onClick={() => ctx.open({ type: "project", id: p.id, tab: "overview" })}>{p.name}</button>
                  </Fragment>
                ))}
              </p>
            )}
            <p className="gp-empty-note">Requirements, RAID items, and spending you own appear here; gate dates live on the roadmap and the project page.</p>
          </div>
        ) : (
          <p className="gp-empty">
            {search ? "No assignments match this search." : activeView === "needs-approval" ? "Nothing to approve." : activeView === "raid-alerts" ? "No alerts." : EMPTY_TAB[status]}
          </p>
        ))}
        <ShowAll more={more} total={rows.length} onShow={onShowAll} />
      </section>

      {deciding && (
        <DecisionDialogs ctx={ctx} view={deciding.project} d={{ expense: deciding.expense, kind: deciding.kind }}
          budget={budgetOf(deciding.project.project.budget, deciding.project.expenses)} onClose={() => setDeciding(undefined)} />
      )}
      {(() => {
        const reqProj = openReq && ctx.data.projects.find((p) => p.id === openReq.projectId);
        const reqExp = openReq && ctx.data.expenses.find((e) => e.id === openReq.expenseId);
        const reqView = reqProj && projectViews.get(reqProj.id);
        if (!reqProj || !reqExp || !reqView) return null;
        return (
          <RequestPanel ctx={ctx} view={reqView} e={reqExp} onClose={() => setOpenReq(undefined)}
            onDecide={(k) => setDeciding({ expense: reqExp, kind: k, project: reqView })}
            onEdit={() => { setOpenReq(undefined); setExpEdit({ expense: reqExp, projectId: reqProj.id }); }}
            onLog={(line) => setLineEdit({ expense: reqExp, line })}
            onOpenProject={() => { setOpenReq(undefined); ctx.open({ type: "project", id: reqProj.id, tab: "spending", item: reqExp.id }); }} />
        );
      })()}
      {(() => {
        const editProj = expEdit && ctx.data.projects.find((p) => p.id === expEdit.projectId);
        const editView = editProj && projectViews.get(editProj.id);
        if (!expEdit || !editProj || !editView) return null;
        return (
          <ExpenseForm expense={expEdit.expense} projectId={editProj.id} today={ctx.today} users={ctx.users} me={ctx.user} meId={ctx.me.id}
            remaining={editView.budget.remaining - editView.budget.inApproval} refFor={(fy) => nextReference(editProj, fy, ctx.data.expenses)}
            onCancel={() => setExpEdit(undefined)}
            onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setExpEdit(undefined); } })} />
        );
      })()}
      {lineEdit && (
        <ExpenseLineForm expense={lineEdit.expense} line={lineEdit.line} today={ctx.today} users={ctx.users} me={ctx.user}
          committed={lineEdit.expense.amount ?? 0} spent={spentOf(lineEdit.expense, ctx.data.expenseLines).spent}
          onCancel={() => setLineEdit(undefined)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setLineEdit(undefined); } })} />
      )}
    </>
  );
}

/** A Who option: the name with their open load as the muted hint Filters' options carry ("12 open · 2 overdue").
 *  Nothing open, no hint — the quiet default. */
function OwnerOption({ o }: { o: OwnerLoad }) {
  const hint = [o.todo ? `${o.todo} open` : "", o.overdue ? `${o.overdue} overdue` : "", o.waiting ? `${o.waiting} waiting` : ""]
    .filter(Boolean).join(" · ");
  return (
    <Option value={o.name} text={o.name}>
      {hint ? <span className="gp-filter-opt">{o.name}<span className="gp-muted">{hint}</span></span> : o.name}
    </Option>
  );
}

/** A viewer's choice, kept for the browser session so it holds while records open and close over the list. */
function useRemembered<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { return (sessionStorage.getItem(key) as T | null) ?? initial; } catch { return initial; } });
  useEffect(() => { try { sessionStorage.setItem(key, v); } catch { /* not remembered */ } }, [key, v]);
  return [v, setV];
}
