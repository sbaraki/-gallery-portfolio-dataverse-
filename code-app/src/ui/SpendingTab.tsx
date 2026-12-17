/** A project's Spending tab: the budget strip, spending requests with inline-expandable ExpenseGrid ledgers
 *  for approved commitments, and RequestDetails rendered inside the shared right-side InspectorDrawer. */
import {
  Button, Input,
  Menu, MenuItem, MenuList, MenuPopover, MenuTrigger, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, ArrowDownload16Regular, ArrowUndo16Regular, Attach16Regular, Checkmark16Regular,
  ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, Dismiss16Regular,
  DocumentPdf20Regular, Edit16Regular, MoreHorizontal16Regular, Note16Regular, Warning16Filled
} from "@fluentui/react-icons";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { FEATURES } from "../config/features.ts";
import { tempId } from "../data/store.ts";
import { BUDGET_LINE_LABEL, CommentTarget, PAYMENT_METHOD_LABEL, PaymentMethod } from "../domain/choices.ts";
import { estimatesByCategory, estimatesByYear, fourLayerSummary } from "../domain/components.ts";
import { fiscalYearOf, fmtDay } from "../domain/dates.ts";
import { projectFiscalXlsx, XLSX_MIME } from "../domain/exportXlsx.ts";
import {
  applyApproval, approvalActions, canLogExpenses, fiscalLabel, fiscalPlanOf, fundsLabel, nextReference,
  parseBudgetAllocations, projectCode, removeExpense, removeExpenseLine, requestLines, requestYear,
  saveBudgetAllocations, saveExpense, saveLine, spendCounts, spendRows, spentOf, stageOf, STAGE_LABEL,
  type BudgetAllocations, type ProjectView, type SpendFilter
} from "../domain/project.ts";
import { recordMoment } from "../domain/approvalRecord.ts";
import { isStale, recallDraft, waitingDays } from "../domain/emailApproval.ts";
import type { Expense, ExpenseLine, ISODay } from "../domain/types.ts";
import {
  approveEo, attachEoApproval, eoEmailOf, eoNameOf,
  forApprovalDraft, isPm, requesterOf, returnOf, sendEoEmail, viewApproval, type EoApprovalExtras
} from "./approval.ts";
import type { ForApprovalEmail } from "../domain/emailApproval.ts";
import { SEARCH_FROM } from "../domain/list.ts";
import { FindBox, ItemLink, approveImpact, money } from "./bits.tsx";
import { NotesSection, RichTextView } from "./RichText.tsx";
import { UpdatesSection } from "./UpdatesSection.tsx";
import type { Ctx } from "./ctx.ts";
import { ApproveEoDialog, DraftEoDialog, ReturnDialog } from "./forms.tsx";
import { downloadBytes } from "./files.ts";
import { inspectorOfRoute } from "./route.ts";
import { ConfirmDialog } from "./setupForms.tsx";

/** A logged expense being recorded (line undefined) or corrected (line set). */
export type LineEdit = { expense: Expense; line?: ExpenseLine };

export const category = (e: Expense) => BUDGET_LINE_LABEL[e.budgetLine ?? -1] ?? "";

/** A request's status, the same in its project and in the Portfolio queue: the stage, any warning, and its date.
 *  Warnings are never hover-only: the flag is focusable and labelled, and the sub line says what it says. */
export function StageCell({ e, today }: { e: Expense; today: ISODay }) {
  const st = stageOf(e);
  const stale = st === "witheo" && isStale(e, today);
  const base = st === "submitted" ? (e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : " ")
    : st === "witheo" ? (e.sentToEoAt ? `Sent ${fmtDay(e.sentToEoAt.slice(0, 10), true)}` : e.submittedOn ? `Since ${fmtDay(e.submittedOn, true)}` : "Waiting for reply")
    : e.decisionDate ? fmtDay(e.decisionDate, true) : " ";
  const note = [base.trim() ? base : undefined,
    stale ? `waiting ${waitingDays(e, today)} days` : undefined].filter(Boolean).join(" \u00b7 ");
  return (
    <>
      <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
      {stale && (
        <Tooltip relationship="description" content={`Waiting ${waitingDays(e, today)} days`}>
          <Warning16Filled className="gp-record-flag" tabIndex={0} role="img" aria-label={`Waiting ${waitingDays(e, today)} days`} />
        </Tooltip>
      )}
      <span className="gp-cell-sub">{note || " "}</span>
    </>
  );
}

const roundCents = (n: number) => Math.round(n * 100) / 100;
const fmtSigned = (n: number | undefined) => n === undefined ? "—" : n < 0 ? `-${money(-n)}` : money(n);

function UsedBar({ pct, over }: { pct?: number; over?: boolean }) {
  if (pct === undefined) return <span className="gp-muted">—</span>;
  const clamped = Math.max(0, Math.min(100, pct));
  const tone = over || pct > 100 ? "is-bad" : pct >= 85 ? "is-warn" : "is-ok";
  return (
    <span className="gp-burn" aria-label={`${pct}% used`}>
      <span className="gp-burn-track" aria-hidden="true">
        <span className={"gp-burn-fill " + tone} style={{ width: `${clamped}%` }} />
      </span>
      <span className={"gp-burn-pct gp-num" + (over || pct > 100 ? " gp-cell-bad" : "")}>{pct}%</span>
    </span>
  );
}

type BudgetSortKey = "item" | "category" | "owner" | "fy" | "status" | "forecast" | "committed" | "pending" | "actual" | "variance" | "used";

