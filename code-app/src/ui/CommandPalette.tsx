/** Global Quick Jump / Command Palette (⌘K / Ctrl+K): jump straight to any project, gate, gallery, or screen. */
import { Dialog, DialogSurface } from "@fluentui/react-components";
import {
  Add20Regular, Building20Regular, Dismiss16Regular, Folder20Regular, GanttChart20Regular,
  People20Regular, Search20Regular, Settings20Regular, Table20Regular
} from "@fluentui/react-icons";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { fmtDay } from "../domain/dates.ts";
import { decisionsDue, gateTiming, indexPortfolio, planProject } from "../domain/stageGate.ts";
import { gateTitle } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { GateMark } from "./GateMark.tsx";

interface PaletteItem {
  id: string;
  group: "Upcoming gates" | "Projects" | "Galleries" | "Actions";
  label: string;
  sub?: string;
  badge?: ReactNode;
  icon: ReactNode;
  keywords: string;
  run(): void;
}

export function CommandPalette({ ctx, open, onClose }: { ctx: Ctx; open: boolean; onClose(): void }) {
  const { data, today } = ctx;
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) { setQuery(""); setActiveIndex(0); return; }
    const id = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(id);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const ix = indexPortfolio(data);
    const programmes = data.projects.map((p) => planProject(p, ix, today));
    const agenda = decisionsDue(programmes);
    const galleryById = new Map(data.galleries.map((g) => [g.id, g]));
    const siteById = new Map(data.locations.map((l) => [l.id, l]));
    const list: PaletteItem[] = [];

    for (const { project, plan, programme } of agenda) {
      const g = plan.gate!;
      const a = plan.assessment!;
      const t = gateTiming(plan, today, programme)!;
      const gTitle = gateTitle(g);
      list.push({
        id: `gate:${g.id}`,
        group: "Upcoming gates",
        label: `${project.name} — ${gTitle}`,
        sub: `${t.phrase}${t.date ? ` · ${fmtDay(t.date, true)}` : ""}`,
        badge: a.total > 0 ? <span className={`gp-gal-readiness is-${a.state}`}>{a.met + a.waived}/{a.total}</span> : undefined,
        icon: <GateMark state={a.state} readiness={a.readiness} size={16} />,
        keywords: `${project.name} ${gTitle} ${t.phrase} gate ${a.state}`,
        run: () => { onClose(); ctx.open({ type: "gate", id: g.id }); }
      });
    }

    for (const prog of programmes) {
      const p = prog.project;
      const gal = galleryById.get(p.galleryId);
      const site = gal ? siteById.get(gal.locationId) : undefined;
      const cg = prog.currentGate;
      const where = [site?.name, gal?.name].filter(Boolean).join(" · ");
      list.push({
        id: `project:${p.id}`,
        group: "Projects",
        label: p.name,
        sub: where || undefined,
        badge: cg?.assessment ? (
          <span className={`gp-gal-readiness is-${cg.assessment.state}`}>
            {cg.assessment.state === "hold" ? "On hold" : cg.assessment.state === "overdue" ? "Overdue" : cg.assessment.total > 0 ? `${cg.assessment.met + cg.assessment.waived}/${cg.assessment.total}` : "Active"}
          </span>
        ) : undefined,
        icon: <Folder20Regular />,
        keywords: `${p.name} ${where} project exhibition`,
        run: () => { onClose(); ctx.open({ type: "project", id: p.id }); }
      });
    }

    for (const g of data.galleries) {
      const site = siteById.get(g.locationId);
      list.push({
        id: `gallery:${g.id}`,
        group: "Galleries",
        label: g.name,
        sub: site?.name,
        icon: <Building20Regular />,
        keywords: `${g.name} ${site?.name ?? ""} gallery`,
        run: () => { onClose(); ctx.open({ type: "gallery", id: g.id }); }
      });
    }

    list.push(
      { id: "act:roadmap", group: "Actions", label: "Go to Roadmap", sub: "Stage-gated timeline", icon: <GanttChart20Regular />, keywords: "roadmap timeline schedule", run: () => { onClose(); ctx.go({ view: "roadmap" }); } },
      { id: "act:portfolio", group: "Actions", label: "Go to Portfolio", sub: "Rollups and health", icon: <Table20Regular />, keywords: "portfolio rollups budget", run: () => { onClose(); ctx.go({ view: "portfolio" }); } },
      { id: "act:assignments", group: "Actions", label: "Go to Assignments", sub: "Everyone's work across projects", icon: <People20Regular />, keywords: "assignments my work tasks", run: () => { onClose(); ctx.go({ view: "portfolio", tab: "assignments" }); } },
      { id: "act:settings", group: "Actions", label: "Open Settings", sub: "Sites, galleries, key dates", icon: <Settings20Regular />, keywords: "settings setup sites galleries", run: () => { onClose(); ctx.go({ view: "settings" }); } }
    );
    if (ctx.can("admin")) {
      list.unshift({
        id: "act:new-project", group: "Actions", label: "New project", sub: "Create an exhibition or permanent project",
        icon: <Add20Regular />, keywords: "new create add project exhibition",
        run: () => { onClose(); ctx.newProject(); }
      });
    }

    return list;
  }, [open, data, today, ctx, onClose]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const gates = items.filter((i) => i.group === "Upcoming gates").slice(0, 6);
      const projects = items.filter((i) => i.group === "Projects").slice(0, 5);
      const actions = items.filter((i) => i.group === "Actions");
      return [...actions, ...gates, ...projects];
    }
    const terms = q.split(/\s+/);
    return items.filter((it) => {
      const hay = it.keywords.toLowerCase();
      return terms.every((t) => hay.includes(t));
    }).slice(0, 18);
  }, [items, query]);

  useEffect(() => { setActiveIndex(0); }, [query]);

  const grouped = useMemo(() => {
    const map = new Map<PaletteItem["group"], PaletteItem[]>();
    for (const it of filtered) {
      const arr = map.get(it.group) ?? [];
      arr.push(it);
      map.set(it.group, arr);
    }
    return [...map.entries()];
  }, [filtered]);

  const flat = useMemo(() => grouped.flatMap(([, arr]) => arr), [grouped]);
  const safeIndex = flat.length ? Math.min(activeIndex, flat.length - 1) : -1;

  useEffect(() => {
    if (!open || safeIndex < 0) return;
    listRef.current?.querySelector<HTMLElement>(".gp-palette-item.is-active")?.scrollIntoView({ block: "nearest" });
  }, [open, safeIndex]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActiveIndex((i) => (flat.length ? (i + 1) % flat.length : 0)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActiveIndex((i) => (flat.length ? (i - 1 + flat.length) % flat.length : 0)); }
    else if (e.key === "Enter" && safeIndex >= 0) { e.preventDefault(); flat[safeIndex].run(); }
    else if (e.key === "Escape") { e.preventDefault(); onClose(); }
  };

  if (!open) return null;

  let cursor = 0;
  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface className="gp-palette" aria-label="Quick jump" onKeyDown={onKeyDown}>
        <div className="gp-palette-head">
          <Search20Regular className="gp-palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="gp-palette-input"
            aria-label="Search projects, gates, galleries, or actions"
            placeholder="Jump to a project, gate, gallery, or action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query ? (
            <button type="button" className="gp-palette-clear" aria-label="Clear search" onClick={() => setQuery("")}>
              <Dismiss16Regular />
            </button>
          ) : <kbd className="gp-kbd">ESC</kbd>}
        </div>
        <div ref={listRef} className="gp-palette-list" role="listbox" aria-label="Results">
          {flat.length === 0 ? (
            <div className="gp-palette-empty">No matches for “{query}”.</div>
          ) : grouped.map(([group, list]) => (
            <div key={group} className="gp-palette-group">
              <div className="gp-palette-glabel">{group}</div>
              {list.map((it) => {
                const idx = cursor++;
                const active = idx === safeIndex;
                return (
                  <button
                    key={it.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={"gp-palette-item" + (active ? " is-active" : "")}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={it.run}
                  >
                    <span className="gp-palette-icon" aria-hidden="true">{it.icon}</span>
                    <span className="gp-palette-text">
                      <span className="gp-palette-label">{it.label}</span>
                      {it.sub && <span className="gp-palette-sub">{it.sub}</span>}
                    </span>
                    {it.badge}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <footer className="gp-palette-foot">
          <span><kbd className="gp-kbd">↑</kbd><kbd className="gp-kbd">↓</kbd> navigate</span>
          <span><kbd className="gp-kbd">↵</kbd> open</span>
          <span><kbd className="gp-kbd">ESC</kbd> close</span>
        </footer>
      </DialogSurface>
    </Dialog>
  );
}
