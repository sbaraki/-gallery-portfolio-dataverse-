/** Portfolio → Assignments: everyone's work across projects in one list — gate decisions, requirements, checklist
 *  items, milestones, RAID items and spending requests — filtered by status, person and kind. A row opens the record
 *  where the work is done (the gate, the phase, or the project's RAID or Spending tab), over this page.
 *  Rules: domain/assignments.ts. */
import { Dropdown, Option, OptionGroup, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow } from "@fluentui/react-components";
import { useEffect, useMemo, useState } from "react";
import {
  assignmentCounts, assignments, dueText, filterAssignments, KIND_LABEL, KIND_PLURAL, owners,
  type Assignment, type AssignmentKind, type OwnerFilter, type StatusFilter
} from "../domain/assignments.ts";
import { fmtDay } from "../domain/dates.ts";
import { matchesSearch, pageOf, TABLE_PAGE } from "../domain/list.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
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

const KINDS: AssignmentKind[] = ["gate", "requirement", "check", "milestone", "raid", "request"];
const STATE_PILL: Record<Assignment["state"], string> = { todo: "is-neutral", review: "is-info", returned: "is-bad", done: "is-ok" };

export function AssignmentsTab({ ctx, list }: { ctx: Ctx; list: Assignment[] }) {
  const me = myName(ctx);
  const people = useMemo(() => owners(list), [list]);
  const [status, setStatus] = useRemembered<StatusFilter>("gp.assign.status", "todo");
  const [who, setWho] = useRemembered<string>("gp.assign.who", "all");
  const [kind, setKind] = useRemembered<string>("gp.assign.kind", "all");
  const [search, setSearch] = useState("");
  const owner: OwnerFilter = who === "all" ? { kind: "all" } : who === "none" ? { kind: "none" } : { kind: "person", name: who === "me" ? me ?? "" : who };
  const kinds = kind === "all" ? undefined : [kind as AssignmentKind];
  // The counts on the status tabs follow the person and kind chosen, so "Overdue (3)" means theirs.
  const scoped = useMemo(() => filterAssignments(list, { status: "all", owner, kinds }), [list, who, kind, me]);
  const counts = assignmentCounts(scoped);
  const rows = filterAssignments(scoped, { status, owner: { kind: "all" } })
    .filter((x) => matchesSearch(search, [x.name, x.project, x.partOf, x.owner]));
  const [showAll, onShowAll] = useShowAll(status, who, kind, search, ctx.filter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);
  const whoText = who === "all" ? "Everyone" : who === "none" ? "Unassigned" : who === "me" ? `Me${me ? ` (${me})` : ""}` : who;
  const kindText = kind === "all" ? "All kinds" : KIND_PLURAL[kind as AssignmentKind];

  return (
    <section className="gp-panel gp-panel-flush gp-assignments" aria-label="Assignments">
      <div className="gp-tabletools">
        <TabList size="small" selectedValue={status} onTabSelect={(_, d) => setStatus(d.value as StatusFilter)} aria-label="Status">
          <Tab value="todo">To do ({counts.todo})</Tab>
          <Tab value="overdue">Overdue ({counts.overdue})</Tab>
          <Tab value="review">Awaiting approval ({counts.review})</Tab>
          <Tab value="done">Done</Tab>
          <Tab value="all">All</Tab>
        </TabList>
        <span className="gp-spacer" />
        <span className="gp-scope">
          <span className="gp-scope-label" id="gp-who-label">Who</span>
          <Dropdown size="small" className="gp-filter" aria-labelledby="gp-who-label" value={whoText} selectedOptions={[who]}
            button={{ children: <span className="gp-filter-value">{whoText}</span> }} onOptionSelect={(_, d) => setWho(d.optionValue ?? "all")}>
            <Option value="all" text="Everyone">Everyone</Option>
            {me && <Option value="me" text={`Me (${me})`}>Me ({me})</Option>}
            <Option value="none" text="Unassigned">Unassigned</Option>
            {people.length > 0 && (
              <OptionGroup label="People and approvers">
                {people.map((n) => <Option key={n} value={n} text={n}>{n}</Option>)}
              </OptionGroup>
            )}
          </Dropdown>
        </span>
        <span className="gp-scope">
          <span className="gp-scope-label" id="gp-kind-label">Kind</span>
          <Dropdown size="small" className="gp-filter" aria-labelledby="gp-kind-label" value={kindText} selectedOptions={[kind]}
            button={{ children: <span className="gp-filter-value">{kindText}</span> }} onOptionSelect={(_, d) => setKind(d.optionValue ?? "all")}>
            <Option value="all" text="All kinds">All kinds</Option>
            {KINDS.map((k) => <Option key={k} value={k} text={KIND_PLURAL[k]}>{KIND_PLURAL[k]}</Option>)}
          </Dropdown>
        </span>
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
          {shown.map((x) => {
            const go = () => ctx.open(x.target);
            const late = x.overdue && x.state !== "done";
            return (
              <TableRow key={x.key} className={"gp-row-link" + (x.state === "done" ? " is-closed" : "")} tabIndex={0} onClick={go} onKeyDown={rowActivate(go)}
                aria-label={`${KIND_LABEL[x.kind]}: ${x.name}, ${x.project}${late ? ", overdue" : ""}`}>
                <TableCell>
                  <span className="gp-cell-main gp-assign-name">
                    {x.kind === "gate" && x.gateState && <GateMark state={x.gateState} size={14} />}
                    {x.name}
                  </span>
                  <span className="gp-cell-sub">{KIND_LABEL[x.kind]}{x.partOf ? ` · ${x.kind === "check" ? "in " : ""}${x.partOf}` : ""}</span>
                </TableCell>
                <TableCell className="gp-cell-quiet">{x.project}</TableCell>
                <TableCell className="gp-cell-who">{x.owner ? <span className="gp-assignee">{x.owner}</span> : <span className="gp-muted">Unassigned</span>}</TableCell>
                <TableCell className={"gp-nowrap" + (late ? " gp-cell-bad" : "")}>
                  {x.due ? <>{fmtDay(x.due, true)}{x.state !== "done" && <span className="gp-cell-sub">{dueText(x.due, ctx.today)}</span>}</> : <span className="gp-muted">—</span>}
                </TableCell>
                <TableCell><span className={"gp-pill " + STATE_PILL[x.state]}>{x.status}</span></TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!rows.length && (
        <p className="gp-empty">
          {search ? "Nothing matches." : status === "overdue" ? "Nothing overdue." : status === "review" ? "Nothing waiting on approval."
            : status === "done" ? "Nothing finished yet." : who !== "all" ? `${whoText} has nothing to do here.` : "Nothing to do."}
        </p>
      )}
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