export function SpendingTab({
  ctx, view, item, filter: propFilter, onFilter, search: propSearch, onSearch, year, onEdit
}: {
  ctx: Ctx; view: ProjectView; /** A request to open (from a link). */ item?: string;
  filter?: SpendFilter; onFilter?(f: SpendFilter): void;
  search?: string; onSearch?(s: string): void;
  year?: number; onYear?(y: number | undefined): void;
  expanded?: Set<string>; onExpanded?(next: Set<string>): void;
  onEdit(e: Expense | "new"): void; onLog?(x: LineEdit): void;
  canLogExpense?: boolean; onLogNew?(): void;
}) {
  const expenses = year === undefined ? view.expenses : view.expenses.filter((e) => requestYear(e, ctx.today) === year);
  const counts = spendCounts(expenses);
  const [localFilter, setLocalFilter] = useState<SpendFilter>("all");
  const filter = onFilter ? (propFilter ?? "all") : localFilter;
  const setFilter = onFilter ?? setLocalFilter;
  const [localSearch, setLocalSearch] = useState("");
  const search = onSearch ? (propSearch ?? "") : localSearch;
  const setSearch = onSearch ?? setLocalSearch;
  const [sort, setSort] = useState<{ key: BudgetSortKey; dir: "asc" | "desc" }>();
  const toggleSort = (key: BudgetSortKey) => setSort((prev) => {
    if (!prev || prev.key !== key) return { key, dir: key === "item" || key === "owner" || key === "fy" || key === "status" ? "asc" : "desc" };
    if (prev.dir === "asc") return { key, dir: "desc" };
    return undefined;
  });
  const [groupByCat, setGroupByCat] = useState(false);
  const [collapsedCats, setCollapsedCats] = useState<Set<number>>(() => new Set());
  const [showEmptyCats, setShowEmptyCats] = useState(false);

  // Inline editing state: category forecast allocation, commitment amount, or inline quick-add in a category.
  const [editCat, setEditCat] = useState<{ cat: number; value: string }>();
  const [editAmt, setEditAmt] = useState<{ id: string; value: string }>();
  const [quickAdd, setQuickAdd] = useState<{ cat: number; name: string; amount: string }>();

  const estByYear = useMemo(
    () => estimatesByYear(view.project.id, ctx.data.gates, ctx.data.gateCriteria),
    [view.project.id, ctx.data.gates, ctx.data.gateCriteria]
  );
  const workplanYears = useMemo(
    () => Object.keys(estByYear.byYear).map(Number).sort((a, b) => a - b),
    [estByYear]
  );
  const plan = useMemo(
    () => fiscalPlanOf(view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, workplanYears),
    [view.project, ctx.data.phases, ctx.data.gates, view.expenses, ctx.data.expenseLines, ctx.today, workplanYears]
  );
  const layers = useMemo(
    () => fourLayerSummary(view.project, ctx.data.gates, ctx.data.gateCriteria, view.expenses, ctx.data.expenseLines, plan, ctx.today, year),
    [view.project, ctx.data.gates, ctx.data.gateCriteria, view.expenses, ctx.data.expenseLines, plan, ctx.today, year]
  );
  const estByCat = useMemo(
    () => estimatesByCategory(view.project.id, ctx.data.gates, ctx.data.gateCriteria, year),
    [view.project.id, ctx.data.gates, ctx.data.gateCriteria, year]
  );

  const handledItem = useRef<string | undefined>(undefined);
  useEffect(() => {
    setCollapsedCats(new Set());
    setEditCat(undefined);
    setEditAmt(undefined);
    setQuickAdd(undefined);
  }, [view.project.id]);
  useEffect(() => {
    if (!item || handledItem.current === item) return;
    const found = view.expenses.find((e) => e.id === item);
    if (!found) return;
    handledItem.current = item;
    ctx.open({ type: "request", id: item });
  }, [item, view.expenses, ctx]);

  const isMember = ctx.can("member", view.project.id);
  const isAdmin = ctx.can("admin");
  const pm = isPm(ctx);
  const activeInspect = inspectorOfRoute(ctx.route);
  const openReqId = activeInspect?.type === "request" ? activeInspect.id : undefined;

  const rows = useMemo(() => spendRows(expenses, filter, search, category), [expenses, filter, search]);
  const rowsByCat = useMemo(() => {
    const map = new Map<number, Expense[]>();
    for (const e of rows) {
      const cat = e.budgetLine ?? 100000006;
      const list = map.get(cat);
      if (list) list.push(e);
      else map.set(cat, [e]);
    }
    return map;
  }, [rows]);

  const activeFyPlan = year !== undefined ? plan.byYear.find((y) => y.fy === year) : undefined;
  const planRows = activeFyPlan ? activeFyPlan.rows : plan.totals.rows;

  const groups = useMemo(() => {
    const mult = sort?.dir === "desc" ? -1 : 1;
    const itemCmp = (a: Expense, b: Expense): number => {
      if (!sort) return 0;
      const ownerOf = (e: Expense) => [e.vendor, e.assignee].filter(Boolean).join(" · ");
      const stLabel = (e: Expense) => (stageOf(e) === "approved" ? "Committed" : STAGE_LABEL[stageOf(e)]);
      const commOf = (e: Expense) => (stageOf(e) === "approved" ? (e.amount ?? 0) : 0);
      const pendOf = (e: Expense) => {
        const s = stageOf(e);
        return s === "submitted" || s === "witheo" ? (e.amount ?? 0) : 0;
      };
      const actOf = (e: Expense) => (stageOf(e) === "approved" ? spentOf(e, ctx.data.expenseLines).spent : 0);
      switch (sort.key) {
        case "item": return mult * a.name.localeCompare(b.name);
        case "category": return mult * (category(a) || "Unassigned").localeCompare(category(b) || "Unassigned");
        case "owner": return mult * ownerOf(a).localeCompare(ownerOf(b));
        case "fy": return mult * (requestYear(a, ctx.today) - requestYear(b, ctx.today));
        case "status": return mult * stLabel(a).localeCompare(stLabel(b));
        case "committed": return mult * (commOf(a) - commOf(b));
        case "pending": return mult * (pendOf(a) - pendOf(b));
        case "actual": return mult * (actOf(a) - actOf(b));
        default: return 0;
      }
    };
    const out = planRows.map((r) => {
      const rawItems = rowsByCat.get(r.category) ?? [];
      const items = sort ? [...rawItems].sort(itemCmp) : rawItems;
      const scopeEst = estByCat.byCategory[r.category] ?? 0;
      const hasExplicitPlan = (r.allocated ?? 0) > 0;
      const forecast = hasExplicitPlan ? r.allocated! : scopeEst;
      const committed = items.reduce((s, e) => s + (stageOf(e) === "approved" ? (e.amount ?? 0) : 0), 0);
      const pending = items.reduce((s, e) => {
        const st = stageOf(e);
        return s + (st === "submitted" || st === "witheo" ? (e.amount ?? 0) : 0);
      }, 0);
      const isFilteredView = filter !== "all";
      const catCommitted = isFilteredView ? roundCents(committed) : r.committed;
      const catPending = isFilteredView ? roundCents(pending) : r.pending;
      const variance = forecast > 0 ? roundCents(forecast - catCommitted) : undefined;
      const burnPct = forecast > 0 ? Math.round((catCommitted / forecast) * 100) : undefined;
      const hasContent = items.length > 0 || forecast > 0 || catCommitted > 0 || catPending > 0;
      return {
        category: r.category,
        label: r.label,
        items,
        forecast,
        hasExplicitPlan,
        committed: catCommitted,
        pending: catPending,
        variance,
        burnPct,
        over: variance !== undefined && variance < 0,
        hasContent
      };
    });
    if (sort) {
      out.sort((a, b) => {
        switch (sort.key) {
          case "item": return mult * a.label.localeCompare(b.label);
          case "forecast": return mult * (a.forecast - b.forecast);
          case "committed": return mult * (a.committed - b.committed);
          case "pending": return mult * (a.pending - b.pending);
          case "variance": return mult * ((a.variance ?? -Infinity) - (b.variance ?? -Infinity));
          case "used": return mult * ((a.burnPct ?? -1) - (b.burnPct ?? -1));
          default: return 0;
        }
      });
    }
    return out;
  }, [planRows, rowsByCat, estByCat, filter, sort, ctx.today, ctx.data.expenseLines]);

  const flatRows = useMemo(() => {
    const mult = sort?.dir === "desc" ? -1 : 1;
    const ownerOf = (e: Expense) => [e.vendor, e.assignee].filter(Boolean).join(" · ") || "";
    const stLabel = (e: Expense) => (stageOf(e) === "approved" ? "Committed" : STAGE_LABEL[stageOf(e)]);
    const commOf = (e: Expense) => (stageOf(e) === "approved" ? (e.amount ?? 0) : 0);
    const pendOf = (e: Expense) => {
      const s = stageOf(e);
      return s === "submitted" || s === "witheo" ? (e.amount ?? 0) : 0;
    };
    const actOf = (e: Expense) => (stageOf(e) === "approved" ? spentOf(e, ctx.data.expenseLines).spent : 0);
    const copy = [...rows];
    if (!sort) return copy;
    copy.sort((a, b) => {
      switch (sort.key) {
        case "item": return mult * a.name.localeCompare(b.name);
        case "category": return mult * (category(a) || "Unassigned").localeCompare(category(b) || "Unassigned");
        case "owner": return mult * ownerOf(a).localeCompare(ownerOf(b));
        case "fy": return mult * (requestYear(a, ctx.today) - requestYear(b, ctx.today));
        case "status": return mult * stLabel(a).localeCompare(stLabel(b));
        case "committed": return mult * (commOf(a) - commOf(b));
        case "pending": return mult * (pendOf(a) - pendOf(b));
        case "actual": return mult * (actOf(a) - actOf(b));
        default: return 0;
      }
    });
    return copy;
  }, [rows, sort, ctx.today, ctx.data.expenseLines]);

  const flatActualTotal = useMemo(
    () => roundCents(flatRows.reduce((s, e) => s + (stageOf(e) === "approved" ? spentOf(e, ctx.data.expenseLines).spent : 0), 0)),
    [flatRows, ctx.data.expenseLines]
  );

  const visibleGroups = useMemo(() => {
    if (showEmptyCats) return groups;
    const active = groups.filter((g) => g.hasContent || quickAdd?.cat === g.category);
    return active.length > 0 ? active : groups.slice(0, 6);
  }, [groups, showEmptyCats, quickAdd]);

  const hiddenEmptyCount = groups.length - visibleGroups.length;

  const grand = useMemo(() => {
    let forecast = 0;
    let committed = 0;
    let pending = 0;
    let count = 0;
    for (const g of visibleGroups) {
      forecast = roundCents(forecast + g.forecast);
      committed = roundCents(committed + g.committed);
      pending = roundCents(pending + g.pending);
      count += g.items.length;
    }
    const baseCap = layers.budget && layers.budget > 0 ? layers.budget : forecast > 0 ? forecast : undefined;
    const variance = baseCap !== undefined ? roundCents(baseCap - committed) : undefined;
    const burnPct = baseCap && baseCap > 0 ? Math.round((committed / baseCap) * 100) : undefined;
    return { forecast, committed, pending, count, baseCap, variance, burnPct };
  }, [visibleGroups, layers.budget]);

  const toggleCat = (cat: number) => setCollapsedCats((prev) => {
    const next = new Set(prev);
    if (next.has(cat)) next.delete(cat); else next.add(cat);
    return next;
  });

  // Inline save for category forecast allocation (`project.budgetAllocations`).
  const commitCatForecast = (cat: number, raw: string) => {
    const cleaned = raw.replace(/[$,\s]/g, "");
    const amt = cleaned === "" ? 0 : Math.round(Number(cleaned));
    if (!Number.isFinite(amt) || amt < 0) { ctx.toast("Enter a valid non-negative dollar amount.", "warning"); return; }
    const cur = parseBudgetAllocations(view.project.budgetAllocations);
    let next: BudgetAllocations;
    if (year !== undefined) {
      const byYear: NonNullable<BudgetAllocations["byYear"]> = { ...(cur.byYear ?? {}) };
      const yb = byYear[year] ? { ...byYear[year], lines: { ...byYear[year].lines } } : { lines: {} };
      if (amt > 0) yb.lines[cat] = amt; else delete yb.lines[cat];
      if (yb.contingency === undefined && Object.keys(yb.lines).length === 0) delete byYear[year];
      else byYear[year] = yb;
      const totalLines: Record<number, number> = {};
      for (const b of Object.values(byYear)) {
        for (const [k, v] of Object.entries(b.lines)) totalLines[Number(k)] = roundCents((totalLines[Number(k)] ?? 0) + v);
      }
      next = { version: 2, lines: totalLines, byYear };
    } else {
      const lines = { ...cur.lines };
      if (amt > 0) lines[cat] = amt; else delete lines[cat];
      next = { version: 1, ...(cur.contingency !== undefined ? { contingency: cur.contingency } : {}), lines };
    }
    const out = saveBudgetAllocations(view.project, next);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    if (out.patches.length) ctx.apply(`${BUDGET_LINE_LABEL[cat] ?? "Category"} forecast saved`, out, "admin");
    setEditCat(undefined);
  };

  // Inline save for a non-approved commitment's amount.
  const commitRowAmount = (e: Expense, raw: string) => {
    const cleaned = raw.replace(/[$,\s]/g, "");
    const amt = Math.round(Number(cleaned));
    if (!Number.isFinite(amt) || amt <= 0) { ctx.toast("Enter a whole dollar amount above zero.", "warning"); return; }
    if (amt === e.amount) { setEditAmt(undefined); return; }
    const out = saveExpense(e, view.project.id, {
      name: e.name,
      amount: amt,
      paymentMethod: e.paymentMethod ?? PaymentMethod.PO,
      sourceOfFunds: e.sourceOfFunds,
      justification: e.justification,
      assignee: e.assignee || ctx.user || ctx.me.name || "Team",
      ownerId: e.ownerId,
      budgetLine: e.budgetLine,
      vendor: e.vendor,
      date: e.date,
      fiscalYear: e.fiscalYear ?? requestYear(e, ctx.today),
      criterionId: e.criterionId
    }, () => tempId("exp"), isAdmin);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${e.name} updated to ${money(amt)}`, out, isAdmin ? "admin" : "member", {
      onDone: (ok) => { if (ok) setEditAmt(undefined); }
    });
  };

  // Inline quick-add commitment directly inside a category group.
  const commitQuickAdd = () => {
    if (!quickAdd) return;
    const title = quickAdd.name.trim();
    const amt = Math.round(Number(quickAdd.amount.replace(/[$,\s]/g, "")));
    if (!title) { ctx.toast("Give the commitment a title.", "warning"); return; }
    if (!Number.isFinite(amt) || amt <= 0) { ctx.toast("Enter a whole dollar amount above zero.", "warning"); return; }
    const targetFy = year ?? fiscalYearOf(ctx.today);
    const out = saveExpense(undefined, view.project.id, {
      name: title,
      amount: amt,
      paymentMethod: PaymentMethod.PO,
      assignee: ctx.user || ctx.me.name || "Team",
      ownerId: ctx.me.id,
      requestedById: ctx.me.id,
      budgetLine: quickAdd.cat,
      date: ctx.today,
      fiscalYear: targetFy,
      reference: nextReference(view.project, targetFy, view.expenses)
    }, () => tempId("exp"), isAdmin);
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`Added ${title}`, out, "member", {
      onDone: (ok) => { if (ok) setQuickAdd(undefined); }
    });
  };

  return (
    <div className="gp-sb-spend gp-budget-sheet-wrap">

      {/* 2. Toolbar */}
      <div className="gp-tab-filters">
        <div className="gp-seg" role="group" aria-label="Filter budget items">
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>
            All <span className="gp-count">{counts.all}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "awaiting"} onClick={() => setFilter("awaiting")}>
            Pending <span className="gp-count">{counts.awaiting}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={filter === "approved"} onClick={() => setFilter("approved")}>
            Committed <span className="gp-count">{counts.approved}</span>
          </button>
          {counts.returned > 0 && (
            <button type="button" className="gp-seg-btn" aria-pressed={filter === "returned"} onClick={() => setFilter("returned")}>
              Returned <span className="gp-count">{counts.returned}</span>
            </button>
          )}
        </div>
        {(expenses.length > SEARCH_FROM || search) && <FindBox label="Find" value={search} onChange={setSearch} />}
        <div className="gp-tab-head-acts gp-tab-filters-end">
          <Button
            size="small"
            appearance="subtle"
            aria-pressed={groupByCat}
            onClick={() => setGroupByCat((v) => !v)}
          >
            {groupByCat ? "Ungroup" : "Group: Category"}
          </Button>
          <Button
            appearance="subtle"
            size="small"
            icon={<ArrowDownload16Regular />}
            aria-label="Export budget to Excel"
            onClick={() => {
              const bytes = projectFiscalXlsx(view, plan, ctx.data.expenseLines, ctx.today);
              downloadBytes(bytes, `${projectCode(view.project).toLowerCase()}-fiscal-plan-${ctx.today}.xlsx`, XLSX_MIME);
            }}
          >
            Export Excel
          </Button>
          {isMember && (
            <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => onEdit("new")}>
              New item
            </Button>
          )}
        </div>
      </div>

      {/* 3. Main Spreadsheet-Style Budget Grid */}
      {(!groupByCat && flatRows.length === 0) || (groupByCat && visibleGroups.length === 0) ? (
        <div className="gp-empty-state">
          <p className="gp-empty">
            {expenses.length === 0 ? "No budget items yet." : "Nothing matches the current filters."}
          </p>
          {(filter !== "all" || !!search) && (
            <Button size="small" appearance="subtle" onClick={() => { setFilter("all"); setSearch(""); }}>
              Clear filters
            </Button>
          )}
        </div>
      ) : (
      <section className="gp-workplan-table-wrap gp-budget-grid-wrap" aria-label="Budget plan">
        <table className="gp-ledger-table gp-budget-sheet" aria-label="Exhibition budget spreadsheet">
          <thead>
            <tr>
              {(
                groupByCat
                  ? ([
                    ["item", "Line item", "gp-bg-col-item", false],
                    ["owner", "Owner / Vendor", "gp-bg-col-owner gp-col-md", false],
                    ["fy", "FY", "gp-bg-col-fy gp-col-lg", false],
                    ["status", "Status", "gp-bg-col-status gp-col-md", false],
                    ["forecast", "Forecast", "gp-col-num gp-bg-col-num gp-col-lg", true],
                    ["committed", "Committed", "gp-col-num gp-bg-col-num", true],
                    ["pending", "Pending", "gp-col-num gp-bg-col-num gp-col-lg", true],
                    ["variance", "Variance", "gp-col-num gp-bg-col-num gp-col-lg", true],
                    ["used", "% Used", "gp-bg-col-burn gp-col-lg", false]
                  ] as const)
                  : ([
                    ["item", "Line item", "gp-bg-col-item", false],
                    ["status", "Status", "gp-bg-col-status", false],
                    ["category", "Category", "gp-col-md", false],
                    ["owner", "Owner / Vendor", "gp-bg-col-owner gp-col-md", false],
                    ["fy", "FY", "gp-bg-col-fy gp-col-lg", false],
                    ["committed", "Committed", "gp-col-num gp-bg-col-num", true],
                    ["pending", "Pending", "gp-col-num gp-bg-col-num gp-col-lg", true],
                    ["actual", "Actual", "gp-col-num gp-bg-col-num gp-col-lg", true]
                  ] as const)
              ).map(([key, label, cls, isNum]) => {
                const active = sort?.key === key;
                const dir = active ? sort.dir : undefined;
                return (
                  <th key={key} className={cls} aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : "none"}>
                    <button
                      type="button"
                      className={"gp-bg-sortbtn" + (isNum ? " is-num" : "") + (active ? " is-active" : "")}
                      onClick={() => toggleSort(key)}
                    >
                      <span>{label}</span>
                      {active && (
                        <span className="gp-bg-sortind" aria-hidden="true">
                          {dir === "asc" ? "▲" : "▼"}
                        </span>
                      )}
                    </button>
                  </th>
                );
              })}
              <th className="gp-col-act" aria-label="Actions" />
            </tr>
          </thead>
            <tbody>
              {!groupByCat ? (
                flatRows.length > 0 ? flatRows.map((e) => {
                  const st = stageOf(e);
                  const stale = st === "witheo" && isStale(e, ctx.today);
                  const fy = requestYear(e, ctx.today);
                  const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "is-ok";
                  const stageLabel = st === "approved" ? "Committed" : STAGE_LABEL[st];
                  const canEditAmt = ((st === "submitted" || st === "returned") && isMember) || (st === "witheo" && pm);
                  const isEditingThisAmt = editAmt?.id === e.id;
                  const isCommitted = st === "approved";
                  const isPending = st === "submitted" || st === "witheo";
                  const actual = isCommitted ? spentOf(e, ctx.data.expenseLines).spent : 0;
                  return (
                    <tr key={e.id} className={"gp-ledger-row gp-bg-row is-" + st + (e.id === openReqId ? " is-selected" : "")}>
                      <td className="gp-bg-col-item">
                        <div className="gp-bg-item-cell">
                          <button
                            type="button"
                            className="gp-sb-rowbtn gp-ledger-title-btn"
                            onClick={() => ctx.open({ type: "request", id: e.id })}
                          >
                            <span className="gp-sb-title">{e.name}</span>
                          </button>
                          {!!e.justification?.trim() && (
                            <Tooltip content="Has notes" relationship="label">
                              <span className="gp-wp-ind" aria-label="Has notes">
                                <Note16Regular fontSize={14} aria-hidden="true" />
                              </span>
                            </Tooltip>
                          )}
                          {stale && <span className="gp-req-due is-late">Waiting {waitingDays(e, ctx.today)}d</span>}
                        </div>
                        <div className="gp-td-sub gp-only-sm">
                          <span className={"gp-req-cat " + stageTone}>{stageLabel}</span>
                          {category(e) && <span className="gp-muted">{category(e)}</span>}
                          {!isCommitted && <span className="gp-num">{money(e.amount ?? 0)}</span>}
                          {[e.vendor, e.assignee].filter(Boolean).length > 0 && (
                            <span className="gp-muted">{[e.vendor, e.assignee].filter(Boolean).join(" · ")}</span>
                          )}
                          <span className="gp-muted gp-num">{fiscalLabel(fy, true)}</span>
                        </div>
                      </td>
                      <td className="gp-bg-col-status">
                        <span className={"gp-req-cat " + stageTone}>{stageLabel}</span>
                      </td>
                      <td className="gp-col-md gp-muted">{category(e) || "—"}</td>
                      <td className="gp-bg-col-owner gp-muted gp-col-md">
                        {[e.vendor, e.assignee].filter(Boolean).join(" · ") || "—"}
                      </td>
                      <td className="gp-bg-col-fy gp-muted gp-num gp-col-lg">{fiscalLabel(fy, true)}</td>
                      <td className="gp-col-num gp-num gp-sc-strong">
                        {isCommitted ? money(e.amount ?? 0) : <span className="gp-muted">—</span>}
                      </td>
                      <td className="gp-col-num gp-num gp-bg-editable-td gp-col-lg">
                        {isEditingThisAmt && editAmt ? (
                          <span className="gp-bg-inline-num" onKeyDown={(ev) => {
                            if (ev.key === "Enter") { ev.preventDefault(); commitRowAmount(e, editAmt.value); }
                            if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setEditAmt(undefined); }
                          }}>
                            <Input
                              autoFocus
                              size="small"
                              inputMode="numeric"
                              aria-label={`Amount for ${e.name}`}
                              value={editAmt.value}
                              onChange={(_, d) => setEditAmt({ id: e.id, value: d.value })}
                            />
                            <button type="button" className="gp-cell-btn is-ok" aria-label="Save amount" onClick={() => commitRowAmount(e, editAmt.value)}><Checkmark16Regular /></button>
                            <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => setEditAmt(undefined)}><Dismiss16Regular /></button>
                          </span>
                        ) : isPending && canEditAmt ? (
                          <button
                            type="button"
                            className="gp-bg-cell-edit"
                            title="Click to edit amount"
                            onClick={() => setEditAmt({ id: e.id, value: String(Math.round(e.amount ?? 0)) })}
                          >
                            {money(e.amount ?? 0)}
                          </button>
                        ) : isPending ? (
                          <span>{money(e.amount ?? 0)}</span>
                        ) : (
                          <span className="gp-muted">—</span>
                        )}
                      </td>
                      <td className="gp-col-num gp-num gp-col-lg">
                        {actual > 0 ? money(actual) : <span className="gp-muted">—</span>}
                      </td>
                      <td className="gp-col-act">
                        <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                      </td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={9} className="gp-muted">No budget items match this view.</td>
                  </tr>
                )
              ) : visibleGroups.map((g) => {
                const isCollapsed = collapsedCats.has(g.category);
                const isEditingForecast = editCat?.cat === g.category;
                const isQuickAdding = quickAdd?.cat === g.category;
                return (
                  <Fragment key={g.category}>
                    <tr className={"gp-ledger-grouphead gp-bg-group" + (g.over ? " is-over" : "")}>
                      <td className="gp-bg-group-main">
                        <button
                          type="button"
                          className="gp-bg-group-toggle"
                          aria-expanded={!isCollapsed}
                          onClick={() => toggleCat(g.category)}
                        >
                          {isCollapsed ? <ChevronRight16Regular /> : <ChevronDown16Regular />}
                          <span className="gp-bg-group-name">{g.label}</span>
                          <span className="gp-count">{g.items.length}</span>
                        </button>
                      </td>
                      <td className="gp-col-md" />
                      <td className="gp-col-lg" />
                      <td className="gp-col-md" />
                      <td className="gp-col-num gp-num gp-bg-editable-td gp-col-lg">
                        {isEditingForecast && editCat ? (
                          <span className="gp-bg-inline-num" onKeyDown={(ev) => {
                            if (ev.key === "Enter") { ev.preventDefault(); commitCatForecast(g.category, editCat.value); }
                            if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setEditCat(undefined); }
                          }}>
                            <Input
                              autoFocus
                              size="small"
                              inputMode="numeric"
                              aria-label={`Forecast for ${g.label}`}
                              value={editCat.value}
                              onChange={(_, d) => setEditCat({ cat: g.category, value: d.value })}
                            />
                            <button type="button" className="gp-cell-btn is-ok" aria-label="Save forecast" onClick={() => commitCatForecast(g.category, editCat.value)}><Checkmark16Regular /></button>
                            <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => setEditCat(undefined)}><Dismiss16Regular /></button>
                          </span>
                        ) : isAdmin ? (
                          <button
                            type="button"
                            className={"gp-bg-cell-edit" + (g.forecast === 0 ? " is-empty" : "")}
                            title={g.hasExplicitPlan ? "Click to edit category forecast" : "Click to set category forecast"}
                            onClick={() => setEditCat({ cat: g.category, value: g.forecast > 0 ? String(Math.round(g.forecast)) : "" })}
                          >
                            {g.forecast > 0 ? money(g.forecast) : "Set forecast"}
                          </button>
                        ) : (
                          <span>{g.forecast > 0 ? money(g.forecast) : <span className="gp-muted">—</span>}</span>
                        )}
                      </td>
                      <td className="gp-col-num gp-num gp-sc-strong">{g.committed > 0 ? money(g.committed) : <span className="gp-muted">—</span>}</td>
                      <td className="gp-col-num gp-num gp-muted gp-col-lg">{g.pending > 0 ? money(g.pending) : "—"}</td>
                      <td className="gp-col-num gp-num gp-col-lg">
                        {g.variance !== undefined ? (
                          <span className={"gp-var-pill " + (g.over ? "is-bad" : "is-ok")}>
                            {fmtSigned(g.variance)}
                          </span>
                        ) : <span className="gp-muted">—</span>}
                      </td>
                      <td className="gp-bg-col-burn gp-col-lg">
                        <UsedBar pct={g.burnPct} over={g.over} />
                      </td>
                      <td className="gp-col-act" />
                    </tr>

                    {!isCollapsed && g.items.map((e) => {
                      const st = stageOf(e);
                      const stale = st === "witheo" && isStale(e, ctx.today);
                      const fy = requestYear(e, ctx.today);
                      const stageTone = st === "witheo" ? "is-warn" : st === "submitted" ? "is-info" : st === "returned" ? "is-bad" : "is-ok";
                      const stageLabel = st === "approved" ? "Committed" : STAGE_LABEL[st];
                      const canEditAmt = ((st === "submitted" || st === "returned") && isMember) || (st === "witheo" && pm);
                      const isEditingThisAmt = editAmt?.id === e.id;
                      const isCommitted = st === "approved";
                      const isPending = st === "submitted" || st === "witheo";
                      return (
                        <tr key={e.id} className={"gp-ledger-row gp-bg-row is-" + st + (e.id === openReqId ? " is-selected" : "")}>
                          <td className="gp-bg-col-item">
                            <div className="gp-bg-item-cell">
                              <button
                                type="button"
                                className="gp-sb-rowbtn gp-ledger-title-btn"
                                onClick={() => ctx.open({ type: "request", id: e.id })}
                              >
                                <span className="gp-sb-title">{e.name}</span>
                              </button>
                              {stale && <span className="gp-req-due is-late">Waiting {waitingDays(e, ctx.today)}d</span>}
                            </div>
                            <div className="gp-td-sub gp-only-sm">
                              <span className={"gp-req-cat " + stageTone}>{stageLabel}</span>
                              {!isCommitted && <span className="gp-num">{money(e.amount ?? 0)}</span>}
                              {[e.vendor, e.assignee].filter(Boolean).length > 0 && (
                                <span className="gp-muted">{[e.vendor, e.assignee].filter(Boolean).join(" · ")}</span>
                              )}
                              <span className="gp-muted gp-num">{fiscalLabel(fy, true)}</span>
                            </div>
                          </td>
                          <td className="gp-bg-col-owner gp-muted gp-col-md">
                            {[e.vendor, e.assignee].filter(Boolean).join(" · ") || "—"}
                          </td>
                          <td className="gp-bg-col-fy gp-muted gp-num gp-col-lg">{fiscalLabel(fy, true)}</td>
                          <td className="gp-bg-col-status gp-col-md">
                            <span className={"gp-req-cat " + stageTone}>{stageLabel}</span>
                          </td>
                          <td className="gp-col-num gp-num gp-muted gp-col-lg">—</td>
                          <td className="gp-col-num gp-num gp-bg-editable-td">
                            {isCommitted ? (
                              <span>{money(e.amount ?? 0)}</span>
                            ) : isEditingThisAmt && editAmt ? (
                              <span className="gp-bg-inline-num" onKeyDown={(ev) => {
                                if (ev.key === "Enter") { ev.preventDefault(); commitRowAmount(e, editAmt.value); }
                                if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setEditAmt(undefined); }
                              }}>
                                <Input
                                  autoFocus
                                  size="small"
                                  inputMode="numeric"
                                  aria-label={`Amount for ${e.name}`}
                                  value={editAmt.value}
                                  onChange={(_, d) => setEditAmt({ id: e.id, value: d.value })}
                                />
                                <button type="button" className="gp-cell-btn is-ok" aria-label="Save amount" onClick={() => commitRowAmount(e, editAmt.value)}><Checkmark16Regular /></button>
                                <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => setEditAmt(undefined)}><Dismiss16Regular /></button>
                              </span>
                            ) : (
                              <span className="gp-muted">—</span>
                            )}
                          </td>
                          <td className="gp-col-num gp-num gp-bg-editable-td gp-col-lg">
                            {isPending && !isEditingThisAmt ? (
                              canEditAmt ? (
                                <button
                                  type="button"
                                  className="gp-bg-cell-edit"
                                  title="Click to edit amount"
                                  onClick={() => setEditAmt({ id: e.id, value: String(Math.round(e.amount ?? 0)) })}
                                >
                                  {money(e.amount ?? 0)}
                                </button>
                              ) : (
                                <span>{money(e.amount ?? 0)}</span>
                              )
                            ) : st === "returned" && !isEditingThisAmt ? (
                              canEditAmt ? (
                                <button
                                  type="button"
                                  className="gp-bg-cell-edit gp-muted"
                                  title="Click to edit returned amount"
                                  onClick={() => setEditAmt({ id: e.id, value: String(Math.round(e.amount ?? 0)) })}
                                >
                                  {money(e.amount ?? 0)}
                                </button>
                              ) : <span className="gp-muted">{money(e.amount ?? 0)}</span>
                            ) : (
                              <span className="gp-muted">—</span>
                            )}
                          </td>
                          <td className="gp-col-num gp-num gp-muted gp-col-lg">—</td>
                          <td className="gp-bg-col-burn gp-muted gp-col-lg">—</td>
                          <td className="gp-col-act">
                            <ItemLink className="gp-item-link-row" ctx={ctx} target={{ type: "request", id: e.id }} label={e.name} />
                          </td>
                        </tr>
                      );
                    })}

                    {!isCollapsed && isQuickAdding && quickAdd && (
                      <tr className="gp-sheet-row is-row-editing" onKeyDown={(ev) => {
                        if (ev.key === "Enter") { ev.preventDefault(); commitQuickAdd(); }
                        if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setQuickAdd(undefined); }
                      }}>
                        <td colSpan={4}>
                          <Input
                            autoFocus
                            size="small"
                            className="gp-sheet-cellinput"
                            placeholder={`New ${g.label.toLowerCase()} commitment…`}
                            aria-label={`New commitment title in ${g.label}`}
                            value={quickAdd.name}
                            onChange={(_, d) => setQuickAdd({ ...quickAdd, name: d.value })}
                          />
                        </td>
                        <td className="gp-col-num gp-muted">—</td>
                        <td colSpan={2} className="gp-col-num">
                          <Input
                            size="small"
                            inputMode="numeric"
                            className="gp-sheet-cellinput gp-bg-amt-input"
                            placeholder="$ Amount"
                            aria-label="Commitment amount"
                            value={quickAdd.amount}
                            onChange={(_, d) => setQuickAdd({ ...quickAdd, amount: d.value })}
                          />
                        </td>
                        <td colSpan={3}>
                          <span className="gp-act-inline">
                            <button type="button" className="gp-cell-btn is-ok" aria-label="Add commitment" onClick={commitQuickAdd}><Checkmark16Regular /></button>
                            <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => setQuickAdd(undefined)}><Dismiss16Regular /></button>
                          </span>
                        </td>
                      </tr>
                    )}

                    {!isCollapsed && isMember && !isQuickAdding && (
                      <tr className="gp-sheet-row gp-spend-addrow">
                        <td colSpan={10}>
                          <button
                            type="button"
                            className="gp-addrow-btn"
                            aria-label={`Add item to ${g.label}`}
                            onClick={() => setQuickAdd({ cat: g.category, name: "", amount: "" })}
                          >
                            <Add16Regular /> Add
                          </button>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              {!groupByCat ? (
                <tr className="gp-bg-grandtotal">
                  <td>
                    Total · {flatRows.length} {flatRows.length === 1 ? "item" : "items"}
                    {layers.budget !== undefined && layers.budget > 0 && (
                      <span className="gp-muted"> · Budget {money(layers.budget)}</span>
                    )}
                  </td>
                  <td />
                  <td className="gp-col-md" />
                  <td className="gp-col-md" />
                  <td className="gp-col-lg" />
                  <td className="gp-col-num gp-num">{money(grand.committed)}</td>
                  <td className="gp-col-num gp-num gp-muted gp-col-lg">{grand.pending > 0 ? money(grand.pending) : "—"}</td>
                  <td className="gp-col-num gp-num gp-col-lg">{flatActualTotal > 0 ? money(flatActualTotal) : "—"}</td>
                  <td className="gp-col-act" />
                </tr>
              ) : (
                <tr className="gp-bg-grandtotal">
                  <td>
                    Total · {grand.count} {grand.count === 1 ? "item" : "items"}
                    {layers.budget !== undefined && layers.budget > 0 && (
                      <span className="gp-muted"> · Budget {money(layers.budget)}</span>
                    )}
                  </td>
                  <td className="gp-col-md" />
                  <td className="gp-col-lg" />
                  <td className="gp-col-md" />
                  <td className="gp-col-num gp-num gp-col-lg">{grand.forecast > 0 ? money(grand.forecast) : "—"}</td>
                  <td className="gp-col-num gp-num">{money(grand.committed)}</td>
                  <td className="gp-col-num gp-num gp-muted gp-col-lg">{grand.pending > 0 ? money(grand.pending) : "—"}</td>
                  <td className="gp-col-num gp-num gp-col-lg">
                    {grand.variance !== undefined ? (
                      <span className={"gp-var-pill " + (grand.variance < 0 ? "is-bad" : "is-ok")}>
                        {fmtSigned(grand.variance)}
                      </span>
                    ) : "—"}
                  </td>
                  <td className="gp-bg-col-burn gp-col-lg">
                    <UsedBar pct={grand.burnPct} over={grand.variance !== undefined && grand.variance < 0} />
                  </td>
                  <td className="gp-col-act" />
                </tr>
              )}
            </tfoot>
          </table>
      </section>
      )}

      {groupByCat && hiddenEmptyCount > 0 && (
        <div className="gp-budget-foot-toggle">
          <Button size="small" appearance="subtle" onClick={() => setShowEmptyCats(true)}>
            Show {hiddenEmptyCount} empty {hiddenEmptyCount === 1 ? "category" : "categories"}
          </Button>
        </div>
      )}
      {groupByCat && showEmptyCats && groups.some((g) => !g.hasContent) && (
        <div className="gp-budget-foot-toggle">
          <Button size="small" appearance="subtle" onClick={() => setShowEmptyCats(false)}>
            Hide empty categories
          </Button>
        </div>
      )}
    </div>
  );
}

/** The three decisions' dialogs, shared by the list's buttons, the request panel and the Portfolio queue. */
export function DecisionDialogs({ ctx, view, d, budget, inline, onClose }: {
  ctx: Ctx; view: ProjectView; d: { expense: Expense; kind: "draft" | "approve" | "return" }; budget: typeof view.budget; inline?: boolean; onClose(): void;
}) {
  const e = d.expense;
  const over = (e.amount ?? 0) > budget.remaining;
  const impact = approveImpact(e.amount ?? 0, budget.remaining, budget.budget);
  // The draft preview needs the environment's DEV flag (the subject says [DEV] there), so it arrives a beat later:
  // until then the preview stays covered and sending waits, so no half-empty subject ever flashes.
  const [preview, setPreview] = useState<ForApprovalEmail>();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (d.kind !== "draft") return;
    let live = true;
    setReady(false);
    void forApprovalDraft(ctx, e).then(
      (m) => { if (live) { setPreview(m); setReady(true); } },
      () => { if (live) { setPreview(undefined); setReady(true); } }
    );
    return () => { live = false; };
  }, [d.kind, e.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (d.kind === "draft") {
    const eoAddr = eoEmailOf(ctx);
    return (
      <DraftEoDialog expense={e} eo={eoAddr ? `${eoNameOf(ctx)} <${eoAddr}>` : ""} eoMissing={!eoAddr} inline={inline}
        onOpenSettings={ctx.can("customizer") ? () => { onClose(); ctx.openSettings(); } : undefined}
        subject={preview?.subject ?? ""} impact={impact} over={over} ready={ready}
        onCancel={onClose}
        onSend={(note) => sendEoEmail(ctx, e, note).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  if (d.kind === "approve") {
    return (
      <ApproveEoDialog expense={e} project={view.project.name} eoName={eoNameOf(ctx) ?? "the EO"} today={ctx.today} impact={impact} over={over} inline={inline}
        onCancel={onClose}
        onApprove={(x: EoApprovalExtras) => approveEo(ctx, e, budget, x).then((ok) => { if (ok) onClose(); return ok; })} />
    );
  }
  return (
    <ReturnDialog expense={e} project={view.project.name} requester={requesterOf(ctx, e)?.name ?? e.assignee} inline={inline} onCancel={onClose}
      onReturn={(note) => returnOf(ctx, e, budget, note).then((ok) => { if (ok) onClose(); return ok; })} />
  );
}

/** One request in full inside the shared InspectorDrawer: what was asked, in one quiet line, and then its work.
 *  A waiting request is a proposal — its facts and why are what the PM reads, then drafts the EO email or returns it.
 *  An approved request is a commitment — the expense log it exists to feed comes first, and the paper trail follows below. */
export function RequestDetails({ ctx, view, e, onDecide, onEdit, onSelect }: {
  ctx: Ctx; view: ProjectView; e: Expense;
  onDecide(kind: "draft" | "approve" | "return"): void; onEdit(): void; onLog?(line?: ExpenseLine): void;
  onSelect?(next: import("./route.ts").InspectorOpen): void;
}) {
  const st = stageOf(e);
  const isAdmin = ctx.can("admin");
  const pm = isPm(ctx);
  const [reopening, setReopening] = useState<Expense>();
  const [attaching, setAttaching] = useState(false);
  const attachRef = useRef<HTMLInputElement>(null);
  const actions = pm ? approvalActions(e) : [];
  const days = waitingDays(e, ctx.today);
  const member = ctx.can("member", view.project.id);
  const editable = ((st === "submitted" || st === "returned") && member) || (st === "witheo" && pm);
  const [confirm, setConfirm] = useState(false);
  const [removingLine, setRemovingLine] = useState<ExpenseLine>();
  const [newLineName, setNewLineName] = useState("");
  const [newLineCost, setNewLineCost] = useState("");
  const [editLine, setEditLine] = useState<{ id: string; name: string; cost: string }>();
  const logging = canLogExpenses(e) && member;
  const lines = requestLines(e, ctx.data.expenseLines);

  const parseCost = (raw: string) => Number(raw.replace(/[$,\s]/g, ""));

  const submitNewLine = (ev: React.FormEvent) => {
    ev.preventDefault();
    const amount = parseCost(newLineCost);
    const out = saveLine(
      e,
      {
        name: newLineName,
        amount,
        date: ctx.today,
        assignee: ctx.me.name ?? ctx.user ?? "Team",
        fiscalYear: requestYear(e, ctx.today)
      },
      () => tempId("line")
    );
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    ctx.apply(`${newLineName.trim()} added to ${e.name}`, out, isAdmin ? "admin" : "member", {
      onDone: (ok) => {
        if (ok) { setNewLineName(""); setNewLineCost(""); }
      }
    });
  };

  const commitEditLine = (l: ExpenseLine) => {
    if (!editLine) return;
    const amount = parseCost(editLine.cost);
    const out = saveLine(
      e,
      {
        name: editLine.name,
        amount,
        date: l.date ?? ctx.today,
        assignee: l.assignee ?? ctx.me.name ?? ctx.user ?? "Team",
        fiscalYear: l.fiscalYear ?? requestYear(e, ctx.today)
      },
      () => tempId("line"),
      l
    );
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    if (!out.patches.length) { setEditLine(undefined); return; }
    ctx.apply(`${editLine.name.trim()} updated`, out, isAdmin ? "admin" : "member", {
      onDone: (ok) => { if (ok) setEditLine(undefined); }
    });
  };
  const decided = st === "approved" || st === "returned";
  const stripTone = st === "approved" ? "is-passed" : st === "returned" ? "is-hold" : st === "witheo" ? "is-due-soon" : "is-current";
  const timingText = st === "witheo"
    ? (days !== undefined ? `Waiting ${days}d` : "Pending")
    : st === "approved" && e.decisionDate
      ? fmtDay(e.decisionDate, true)
      : st === "returned" && e.decisionDate
        ? fmtDay(e.decisionDate, true)
        : e.submittedOn ? fmtDay(e.submittedOn, true) : undefined;
  const hasFoot = actions.length > 0 || editable || isAdmin;

  return (
    <>
      <div className={"gp-details" + (hasFoot ? " has-foot" : "")}>
        <div className={"gp-stage-strip " + stripTone}>
          <div className="gp-stage-strip-row">
            <span className="gp-request-strip-amt">{money(e.amount ?? 0, true)}</span>
            <span className={"gp-stage is-" + st}>{STAGE_LABEL[st]}</span>
            {timingText && <span className="gp-stage-strip-when" style={{ marginLeft: "auto" }}>{timingText}</span>}
          </div>
          {st === "witheo" && (
            <p className="gp-stage-strip-note">
              Sent to {eoNameOf(ctx)}{e.sentToEoAt ? ` · ${recordMoment(e.sentToEoAt)}` : ""}. Record their approval when it arrives.
            </p>
          )}
        </div>

        <dl className="gp-meta-grid">
          {e.assignee && <div><dt>Owner</dt><dd>{e.assignee}</dd></div>}
          {category(e) && <div><dt>Category</dt><dd>{category(e)}</dd></div>}
          {e.criterionId && (() => {
            const del = ctx.data.gateCriteria.find((c) => c.id === e.criterionId);
            return del ? (
              <div>
                <dt>Scope</dt>
                <dd>
                  <button
                    type="button"
                    className="gp-link-btn"
                    onClick={() => (onSelect ? onSelect({ type: "workplan", id: del.id }) : ctx.open({ type: "workplan", id: del.id }))}
                  >
                    {del.code ? `${del.code} · ${del.name}` : del.name}
                  </button>
                </dd>
              </div>
            ) : null;
          })()}
          {e.vendor && <div><dt>Vendor</dt><dd>{e.vendor}</dd></div>}
          {PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1] && <div><dt>Payment</dt><dd>{PAYMENT_METHOD_LABEL[e.paymentMethod ?? -1]}</dd></div>}
          {fundsLabel(e.sourceOfFunds) && <div><dt>Funds</dt><dd>{fundsLabel(e.sourceOfFunds)}</dd></div>}
          <div><dt>Fiscal year</dt><dd>{fiscalLabel(requestYear(e, ctx.today))}</dd></div>
        </dl>

        <NotesSection
          value={e.justification}
          canEdit={editable}
          recordKey={e.id}
          itemName={e.name}
          placeholder="Notes, vendor quotes, or context…"
          onSave={(next, done) => {
            const out = saveExpense(e, view.project.id, {
              name: e.name,
              amount: e.amount ?? 0,
              paymentMethod: e.paymentMethod,
              sourceOfFunds: e.sourceOfFunds,
              justification: next,
              assignee: e.assignee || ctx.user || ctx.me.name || "Team",
              ownerId: e.ownerId,
              budgetLine: e.budgetLine,
              vendor: e.vendor,
              date: e.date,
              fiscalYear: e.fiscalYear ?? requestYear(e, ctx.today),
              criterionId: e.criterionId
            }, () => tempId("exp"), isAdmin);
            if (!out.ok) { ctx.toast(out.reason, "warning"); done(false); return; }
            if (!out.patches.length) { done(true); return; }
            ctx.apply(`Notes saved on ${e.name}`, out, isAdmin ? "admin" : "member", { onDone: done });
          }}
        />

        {(lines.lines.length > 0 || logging) && (
          <section className="gp-expzone gp-rail-expzone" aria-label={`Expenses for ${e.name}`}>
            <div className="gp-expzone-head">
              <h3 className="gp-expzone-title">
                Expenses{lines.lines.length > 0 ? ` (${lines.lines.length})` : ""}
              </h3>
              <span className={lines.over ? "gp-expzone-total is-over" : "gp-expzone-total"}>
                {money(lines.spent, true)} / {money(e.amount ?? 0, true)}
              </span>
            </div>
            {lines.lines.length > 0 && (
              <ul className="gp-rail-explist">
                {lines.lines.map((l) => (
                  <li key={l.id} className="gp-rail-exprow">
                    {editLine?.id === l.id ? (
                      <form
                        className="gp-rail-expedit"
                        onSubmit={(ev) => { ev.preventDefault(); commitEditLine(l); }}
                      >
                        <Input
                          size="small"
                          value={editLine.name}
                          onChange={(_, d) => setEditLine((prev) => prev && { ...prev, name: d.value })}
                          placeholder="Item"
                          aria-label="Edit expense item"
                          autoFocus
                        />
                        <Input
                          size="small"
                          className="gp-rail-expcost"
                          inputMode="decimal"
                          contentBefore="$"
                          value={editLine.cost}
                          onChange={(_, d) => setEditLine((prev) => prev && { ...prev, cost: d.value })}
                          placeholder="0"
                          aria-label="Edit expense cost"
                        />
                        <Button size="small" appearance="primary" type="submit">Save</Button>
                        <Button size="small" appearance="subtle" onClick={() => setEditLine(undefined)}>Cancel</Button>
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="gp-rail-expbtn"
                          disabled={!logging}
                          onClick={() => logging && setEditLine({ id: l.id, name: l.name, cost: String(l.amount ?? 0) })}
                        >
                          <span className="gp-rail-expname">{l.name}</span>
                          <span className="gp-rail-expamt gp-num">{money(l.amount ?? 0, true)}</span>
                        </button>
                        {isAdmin && (
                          <span className="gp-rail-expacts">
                            <Tooltip relationship="label" content={`Delete ${l.name}`}>
                              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => setRemovingLine(l)} />
                            </Tooltip>
                          </span>
                        )}
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {logging && (
              <form className="gp-rail-expadd" onSubmit={submitNewLine}>
                <Input
                  size="small"
                  value={newLineName}
                  onChange={(_, d) => setNewLineName(d.value)}
                  placeholder="Item…"
                  aria-label="Expense item"
                />
                <Input
                  size="small"
                  className="gp-rail-expcost"
                  inputMode="decimal"
                  contentBefore="$"
                  value={newLineCost}
                  onChange={(_, d) => setNewLineCost(d.value)}
                  placeholder="0"
                  aria-label="Cost"
                />
                <Button size="small" appearance="primary" type="submit" icon={<Add16Regular />} disabled={!newLineName.trim() || !newLineCost.trim()}>
                  Add
                </Button>
              </form>
            )}
          </section>
        )}

        {decided && (
          <section className="gp-sec gp-sec-rule">
            <h3>{st === "approved" ? "Approval" : "Decision"}</h3>
            <dl className="gp-meta-grid">
              {e.decisionBy && <div><dt>{st === "approved" ? "Approved by" : "Returned by"}</dt><dd>{e.decisionBy}</dd></div>}
              {e.decisionDate && <div><dt>Date</dt><dd>{fmtDay(e.decisionDate, true)}</dd></div>}
              {e.budgetReference && <div><dt>Budget ref</dt><dd>{e.budgetReference}</dd></div>}
            </dl>
            {e.decisionNote && <RichTextView text={e.decisionNote} />}
            {st === "approved" && (e.approvalFileName || pm) && (
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                {e.approvalFileName ? (
                  <Tooltip relationship="description" content="Open EO approval email">
                    <Button size="small" icon={<DocumentPdf20Regular />} onClick={() => void viewApproval(ctx, e)}>
                      {e.approvalFileName}
                    </Button>
                  </Tooltip>
                ) : pm ? (
                  <>
                    <input ref={attachRef} type="file" className="gp-file-native"
                      accept=".pdf,application/pdf"
                      onChange={async (ev) => {
                        const file = ev.target.files?.[0];
                        ev.target.value = "";
                        if (!file) return;
                        setAttaching(true);
                        await attachEoApproval(ctx, e, file);
                        setAttaching(false);
                      }} />
                    <Button size="small" appearance="secondary" icon={<Attach16Regular />} disabled={attaching}
                      onClick={() => attachRef.current?.click()}>
                      {attaching ? "Attaching\u2026" : "Attach EO approval"}
                    </Button>
                  </>
                ) : null}
              </div>
            )}
          </section>
        )}

        <UpdatesSection ctx={ctx} target={{ targetType: CommentTarget.SpendingRequest, targetId: e.id, projectId: e.projectId, name: e.name }} />

        {hasFoot && (
          <div className="gp-panel-foot">
            {actions
              .filter((a) => FEATURES.emailAutomation || a.key !== "draft")
              .map((a) => {
                if (a.key === "resubmit")
                  return <Button key={a.key} appearance="secondary" onClick={() => setReopening(e)}>{a.label}</Button>;
                const kind: "draft" | "approve" | "return" = a.key;
                const appearance = st === "submitted"
                  ? ((FEATURES.emailAutomation ? kind === "draft" : kind === "approve") ? "primary" : kind === "return" ? "secondary" : "subtle")
                  : (kind === "approve" ? "primary" : "subtle");
                return <Button key={a.key} appearance={appearance} onClick={() => onDecide(kind)}>{a.label}</Button>;
              })}
            {FEATURES.emailAutomation && pm && st === "witheo" && (
              <Button appearance="secondary" onClick={() => onDecide("draft")}>Follow up</Button>
            )}
            {editable && !(pm && st === "witheo") && <Button appearance="subtle" icon={<Edit16Regular />} onClick={onEdit}>Edit</Button>}
            {((pm && st === "witheo") || isAdmin) && (
              <Menu positioning="below-end">
                <MenuTrigger disableButtonEnhancement>
                  <Button appearance="subtle" icon={<MoreHorizontal16Regular />} aria-label="More request actions" style={{ marginLeft: "auto" }} />
                </MenuTrigger>
                <MenuPopover>
                  <MenuList>
                    {editable && pm && st === "witheo" && (
                      <MenuItem icon={<Edit16Regular />} onClick={onEdit}>Edit</MenuItem>
                    )}
                    {pm && st === "witheo" && (
                      <MenuItem icon={<ArrowUndo16Regular />} onClick={() => {
                        const out = recallDraft(e);
                        if (out.ok) ctx.apply(`${e.name} pulled back for review`, out, "admin");
                      }}>Pull back for review</MenuItem>
                    )}
                    {isAdmin && (
                      <MenuItem icon={<Delete16Regular />} onClick={() => setConfirm(true)}>Delete request</MenuItem>
                    )}
                  </MenuList>
                </MenuPopover>
              </Menu>
            )}
          </div>
        )}
      </div>
      {confirm && (
        <ConfirmDialog title={`Delete ${e.name}?`} action="Delete request"
          body="The request, its EO approval and its logged expenses go too. Can't be undone."
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            const out = removeExpense(e, ctx.data.expenseLines, ctx.data.comments);
            if (out.ok) ctx.apply(`${e.name} deleted`, out, "admin", { onDone: (ok) => { if (ok) ctx.closeInspector(); } });
          }} />
      )}
      {reopening && (
        <ConfirmDialog title={`Reopen ${e.name}?`} action="Reopen request"
          body="It goes back to Submitted for review."
          onCancel={() => setReopening(undefined)}
          onConfirm={() => {
            setReopening(undefined);
            const out = applyApproval(reopening, approvalActions(reopening)[0], view.budget);
            if (out.ok) ctx.apply(`${reopening.name}: Reopen`, out, "admin");
          }} />
      )}
      {removingLine && (
        <ConfirmDialog title={`Delete ${removingLine.name}?`} action="Delete expense" body="Can't be undone."
          onCancel={() => setRemovingLine(undefined)}
          onConfirm={() => {
            const l = removingLine; setRemovingLine(undefined);
            const out = removeExpenseLine(l);
            if (out.ok) ctx.apply(`${l.name} deleted`, out, "admin");
          }} />
      )}
    </>
  );
}
