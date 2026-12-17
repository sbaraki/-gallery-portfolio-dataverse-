/** Small shared pieces. */
import { Avatar, Button, Input, MessageBar, MessageBarActions, MessageBarBody, Switch, Tooltip } from "@fluentui/react-components";
import { Checkmark16Regular, ChevronRight16Regular, Dismiss12Regular, Dismiss16Regular, Link16Regular, Search16Regular } from "@fluentui/react-icons";
import type { MouseEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { findUser, useUserPhoto } from "../data/userPhotos.ts";
import { isNonWorkingKeyDate } from "../domain/choices.ts";
import { SETTING, settingOf } from "../domain/emailApproval.ts";
import { gateName, type GateAssessment } from "../domain/stageGate.ts";
import type { ProjectView } from "../domain/project.ts";
import type { User } from "../domain/types.ts";
import { formatSaveError, saveText, type Ctx } from "./ctx.ts";
import { GATE_STATE_LABEL, GateMark } from "./GateMark.tsx";
import { itemLink, resolveAppBase, type Open } from "./route.ts";

/** Circular M365/Teams-style user avatar (photo when available, deterministic coloured initials otherwise). */
export function UserAvatar({ name, users, size = 20 }: { name: string; users?: readonly User[]; size?: 16 | 20 | 24 }) {
  const user = findUser(users, name);
  const photo = useUserPhoto(user?.email ?? user?.objectId);
  return (
    <Avatar
      name={user?.name ?? name}
      image={photo ? { src: photo } : undefined}
      size={size}
      color="colorful"
      aria-hidden="true"
      className="gp-avatar"
    />
  );
}

/** Person name paired with their circular M365 avatar. */
export function Person({ name, users, size = 16, className }: { name: string; users?: readonly User[]; size?: 16 | 20 | 24; className?: string }) {
  return (
    <span className={"gp-person" + (className ? ` ${className}` : "")}>
      <UserAvatar name={name} users={users} size={size} />
      <span className="gp-person-name">{name}</span>
    </span>
  );
}

/** The colour class a key date wears in Settings and on the timeline. */
export const keyDateClass = (type: number | undefined): string =>
  isNonWorkingKeyDate({ type }) ? "is-holiday" : "is-event";

/** A gate goes by its own title ("Design development gate"). Its number ("Gate 3") is never shown: the name is what
 *  people know it by (it stands in only for an old gate with no name). */
export const gateTitle = (g?: { name?: string; label?: string }) => g ? gateName(g) : "the previous gate";

export function GateStateBadge({ a }: { a: GateAssessment }) {
  return (
    <span className={"gp-statebadge is-" + a.state}>
      <GateMark state={a.state} readiness={a.readiness} size={14} />
      {GATE_STATE_LABEL[a.state]}
    </span>
  );
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="gp-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Distilled single-line metadata strip — muted label, plain value, mid-dots between. Absent facts are omitted.
 *  A label may carry a `hint` (a glossary decode): Fluent's tooltip shows it on hover and focus. */
export function EssenceLine({ items, className }: { items: { label: string; hint?: string; value?: ReactNode }[]; className?: string }) {
  const chips = items.filter((i) => i.value !== undefined && i.value !== null && i.value !== "");
  if (!chips.length) return null;
  return (
    <p className={"gp-essence" + (className ? " " + className : "")}>
      {chips.map((c, i) => (
        <span className="gp-essence-chip" key={c.label}>
          <span className="gp-essence-k">
            {c.hint ? <Tooltip relationship="description" content={c.hint}><span tabIndex={0}>{c.label}</span></Tooltip> : c.label}
          </span>{" "}<span className="gp-essence-v">{c.value}</span>
          {i < chips.length - 1 && <span className="gp-essence-sep" aria-hidden="true">·</span>}
        </span>
      ))}
    </p>
  );
}

/** Unified save / sync status and Undo footer shared across screens. */
export function SyncFooter({ ctx, extra }: { ctx: Ctx; extra?: ReactNode }) {
  const text = saveText(ctx.save) || (formatSyncTime(ctx.lastLoadedAt) ? `Updated ${formatSyncTime(ctx.lastLoadedAt)}` : "");
  return (
    <footer className="gp-page-foot">
      <span role="status" aria-live="polite">{text}</span>
      <UndoLink ctx={ctx} />
      {extra}
    </footer>
  );
}

/** Money, the app's one voice: whole dollars by default, so portfolio and budget figures keep their calm.
 *  `exact` is for the spending surfaces a member reconciles against invoices: the cents show, but only
 *  when there are any — a whole amount stays clean. */
export const money = (n: number, exact?: boolean) => {
  const cents = !!exact && !Number.isInteger(n);
  return n.toLocaleString("en-CA", {
    style: "currency", currency: "CAD",
    minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0,
  });
};

const HEALTH_CLASS: Record<string, string> = { done: "is-neutral", ok: "is-ok", risk: "is-warn", off: "is-bad", none: "is-neutral" };
const HEALTH_TEXT: Record<string, string> = { done: "Done", ok: "On track", risk: "At risk", off: "Off track", none: "Not assessed" };

export const HEALTH_RANK: Record<string, number> = { off: 0, risk: 1, ok: 2, none: 3, done: 4 };
/** The worse of two healths. */
export const worstHealth = (a: string, b: string) => (HEALTH_RANK[a] <= HEALTH_RANK[b] ? a : b);
const HEALTH_WORD: Record<string, string> = { done: "done", ok: "on track", risk: "at risk", off: "off track", none: "not assessed" };

/** A project's health — the worse of its schedule and its budget — the same everywhere it shows. */
export function ProjectHealthPill({ view }: { view: Pick<ProjectView, "schedule" | "budget"> }) {
  return (
    <span title={`Schedule: ${HEALTH_WORD[view.schedule]} · Budget: ${HEALTH_WORD[view.budget.health]}`}>
      <HealthPill health={worstHealth(view.schedule, view.budget.health)} />
    </span>
  );
}

/** Schedule / budget health as a labelled pill. */
export function HealthPill({ health, label }: { health: string; label?: string }) {
  return <span className={"gp-pill " + HEALTH_CLASS[health]}>{label ? `${label}: ` : ""}{HEALTH_TEXT[health]}</span>;
}

/** Budget meter: spent (dark, inside commitments), committed (solid), in approval (hatched). */
export function BudgetMeter({ pctCommitted, pctInApproval, pctSpent = 0, health, className, ariaLabel }: {
  pctCommitted: number; pctInApproval: number; pctSpent?: number; health: string; className?: string;
  /** What this meter means, in words. The default names the project-budget meaning (committed / in approval / spent);
   *  a per-request meter carries spent-of-commitment instead and must say so, not announce "committed". */
  ariaLabel?: string;
}) {
  return (
    <div className={"gp-meter is-" + health + (className ? " " + className : "")}
      role="img"
      aria-label={ariaLabel ?? `${Math.round(pctCommitted)}% committed, ${Math.round(pctInApproval)}% pending approval, ${Math.round(pctSpent)}% spent`}>
      <span className="gp-meter-committed" style={{ width: `${pctCommitted}%` }} />
      <span className="gp-meter-pending" style={{ width: `${pctInApproval}%` }} />
      {pctSpent > 0 && <span className="gp-meter-spent" style={{ width: `${Math.min(pctCommitted, pctSpent)}%` }} />}
    </div>
  );
}

/** A budget meter segment's swatch, set before a figure's label: the labels become the meter's legend. */
export function MeterKey({ kind, health }: { kind: "committed" | "pending" | "spent"; health?: string }) {
  return <span className={"gp-key is-" + kind + (health ? " is-" + health : "")} aria-hidden="true" />;
}

/** A card title that opens the card's full view: the title is the link, a chevron says so. */
export function PanelTitle({ onClick, children, level = 2 }: { onClick(): void; children: ReactNode; level?: 2 | 3 }) {
  const H = level === 3 ? "h3" : "h2";
  return (
    <H><button type="button" className="gp-panel-title" onClick={onClick}>{children}<ChevronRight16Regular aria-hidden="true" /></button></H>
  );
}

/** Undo next to the save state: the safety net lives where the trust signal is. */
export function UndoLink({ ctx }: { ctx: Ctx }) {
  if (!ctx.canUndo) return null;
  return (
    <button type="button" className="gp-link-btn gp-undo" onClick={ctx.undo}>Undo</button>
  );
}

/** Persistent banner for save failures and multi-user conflicts, with a dismiss button so users can clear it once read. */
export function SaveErrorBar({ ctx }: { ctx: Ctx }) {
  const err = formatSaveError(ctx.save);
  if (!err) return null;
  return (
    <MessageBar intent={err.intent} layout="multiline">
      <MessageBarBody>{err.text}</MessageBarBody>
      <MessageBarActions
        containerAction={<Button appearance="transparent" size="small" icon={<Dismiss16Regular />} aria-label="Dismiss" onClick={ctx.dismissError} />} />
    </MessageBar>
  );
}

/** Quiet local time stamp for when data was last loaded or saved ("2:14 PM"). */
export function formatSyncTime(ms: number | undefined): string | undefined {
  if (!ms) return undefined;
  return new Date(ms).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit" });
}

/** Rows act like buttons: Enter *and* Space activate, without breaking page scroll or firing from nested controls. */
export const rowActivate =
  (fn: () => void) =>
  (e: { key: string; preventDefault: () => void; target?: EventTarget | null; currentTarget?: EventTarget | null }) => {
    if (e.target !== undefined && e.currentTarget !== undefined && e.target !== e.currentTarget) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fn();
    }
  };

/** Return focus to the opener when this subtree unmounts (dialog / drawer close). */
export function useReturnFocus() {
  const restore = useRef<HTMLElement | null>(null);
  if (restore.current === null) restore.current = document.activeElement as HTMLElement | null;
  useEffect(
    () => () => {
      if (restore.current && restore.current.isConnected) restore.current.focus?.();
    },
    []
  );
  return restore;
}

/** The budget sentence shown at the moment of approval. */
export function approveImpact(amount: number, remaining: number, budget: number): string {
  if (budget <= 0) return "No budget set";
  if (amount > remaining) return `Only ${money(remaining)} remaining`;
  const committed = budget - remaining + amount;
  return `${money(committed)} of ${money(budget)} after this`;
}

/* ------------------------------------------------------------ long lists (domain/list.ts) */

/** "Show all" state that resets whenever what the list shows changes (a filter, a search). */
export function useShowAll(...resetOn: unknown[]): [boolean, () => void] {
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), resetOn);
  return [all, () => setAll(true)];
}

