/** Portfolio Budget & spending spreadsheet:
 *  - Mode 1 ("Project budgets"): 3-level Smartsheet hierarchy — Project -> Spending requests -> Expense lines,
 *    with inline budget editing, inline request editing/adding, and rapid expense-line logging.
 *  - Mode 2 ("Spending ledger"): Airtable cross-portfolio ledger with stage filter, Group by (Project/Site/Stage/None),
 *    persistent quick-add footer, and pinned totals.
 *  Never saves text on blur (explicit ✓/× buttons + useInPlaceDraft). */
import { Button, Dropdown, Input, Option, ToggleButton } from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, Checkmark16Regular, ChevronDown16Regular, ChevronRight16Regular,
  Color16Regular, Dismiss16Regular, Open16Regular
} from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { BUDGET_LINE_LABEL, BUDGET_LINE_ORDER, ExpenseStatus, PaymentMethod, ProjectType } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { buildCsv } from "../domain/exportCsv.ts";
import { portfolioBudgetHealth, type PortfolioRollup } from "../domain/portfolio.ts";
import {
  canLogExpenses, fiscalLabel, isAwaiting, nextReference, requestLines, requestYear,
  saveExpense, saveLine, spentOf, stageOf, STAGE_LABEL, type ApprovalStage
} from "../domain/project.ts";
import { scopeLabel, scopeParam, type PortfolioScope } from "../domain/scope.ts";
import { saveProjectDetails } from "../domain/setup.ts";
import type { Expense, ExpenseLine, ISODay, Project } from "../domain/types.ts";
import { FindBox, HealthPill, money } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { downloadBytes } from "./files.ts";
import { Filters } from "./Filters.tsx";
import { useInPlaceDraft } from "./InlineEdit.tsx";

type SpendMode = "budgets" | "ledger";
type LedgerStage = "all" | "pending" | "approved" | "returned";
type LedgerGroup = "project" | "site" | "stage" | "none";

const DEFAULT_BUDGET_LINE = BUDGET_LINE_ORDER[0] ?? Number(Object.keys(BUDGET_LINE_LABEL)[0]);

