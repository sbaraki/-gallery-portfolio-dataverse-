/** Portfolio → Assignments: everyone's work across projects in one list — gate decisions, requirements, milestones,
 *  RAID items and spending requests — filtered by status, person and kind; work that leads to a gate sits under it. A row opens the record
 *  where the work is done (the gate, the phase, or the project's RAID or Spending tab), over this page.
 *  Rules: domain/assignments.ts. */
import { Dropdown, Option, OptionGroup, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { useEffect, useMemo, useState } from "react";
import {
  assignmentCounts, assignments, dueText, filterAssignments, KIND_LABEL, KIND_PLURAL, owners, STATUS_TABS,
  type Assignment, type AssignmentKind, type OwnerFilter, type StatusFilter
} from "../domain/assignments.ts";
import { fmtDay } from "../domain/dates.ts";
import { matchesSearch, pageOf, TABLE_PAGE } from "../domain/list.ts";
import { indexPortfolio, planProject, type GateState } from "../domain/stageGate.ts";
import type { Portfolio } from "../domain/types.ts";
import { FindBox, ShowAll, rowActivate, useShowAll } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { GateMark } from "./GateMark.tsx";
import { myName } from "./Requirements.tsx";

/** Every assignment in the (filtered) portfolio. */
export function useAssignments(ctx: Ctx, data: Portfolio): Assignment[] {
  return useMemo(() => {
    const ix = indexPortfolio(data);
    return assignments(data, data.projects.map((p) => planProject(p, ix, ctx.today)), ctx.today);
  }, [data, ctx.today]);
}

const KINDS: AssignmentKind[] = ["gate", "requirement", "milestone", "raid", "request"];
const STATE_PILL: Record<Assignment["state"], string> = { todo: "is-neutral", review: "is-info", returned: "is-bad", done: "is-ok" };
const GATE_PILL: Partial<Record<GateState, string>> = { hold: "is-bad", failed: "is-bad", overdue: "is-bad", passed: "is-ok", conditional: "is-ok" };
const TAB_LABEL: Record<string, string> = { todo: "To do", overdue: "Overdue", review: "Waiting", done: "Done" };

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

export function AssignmentsTab({ ctx, list, mine }: { ctx: Ctx; list: Assignment[]; mine?: boolean }) {
  const me = myName(ctx);
  const { people, approvers } = useMemo(() => owners(list), [list]);
  const [stored, setStatus] = useRemembered<StatusFilter>("gp.assign.status", "todo");
  const status: StatusFilter = STATUS_TABS.includes(stored) ? stored : "todo";
  const [who, setWho] = useRemembered<string>("gp.assign.who", "all");
  useEffect(() => {
    if (mine && me) setWho("me");
  }, [mine, me, setWho]);
  const [kind, setKind] = useRemembered<string>("gp.assign.kind", "all");
  const [search, setSearch] = useState("");
  const owner: OwnerFilter = who === "all" ? { kind: "all" } : who === "none" ? { kind: "none" } : { kind: "person", name: who === "me" ? me ?? "" : who };
  const kinds = KINDS.includes(kind as AssignmentKind) ? [kind as AssignmentKind] : undefined;
  // The counts on the status tabs follow the person and kind chosen, so "Overdue 3" means theirs.
  const scoped = useMemo(() => filterAssignments(list, { status: "all", owner, kinds }), [list, who, kind, me]);
  const counts = assignmentCounts(scoped);
  const rows = grouped(filterAssignments(scoped, { status, owner: { kind: "all" } })
    .filter((x) => matchesSearch(search, [x.name, x.project, x.partOf, x.owner])));
  const [showAll, onShowAll] = useShowAll(status, who, kind, search, ctx.filter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const whoText = who === "all" ? "Everyone" : who === "none" ? "Unassigned" : who === "me" ? `Me${me ? ` (${me})` : ""}` : who;
  const kindText = kinds ? KIND_PLURAL[kinds[0]] : "All kinds";

  return (
    <section className="gp-panel gp-panel-flush gp-assignments" aria-label="Assignments">
      <div className="gp-tabletools">
        <TabList size="small" selectedValue={status} onTabSelect={(_, d) => setStatus(d.value as StatusFilter)} aria-label="Status">
          {STATUS_TABS.map((t) => <Tab key={t} value={t}>{TAB_LABEL[t]} <span className="gp-tabcount">{counts[t as keyof typeof counts]}</span></Tab>)}
        </TabList>
        <span className="gp-spacer" />
        <Dropdown size="small" className="gp-filter" aria-label="Who" value={whoText} selectedOptions={[who]}
          button={{ children: <span className="gp-filter-value">{whoText}</span> }} onOptionSelect={(_, d) => setWho(d.optionValue ?? "all")}>
          <Option value="all" text="Everyone">Everyone</Option>
          {me && <Option value="me" text={`Me (${me})`}>Me ({me})</Option>}
          <Option value="none" text="Unassigned">Unassigned</Option>
          {people.length > 0 && <OptionGroup label="People">{people.map((n) => <Option key={n} value={n} text={n}>{n}</Option>)}</OptionGroup>}
          {approvers.length > 0 && <OptionGroup label="Approvers">{approvers.map((n) => <Option key={n} value={n} text={n}>{n}</Option>)}</OptionGroup>}
        </Dropdown>
        <Dropdown size="small" className="gp-filter" aria-label="Kind" value={kindText} selectedOptions={[kinds ? kind : "all"]}
          button={{ children: <span className="gp-filter-value">{kindText}</span> }} onOptionSelect={(_, d) => setKind(d.optionValue ?? "all")}>
          <Option value="all" text="All kinds">All kinds</Option>
          {KINDS.map((k) => <Option key={k} value={k} text={KIND_PLURAL[k]}>{KIND_PLURAL[k]}</Option>)}
        </Dropdown>
        <FindBox label="Find an assignment" value={search} onChange={setSearch} />
      </div>
      <Table size="small" aria-label="Assignments" className="gp-table gp-table-flat">
        <TableHeader><TableRow>
          <TableHeaderCell>Assignment</TableHeaderCell>
          <TableHeaderCell className="gp-col-l">Project</TableHeaderCell>
          <TableHeaderCell className="gp-col-l gp-col-who">Assigned to</TableHeaderCell>
          <TableHeaderCell className="gp-col-m">Due</TableHeaderCell>
          <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
        </TableRow></TableHeader>
        <TableBody>
          {shown.map(({ row: x, child }) => {
            const go = () => ctx.open(x.target);
            const late = x.overdue && x.state !== "done";
            // A requirement under its gate shares the gate's date: said once, on the gate's row.
            const ownDate = !(child && x.kind === "requirement");
            return (
              <TableRow key={x.key} className={"gp-row-link" + (x.state === "done" ? " is-closed" : "") + (child ? " is-child" : "")} tabIndex={0} onClick={go} onKeyDown={rowActivate(go)}
                aria-label={`${KIND_LABEL[x.kind]}: ${x.name}, ${x.project}${late ? ", overdue" : ""}`}>
                <TableCell>
                  <span className="gp-cell-main gp-assign-name">
                    {x.kind === "gate" && x.gateState && <GateMark state={x.gateState} size={14} />}
                    {x.name}
                  </span>
                  <span className="gp-cell-sub">{[x.kind === "gate" ? undefined : KIND_LABEL[x.kind], child ? undefined : x.partOf, x.progress].filter(Boolean).join(" · ")}</span>
                </TableCell>
                <TableCell className="gp-cell-quiet">{child ? "" : x.project}</TableCell>
                <TableCell className="gp-cell-who">{x.owner ? (x.approver ? <span className="gp-cell-quiet-text">{x.owner}</span> : <span className="gp-assignee">{x.owner}</span>) : <span className="gp-muted">Unassigned</span>}</TableCell>
                <TableCell className={"gp-nowrap" + (late && ownDate ? " gp-cell-bad" : "")}>
                  {ownDate && x.due ? <>{fmtDay(x.due, true)}{x.state !== "done" && <span className="gp-cell-sub">{x.when ?? dueText(x.due, ctx.today)}</span>}</> : null}
                </TableCell>
                <TableCell><span className={"gp-pill " + ((x.gateState && GATE_PILL[x.gateState]) ?? STATE_PILL[x.state])}>{x.status}</span></TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && <p className="gp-empty">{search ? "Nothing matches." : "None."}</p>}
      <ShowAll more={more} total={rows.length} onShow={onShowAll} />
    </section>
  );
}

/** A viewer's choice, kept for the browser session so it holds while records open and close over the list. */
function useRemembered<T extends string>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => { try { return (sessionStorage.getItem(key) as T | null) ?? initial; } catch { return initial; } });
  useEffect(() => { try { sessionStorage.setItem(key, v); } catch { /* not remembered */ } }, [key, v]);
  return [v, setV];
}
