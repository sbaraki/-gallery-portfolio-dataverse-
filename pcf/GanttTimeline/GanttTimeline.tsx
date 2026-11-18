import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { IInputs } from "./generated/ManifestTypes";
import {
  DAY, LANE_H, LEVELS, ROW_H, HEAD_H, ZoomKind,
  defaultRange, dt, fmtFull, snapRange, unitCells, widthOf, xOf
} from "./timelineMath";

/* ---------- types ---------- */

export interface LocationRow {
  id: string; name: string; color?: string;
  start?: string; end?: string; progress?: number;
}
export interface GalleryRow {
  id: string; name: string; locationId: string;
  start?: string; end?: string; baselineStart?: string; baselineEnd?: string;
  status?: number; progress?: number;
}
export interface ProjectRow {
  id: string; name: string; galleryId: string;
  start?: string; end?: string; baselineStart?: string; baselineEnd?: string;
  status?: number; progress?: number; budget?: number;
}
export interface GateRow {
  id: string; name: string; label?: string; galleryId: string;
  due: string; status?: number; readiness?: number;
}
export interface TimelineData {
  locations: LocationRow[]; galleries: GalleryRow[];
  projects: ProjectRow[]; gates: GateRow[];
}

/* Choice value maps (values are the contract; labels may change) */
const RECORD_STATUS: Record<number, { label: string; color: string; bg: string }> = {
  100000000: { label: "Not started", color: "#616161", bg: "#F0F0F0" },
  100000001: { label: "In progress", color: "#0F6CBD", bg: "#EBF3FC" },
  100000002: { label: "At risk", color: "#B10E1C", bg: "#FDEBEC" },
  100000003: { label: "Complete", color: "#0E700E", bg: "#E6F0E6" },
  100000004: { label: "Upcoming", color: "#616161", bg: "#F0F0F0" }
};
const GATE_STATUS: Record<number, { label: string; color: string }> = {
  100000000: { label: "Upcoming", color: "#616161" },
  100000001: { label: "In review", color: "#0F6CBD" },
  100000002: { label: "Passed", color: "#0E700E" },
  100000003: { label: "Failed", color: "#B10E1C" }
};
const NAME_W = 300;

type Ctx = ComponentFramework.Context<IInputs>;

/* ---------- data access ---------- */

interface RawEntity { [k: string]: any }

async function fetchAll(ctx: Ctx, entity: string, select: string): Promise<RawEntity[]> {
  const out: RawEntity[] = [];
  let options = "?$select=" + select;
  for (let i = 0; i < 30; i++) {
    const res = await ctx.webAPI.retrieveMultipleRecords(entity, options);
    out.push(...res.entities);
    const nl: string | undefined = res.nextLink;
    if (!nl) break;
    options = nl.slice(nl.indexOf("?"));
  }
  return out;
}

function str(v: any): string | undefined { return typeof v === "string" ? v : undefined; }
function num(v: any): number | undefined { return typeof v === "number" ? v : undefined; }

async function loadData(ctx: Ctx): Promise<TimelineData> {
  const [locs, gals, prjs, gates] = await Promise.all([
    fetchAll(ctx, "muse_location", "muse_name,muse_code,muse_colorhex,muse_start,muse_end,muse_progress"),
    fetchAll(ctx, "muse_gallery", "muse_name,muse_start,muse_end,muse_baselinestart,muse_baselineend,muse_status,muse_progress,_muse_locationid_value"),
    fetchAll(ctx, "muse_project", "muse_name,muse_start,muse_end,muse_baselinestart,muse_baselineend,muse_status,muse_progress,muse_budgetapproved,_muse_galleryid_value"),
    fetchAll(ctx, "muse_gate", "muse_name,muse_label,muse_scheduledate,muse_gatestatus,muse_readiness,_muse_galleryid_value")
  ]);
  return {
    locations: locs.map((e) => ({
      id: e["muse_locationid"], name: e["muse_name"], color: str(e["muse_colorhex"]),
      start: str(e["muse_start"]), end: str(e["muse_end"]), progress: num(e["muse_progress"])
    })),
    galleries: gals.map((e) => ({
      id: e["muse_galleryid"], name: e["muse_name"], locationId: e["_muse_locationid_value"] ?? "",
      start: str(e["muse_start"]), end: str(e["muse_end"]),
      baselineStart: str(e["muse_baselinestart"]), baselineEnd: str(e["muse_baselineend"]),
      status: num(e["muse_status"]), progress: num(e["muse_progress"])
    })),
    projects: prjs.map((e) => ({
      id: e["muse_projectid"], name: e["muse_name"], galleryId: e["_muse_galleryid_value"] ?? "",
      start: str(e["muse_start"]), end: str(e["muse_end"]),
      baselineStart: str(e["muse_baselinestart"]), baselineEnd: str(e["muse_baselineend"]),
      status: num(e["muse_status"]), progress: num(e["muse_progress"]), budget: num(e["muse_budgetapproved"])
    })),
    gates: gates.map((e) => ({
      id: e["muse_gateid"], name: e["muse_name"], label: str(e["muse_label"]),
      galleryId: e["_muse_galleryid_value"] ?? "", due: str(e["muse_scheduledate"]) ?? "",
      status: num(e["muse_gatestatus"]), readiness: num(e["muse_readiness"])
    }))
  };
}

