/** Consolidated Project Log (admin-only): every RAID item across all projects in scope.
 *  Clicking any row opens the item in the right-side Inspector rail; clicking a project name opens its Project log tab. */
import {
  Button, Dropdown, Option, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip
} from "@fluentui/react-components";
import { Add16Regular, Delete16Regular, PanelRight16Regular } from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import {
  CommentTarget, PRIORITY_LABEL, Priority, RAID_STATUS_LABEL, RAID_TYPE_LABEL, RaidStatus, RaidType
} from "../domain/choices.ts";
import { commentCounts } from "../domain/comments.ts";
import { fmtDay } from "../domain/dates.ts";
import { pageOf, TABLE_PAGE } from "../domain/list.ts";
import {
  buildConsolidatedLog, consolidatedLogCounts, filterConsolidatedLog, logOwners,
  type LogStatusFilter, type LogTypeFilter
} from "../domain/log.ts";
import { filterPortfolio } from "../domain/roadmap.ts";
import { removeRaid } from "../domain/project.ts";
import type { RaidItem } from "../domain/types.ts";
import { FindBox, SaveErrorBar, ShowAll, SyncFooter, useShowAll } from "./bits.tsx";
import { CommentCountBadge } from "./CommentThread.tsx";
import type { Ctx } from "./ctx.ts";
import { Filters, type ExtraFilterChip } from "./Filters.tsx";
import { RaidForm } from "./forms.tsx";
import { inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";

const TYPE_PLURAL: Record<number, [string, string]> = {
  [RaidType.Risk]: ["risk", "risks"],
  [RaidType.Action]: ["action", "actions"],
  [RaidType.Issue]: ["issue", "issues"],
  [RaidType.Decision]: ["decision", "decisions"]
};

function summarizeTypes(byType: Record<number, number>): string {
  const order = [RaidType.Risk, RaidType.Action, RaidType.Issue, RaidType.Decision];
  const parts: string[] = [];
  for (const t of order) {
    const n = byType[t];
    if (!n) continue;
    const [sg, pl] = TYPE_PLURAL[t];
    parts.push(`${n} ${n === 1 ? sg : pl}`);
  }
  return parts.length ? parts.join(" · ") : "No open items";
}

export function LogScreen({ ctx }: { ctx: Ctx }) {
  const { today } = ctx;
  const data = useMemo(() => filterPortfolio(ctx.data, ctx.filter, { me: ctx.me, today }), [ctx.data, ctx.filter, ctx.me, today]);
  const [status, setStatus] = useState<LogStatusFilter>("open");
  const [typeFilter, setTypeFilter] = useState<LogTypeFilter>("all");
  const [ownerFilter, setOwnerFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState<RaidItem>();

  const entries = useMemo(() => buildConsolidatedLog(data, today), [data, today]);
  const counts = useMemo(() => consolidatedLogCounts(entries), [entries]);
  const { owners, hasUnassigned } = useMemo(() => logOwners(entries), [entries]);
  const commentMap = useMemo(() => commentCounts(ctx.data.comments, CommentTarget.Raid), [ctx.data.comments]);

  const rows = useMemo(
    () => filterConsolidatedLog(entries, { status, type: typeFilter, owner: ownerFilter, search }),
    [entries, status, typeFilter, ownerFilter, search]
  );

  const [showAll, onShowAll] = useShowAll(status, typeFilter, ownerFilter, search, ctx.filter);
  const { shown, more } = pageOf(rows, showAll, TABLE_PAGE);

  const activeInsp = inspectorOfRoute(ctx.route);
  const openRaidId = activeInsp?.type === "raid" ? activeInsp.id : undefined;

  const extraChips: ExtraFilterChip[] = [];
  if (typeFilter !== "all") {
    extraChips.push({
      key: "type",
      k: "Type",
      v: RAID_TYPE_LABEL[typeFilter] ?? "Type",
      clear: () => setTypeFilter("all")
    });
  }
  if (ownerFilter !== "all") {
    extraChips.push({
      key: "owner",
      k: "Owner",
      v: ownerFilter === "__unassigned__" ? "Unassigned" : ownerFilter,
      clear: () => setOwnerFilter("all")
    });
  }

  const projectsForCreate = useMemo(
    () => [...data.projects].sort((a, b) => a.name.localeCompare(b.name)),
    [data.projects]
  );

  return (
    <div className="gp-shell-page">
      <div className="gp-pageheader">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Project log</h1>
            <div className="gp-seg" role="group" aria-label="Filter log items by status">
              <button type="button" className="gp-seg-btn" aria-pressed={status === "open"} onClick={() => setStatus("open")}>
                Open <span className="gp-count">{counts.open}</span>
              </button>
              <button type="button" className="gp-seg-btn" aria-pressed={status === "alerts"} onClick={() => setStatus("alerts")}>
                Alerts <span className="gp-count">{counts.alerts}</span>
              </button>
              <button type="button" className="gp-seg-btn" aria-pressed={status === "closed"} onClick={() => setStatus("closed")}>
                Closed <span className="gp-count">{counts.closed}</span>
              </button>
              <button type="button" className="gp-seg-btn" aria-pressed={status === "all"} onClick={() => setStatus("all")}>
                All <span className="gp-count">{counts.all}</span>
              </button>
            </div>
            <span className="gp-spacer" />
            {projectsForCreate.length > 0 && (
              <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => setCreating(true)}>
                New item
              </Button>
            )}
          </header>
          <div className="gp-page-filters gp-commandbar">
            <Filters
              data={ctx.data}
              filter={ctx.filter}
              onChange={ctx.setFilter}
              ariaLabel="Filter project log"
              extraFields={
                <>
                  <div className="gp-filterpop-field">
                    <span className="gp-viewpop-label" id="gp-log-type-label">Type</span>
                    <Dropdown size="small" className="gp-filter" aria-labelledby="gp-log-type-label"
                      value={typeFilter === "all" ? "All types" : RAID_TYPE_LABEL[typeFilter] ?? "All types"}
                      selectedOptions={[String(typeFilter)]}
                      onOptionSelect={(_, d) => setTypeFilter(d.optionValue === "all" || !d.optionValue ? "all" : Number(d.optionValue))}>
                      <Option value="all" text="All types">All types</Option>
                      {Object.entries(RAID_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v} text={l}>{l}</Option>)}
                    </Dropdown>
                  </div>
                  <div className="gp-filterpop-field">
                    <span className="gp-viewpop-label" id="gp-log-owner-label">Owner</span>
                    <Dropdown size="small" className="gp-filter" aria-labelledby="gp-log-owner-label"
                      value={ownerFilter === "all" ? "All owners" : ownerFilter === "__unassigned__" ? "Unassigned" : ownerFilter}
                      selectedOptions={[ownerFilter]}
                      onOptionSelect={(_, d) => setOwnerFilter(d.optionValue ?? "all")}>
                      <Option value="all" text="All owners">All owners</Option>
                      {hasUnassigned && <Option value="__unassigned__" text="Unassigned">Unassigned</Option>}
                      {owners.map((o) => <Option key={o} value={o} text={o}>{o}</Option>)}
                    </Dropdown>
                  </div>
                </>
              }
              extraChips={extraChips.length ? extraChips : undefined}
              onClearExtra={() => { setTypeFilter("all"); setOwnerFilter("all"); }}
            />
            <span className="gp-spacer" />
            <FindBox label="Find a log item, owner or project" value={search} onChange={setSearch} />
          </div>
        </div>
      </div>

      <div className="gp-page gp-page-wide">
        <SaveErrorBar ctx={ctx} />

        <section className="gp-team-stats" aria-label="Consolidated log summary">
          <button type="button" className="gp-team-stat is-btn" onClick={() => setStatus("open")}>
            <span className="gp-team-stat-k">Open items</span>
            <span className="gp-team-stat-v">{counts.open}</span>
            <span className="gp-team-stat-sub">{summarizeTypes(counts.byType)}</span>
          </button>
          <button type="button" className="gp-team-stat is-btn" onClick={() => setStatus("alerts")}>
            <span className="gp-team-stat-k">Alerts</span>
            <span className={"gp-team-stat-v" + (counts.alerts > 0 ? " is-bad" : "")}>{counts.alerts}</span>
            <span className="gp-team-stat-sub">
              {counts.alerts > 0
                ? `${counts.projectsWithAlerts} ${counts.projectsWithAlerts === 1 ? "project" : "projects"} with alerts`
                : "No high risks/issues or overdue actions"}
            </span>
          </button>
          <div className="gp-team-stat">
            <span className="gp-team-stat-k">Overdue</span>
            <span className={"gp-team-stat-v" + (counts.overdue > 0 ? " is-warn" : "")}>{counts.overdue}</span>
            <span className="gp-team-stat-sub">{counts.overdue > 0 ? "Past due date" : "Nothing overdue"}</span>
          </div>
        </section>

        <section className="gp-panel gp-panel-flush">
          <div className="gp-lg-wrap">
            <Table size="small" aria-label="Consolidated project log" className="gp-table gp-lg-table">
              <TableHeader><TableRow>
                <TableHeaderCell className="gp-col-type">Type</TableHeaderCell>
                <TableHeaderCell>Item</TableHeaderCell>
                <TableHeaderCell className="gp-col-m">Project</TableHeaderCell>
                <TableHeaderCell className="gp-col-m">Owner</TableHeaderCell>
                <TableHeaderCell className="gp-col-s">Priority</TableHeaderCell>
                <TableHeaderCell className="gp-col-s">Status</TableHeaderCell>
                <TableHeaderCell className="gp-col-date">Due</TableHeaderCell>
                <TableHeaderCell className="gp-lg-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
              </TableRow></TableHeader>
              <TableBody>
                {shown.map((e) => {
                  const r = e.item;
                  const typeLabel = RAID_TYPE_LABEL[r.type ?? RaidType.Risk] ?? "Risk";
                  const locationSub = [e.galleryName, e.siteName].filter(Boolean).join(" · ");
                  return (
                    <TableRow
                      key={r.id}
                      className={"gp-explog-row is-editable" + (e.alert ? " is-alert" : "") + (e.open ? "" : " is-closed")
                        + (openRaidId === r.id ? " is-selected" : "")}
                      onClick={() => ctx.open({ type: "raid", id: r.id })}
                      aria-label={`${typeLabel}: ${r.name} (${e.project.name})${e.alert ? ", alert" : ""}`}
                    >
                      <TableCell>{typeLabel}</TableCell>
                      <TableCell>
                        <span className="gp-cell-main">
                          {r.name}
                          <CommentCountBadge count={commentMap.get(r.id) ?? 0} />
                        </span>
                        {r.details && <span className="gp-cell-sub">{r.details}</span>}
                      </TableCell>
                      <TableCell>
                        <button
                          type="button"
                          className="gp-link-btn gp-cell-main"
                          onClick={(ev) => { ev.stopPropagation(); ctx.open({ type: "project", id: e.project.id, tab: "raid", item: r.id }); }}
                        >
                          {e.project.name}
                        </button>
                        {locationSub && <span className="gp-cell-sub">{locationSub}</span>}
                      </TableCell>
                      <TableCell>{r.assignee ? <span className="gp-assignee">{r.assignee}</span> : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell>
                        <span className={"gp-pill " + (r.priority === Priority.High ? "is-bad" : r.priority === Priority.Medium ? "is-warn" : "is-neutral")}>
                          {PRIORITY_LABEL[r.priority ?? 0] ?? "—"}
                        </span>
                      </TableCell>
                      <TableCell>{RAID_STATUS_LABEL[r.status ?? RaidStatus.Open]}</TableCell>
                      <TableCell className={e.overdue ? "gp-cell-bad" : undefined}>
                        {r.due ? fmtDay(r.due, true) : <span className="gp-muted">—</span>}
                      </TableCell>
                      <TableCell className="gp-lg-actions">
                        <span className="gp-lg-rowacts">
                          <Tooltip content={`Inspect ${r.name}`} relationship="label">
                            <Button
                              appearance="subtle"
                              size="small"
                              icon={<PanelRight16Regular />}
                              aria-label={`Inspect ${r.name}`}
                              onClick={(ev) => { ev.stopPropagation(); ctx.open({ type: "raid", id: r.id }); }}
                            />
                          </Tooltip>
                          <Tooltip content={`Delete ${r.name}`} relationship="label">
                            <Button
                              appearance="subtle"
                              size="small"
                              icon={<Delete16Regular />}
                              aria-label={`Delete ${r.name}`}
                              onClick={(ev) => { ev.stopPropagation(); setRemoving(r); }}
                            />
                          </Tooltip>
                        </span>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          {!rows.length && (
            <p className="gp-empty">
              {search || typeFilter !== "all" || ownerFilter !== "all" ? "Nothing matches." : status === "alerts" ? "No alerts." : "Nothing here."}
            </p>
          )}
          <ShowAll more={more} total={rows.length} onShow={onShowAll} />
        </section>

        <SyncFooter ctx={ctx} />
      </div>

      {creating && (
        <RaidForm
          projectId={ctx.filter.project || projectsForCreate[0]?.id || ""}
          projects={projectsForCreate}
          today={today}
          users={ctx.users}
          me={ctx.user}
          onCancel={() => setCreating(false)}
          onSave={(l, c, done) => ctx.apply(l, c, "member", { onDone: (ok) => { done(ok); if (ok) setCreating(false); } })}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.name}?`}
          action="Delete item"
          body="Can't be undone."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const target = removing;
            setRemoving(undefined);
            ctx.apply("Log item deleted", removeRaid(target, ctx.data.comments), "admin", {
              onDone: (ok) => { if (ok && openRaidId === target.id) ctx.closeInspector(); }
            });
          }}
        />
      )}
    </div>
  );
}