/** The search box a long list gets (domain/list.ts SEARCH_FROM). */
export function FindBox({ value, onChange, label }: { value: string; onChange(v: string): void; label: string }) {
  return (
    <Input className="gp-findbox" size="small"
      contentBefore={<Search16Regular className="gp-findbox-icon" aria-hidden="true" />}
      contentAfter={value ? (
        <button type="button" className="gp-findbox-clear" aria-label="Clear search" onClick={() => onChange("")}>
          <Dismiss12Regular aria-hidden="true" />
        </button>
      ) : undefined}
      placeholder={label} aria-label={label} value={value}
      onChange={(_, d) => onChange(d.value)}
      onKeyDown={(e) => { if (e.key === "Escape" && value) { e.stopPropagation(); onChange(""); } }} />
  );
}

/** "Show all N" under a list that holds rows back. */
export function ShowAll({ more, total, onShow }: { more: number; total: number; onShow(): void }) {
  if (more <= 0) return null;
  return <div className="gp-showmore"><Button appearance="subtle" size="small" onClick={onShow}>Show all {total}</Button></div>;
}

/** The switch that brings finished (Complete) projects back into a list. Hidden when there are none. */
export function FinishedSwitch({ count, on, onChange }: { count: number; on: boolean; onChange(on: boolean): void }) {
  if (!count) return null;
  return <Switch className="gp-finished-switch" checked={on} onChange={(_, d) => onChange(d.checked)} label={`Show finished (${count})`} />;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  }
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { ok = false; }
  document.body.removeChild(ta);
  return ok;
}