function newTempId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function PortfolioSpendingSheet({
  ctx,
  rollup,
  scope,
  scopePicker,
  onResetScope,
  condFmt,
  onToggleCondFmt,
  dense,
  onToggleDense,
  onInspectProject,
}: {
  ctx: Ctx;
  rollup: PortfolioRollup;
  scope: PortfolioScope;
  scopePicker: React.ReactNode;
  onResetScope(): void;
  condFmt: boolean;
  onToggleCondFmt(): void;
  dense: boolean;
  onToggleDense(): void;
  onInspectProject(projectId: string): void;
}) {
  const { today } = ctx;
  const who = ctx.user?.trim() || ctx.me.name?.trim() || "Admin";
  const defaultFy = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;

  const [mode, setMode] = useState<SpendMode>("budgets");
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<LedgerStage>("all");
  const [groupBy, setGroupBy] = useState<LedgerGroup>("project");

  // Expand state for Project budgets (Level 1 -> Level 2 -> Level 3)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set());
  const [expandedRequests, setExpandedRequests] = useState<Set<string>>(() => new Set());
  const [selectedKey, setSelectedKey] = useState<string | undefined>();
  const [savedKey, setSavedKey] = useState<string | undefined>();

  // Inline budget edit on a project row
  const [editBudgetId, setEditBudgetId] = useState<string>();
  const [budgetDraft, setBudgetDraft] = useState("");
  const [budgetErr, setBudgetErr] = useState<string>();

  // Inline request edit (Submitted / Returned)
  const [editReqId, setEditReqId] = useState<string>();
  const [reqNameDraft, setReqNameDraft] = useState("");
  const [reqAmtDraft, setReqAmtDraft] = useState("");
  const [reqErr, setReqErr] = useState<string>();

  // Inline quick-add request (per project in Budgets mode, or cross-project in Ledger mode)
  const [addingReqFor, setAddingReqFor] = useState<string>(); // projectId or "_ledger"
  const [newReqProjId, setNewReqProjId] = useState<string>("");
  const [newReqName, setNewReqName] = useState("");
  const [newReqAmt, setNewReqAmt] = useState("");
  const [newReqVendor, setNewReqVendor] = useState("");
  const [newReqErr, setNewReqErr] = useState<string>();

  // Inline rapid expense-line logging under an Approved request
  const [addingLineFor, setAddingLineFor] = useState<string>(); // expenseId
  const [lineName, setLineName] = useState("");
  const [lineAmt, setLineAmt] = useState("");
  const [lineDate, setLineDate] = useState<ISODay>(today);
  const [lineVendor, setLineVendor] = useState("");
  const [lineErr, setLineErr] = useState<string>();

  const hasActiveDraft = !!(editBudgetId || editReqId || addingReqFor || addingLineFor);
  useInPlaceDraft(hasActiveDraft);

  const rowRefs = useRef<Map<string, HTMLTableRowElement | null>>(new Map());
  const rowOrderRef = useRef<string[]>([]);

  const flashSaved = (key: string) => {
    setSavedKey(key);
    setTimeout(() => setSavedKey((cur) => (cur === key ? undefined : cur)), 900);
  };

  const restoreFocus = (key?: string) => {
    if (!key) return;
    setTimeout(() => {
      const el = rowRefs.current.get(key);
      el?.focus();
    }, 0);
  };

  const siteOf = (galleryId: string) => {
    const g = ctx.data.galleries.find((x) => x.id === galleryId);
    return ctx.data.locations.find((l) => l.id === g?.locationId)?.name ?? "Other";
  };

  const q = search.trim().toLowerCase();
  const projects = useMemo(() => {
    if (!q) return rollup.projects;
    return rollup.projects.filter((v) => {
      if (v.project.name.toLowerCase().includes(q) || siteOf(v.project.galleryId).toLowerCase().includes(q)) return true;
      return v.expenses.some((e) =>
        [e.name, e.vendor, e.assignee, e.reference, BUDGET_LINE_LABEL[e.budgetLine ?? -1]].some((s) => s?.toLowerCase().includes(q))
      );
    });
  }, [rollup.projects, q, ctx.data.galleries, ctx.data.locations]);

  const totals = useMemo(() => {
    const budget = projects.reduce((s, p) => s + p.budget.budget, 0);
    const committed = projects.reduce((s, p) => s + p.budget.committed, 0);
    const unbudgetedCommitted = projects.filter((p) => !p.project.budget).reduce((s, p) => s + p.budget.committed, 0);
    const inApproval = projects.reduce((s, p) => s + p.budget.inApproval, 0);
    const spent = projects.reduce((s, p) => s + p.budget.spent, 0);
    const remaining = budget - (committed - unbudgetedCommitted);
    const health = portfolioBudgetHealth({ budget, committed, unbudgetedCommitted, inApproval, remaining }, projects);
    const awaitingCount = projects.reduce((s, p) => s + p.expenses.filter(isAwaiting).length, 0);
    return { budget, committed, inApproval, spent, remaining, health, awaitingCount };
  }, [projects]);

  // Ledger flat rows
  const ledgerRows = useMemo(() => {
    const rows: { expense: Expense; project: Project; site: string; stage: ApprovalStage; spent: number; over: boolean; lineCount: number }[] = [];
    for (const v of projects) {
      const site = siteOf(v.project.galleryId);
      for (const e of v.expenses) {
        const st = stageOf(e);
        if (stageFilter === "pending" && !isAwaiting(e)) continue;
        if (stageFilter === "approved" && st !== "approved") continue;
        if (stageFilter === "returned" && st !== "returned") continue;
        if (q) {
          const hay = [v.project.name, site, e.name, e.vendor, e.assignee, e.reference, BUDGET_LINE_LABEL[e.budgetLine ?? -1]]
            .filter(Boolean).join(" ").toLowerCase();
          if (!hay.includes(q)) continue;
        }
        const sp = spentOf(e, ctx.data.expenseLines);
        const lineCount = ctx.data.expenseLines.filter((l) => l.expenseId === e.id).length;
        rows.push({ expense: e, project: v.project, site, stage: st, spent: sp.spent, over: sp.over, lineCount });
      }
    }
    return rows;
  }, [projects, stageFilter, q, ctx.data.expenseLines]);

  const ledgerGroups = useMemo(() => {
    if (groupBy === "none") return [{ key: "_all", label: "", rows: ledgerRows }];
    const map = new Map<string, { key: string; label: string; rows: typeof ledgerRows }>();
    for (const r of ledgerRows) {
      const key = groupBy === "project" ? r.project.id : groupBy === "site" ? r.site : r.stage;
      const label = groupBy === "project" ? r.project.name : groupBy === "site" ? r.site : STAGE_LABEL[r.stage];
      const g = map.get(key) ?? { key, label, rows: [] };
      g.rows.push(r);
      map.set(key, g);
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [ledgerRows, groupBy]);

  const ledgerTotals = useMemo(() => {
    let amount = 0;
    let spent = 0;
    for (const r of ledgerRows) {
      amount += r.expense.amount ?? 0;
      spent += r.spent;
    }
    return { amount, spent, remaining: amount - spent };
  }, [ledgerRows]);

  // Toggle expand helpers
  const toggleProject = (id: string) => setExpandedProjects((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleRequest = (id: string) => setExpandedRequests((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  // Inline budget edit handlers
  const startBudgetEdit = (p: Project) => {
    setEditBudgetId(p.id);
    setBudgetDraft(p.budget ? String(p.budget) : "");
    setBudgetErr(undefined);
    setSelectedKey(`prj:${p.id}`);
  };
  const cancelBudgetEdit = () => {
    const key = editBudgetId ? `prj:${editBudgetId}` : undefined;
    setEditBudgetId(undefined);
    setBudgetErr(undefined);
    restoreFocus(key);
  };
  const commitBudgetEdit = (p: Project) => {
    const raw = budgetDraft.replace(/[$,\s]/g, "");
    if (raw === "") {
      const out = saveProjectDetails(p, { name: p.name, galleryId: p.galleryId, type: p.type ?? ProjectType.Traveller, status: p.status, opening: p.opening, closing: p.closing, budget: undefined }, ctx.data);
      if (!out.ok) { setBudgetErr(out.reason); return; }
      ctx.apply(`Update ${p.name} budget`, out, "admin");
      setEditBudgetId(undefined); setBudgetErr(undefined);
      flashSaved(`prj:${p.id}`); restoreFocus(`prj:${p.id}`);
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      setBudgetErr("Enter a whole dollar amount (0 or more).");
      return;
    }
    const out = saveProjectDetails(p, { name: p.name, galleryId: p.galleryId, type: p.type ?? ProjectType.Traveller, status: p.status, opening: p.opening, closing: p.closing, budget: n || undefined }, ctx.data);
    if (!out.ok) { setBudgetErr(out.reason); return; }
    ctx.apply(`Update ${p.name} budget`, out, "admin");
    setEditBudgetId(undefined); setBudgetErr(undefined);
    flashSaved(`prj:${p.id}`); restoreFocus(`prj:${p.id}`);
  };

  // Inline request edit handlers (Submitted / Returned)
  const canInlineEditReq = (e: Expense) => e.status === ExpenseStatus.Submitted || e.status === ExpenseStatus.Returned;
  const startReqEdit = (e: Expense) => {
    if (!canInlineEditReq(e)) return;
    setEditReqId(e.id);
    setReqNameDraft(e.name);
    setReqAmtDraft(String(e.amount ?? ""));
    setReqErr(undefined);
    setSelectedKey(`req:${e.id}`);
  };
  const cancelReqEdit = () => {
    const key = editReqId ? `req:${editReqId}` : undefined;
    setEditReqId(undefined);
    setReqErr(undefined);
    restoreFocus(key);
  };
  const commitReqEdit = (e: Expense) => {
    const amt = Number(reqAmtDraft.replace(/[$,\s]/g, ""));
    const out = saveExpense(e, e.projectId, {
      name: reqNameDraft,
      amount: amt,
      assignee: e.assignee || who,
      paymentMethod: e.paymentMethod ?? PaymentMethod.PO,
      budgetLine: e.budgetLine ?? DEFAULT_BUDGET_LINE,
      fiscalYear: e.fiscalYear ?? defaultFy,
      vendor: e.vendor,
      sourceOfFunds: e.sourceOfFunds,
      justification: e.justification,
      date: e.date,
      ownerId: e.ownerId
    }, () => newTempId("exp"));
    if (!out.ok) { setReqErr(out.reason); return; }
    ctx.apply(`Update ${e.name}`, out, "member");
    setEditReqId(undefined); setReqErr(undefined);
    flashSaved(`req:${e.id}`); restoreFocus(`req:${e.id}`);
  };

  // Inline quick-add spending request
  const startAddReq = (target: string) => {
    setAddingReqFor(target);
    setNewReqProjId(target === "_ledger" ? (projects[0]?.project.id ?? "") : target);
    setNewReqName("");
    setNewReqAmt("");
    setNewReqVendor("");
    setNewReqErr(undefined);
    if (target !== "_ledger") {
      setExpandedProjects((prev) => new Set(prev).add(target));
    }
  };
  const cancelAddReq = () => {
    const key = addingReqFor === "_ledger" ? "add:_ledger" : addingReqFor ? `add:${addingReqFor}` : undefined;
    setAddingReqFor(undefined);
    setNewReqErr(undefined);
    restoreFocus(key);
  };
  const commitAddReq = () => {
    const pid = addingReqFor === "_ledger" ? newReqProjId : addingReqFor;
    const proj = ctx.data.projects.find((p) => p.id === pid);
    if (!proj) { setNewReqErr("Choose a project."); return; }
    const amt = Number(newReqAmt.replace(/[$,\s]/g, ""));
    const ref = nextReference(proj, defaultFy, ctx.data.expenses);
    const out = saveExpense(undefined, proj.id, {
      name: newReqName,
      amount: amt,
      assignee: who,
      paymentMethod: PaymentMethod.PO,
      budgetLine: DEFAULT_BUDGET_LINE,
      fiscalYear: defaultFy,
      vendor: newReqVendor || undefined,
      date: today,
      reference: ref
    }, () => newTempId("exp"));
    if (!out.ok) { setNewReqErr(out.reason); return; }
    ctx.apply(`Add spending request`, out, "member");
    const createdId = out.creates[0]?.record.id;
    setAddingReqFor(undefined);
    setNewReqName(""); setNewReqAmt(""); setNewReqVendor(""); setNewReqErr(undefined);
    if (createdId) flashSaved(`req:${createdId}`);
  };

  // Inline rapid expense-line logging under an Approved request
  const startAddLine = (e: Expense) => {
    if (!canLogExpenses(e)) return;
    setExpandedRequests((prev) => new Set(prev).add(e.id));
    setAddingLineFor(e.id);
    setLineName("");
    setLineAmt("");
    setLineDate(today);
    setLineVendor(e.vendor ?? "");
    setLineErr(undefined);
  };
  const cancelAddLine = () => {
    const key = addingLineFor ? `req:${addingLineFor}` : undefined;
    setAddingLineFor(undefined);
    setLineErr(undefined);
    restoreFocus(key);
  };
  const commitAddLine = (e: Expense, keepOpen = false) => {
    const amt = Number(lineAmt.replace(/[$,\s]/g, ""));
    const out = saveLine(e, {
      name: lineName,
      amount: amt,
      date: lineDate || today,
      assignee: who,
      vendor: lineVendor || undefined,
      fiscalYear: requestYear(e, today)
    }, () => newTempId("line"));
    if (!out.ok) { setLineErr(out.reason); return; }
    ctx.apply(`Log expense on ${e.name}`, out, "member");
    const createdId = out.creates[0]?.record.id;
    if (createdId) flashSaved(`line:${createdId}`);
    if (keepOpen) {
      setLineName("");
      setLineAmt("");
      setLineErr(undefined);
    } else {
      setAddingLineFor(undefined);
      setLineErr(undefined);
      restoreFocus(`req:${e.id}`);
    }
  };

  // Export CSV for active mode
  const exportCsv = () => {
    const tag = scopeParam(scope) ?? "current";
    if (mode === "budgets") {
      const headers = ["Project", "Site", "Budget", "Committed", "Pending", "Spent", "Remaining", "% Used", "Health"];
      const rows: (string | number)[][] = projects.map((v) => {
        const b = v.budget;
        const pct = b.budget > 0 ? Math.round((b.committed / b.budget) * 100) : 0;
        return [v.project.name, siteOf(v.project.galleryId), b.budget, b.committed, b.inApproval, b.spent, b.remaining, `${pct}%`, b.health];
      });
      if (projects.length) {
        const pct = totals.budget > 0 ? Math.round((totals.committed / totals.budget) * 100) : 0;
        rows.push(["Totals", "", totals.budget, totals.committed, totals.inApproval, totals.spent, totals.remaining, `${pct}%`, totals.health]);
      }
      const csv = buildCsv(headers, rows);
      downloadBytes(new TextEncoder().encode(csv), `exhibitions-budgets-${tag}-${today}.csv`, "text/csv;charset=utf-8");
    } else {
      const headers = ["Reference", "Request", "Project", "Site", "Stage", "Category", "Owner", "Vendor", "Fiscal Year", "Amount", "Spent", "Remaining"];
      const rows: (string | number)[][] = ledgerRows.map((r) => [
        r.expense.reference ?? "",
        r.expense.name,
        r.project.name,
        r.site,
        STAGE_LABEL[r.stage],
        BUDGET_LINE_LABEL[r.expense.budgetLine ?? -1] ?? "",
        r.expense.assignee ?? "",
        r.expense.vendor ?? "",
        fiscalLabel(requestYear(r.expense, today)),
        r.expense.amount ?? 0,
        r.spent,
        r.stage === "approved" ? (r.expense.amount ?? 0) - r.spent : 0
      ]);
      if (ledgerRows.length) {
        rows.push(["", "Totals", "", "", "", "", "", "", "", ledgerTotals.amount, ledgerTotals.spent, ledgerTotals.remaining]);
      }
      const csv = buildCsv(headers, rows);
      downloadBytes(new TextEncoder().encode(csv), `exhibitions-spending-ledger-${tag}-${today}.csv`, "text/csv;charset=utf-8");
    }
  };

  // Build ordered keyboard row keys for the current render
  const orderedKeys: string[] = [];
  if (mode === "budgets") {
    for (const v of projects) {
      orderedKeys.push(`prj:${v.project.id}`);
      if (expandedProjects.has(v.project.id)) {
        for (const e of v.expenses) {
          orderedKeys.push(`req:${e.id}`);
          if (expandedRequests.has(e.id) && canLogExpenses(e)) {
            const rl = requestLines(e, ctx.data.expenseLines);
            for (const l of rl.lines) orderedKeys.push(`line:${l.id}`);
            orderedKeys.push(`addline:${e.id}`);
          }
        }
        orderedKeys.push(`add:${v.project.id}`);
      }
    }
  } else {
    for (const g of ledgerGroups) {
      for (const r of g.rows) orderedKeys.push(`req:${r.expense.id}`);
    }
    orderedKeys.push("add:_ledger");
  }
  rowOrderRef.current = orderedKeys;

  const moveRow = (currentKey: string, delta: number) => {
    const list = rowOrderRef.current;
    const idx = list.indexOf(currentKey);
    if (idx < 0) return;
    const next = list[idx + delta];
    if (!next) return;
    setSelectedKey(next);
    rowRefs.current.get(next)?.focus();
  };

  const handleRowKey = (
    e: KeyboardEvent<HTMLTableRowElement>,
    key: string,
    opts?: {
      onExpand?(): void;
      onCollapse?(): void;
      onEdit?(): void;
    }
  ) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowDown") { e.preventDefault(); moveRow(key, 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); moveRow(key, -1); }
    else if (e.key === "ArrowRight" && opts?.onExpand) { e.preventDefault(); opts.onExpand(); }
    else if (e.key === "ArrowLeft" && opts?.onCollapse) { e.preventDefault(); opts.onCollapse(); }
    else if ((e.key === "Enter" || e.key === "F2") && opts?.onEdit) { e.preventDefault(); opts.onEdit(); }
  };

  // Clear selection if row disappears
  useEffect(() => {
    if (selectedKey && !rowOrderRef.current.includes(selectedKey)) setSelectedKey(undefined);
  }, [mode, search, stageFilter]);

  return (
    <>
      <div className="gp-port-toolbar gp-sheet-viewbar" role="toolbar" aria-label="Budget and spending controls">
        <Filters data={ctx.data} filter={ctx.filter} onChange={ctx.setFilter} ariaLabel="Filter spending" />
        <span className="gp-filter-sep" aria-hidden="true" />
        {scopePicker}
        <span className="gp-filter-sep" aria-hidden="true" />
        <div className="gp-seg" role="group" aria-label="Spending view mode">
          <button type="button" className={"gp-seg-btn" + (mode === "budgets" ? " is-active" : "")} onClick={() => setMode("budgets")}>
            Project budgets
          </button>
          <button type="button" className={"gp-seg-btn" + (mode === "ledger" ? " is-active" : "")} onClick={() => setMode("ledger")}>
            Spending ledger
          </button>
        </div>
        {mode === "ledger" && (
          <>
            <div className="gp-seg" role="group" aria-label="Stage filter">
              {(["all", "pending", "approved", "returned"] as LedgerStage[]).map((st) => (
                <button key={st} type="button" className={"gp-seg-btn" + (stageFilter === st ? " is-active" : "")} onClick={() => setStageFilter(st)}>
                  {st === "all" ? "All" : st === "pending" ? "Pending" : st === "approved" ? "Approved" : "Returned"}
                </button>
              ))}
            </div>
            <span className="gp-scope">
              <span className="gp-scope-label" id="gp-ledger-group-label">Group by</span>
              <Dropdown size="small" className="gp-filter" aria-labelledby="gp-ledger-group-label"
                value={groupBy === "project" ? "Project" : groupBy === "site" ? "Site" : groupBy === "stage" ? "Stage" : "None"}
                selectedOptions={[groupBy]}
                onOptionSelect={(_, d) => setGroupBy((d.optionValue as LedgerGroup) ?? "project")}>
                <Option value="project">Project</Option>
                <Option value="site">Site</Option>
                <Option value="stage">Stage</Option>
                <Option value="none">None</Option>
              </Dropdown>
            </span>
          </>
        )}
        <span className="gp-spacer" />
        <div className="gp-seg" role="group" aria-label="Row density">
          <button type="button" className={"gp-seg-btn" + (dense ? " is-active" : "")} onClick={() => { if (!dense) onToggleDense(); }}>Compact</button>
          <button type="button" className={"gp-seg-btn" + (!dense ? " is-active" : "")} onClick={() => { if (dense) onToggleDense(); }}>Roomy</button>
        </div>
        <ToggleButton size="small" appearance="subtle" icon={<Color16Regular />} checked={condFmt} onClick={onToggleCondFmt}>
          Highlights
        </ToggleButton>
        <FindBox label="Find project, request or vendor" value={search} onChange={setSearch} />
        <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} onClick={exportCsv}>
          Export CSV
        </Button>
      </div>

      {scope.kind !== "current" && (
        <div className="gp-scope-banner" role="status">
          <span>Showing <span className="gp-sc-strong">{scopeLabel(scope)}</span> ({projects.length} {projects.length === 1 ? "project" : "projects"}).</span>
          <button type="button" className="gp-link-btn" onClick={onResetScope}>Reset to current</button>
        </div>
      )}

      <div className="gp-sheet-summary" role="region" aria-label="Budget summary">
        <div className="gp-sheet-summary-metrics">
          <span>Budget <span className="gp-sc-strong">{money(totals.budget)}</span></span>
          <span className="gp-essence-sep" aria-hidden="true">·</span>
          <span>Committed <span className="gp-sc-strong">{money(totals.committed)}</span></span>
          <span className="gp-essence-sep" aria-hidden="true">·</span>
          <span>Pending <span className="gp-sc-strong">{money(totals.inApproval)}</span>{totals.awaitingCount > 0 ? ` (${totals.awaitingCount})` : ""}</span>
          <span className="gp-essence-sep" aria-hidden="true">·</span>
          <span>Spent <span className="gp-sc-strong">{money(totals.spent)}</span></span>
          <span className="gp-essence-sep" aria-hidden="true">·</span>
          <span className={totals.remaining < 0 ? "gp-cell-bad" : undefined}>
            Remaining <span className="gp-sc-strong">{money(totals.remaining)}</span>
          </span>
          <HealthPill health={totals.health} />
        </div>
        <div className="gp-sheet-kbd" aria-hidden="true">
          <kbd>↑↓</kbd> Move · <kbd>←→</kbd> Expand · <kbd>Enter</kbd> Edit · <kbd>Esc</kbd> Cancel
        </div>
      </div>

      <section className={"gp-sheet-frame" + (condFmt ? " has-condfmt" : "") + (dense ? " is-dense" : "")} aria-label={mode === "budgets" ? "Project budgets" : "Spending ledger"}>
        {mode === "budgets" ? (
          <div className="gp-sheet-scroll">
            <table className="gp-sheet-table gp-sheet-spend">
              <thead>
                <tr>
                  <th className="gp-col-exp" aria-label="Expand" />
                  <th className="gp-col-name">Project / Request / Expense</th>
                  <th className="gp-col-num">Budget ✎</th>
                  <th className="gp-col-num">Committed</th>
                  <th className="gp-col-num">Pending</th>
                  <th className="gp-col-num">Spent</th>
                  <th className="gp-col-num">Remaining</th>
                  <th className="gp-col-pct">% Used</th>
                  <th className="gp-col-health">Status</th>
                  <th className="gp-col-act">Action</th>
                </tr>
              </thead>
              <tbody>
                {projects.map((v) => {
                  const p = v.project;
                  const b = v.budget;
                  const pKey = `prj:${p.id}`;
                  const isExp = expandedProjects.has(p.id);
                  const pct = b.budget > 0 ? Math.round((b.committed / b.budget) * 100) : 0;
                  const over = b.remaining < 0;
                  const editingBudget = editBudgetId === p.id;
                  return (
                    <Fragment key={p.id}>
                      <tr
                        ref={(el) => { rowRefs.current.set(pKey, el); }}
                        tabIndex={0}
                        className={
                          "gp-sheet-row gp-spend-l1" +
                          (selectedKey === pKey ? " is-selected" : "") +
                          (savedKey === pKey ? " is-saved" : "") +
                          (over ? " is-cf-bad" : b.health === "risk" ? " is-cf-warn" : "")
                        }
                        onClick={() => setSelectedKey(pKey)}
                        onKeyDown={(e) => handleRowKey(e, pKey, {
                          onExpand: () => { if (!isExp) toggleProject(p.id); },
                          onCollapse: () => { if (isExp) toggleProject(p.id); },
                          onEdit: () => startBudgetEdit(p),
                        })}
                      >
                        <td className="gp-col-exp">
                          <button
                            type="button"
                            className="gp-exp-btn"
                            aria-expanded={isExp}
                            aria-label={`${isExp ? "Collapse" : "Expand"} ${p.name}`}
                            onClick={(ev) => { ev.stopPropagation(); toggleProject(p.id); }}
                          >
                            {isExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                          </button>
                        </td>
                        <td className="gp-col-name">
                          <div className="gp-sheet-namecell">
                            <span className="gp-sc-strong">{p.name}</span>
                            <span className="gp-sheet-sub">
                              {siteOf(p.galleryId)} · {v.expenses.length} {v.expenses.length === 1 ? "request" : "requests"}
                            </span>
                          </div>
                        </td>
                        <td className={"gp-col-num gp-cell-editable" + (editingBudget ? " is-editing" : "")}
                          onClick={(ev) => { if (!editingBudget) { ev.stopPropagation(); startBudgetEdit(p); } }}>
                          {editingBudget ? (
                            <div className="gp-cell-editor" onClick={(ev) => ev.stopPropagation()}>
                              <div className="gp-cell-editor-row">
                                <Input
                                  size="small"
                                  autoFocus
                                  aria-label={`Budget for ${p.name}`}
                                  value={budgetDraft}
                                  onChange={(_, d) => { setBudgetDraft(d.value); setBudgetErr(undefined); }}
                                  onKeyDown={(ev) => {
                                    if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitBudgetEdit(p); }
                                    else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelBudgetEdit(); }
                                  }}
                                />
                                <button type="button" className="gp-cell-btn is-ok" aria-label="Save budget" onClick={() => commitBudgetEdit(p)}>
                                  <Checkmark16Regular />
                                </button>
                                <button type="button" className="gp-cell-btn" aria-label="Cancel edit" onClick={cancelBudgetEdit}>
                                  <Dismiss16Regular />
                                </button>
                              </div>
                              {budgetErr && <span className="gp-cell-err">{budgetErr}</span>}
                            </div>
                          ) : (
                            <button type="button" className="gp-cell-trigger" onClick={(ev) => { ev.stopPropagation(); startBudgetEdit(p); }}>
                              {b.budget > 0 ? money(b.budget) : <span className="gp-muted">—</span>}
                            </button>
                          )}
                        </td>
                        <td className="gp-col-num">{money(b.committed)}</td>
                        <td className={"gp-col-num" + (b.inApproval > 0 ? " is-cf-warn-cell" : "")}>
                          {b.inApproval > 0 ? money(b.inApproval) : <span className="gp-muted">—</span>}
                        </td>
                        <td className="gp-col-num">{money(b.spent)}</td>
                        <td className={"gp-col-num" + (over ? " is-cf-bad-cell gp-cell-bad" : b.remaining === 0 && b.budget > 0 ? " is-cf-ok-cell" : "")}>
                          <span className="gp-sc-strong">{b.budget > 0 ? money(b.remaining) : "—"}</span>
                        </td>
                        <td className="gp-col-pct">
                          {b.budget > 0 ? (
                            <div className="gp-microbar-wrap">
                              <div className="gp-microbar">
                                <span className={"gp-microbar-fill is-" + b.health} style={{ width: `${Math.min(100, pct)}%` }} />
                              </div>
                              <span className="gp-microbar-lbl">{pct}%</span>
                            </div>
                          ) : <span className="gp-muted">—</span>}
                        </td>
                        <td className="gp-col-health"><HealthPill health={b.health} /></td>
                        <td className="gp-col-act">
                          <button
                            type="button"
                            className="gp-icon-link"
                            title={`Inspect ${p.name}`}
                            aria-label={`Inspect ${p.name}`}
                            onClick={(ev) => { ev.stopPropagation(); onInspectProject(p.id); }}
                          >
                            <Open16Regular />
                          </button>
                        </td>
                      </tr>

                      {isExp && v.expenses.map((exp) => {
                        const rKey = `req:${exp.id}`;
                        const st = stageOf(exp);
                        const approved = canLogExpenses(exp);
                        const rl = requestLines(exp, ctx.data.expenseLines);
                        const reqExp = expandedRequests.has(exp.id);
                        const editingReq = editReqId === exp.id;
                        const cfClass =
                          st === "returned" ? " is-cf-bad" :
                          st === "witheo" ? " is-cf-warn" :
                          approved && rl.over ? " is-cf-bad" :
                          approved && rl.left === 0 ? " is-cf-ok" : "";
                        return (
                          <Fragment key={exp.id}>
                            <tr
                              ref={(el) => { rowRefs.current.set(rKey, el); }}
                              tabIndex={0}
                              className={
                                "gp-sheet-row gp-spend-l2" + cfClass +
                                (selectedKey === rKey ? " is-selected" : "") +
                                (savedKey === rKey ? " is-saved" : "")
                              }
                              onClick={() => setSelectedKey(rKey)}
                              onKeyDown={(e) => handleRowKey(e, rKey, {
                                onExpand: approved ? () => { if (!reqExp) toggleRequest(exp.id); } : undefined,
                                onCollapse: approved ? () => { if (reqExp) toggleRequest(exp.id); } : undefined,
                                onEdit: canInlineEditReq(exp) ? () => startReqEdit(exp) : approved ? () => startAddLine(exp) : undefined,
                              })}
                            >
                              <td className="gp-col-exp">
                                {approved && (
                                  <button
                                    type="button"
                                    className="gp-exp-btn gp-exp-l2"
                                    aria-expanded={reqExp}
                                    aria-label={`${reqExp ? "Collapse" : "Expand"} expenses for ${exp.name}`}
                                    onClick={(ev) => { ev.stopPropagation(); toggleRequest(exp.id); }}
                                  >
                                    {reqExp ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                                  </button>
                                )}
                              </td>
                              <td className="gp-col-name gp-indent-1">
                                {editingReq ? (
                                  <div className="gp-cell-editor" onClick={(ev) => ev.stopPropagation()}>
                                    <div className="gp-cell-editor-row">
                                      <Input
                                        size="small"
                                        autoFocus
                                        aria-label="Request title"
                                        value={reqNameDraft}
                                        onChange={(_, d) => { setReqNameDraft(d.value); setReqErr(undefined); }}
                                        onKeyDown={(ev) => {
                                          if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitReqEdit(exp); }
                                          else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelReqEdit(); }
                                        }}
                                      />
                                      <Input
                                        size="small"
                                        className="gp-num-input"
                                        aria-label="Request amount"
                                        value={reqAmtDraft}
                                        onChange={(_, d) => { setReqAmtDraft(d.value); setReqErr(undefined); }}
                                        onKeyDown={(ev) => {
                                          if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitReqEdit(exp); }
                                          else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelReqEdit(); }
                                        }}
                                      />
                                      <button type="button" className="gp-cell-btn is-ok" aria-label="Save request" onClick={() => commitReqEdit(exp)}>
                                        <Checkmark16Regular />
                                      </button>
                                      <button type="button" className="gp-cell-btn" aria-label="Cancel request edit" onClick={cancelReqEdit}>
                                        <Dismiss16Regular />
                                      </button>
                                    </div>
                                    {reqErr && <span className="gp-cell-err">{reqErr}</span>}
                                  </div>
                                ) : (
                                  <div className="gp-sheet-namecell">
                                    <span>
                                      {exp.reference && <code className="gp-ref-code">{exp.reference}</code>}{" "}
                                      {canInlineEditReq(exp) ? (
                                        <button type="button" className="gp-cell-trigger" onClick={(ev) => { ev.stopPropagation(); startReqEdit(exp); }}>
                                          {exp.name}
                                        </button>
                                      ) : exp.name}
                                    </span>
                                    <span className="gp-sheet-sub">
                                      {[
                                        BUDGET_LINE_LABEL[exp.budgetLine ?? -1],
                                        exp.vendor,
                                        exp.assignee,
                                        approved ? `${rl.lines.length} ${rl.lines.length === 1 ? "expense" : "expenses"}` : undefined
                                      ].filter(Boolean).join(" · ")}
                                    </span>
                                  </div>
                                )}
                              </td>
                              <td className="gp-col-num gp-muted">—</td>
                              <td className="gp-col-num">{approved ? money(exp.amount ?? 0) : <span className="gp-muted">—</span>}</td>
                              <td className={"gp-col-num" + (isAwaiting(exp) ? " is-cf-warn-cell" : "")}>
                                {isAwaiting(exp) ? money(exp.amount ?? 0) : <span className="gp-muted">—</span>}
                              </td>
                              <td className="gp-col-num">{approved ? money(rl.spent, true) : <span className="gp-muted">—</span>}</td>
                              <td className={"gp-col-num" + (approved && rl.over ? " is-cf-bad-cell gp-cell-bad" : approved && rl.left === 0 ? " is-cf-ok-cell" : "")}>
                                {approved ? money(rl.left, true) : <span className="gp-muted">—</span>}
                              </td>
                              <td className="gp-col-pct">
                                {approved && (exp.amount ?? 0) > 0 ? (
                                  <span className="gp-microbar-lbl">{Math.round((rl.spent / (exp.amount ?? 1)) * 100)}%</span>
                                ) : <span className="gp-muted">—</span>}
                              </td>
                              <td className="gp-col-health">
                                <span className={"gp-pill " + (st === "approved" ? "is-ok" : st === "returned" ? "is-bad" : st === "witheo" ? "is-warn" : "is-neutral")}>
                                  {STAGE_LABEL[st]}
                                </span>
                              </td>
                              <td className="gp-col-act">
                                <div className="gp-act-inline">
                                  {approved && (
                                    <button
                                      type="button"
                                      className="gp-inline-addbtn"
                                      onClick={(ev) => { ev.stopPropagation(); startAddLine(exp); }}
                                    >
                                      + Expense
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="gp-icon-link"
                                    title={`Open ${exp.name}`}
                                    aria-label={`Open ${exp.name}`}
                                    onClick={(ev) => { ev.stopPropagation(); ctx.open({ type: "request", id: exp.id }); }}
                                  >
                                    <Open16Regular />
                                  </button>
                                </div>
                              </td>
                            </tr>

                            {approved && reqExp && (
                              <>
                                {rl.lines.map((line: ExpenseLine) => {
                                  const lKey = `line:${line.id}`;
                                  return (
                                    <tr
                                      key={line.id}
                                      ref={(el) => { rowRefs.current.set(lKey, el); }}
                                      tabIndex={0}
                                      className={
                                        "gp-sheet-row gp-spend-l3" +
                                        (selectedKey === lKey ? " is-selected" : "") +
                                        (savedKey === lKey ? " is-saved" : "")
                                      }
                                      onClick={() => setSelectedKey(lKey)}
                                      onKeyDown={(e) => handleRowKey(e, lKey, {
                                        onCollapse: () => { toggleRequest(exp.id); restoreFocus(rKey); }
                                      })}
                                    >
                                      <td className="gp-col-exp" />
                                      <td className="gp-col-name gp-indent-2">
                                        <div className="gp-sheet-namecell">
                                          <span>{line.name}</span>
                                          <span className="gp-sheet-sub">
                                            {[line.date ? fmtDay(line.date) : undefined, line.vendor, line.assignee].filter(Boolean).join(" · ")}
                                          </span>
                                        </div>
                                      </td>
                                      <td className="gp-col-num gp-muted">—</td>
                                      <td className="gp-col-num gp-muted">—</td>
                                      <td className="gp-col-num gp-muted">—</td>
                                      <td className="gp-col-num">{money(line.amount ?? 0, true)}</td>
                                      <td className="gp-col-num gp-muted">—</td>
                                      <td className="gp-col-pct gp-muted">—</td>
                                      <td className="gp-col-health"><span className="gp-muted">Logged</span></td>
                                      <td className="gp-col-act" />
                                    </tr>
                                  );
                                })}

                                <tr
                                  ref={(el) => { rowRefs.current.set(`addline:${exp.id}`, el); }}
                                  tabIndex={addingLineFor === exp.id ? -1 : 0}
                                  className="gp-sheet-row gp-spend-l3 gp-spend-addrow"
                                  onKeyDown={(e) => handleRowKey(e, `addline:${exp.id}`, {
                                    onEdit: () => startAddLine(exp)
                                  })}
                                >
                                  <td className="gp-col-exp" />
                                  <td colSpan={9} className="gp-indent-2">
                                    {addingLineFor === exp.id ? (
                                      <div className="gp-quickform" onClick={(ev) => ev.stopPropagation()}>
                                        <div className="gp-quickform-row">
                                          <Input size="small" autoFocus placeholder="Expense description" aria-label="Expense description" value={lineName}
                                            onChange={(_, d) => { setLineName(d.value); setLineErr(undefined); }}
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter") { ev.preventDefault(); commitAddLine(exp, true); }
                                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddLine(); }
                                            }} />
                                          <Input size="small" className="gp-num-input" placeholder="Amount" aria-label="Expense amount" value={lineAmt}
                                            onChange={(_, d) => { setLineAmt(d.value); setLineErr(undefined); }}
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter") { ev.preventDefault(); commitAddLine(exp, true); }
                                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddLine(); }
                                            }} />
                                          <Input size="small" type="date" aria-label="Expense date" value={lineDate}
                                            onChange={(_, d) => setLineDate(d.value as ISODay)}
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter") { ev.preventDefault(); commitAddLine(exp, true); }
                                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddLine(); }
                                            }} />
                                          <Input size="small" placeholder="Vendor (optional)" aria-label="Vendor" value={lineVendor}
                                            onChange={(_, d) => setLineVendor(d.value)}
                                            onKeyDown={(ev) => {
                                              if (ev.key === "Enter") { ev.preventDefault(); commitAddLine(exp, true); }
                                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddLine(); }
                                            }} />
                                          <button type="button" className="gp-cell-btn is-ok" aria-label="Save expense" onClick={() => commitAddLine(exp, false)}>
                                            <Checkmark16Regular />
                                          </button>
                                          <button type="button" className="gp-cell-btn" aria-label="Cancel expense" onClick={cancelAddLine}>
                                            <Dismiss16Regular />
                                          </button>
                                        </div>
                                        <span className="gp-quickform-hint">Enter saves & opens next · Esc closes</span>
                                        {lineErr && <span className="gp-cell-err">{lineErr}</span>}
                                      </div>
                                    ) : (
                                      <button type="button" className="gp-addrow-btn" onClick={() => startAddLine(exp)}>
                                        <Add16Regular /> Log expense against {exp.name}
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              </>
                            )}
                          </Fragment>
                        );
                      })}

                      {isExp && (
                        <tr
                          ref={(el) => { rowRefs.current.set(`add:${p.id}`, el); }}
                          tabIndex={addingReqFor === p.id ? -1 : 0}
                          className="gp-sheet-row gp-spend-l2 gp-spend-addrow"
                          onKeyDown={(e) => handleRowKey(e, `add:${p.id}`, {
                            onEdit: () => startAddReq(p.id)
                          })}
                        >
                          <td className="gp-col-exp" />
                          <td colSpan={9} className="gp-indent-1">
                            {addingReqFor === p.id ? (
                              <div className="gp-quickform" onClick={(ev) => ev.stopPropagation()}>
                                <div className="gp-quickform-row">
                                  <Input size="small" autoFocus placeholder="Spending request title" aria-label="Spending request title" value={newReqName}
                                    onChange={(_, d) => { setNewReqName(d.value); setNewReqErr(undefined); }}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                                      else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                                    }} />
                                  <Input size="small" className="gp-num-input" placeholder="Whole $" aria-label="Request amount" value={newReqAmt}
                                    onChange={(_, d) => { setNewReqAmt(d.value); setNewReqErr(undefined); }}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                                      else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                                    }} />
                                  <Input size="small" placeholder="Vendor (optional)" aria-label="Vendor" value={newReqVendor}
                                    onChange={(_, d) => setNewReqVendor(d.value)}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                                      else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                                    }} />
                                  <button type="button" className="gp-cell-btn is-ok" aria-label="Save spending request" onClick={commitAddReq}>
                                    <Checkmark16Regular />
                                  </button>
                                  <button type="button" className="gp-cell-btn" aria-label="Cancel spending request" onClick={cancelAddReq}>
                                    <Dismiss16Regular />
                                  </button>
                                </div>
                                {newReqErr && <span className="gp-cell-err">{newReqErr}</span>}
                              </div>
                            ) : (
                              <button type="button" className="gp-addrow-btn" onClick={() => startAddReq(p.id)}>
                                <Add16Regular /> Add spending request to {p.name}
                              </button>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="gp-sheet-totals">
                  <td />
                  <td><span className="gp-sc-strong">Totals ({projects.length} {projects.length === 1 ? "project" : "projects"})</span></td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(totals.budget)}</span></td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(totals.committed)}</span></td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(totals.inApproval)}</span></td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(totals.spent)}</span></td>
                  <td className={"gp-col-num" + (totals.remaining < 0 ? " gp-cell-bad" : "")}>
                    <span className="gp-sc-strong">{money(totals.remaining)}</span>
                  </td>
                  <td className="gp-col-pct">
                    <span className="gp-sc-strong">{totals.budget > 0 ? `${Math.round((totals.committed / totals.budget) * 100)}%` : "—"}</span>
                  </td>
                  <td className="gp-col-health"><HealthPill health={totals.health} /></td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="gp-sheet-scroll">
            <table className="gp-sheet-table gp-sheet-ledger">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Request</th>
                  <th>Project</th>
                  <th>Category</th>
                  <th>Owner / Vendor</th>
                  <th>Stage</th>
                  <th className="gp-col-num">Amount</th>
                  <th className="gp-col-num">Spent</th>
                  <th className="gp-col-num">Remaining</th>
                  <th className="gp-col-act">Action</th>
                </tr>
              </thead>
              <tbody>
                {ledgerGroups.map((grp) => (
                  <Fragment key={grp.key}>
                    {groupBy !== "none" && (
                      <tr className="gp-sheet-grouphead">
                        <td colSpan={10}>
                          <span className="gp-sc-strong">{grp.label}</span>
                          <span className="gp-sheet-sub">
                            {" "}· {grp.rows.length} {grp.rows.length === 1 ? "request" : "requests"} · {money(grp.rows.reduce((s, r) => s + (r.expense.amount ?? 0), 0))}
                          </span>
                        </td>
                      </tr>
                    )}
                    {grp.rows.map((r) => {
                      const e = r.expense;
                      const rKey = `req:${e.id}`;
                      const approved = r.stage === "approved";
                      const rem = approved ? (e.amount ?? 0) - r.spent : 0;
                      const editing = editReqId === e.id;
                      const cfClass =
                        r.stage === "returned" ? " is-cf-bad" :
                        r.stage === "witheo" ? " is-cf-warn" :
                        approved && r.over ? " is-cf-bad" :
                        approved && rem === 0 ? " is-cf-ok" : "";
                      return (
                        <tr
                          key={e.id}
                          ref={(el) => { rowRefs.current.set(rKey, el); }}
                          tabIndex={0}
                          className={
                            "gp-sheet-row" + cfClass +
                            (selectedKey === rKey ? " is-selected" : "") +
                            (savedKey === rKey ? " is-saved" : "")
                          }
                          onClick={() => setSelectedKey(rKey)}
                          onKeyDown={(ev) => handleRowKey(ev, rKey, {
                            onEdit: canInlineEditReq(e) ? () => startReqEdit(e) : undefined
                          })}
                        >
                          <td><code className="gp-ref-code">{e.reference || "—"}</code></td>
                          <td>
                            {editing ? (
                              <div className="gp-cell-editor" onClick={(ev) => ev.stopPropagation()}>
                                <div className="gp-cell-editor-row">
                                  <Input size="small" autoFocus aria-label="Request title" value={reqNameDraft}
                                    onChange={(_, d) => { setReqNameDraft(d.value); setReqErr(undefined); }}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitReqEdit(e); }
                                      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelReqEdit(); }
                                    }} />
                                  <Input size="small" className="gp-num-input" aria-label="Request amount" value={reqAmtDraft}
                                    onChange={(_, d) => { setReqAmtDraft(d.value); setReqErr(undefined); }}
                                    onKeyDown={(ev) => {
                                      if (ev.key === "Enter") { ev.preventDefault(); ev.stopPropagation(); commitReqEdit(e); }
                                      else if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); cancelReqEdit(); }
                                    }} />
                                  <button type="button" className="gp-cell-btn is-ok" aria-label="Save request" onClick={() => commitReqEdit(e)}>
                                    <Checkmark16Regular />
                                  </button>
                                  <button type="button" className="gp-cell-btn" aria-label="Cancel request edit" onClick={cancelReqEdit}>
                                    <Dismiss16Regular />
                                  </button>
                                </div>
                                {reqErr && <span className="gp-cell-err">{reqErr}</span>}
                              </div>
                            ) : canInlineEditReq(e) ? (
                              <button type="button" className="gp-cell-trigger" onClick={(ev) => { ev.stopPropagation(); startReqEdit(e); }}>
                                {e.name}
                              </button>
                            ) : (
                              <span>{e.name}</span>
                            )}
                          </td>
                          <td>
                            <button type="button" className="gp-link-btn" onClick={(ev) => { ev.stopPropagation(); onInspectProject(r.project.id); }}>
                              {r.project.name}
                            </button>
                          </td>
                          <td>{BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? <span className="gp-muted">—</span>}</td>
                          <td>
                            <div className="gp-sheet-namecell">
                              <span>{e.assignee || "—"}</span>
                              {e.vendor && <span className="gp-sheet-sub">{e.vendor}</span>}
                            </div>
                          </td>
                          <td>
                            <span className={"gp-pill " + (approved ? "is-ok" : r.stage === "returned" ? "is-bad" : r.stage === "witheo" ? "is-warn" : "is-neutral")}>
                              {STAGE_LABEL[r.stage]}
                            </span>
                          </td>
                          <td className="gp-col-num"><span className="gp-sc-strong">{money(e.amount ?? 0)}</span></td>
                          <td className="gp-col-num">{approved ? money(r.spent, true) : <span className="gp-muted">—</span>}</td>
                          <td className={"gp-col-num" + (approved && r.over ? " is-cf-bad-cell gp-cell-bad" : approved && rem === 0 ? " is-cf-ok-cell" : "")}>
                            {approved ? money(rem, true) : <span className="gp-muted">—</span>}
                          </td>
                          <td className="gp-col-act">
                            <button
                              type="button"
                              className="gp-icon-link"
                              title={`Open ${e.name}`}
                              aria-label={`Open ${e.name}`}
                              onClick={(ev) => { ev.stopPropagation(); ctx.open({ type: "request", id: e.id }); }}
                            >
                              <Open16Regular />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
                <tr
                  ref={(el) => { rowRefs.current.set("add:_ledger", el); }}
                  tabIndex={addingReqFor === "_ledger" ? -1 : 0}
                  className="gp-sheet-row gp-spend-addrow"
                  onKeyDown={(ev) => handleRowKey(ev, "add:_ledger", {
                    onEdit: () => startAddReq("_ledger")
                  })}
                >
                  <td colSpan={10}>
                    {addingReqFor === "_ledger" ? (
                      <div className="gp-quickform" onClick={(ev) => ev.stopPropagation()}>
                        <div className="gp-quickform-row">
                          <Dropdown size="small" className="gp-filter" aria-label="Project"
                            value={projects.find((p) => p.project.id === newReqProjId)?.project.name ?? "Choose project"}
                            selectedOptions={newReqProjId ? [newReqProjId] : []}
                            onOptionSelect={(_, d) => setNewReqProjId(d.optionValue ?? "")}>
                            {projects.map((p) => (
                              <Option key={p.project.id} value={p.project.id}>{p.project.name}</Option>
                            ))}
                          </Dropdown>
                          <Input size="small" autoFocus placeholder="Spending request title" aria-label="Spending request title" value={newReqName}
                            onChange={(_, d) => { setNewReqName(d.value); setNewReqErr(undefined); }}
                            onKeyDown={(ev) => {
                              if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                            }} />
                          <Input size="small" className="gp-num-input" placeholder="Whole $" aria-label="Request amount" value={newReqAmt}
                            onChange={(_, d) => { setNewReqAmt(d.value); setNewReqErr(undefined); }}
                            onKeyDown={(ev) => {
                              if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                            }} />
                          <Input size="small" placeholder="Vendor (optional)" aria-label="Vendor" value={newReqVendor}
                            onChange={(_, d) => setNewReqVendor(d.value)}
                            onKeyDown={(ev) => {
                              if (ev.key === "Enter") { ev.preventDefault(); commitAddReq(); }
                              else if (ev.key === "Escape") { ev.preventDefault(); cancelAddReq(); }
                            }} />
                          <button type="button" className="gp-cell-btn is-ok" aria-label="Save spending request" onClick={commitAddReq}>
                            <Checkmark16Regular />
                          </button>
                          <button type="button" className="gp-cell-btn" aria-label="Cancel spending request" onClick={cancelAddReq}>
                            <Dismiss16Regular />
                          </button>
                        </div>
                        {newReqErr && <span className="gp-cell-err">{newReqErr}</span>}
                      </div>
                    ) : (
                      <button type="button" className="gp-addrow-btn" onClick={() => startAddReq("_ledger")}>
                        <Add16Regular /> Add spending request
                      </button>
                    )}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="gp-sheet-totals">
                  <td colSpan={6}>
                    <span className="gp-sc-strong">Totals ({ledgerRows.length} {ledgerRows.length === 1 ? "request" : "requests"})</span>
                  </td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(ledgerTotals.amount)}</span></td>
                  <td className="gp-col-num"><span className="gp-sc-strong">{money(ledgerTotals.spent, true)}</span></td>
                  <td className={"gp-col-num" + (ledgerTotals.remaining < 0 ? " gp-cell-bad" : "")}>
                    <span className="gp-sc-strong">{money(ledgerTotals.remaining, true)}</span>
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