/* ---------- derived row model ---------- */

interface Row {
  kind: "location" | "gallery" | "project";
  id: string; name: string; depth: number;
  entity: string;
  startMs?: number; endMs?: number;
  baselineStartMs?: number; baselineEndMs?: number;
  progress?: number; status?: number; color?: string;
  collapsible: boolean;
}

function spanOf(dates: Array<{ startMs?: number; endMs?: number }>): { start?: number; end?: number } {
  const starts = dates.map((d) => d.startMs).filter((v): v is number => v !== undefined);
  const ends = dates.map((d) => d.endMs).filter((v): v is number => v !== undefined);
  return {
    start: starts.length ? Math.min(...starts) : undefined,
    end: ends.length ? Math.max(...ends) : undefined
  };
}

/* ---------- component ---------- */

export const App: React.FC<{ context: Ctx }> = ({ context }) => {
  const [data, setData] = useState<TimelineData>({ locations: [], galleries: [], projects: [], gates: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [zoom, setZoom] = useState<ZoomKind>("quarters");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [token, setToken] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(undefined);
    loadData(context)
      .then((d) => { if (!cancelled) { setData(d); setLoading(false); } })
      .catch((e) => { if (!cancelled) { setError(String(e)); setLoading(false); } });
    return () => { cancelled = true; };
  }, [token]);

  const openRecord = (entity: string, id: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    context.navigation.openForm({ entityName: entity, entityId: id } as any);
  };

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    for (const loc of data.locations) {
      const gals = data.galleries.filter((g) => g.locationId === loc.id);
      const galRows: Row[] = gals.map((g) => {
        const prjRows: Row[] = data.projects.filter((p) => p.galleryId === g.id).map((p) => ({
          kind: "project" as const, id: p.id, name: p.name, depth: 2, entity: "muse_project",
          startMs: dt(p.start), endMs: dt(p.end) === undefined ? undefined : (dt(p.end) as number) + DAY,
          baselineStartMs: dt(p.baselineStart), baselineEndMs: dt(p.baselineEnd) === undefined ? undefined : (dt(p.baselineEnd) as number) + DAY,
          progress: p.progress, status: p.status, collapsible: false
        }));
        const sp = spanOf(prjRows);
        return {
          kind: "gallery" as const, id: g.id, name: g.name, depth: 1, entity: "muse_gallery",
          startMs: dt(g.start) ?? sp.start, endMs: dt(g.end) === undefined ? sp.end : (dt(g.end) as number) + DAY,
          baselineStartMs: dt(g.baselineStart), baselineEndMs: dt(g.baselineEnd) === undefined ? undefined : (dt(g.baselineEnd) as number) + DAY,
          progress: g.progress, status: g.status, collapsible: prjRows.length > 0
        };
      });
      const sp = spanOf(galRows);
      list.push({
        kind: "location", id: loc.id, name: loc.name, depth: 0, entity: "muse_location",
        startMs: dt(loc.start) ?? sp.start, endMs: dt(loc.end) === undefined ? sp.end : (dt(loc.end) as number) + DAY,
        progress: loc.progress, color: loc.color, collapsible: galRows.length > 0
      });
      if (collapsed.has(loc.id)) continue;
      for (const g of galRows) {
        list.push(g);
        if (!collapsed.has(g.id)) {
          list.push(...data.projects.filter((p) => p.galleryId === g.id).map((p) => ({
            kind: "project" as const, id: p.id, name: p.name, depth: 2, entity: "muse_project",
            startMs: dt(p.start), endMs: dt(p.end) === undefined ? undefined : (dt(p.end) as number) + DAY,
            baselineStartMs: dt(p.baselineStart), baselineEndMs: dt(p.baselineEnd) === undefined ? undefined : (dt(p.baselineEnd) as number) + DAY,
            progress: p.progress, status: p.status, collapsible: false
          })));
        }
      }
    }
    return list;
  }, [data, collapsed]);

  const range = useMemo(() => {
    const all: number[] = [];
    for (const r of rows) { if (r.startMs !== undefined) all.push(r.startMs); if (r.endMs !== undefined) all.push(r.endMs); }
    for (const g of data.gates) { const t = dt(g.due); if (t !== undefined) { all.push(t); all.push(t + DAY); } }
    if (!all.length) return defaultRange(Date.now());
    return snapRange(Math.min(...all), Math.max(...all));
  }, [rows, data.gates]);

  const dw = LEVELS[zoom].dw;
  const totalW = (range.end - range.start) / DAY * dw;
  const todayMs = dt(new Date().toISOString().slice(0, 10));
  const todayX = todayMs !== undefined && todayMs >= range.start && todayMs < range.end ? xOf(todayMs, range.start, dw) : undefined;

  const toggle = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  const hasData = rows.length > 0 || data.gates.length > 0;

  return (
    <div className="gt-root">
      <div className="gt-toolbar" role="toolbar" aria-label="Timeline controls">
        <div className="gt-seg" role="group" aria-label="Zoom level">
          {(Object.keys(LEVELS) as ZoomKind[]).map((k) => (
            <button key={k} className={zoom === k ? "active" : ""} onClick={() => setZoom(k)}>
              {k === "quarters" ? "Quarters" : k === "months" ? "Months" : "Weeks"}
            </button>
          ))}
        </div>
        <button className="gt-refresh" onClick={() => setToken((t) => t + 1)} aria-label="Refresh timeline data">Refresh</button>
        <span className="gt-status" role="status">{loading ? "Loading…" : error ? "" : ""}</span>
      </div>

      {error ? (
        <div className="gt-empty" role="alert">
          <div className="gt-empty-title">Could not load the portfolio</div>
          <div className="gt-empty-body">{error}</div>
        </div>
      ) : loading && !hasData ? (
        <div className="gt-empty"><div className="gt-empty-title">Loading portfolio…</div></div>
      ) : !hasData ? (
        <div className="gt-empty">
          <div className="gt-empty-title">No portfolio rows yet</div>
          <div className="gt-empty-body">Add locations, galleries and projects, then press Refresh.</div>
        </div>
      ) : (
        <div className="gt-scroll">
          <div className="gt-inner" style={{ width: NAME_W + totalW }}>
            {/* header bands */}
            <div className="gt-head" style={{ height: HEAD_H * 2 }}>
              <div className="gt-head-name" style={{ width: NAME_W }}>Portfolio</div>
              <div className="gt-head-lanes">
                <div className="gt-head-lane" style={{ width: totalW, height: HEAD_H }}>
                  {unitCells(LEVELS[zoom].bands[0], range.start, range.end, dw).map((c, i) => (
                    <span key={i} className="gt-headcell primary" style={{ left: c.x, width: c.w }}
                      title={c.label}>{c.label}</span>
                  ))}
                </div>
                <div className="gt-head-lane" style={{ width: totalW, height: HEAD_H }}>
                  {unitCells(LEVELS[zoom].bands[1], range.start, range.end, dw).map((c, i) => (
                    <span key={i} className="gt-headcell" style={{ left: c.x, width: c.w }}>{c.label}</span>
                  ))}
                </div>
              </div>
            </div>

            {/* gridlines + today + gate lines (behind rows) */}
            <div className="gt-grid" style={{ left: NAME_W, width: totalW, top: 0 }}>
              {(() => {
                const kind = zoom === "quarters" ? "quarter" : zoom === "months" ? "month" : "week";
                const cls = zoom === "quarters" ? "q" : "";
                return unitCells(kind, range.start, range.end, dw).map((c, i) => (
                  <div key={i} className={"gt-vline " + cls} style={{ left: c.x }} />
                ));
              })()}
              {zoom !== "quarters" ? unitCells("quarter", range.start, range.end, dw).map((c, i) => (
                <div key={i} className="gt-vline q" style={{ left: c.x }} />
              )) : unitCells("year", range.start, range.end, dw).map((c, i) => (
                <div key={i} className="gt-vline y" style={{ left: c.x }} />
              ))}
              {data.gates.map((g) => {
                const t = dt(g.due);
                return t === undefined ? null : <div key={g.id} className="gt-gateline" style={{ left: xOf(t, range.start, dw) }} />;
              })}
              {todayX !== undefined ? <div className="gt-today" style={{ left: todayX }} /> : null}
            </div>

            {/* gate lane */}
            <div className="gt-row" style={{ height: LANE_H }}>
              <div className="gt-name" style={{ width: NAME_W }}>
                <span className="gt-lanelabel">Gate lane</span>
              </div>
              <div className="gt-lane" style={{ width: totalW }}>
                {data.gates.map((g) => {
                  const t = dt(g.due);
                  if (t === undefined) return null;
                  const gs = g.status !== undefined ? GATE_STATUS[g.status] : undefined;
                  const x = xOf(t, range.start, dw);
                  return (
                    <button key={g.id} className="gt-chip" style={{ left: x }}
                      onClick={() => openRecord("muse_gate", g.id)}
                      title={g.name + " · " + fmtFull(g.due)}
                      aria-label={(g.label ? g.label + " " : "") + g.name + (gs ? ", " + gs.label : "") +
                        (g.readiness !== undefined ? ", readiness " + g.readiness + " percent" : "") +
                        ", decision due " + fmtFull(g.due)}>
                      <span className="gt-chip-fill" style={{
                        height: (g.readiness ?? 0) + "%",
                        background: gs ? gs.color : "#616161"
                      }} />
                      <span className="gt-chip-label" style={gs ? { color: gs.color } : undefined}>{g.label ?? "G"}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* rows */}
            {rows.map((r) => {
              const st = r.status !== undefined ? RECORD_STATUS[r.status] : undefined;
              const barColor = r.kind === "location" && r.color ? r.color : st ? st.color : "#616161";
              const barBg = st ? st.bg : "#F0F0F0";
              const x = r.startMs !== undefined ? xOf(r.startMs, range.start, dw) : undefined;
              const w = r.startMs !== undefined && r.endMs !== undefined ? widthOf(r.startMs, r.endMs, dw) : undefined;
              const bx = r.baselineStartMs !== undefined ? xOf(r.baselineStartMs, range.start, dw) : undefined;
              const bw = r.baselineStartMs !== undefined && r.baselineEndMs !== undefined ? widthOf(r.baselineStartMs, r.baselineEndMs, dw) : undefined;
              const dates = r.startMs !== undefined && r.endMs !== undefined
                ? fmtFull(new Date(r.startMs).toISOString().slice(0, 10)) + " to " + fmtFull(new Date(r.endMs - DAY).toISOString().slice(0, 10))
                : "";
              const aria = r.name + (st ? ", " + st.label : "") +
                (r.progress !== undefined ? ", " + r.progress + " percent complete" : "") +
                (dates ? ", " + dates : "");
              return (
                <div key={r.kind + ":" + r.id} className={"gt-row depth" + r.depth} style={{ height: ROW_H }}>
                  <div className="gt-name" style={{ width: NAME_W }}>
                    {r.collapsible ? (
                      <button className="gt-chev" aria-expanded={!collapsed.has(r.id)}
                        aria-label={(collapsed.has(r.id) ? "Expand " : "Collapse ") + r.name}
                        onClick={() => toggle(r.id)}>{collapsed.has(r.id) ? "▸" : "▾"}</button>
                    ) : <span className="gt-chev-sp" />}
                    <span className={"gt-pill " + (st ? statusClass(r.status as number) : "")}>{st ? st.label : r.kind}</span>
                    <span className="gt-rowname" title={r.name}>{r.name}</span>
                  </div>
                  <div className="gt-lane" style={{ width: totalW }}>
                    {bx !== undefined && bw !== undefined ? (
                      <span className="gt-ghost" style={{ left: bx, width: bw }} aria-hidden="true" />
                    ) : null}
                    {x !== undefined && w !== undefined ? (
                      <button className="gt-bar" style={{ left: x, width: Math.max(w, 6), background: barBg }}
                        onClick={() => openRecord(r.entity, r.id)} title={aria} aria-label={aria}>
                        <span className="gt-fill" style={{ width: (r.progress ?? 0) + "%", background: barColor }} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

function statusClass(status: number): string {
  switch (status) {
    case 100000000: return "notstarted";
    case 100000001: return "inprogress";
    case 100000002: return "atrisk";
    case 100000003: return "complete";
    case 100000004: return "upcoming";
    default: return "";
  }
}