function resolveTarget(ctx: Ctx, target: Open): Open {
  if (target.type === "project") {
    return {
      ...target,
      id: ctx.resolveId(target.id),
      ...(target.item ? { item: ctx.resolveId(target.item) } : {}),
      ...(target.inspect ? {
        inspect: {
          ...target.inspect,
          id: ctx.resolveId(target.inspect.id),
          ...(target.inspect.item ? { item: ctx.resolveId(target.inspect.item) } : {})
        }
      } : {})
    };
  }
  return {
    ...target,
    id: ctx.resolveId(target.id),
    ...(target.item ? { item: ctx.resolveId(target.item) } : {})
  };
}

/** A compact hyperlink to an item so users can copy/refer to it in MS Teams. */
export function ItemLink({ ctx, target, label, className }: {
  ctx: Ctx;
  target: Open;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const base = resolveAppBase(settingOf(ctx.data.settings ?? [], SETTING.appUrl));
  const href = itemLink(base, resolveTarget(ctx, target));
  const aria = label ? `Copy link to ${label}` : "Copy link";

  const onClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    e.stopPropagation();
    void copyToClipboard(href).then((ok) => {
      if (!ok) { ctx.toast("Couldn't copy link — right-click the link icon to copy.", "warning"); return; }
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1800);
      ctx.toast("Link copied — paste in Teams to share", "info");
    });
  };

  return (
    <Tooltip content={copied ? "Link copied" : "Copy link"} relationship="label">
      <a
        href={href}
        className={"gp-item-link" + (copied ? " is-copied" : "") + (className ? " " + className : "")}
        aria-label={aria}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={onClick}
      >
        {copied ? <Checkmark16Regular aria-hidden="true" /> : <Link16Regular aria-hidden="true" />}
      </a>
    </Tooltip>
  );
}

export interface KpiCard {
  label: string;
  value: string | number;
  sub?: string;
  pct?: number;
  tone?: "ok" | "warn" | "bad";
}

/** Compact 4-up KPI summary strip shared across Budget, Scope, and Log. */
export function KpiStrip({ items, ariaLabel }: { items: KpiCard[]; ariaLabel: string }) {
  return (
    <section className="gp-budget-kpis" aria-label={ariaLabel}>
      {items.map((k) => {
        const tone = k.tone ?? (k.pct !== undefined ? (k.pct > 100 ? "bad" : k.pct >= 85 ? "warn" : "ok") : undefined);
        return (
          <div key={k.label} className="gp-bkpi">
            <div className="gp-bkpi-label">{k.label}</div>
            <div className={"gp-bkpi-val gp-num" + (k.tone === "bad" ? " gp-cell-bad" : "")}>
              <span>{k.value}</span>
              {k.pct !== undefined && <span className="gp-bkpi-pct">{k.pct}%</span>}
            </div>
            {k.pct !== undefined ? (
              <div className="gp-bkpi-bar" aria-hidden="true">
                <span className={"gp-bkpi-bar-fill is-" + (tone ?? "ok")} style={{ width: `${Math.min(100, Math.max(0, k.pct))}%` }} />
              </div>
            ) : k.sub ? (
              <div className={"gp-bkpi-sub" + (k.tone === "bad" ? " is-bad" : "")}>{k.sub}</div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
