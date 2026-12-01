/** Settings: tabbed administration workspace — Sites & Galleries, Key Dates, Templates, Archive, and Configuration. */
import { Button, Dropdown, Input, Option, Tab, TabList, Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, ArrowDownload16Regular, ArrowRight12Regular, ChevronDown16Regular, ChevronRight16Regular,
  Delete16Regular, Edit16Regular, PanelRight16Regular, ShieldCheckmark16Regular, Warning16Regular
} from "@fluentui/react-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { KEY_DATE_TYPE_LABEL, KeyDateType, RecordStatus, keyDateKind } from "../domain/choices.ts";
import { assessDataHealth, collectionLabel, type DataHealthReport } from "../domain/dataHealth.ts";
import { fmtDay } from "../domain/dates.ts";
import { portfolioProjectsCsv } from "../domain/exportCsv.ts";
import { isFinished, matchesSearch } from "../domain/list.ts";
import { rollup } from "../domain/portfolio.ts";
import { removeGallery, removeKeyDate, removeLocation, saveGallery, saveKeyDate, subPhaseOf } from "../domain/setup.ts";
import { tempId } from "../data/store.ts";
import { indexPortfolio, planProject } from "../domain/stageGate.ts";
import type { Collection, Gallery, KeyDate, Location, PlanTemplate } from "../domain/types.ts";
import { FindBox, formatSyncTime, keyDateClass, money, rowActivate, SaveErrorBar, SyncFooter } from "./bits.tsx";
import { shortName } from "./DecisionsStrip.tsx";
import { downloadBytes } from "./files.ts";
import { LiveAddRow, LiveEditActions, LiveNoteRow, LiveRowActions, useLiveGrid } from "./LiveGrid.tsx";
import type { Ctx } from "./ctx.ts";
import { ConfirmDialog, LocationForm, RenameTemplateDialog } from "./setupForms.tsx";
import { describeTemplate, readTemplate, removeTemplate } from "../domain/templates.ts";
import { SpendingSettings } from "./SpendingSettings.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";

/** A phase's usual duration in plain words: "about 6 weeks", or days when it's shorter than a week. */
const about = (days: number) => (days >= 5 ? `about ${Math.round(days / 5)} week${Math.round(days / 5) === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);

type SettingsTab = "places" | "keydates" | "templates" | "archive" | "system";
type Confirm = { title: string; body?: string; action: string; run(): void };

const CUSTOMIZER_EMAIL = "spencer.baraki@gov.ab.ca";
const CUSTOMIZER_NAME = "spencer baraki";
function isCustomizer(ctx: Pick<Ctx, "user" | "me" | "users">): boolean {
  const meEmail = ctx.me?.id ? ctx.users.find((u) => u.id === ctx.me?.id)?.email : undefined;
  return [ctx.user, ctx.me?.name, meEmail].some((v) => {
    const s = v?.trim().toLowerCase();
    return s === CUSTOMIZER_EMAIL || s === CUSTOMIZER_NAME;
  });
}

export function SetupScreen({ ctx }: { ctx: Ctx }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const customizer = admin && isCustomizer(ctx);
  const [tab, setTab] = useState<SettingsTab>("places");
  const [loc, setLoc] = useState<Location | "new">();
  const [confirm, setConfirm] = useState<Confirm>();
  const [renaming, setRenaming] = useState<PlanTemplate>();
  const [openTemplates, setOpenTemplates] = useState<Set<string>>(() => new Set());
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const keyDates = useMemo(() => [...data.keyDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name)), [data.keyDates]);
  const [kdWhen, setKdWhen] = useState<"upcoming" | "past">("upcoming");
  const isPast = (k: KeyDate) => !!k.start && (k.end ?? k.start) < today;
  const pastKeyDates = keyDates.filter(isPast).reverse();
  const upcomingKeyDates = keyDates.filter((k) => !isPast(k));
  const ix = useMemo(() => indexPortfolio(data), [data]);
  const programmes = useMemo(() => data.projects.map((p) => planProject(p, ix, today)), [data, ix, today]);
  const healthReport = useMemo(() => assessDataHealth(programmes, ctx.diagnostics), [programmes, ctx.diagnostics]);

  const toggleTemplate = (id: string) => setOpenTemplates((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "Can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (pageRef.current) pageRef.current.scrollTop = 0; }, [tab]);

  return (
    <div className="gp-shell-page" ref={pageRef}>
      <div className="gp-pageheader gp-pageheader-tabs">
        <div className="gp-pageheader-inner">
          <header className="gp-page-head">
            <h1 className="gp-page-title">Settings</h1>
            {tab === "places" && admin && (
              <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>New site</Button>
            )}
          </header>
          <TabList className="gp-page-tabs" selectedValue={tab} aria-label="Settings sections"
            onTabSelect={(_, d) => setTab(d.value as SettingsTab)}>
            <Tab value="places">Sites &amp; galleries</Tab>
            <Tab value="keydates">Key dates</Tab>
            <Tab value="templates">Templates</Tab>
            <Tab value="archive">Archive</Tab>
            {customizer && <Tab value="system">Configuration</Tab>}
          </TabList>
        </div>
      </div>

      <div className="gp-page gp-page-wide">
      <SaveErrorBar ctx={ctx} />

      {tab === "places" && (
        <div className="gp-settings-stack">
          {!data.locations.length && (
            <section className="gp-panel gp-empty-panel">
              <p className="gp-muted">No sites yet. Add a museum site to organize galleries and exhibitions.</p>
              {admin && <Button appearance="primary" icon={<Add20Regular />} onClick={() => setLoc("new")}>Add site</Button>}
            </section>
          )}
          {data.locations.map((l) => (
            <SiteGalleriesCard key={l.id} ctx={ctx} location={l} admin={admin}
              onEditSite={() => setLoc(l)}
              onDeleteSite={() => askRemove(`Delete ${l.name}?`, removeLocation(l, data), `Deleted ${l.name}`)}
              onDeleteGallery={(g) => askRemove(`Delete ${g.name}?`, removeGallery(g, data), `Deleted ${g.name}`)} />
          ))}
        </div>
      )}

      {tab === "keydates" && (
        <KeyDatesGrid ctx={ctx} admin={admin} upcoming={upcomingKeyDates} past={pastKeyDates} when={kdWhen} onWhen={setKdWhen}
          onRemove={(k) => askRemove(`Delete ${k.name}?`, removeKeyDate(k), `Deleted ${k.name}`)} />
      )}

      {tab === "templates" && (
        <section className="gp-panel gp-panel-flush" aria-label="Templates">
          <div className="gp-tabletools">
            <h2>Templates</h2>
            <span className="gp-count">{templates.length}</span>
            <span className="gp-spacer" />
            <span className="gp-muted gp-small">Save any project's schedule as a template from its Plan tab</span>
          </div>
          {templates.length ? (
            <ul className="gp-tpl-list">
              {templates.map((t) => {
                const plan = readTemplate(t);
                const isOpen = openTemplates.has(t.id);
                return (
                  <li key={t.id} className={"gp-tpl-item" + (isOpen ? " is-expanded" : "")}>
                    <div className="gp-tpl-row">
                      <button type="button" className="gp-tpl-toggle" aria-expanded={isOpen} onClick={() => toggleTemplate(t.id)}>
                        <span className="gp-tpl-chev" aria-hidden="true">
                          {isOpen ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                        </span>
                        <span className="gp-tpl-name">{t.name}</span>
                        <span className="gp-tpl-desc">{describeTemplate(plan)}</span>
                      </button>
                      {admin && (
                        <div className="gp-tpl-acts">
                          <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => setRenaming(t)}>Rename</Button>
                          <Tooltip content={`Delete ${t.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${t.name}`}
                              onClick={() => askRemove(`Delete ${t.name}?`, removeTemplate(t), `Deleted ${t.name}`)} />
                          </Tooltip>
                        </div>
                      )}
                    </div>
                    {isOpen && (
                      <ol className="gp-tpl-phases">
                        {plan.phases.map((ph, idx) => {
                          const parent = subPhaseOf(ph, plan.phases);
                          return (
                            <li key={ph.name} className="gp-tpl-phase">
                              <div className="gp-tpl-phasehead">
                                <span className="gp-tpl-step">{idx + 1}</span>
                                <span className="gp-tpl-phasename">{ph.name}</span>
                                {parent && <span className="gp-pill is-neutral">{parent}</span>}
                                <span className="gp-tpl-phasemeta">
                                  {about(ph.days)}{ph.approver ? ` · ${ph.approver}` : ""}
                                </span>
                              </div>
                              {ph.requirements.length > 0 && (
                                <ul className="gp-tpl-reqs">
                                  {ph.requirements.map((r) => (
                                    <li key={r.name}>
                                      <span>{r.name}</span>
                                      {r.criteria.length > 0 && (
                                        <span className="gp-muted">{r.criteria.length} checklist {r.criteria.length === 1 ? "item" : "items"}</span>
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : <p className="gp-empty">No templates yet. Save any project's plan as a template from its Plan tab.</p>}
        </section>
      )}

      {tab === "archive" && (
        <ArchiveSection ctx={ctx} admin={admin} />
      )}

      {tab === "system" && customizer && (
        <div className="gp-config-stack">
          <section className="gp-panel gp-panel-flush" aria-labelledby="cfg-email-heading">
            <div className="gp-tabletools">
              <h2 id="cfg-email-heading">Email &amp; notifications</h2>
            </div>
            <div className="gp-cfg-rows">
              <SpendingSettings ctx={ctx} />
              <NotificationSettings ctx={ctx} />
            </div>
          </section>
          {admin && <DataHealthSection ctx={ctx} report={healthReport} projectCount={programmes.length} />}
          {admin && <SystemInfoSection ctx={ctx} />}
        </div>
      )}

      <SyncFooter ctx={ctx} extra={!admin ? <span className="gp-readonly">Read-only</span> : undefined} />

      {loc && <LocationForm ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
      {renaming && <RenameTemplateDialog ctx={ctx} template={renaming} onCancel={() => setRenaming(undefined)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
      </div>
    </div>
  );
}

/** Live-grid Site & Galleries card: inline rename/quick-add galleries plus quick navigation to the Gallery inspector. */
function SiteGalleriesCard({ ctx, location: l, admin, onEditSite, onDeleteSite, onDeleteGallery }: {
  ctx: Ctx; location: Location; admin: boolean;
  onEditSite(): void; onDeleteSite(): void; onDeleteGallery(g: Gallery): void;
}) {
  const { data } = ctx;
  const galleries = useMemo(() => data.galleries.filter((g) => g.locationId === l.id), [data.galleries, l.id]);
  const activeCount = useMemo(() => {
    const gIds = new Set(galleries.map((g) => g.id));
    return data.projects.filter((p) => gIds.has(p.galleryId) && !isFinished(p)).length;
  }, [galleries, data.projects]);
  const makeDraft = useCallback((g?: Gallery) => ({ name: g?.name ?? "" }), []);
  const validate = useCallback((d: { name: string }, g?: Gallery) =>
    saveGallery(g, { name: d.name, locationId: l.id }, data, tempId), [l.id, data]);
  const grid = useLiveGrid<Gallery, { name: string }>({
    ctx, rows: galleries, canEdit: admin, need: "admin", makeDraft, validate,
    label: (d, g) => (g ? `${d.name.trim()} saved` : `${d.name.trim()} added`),
    onRemove: admin ? onDeleteGallery : undefined
  });

  return (
    <section className="gp-panel gp-panel-flush gp-site">
      <div className="gp-tabletools">
        <span className="gp-swatch" style={{ background: l.color ?? "var(--gp-line)" }} aria-hidden="true" />
        <h2>{l.name}</h2>
        <span className="gp-count">
          {galleries.length} {galleries.length === 1 ? "gallery" : "galleries"}
          {activeCount > 0 ? ` · ${activeCount} active` : ""}
        </span>
        <span className="gp-spacer" />
        {admin && (
          <div className="gp-site-acts">
            <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={onEditSite}>Edit site</Button>
            <Tooltip content={`Delete ${l.name}`} relationship="label">
              <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={onDeleteSite} />
            </Tooltip>
          </div>
        )}
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" className="gp-table gp-setup-table gp-lg-table" aria-label={`Galleries at ${l.name}`}>
          <TableHeader><TableRow>
            <TableHeaderCell>Gallery</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Active</TableHeaderCell>
            <TableHeaderCell className="gp-col-s gp-num">Archived</TableHeaderCell>
            <TableHeaderCell className="gp-col-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {galleries.map((g, i) => {
              const all = data.projects.filter((p) => p.galleryId === g.id);
              const fin = all.filter(isFinished).length;
              const active = all.length - fin;
              const editing = grid.edit?.row?.id === g.id;
              return (
                <TableRow key={g.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (admin ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === g.id ? " is-saved" : "")}
                  onClick={() => { if (admin && !grid.edit) grid.open(g); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, g))}
                  onFocus={() => grid.setAnchor(i)}>
                  {editing ? (
                    <>
                      <TableCell>
                        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Gallery name" placeholder="Gallery name…"
                          value={grid.edit!.draft.name} onChange={(_, x) => grid.patch({ name: x.value })} />
                      </TableCell>
                      <TableCell className="gp-num gp-muted">{active}</TableCell>
                      <TableCell className="gp-num gp-muted">{fin}</TableCell>
                      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(() => grid.focusRow(i))} />
                    </>
                  ) : (
                    <>
                      <TableCell>
                        <span className="gp-cell-main">{g.name}</span>
                      </TableCell>
                      <TableCell className={"gp-num" + (active === 0 ? " gp-muted" : "")}>{active}</TableCell>
                      <TableCell className="gp-num gp-muted">{fin}</TableCell>
                      <TableCell className="gp-col-actions" onClick={(e) => e.stopPropagation()}>
                        <div className="gp-lg-actgroup is-hover">
                          <Tooltip content={`Inspect ${g.name}`} relationship="label">
                            <Button size="small" appearance="subtle" icon={<PanelRight16Regular />} aria-label={`Inspect ${g.name}`}
                              onClick={() => ctx.open({ type: "gallery", id: g.id })} />
                          </Tooltip>
                          {admin && (
                            <>
                              <Button size="small" appearance="subtle" className="gp-lg-textbtn" icon={<Add16Regular />} onClick={() => ctx.newProject(g.id)}>Project</Button>
                              <Tooltip content={`Delete ${g.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${g.name}`} onClick={() => onDeleteGallery(g)} />
                              </Tooltip>
                            </>
                          )}
                        </div>
                      </TableCell>
                    </>
                  )}
                </TableRow>
              );
            })}
            {!galleries.length && !grid.edit && (
              <TableRow><TableCell colSpan={4} className="gp-empty-cell">No galleries yet.</TableCell></TableRow>
            )}
            {grid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => grid.onEditKey(e, () => grid.addBtnRef.current?.focus())}>
                <TableCell>
                  <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Gallery name" placeholder="New gallery name…"
                    value={grid.edit.draft.name} onChange={(_, x) => grid.patch({ name: x.value })} />
                </TableCell>
                <TableCell className="gp-num gp-muted">0</TableCell>
                <TableCell className="gp-num gp-muted">0</TableCell>
                <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(() => grid.addBtnRef.current?.focus())} />
              </TableRow>
            )}
            <LiveNoteRow reason={grid.reason} colSpan={4} noteRef={grid.noteRef} />
            {admin && !grid.edit && (
              <LiveAddRow label="Add gallery" colSpan={4} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** Live-grid Key Dates editor: batch add/edit museum holidays and events in place. */
type KeyDateDraft = { name: string; type: number; start: string; end: string };

function KeyDatesGrid({ ctx, admin, upcoming, past, when, onWhen, onRemove }: {
  ctx: Ctx; admin: boolean; upcoming: KeyDate[]; past: KeyDate[]; when: "upcoming" | "past";
  onWhen(w: "upcoming" | "past"): void; onRemove(k: KeyDate): void;
}) {
  const shown = when === "past" ? past : upcoming;
  const makeDraft = useCallback((k?: KeyDate): KeyDateDraft => ({
    name: k?.name ?? "",
    type: keyDateKind(k?.type) ?? KeyDateType.Holiday,
    start: k?.start ?? "",
    end: k?.end ?? ""
  }), []);
  const validate = useCallback((d: KeyDateDraft, k?: KeyDate) =>
    saveKeyDate(k, { name: d.name, type: d.type, start: d.start, end: d.end }, tempId), []);
  const grid = useLiveGrid<KeyDate, KeyDateDraft>({
    ctx, rows: shown, canEdit: admin, need: "admin", makeDraft, validate,
    label: (d, k) => (k ? `${d.name.trim()} saved` : `Added ${d.name.trim()}`),
    onRemove: admin ? onRemove : undefined
  });

  const renderEditCells = (d: KeyDateDraft, cancelFocus?: () => void) => (
    <>
      <TableCell>
        <Input ref={grid.firstFieldRef} size="small" className="gp-lg-input" aria-label="Name" placeholder="Holiday or event name…"
          value={d.name} onChange={(_, x) => grid.patch({ name: x.value })} />
      </TableCell>
      <TableCell className="gp-col-m">
        <Dropdown size="small" className="gp-lg-select" aria-label="Type" value={KEY_DATE_TYPE_LABEL[d.type] ?? "Other"}
          selectedOptions={[String(d.type)]} onOptionSelect={(_, x) => x.optionValue && grid.patch({ type: Number(x.optionValue) })}>
          {Object.entries(KEY_DATE_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
        </Dropdown>
      </TableCell>
      <TableCell className="gp-col-date">
        <Input size="small" type="date" className="gp-lg-input" aria-label="Start date" value={d.start}
          onChange={(_, x) => grid.patch({ start: x.value })} />
      </TableCell>
      <TableCell className="gp-col-date">
        <Input size="small" type="date" className="gp-lg-input" aria-label="End date" value={d.end} min={d.start || undefined}
          onChange={(_, x) => grid.patch({ end: x.value })} />
      </TableCell>
      <LiveEditActions valid={!!grid.out?.ok} onSave={grid.save} onCancel={() => grid.close(cancelFocus)} />
    </>
  );

  return (
    <section className="gp-panel gp-panel-flush" aria-label="Key dates">
      <div className="gp-tabletools">
        <div className="gp-seg" role="group" aria-label="Key dates filter">
          <button type="button" className="gp-seg-btn" aria-pressed={when === "upcoming"} onClick={() => { grid.close(); onWhen("upcoming"); }}>
            Upcoming <span className="gp-count">{upcoming.length}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={when === "past"} onClick={() => { grid.close(); onWhen("past"); }}>
            Past <span className="gp-count">{past.length}</span>
          </button>
        </div>
        <span className="gp-spacer" />
        <span className="gp-muted gp-small">
          {admin ? "Shown as background bands on the Roadmap · click a row to edit" : "Shown as background bands on the Roadmap"}
        </span>
      </div>
      <div className="gp-lg-wrap">
        <Table size="small" className="gp-table gp-lg-table gp-keydates-table" aria-label="Key dates">
          <TableHeader><TableRow>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell className="gp-col-m">Type</TableHeaderCell>
            <TableHeaderCell className="gp-col-date">Start</TableHeaderCell>
            <TableHeaderCell className="gp-col-date">End</TableHeaderCell>
            <TableHeaderCell className="gp-lg-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((k, i) => {
              const editing = grid.edit?.row?.id === k.id;
              return (
                <TableRow key={k.id} ref={(el) => { grid.rowRefs.current[i] = el; }}
                  tabIndex={i === grid.anchor && !grid.edit ? 0 : -1}
                  className={"gp-explog-row" + (admin ? " is-editable" : "") + (editing ? " is-editing" : "") + (grid.savedId === k.id ? " is-saved" : "") + (when === "past" ? " is-past" : "")}
                  onClick={() => { if (admin && !grid.edit) grid.open(k); }}
                  onKeyDown={(e) => (editing ? grid.onEditKey(e, () => grid.focusRow(i)) : grid.onRowKey(e, i, k))}
                  onFocus={() => grid.setAnchor(i)}>
                  {editing ? renderEditCells(grid.edit!.draft, () => grid.focusRow(i)) : (
                    <>
                      <TableCell><span className="gp-cell-main">{k.name}</span></TableCell>
                      <TableCell><span className={"gp-kd-chip " + keyDateClass(k.type)}>{KEY_DATE_TYPE_LABEL[keyDateKind(k.type) ?? 0] ?? "Other"}</span></TableCell>
                      <TableCell>{k.start ? fmtDay(k.start, true) : <span className="gp-muted">—</span>}</TableCell>
                      <TableCell>{k.end ? fmtDay(k.end, true) : <span className="gp-muted">—</span>}</TableCell>
                      <LiveRowActions
                        onRemove={admin ? () => onRemove(k) : undefined} removeLabel={`Delete ${k.name}`} />
                    </>
                  )}
                </TableRow>
              );
            })}
            {!shown.length && !grid.edit && (
              <TableRow><TableCell colSpan={5} className="gp-empty-cell">{when === "past" ? "No past key dates." : "Nothing coming up."}</TableCell></TableRow>
            )}
            {grid.edit?.fresh && (
              <TableRow className="gp-explog-row is-editing" onKeyDown={(e) => grid.onEditKey(e, () => grid.addBtnRef.current?.focus())}>
                {renderEditCells(grid.edit.draft, () => grid.addBtnRef.current?.focus())}
              </TableRow>
            )}
            <LiveNoteRow reason={grid.reason} colSpan={5} noteRef={grid.noteRef} />
            {admin && !grid.edit && (
              <LiveAddRow label="Add key date" colSpan={5} btnRef={grid.addBtnRef} onAdd={() => grid.open()} />
            )}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

/** Archived (completed / deinstalled) exhibitions kept off the live Roadmap, with search, inspect, restore, and CSV export. */
function ArchiveSection({ ctx, admin }: { ctx: Ctx; admin: boolean }) {
  const { data, today } = ctx;
  const [search, setSearch] = useState("");
  const r = useMemo(() => rollup(data, today), [data, today]);
  const archived = useMemo(
    () => r.projects
      .filter((v) => isFinished(v.project))
      .sort((a, b) => (b.project.closing ?? b.project.opening ?? "").localeCompare(a.project.closing ?? a.project.opening ?? "") || a.project.name.localeCompare(b.project.name)),
    [r.projects]
  );
  const galleryOf = (id: string) => data.galleries.find((g) => g.id === id)?.name ?? "";
  const siteOf = (galleryId: string) => data.locations.find((l) => l.id === data.galleries.find((g) => g.id === galleryId)?.locationId)?.name ?? "";

  const shown = useMemo(
    () => archived.filter((v) => matchesSearch(search, [v.project.name, galleryOf(v.project.galleryId), siteOf(v.project.galleryId)])),
    [archived, search, data.galleries, data.locations]
  );

  return (
    <section className="gp-panel gp-panel-flush" aria-label="Archived exhibitions">
      <div className="gp-tabletools">
        <h2>Archived exhibitions</h2>
        <span className="gp-count">{shown.length}{search.trim() ? ` of ${archived.length}` : ""}</span>
        <span className="gp-spacer" />
        {archived.length > 0 && (
          <>
            <FindBox label="Find an archived exhibition" value={search} onChange={setSearch} />
            <Button appearance="subtle" size="small" icon={<ArrowDownload16Regular />} onClick={() => {
              const csv = portfolioProjectsCsv(shown, { galleryOf, siteOf }, today);
              downloadBytes(new TextEncoder().encode(csv), `exhibitions-archive-${today}.csv`, "text/csv;charset=utf-8");
            }}>Export CSV</Button>
          </>
        )}
      </div>
      {archived.length === 0 ? (
        <p className="gp-empty">No archived exhibitions yet. Projects marked Complete move here and off the live Roadmap.</p>
      ) : shown.length === 0 ? (
        <p className="gp-empty">No archived exhibitions match "{search}".</p>
      ) : (
        <Table size="small" className="gp-table gp-table-flat gp-archive-table" aria-label="Archived exhibitions">
          <TableHeader><TableRow>
            <TableHeaderCell>Exhibition</TableHeaderCell>
            <TableHeaderCell className="gp-col-l">Public run</TableHeaderCell>
            <TableHeaderCell className="gp-col-m gp-num">Final spend</TableHeaderCell>
            {admin && <TableHeaderCell className="gp-col-actions"><span className="gp-sr-only">Actions</span></TableHeaderCell>}
          </TableRow></TableHeader>
          <TableBody>
            {shown.map((v) => {
              const pr = v.project;
              const b = v.budget;
              const overBudget = b.budget > 0 && b.committed > b.budget;
              const where = [siteOf(pr.galleryId), shortName(galleryOf(pr.galleryId))].filter(Boolean).join(" · ");
              const run = pr.opening && pr.closing
                ? `${fmtDay(pr.opening, true)} – ${fmtDay(pr.closing, true)}`
                : pr.opening ? `Opened ${fmtDay(pr.opening, true)}` : "—";
              return (
                <TableRow key={pr.id} className="gp-row-link gp-archive-row" tabIndex={0}
                  onClick={() => ctx.open({ type: "project", id: pr.id })}
                  onKeyDown={rowActivate(() => ctx.open({ type: "project", id: pr.id }))}>
                  <TableCell>
                    <span className="gp-cell-main">{pr.name}</span>
                    {where && <span className="gp-cell-sub">{where}</span>}
                  </TableCell>
                  <TableCell>{run}</TableCell>
                  <TableCell className={"gp-num" + (overBudget ? " gp-cell-bad" : "")}>
                    {b.budget > 0 ? `${money(b.committed)} / ${money(b.budget)}` : b.committed > 0 ? money(b.committed) : "—"}
                  </TableCell>
                  {admin && (
                    <TableCell className="gp-col-actions" onClick={(e) => e.stopPropagation()}>
                      <div className="gp-lg-actgroup is-hover">
                        <Tooltip content="Return to active Roadmap" relationship="label">
                          <Button size="small" appearance="subtle" className="gp-lg-textbtn" onClick={() => {
                            ctx.apply(`${pr.name} restored`, {
                              ok: true,
                              patches: [{ collection: "projects", id: pr.id, set: { status: RecordStatus.InProgress }, prev: { status: pr.status } }],
                              creates: [],
                              summary: [`${pr.name} restored to the roadmap.`]
                            });
                          }}>Restore</Button>
                        </Tooltip>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}
    </section>
  );
}

/** Actionable schedule and data integrity checks across the portfolio. */
function DataHealthSection({ ctx, report, projectCount }: { ctx: Ctx; report: DataHealthReport; projectCount: number }) {
  const missingEntries = Object.entries(report.missingFields) as [Collection, string[]][];
  const issueSummary = [
    report.warningCount ? `${report.warningCount} schedule ${report.warningCount === 1 ? "warning" : "warnings"}` : "",
    report.dropped ? `${report.dropped} orphaned ${report.dropped === 1 ? "row" : "rows"} skipped` : "",
    missingEntries.length || report.skippedTables.length ? "schema update available" : ""
  ].filter(Boolean).join(" · ");

  return (
    <section className="gp-panel" aria-label="Data health">
      <div className="gp-health-top">
        <div className="gp-health-title">
          <h2>Data health</h2>
          <span className={"gp-pill " + (report.hasIssues ? "is-warn" : "is-ok")}>
            {report.hasIssues ? "Needs attention" : "Healthy"}
          </span>
        </div>
      </div>
      <div className="gp-health-checks is-bare">
        {!report.hasIssues ? (
          <p className="gp-health-ok">
            <ShieldCheckmark16Regular aria-hidden="true" />
            All checks passed across {projectCount} {projectCount === 1 ? "exhibition" : "exhibitions"}.
          </p>
        ) : (
          <>
            <p className="gp-health-head">
              <Warning16Regular aria-hidden="true" />
              {issueSummary}
            </p>
            <ul className="gp-health-list">
              {report.projectIssues.map(({ project, warnings }) => (
                <li key={project.id}>
                  <div>
                    <button type="button" className="gp-link-btn gp-inline-gate" onClick={() => ctx.open({ type: "project", id: project.id, tab: "plan" })}>
                      <span>{project.name}</span>
                      <ArrowRight12Regular aria-hidden="true" />
                    </button>
                  </div>
                  <ul className="gp-health-warns">
                    {warnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                </li>
              ))}
              {report.dropped > 0 && (
                <li>
                  <span>{report.dropped} active {report.dropped === 1 ? "record was" : "records were"} skipped on load because a parent record is inactive or unreadable.</span>
                </li>
              )}
              {missingEntries.map(([c, fields]) => (
                <li key={c}>
                  <span>{collectionLabel(c)}: missing optional column{fields.length === 1 ? "" : "s"} ({fields.join(", ")}).</span>
                </li>
              ))}
              {report.skippedTables.map((t) => (
                <li key={t}>
                  <span>{collectionLabel(t)}: table not present in this environment yet.</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}

/** Quiet, read-only connection and sync status card separated from editable settings. */
function SystemInfoSection({ ctx }: { ctx: Ctx }) {
  const { data, source, save, refreshing, lastLoadedAt, user, me, role, users } = ctx;
  const connMode = source.kind === "dataverse"
    ? (source.mail?.dev ? "Live Dataverse (DEV)" : "Live Dataverse")
    : "Sample data";
  const syncLabel = refreshing ? "Refreshing…" : formatSyncTime(lastLoadedAt) ? `Synced ${formatSyncTime(lastLoadedAt)}` : "Not synced yet";
  const saveLabel = save.kind === "saving" ? "Saving changes…" : save.kind === "error" ? `Save error: ${save.message}` : "All changes saved";
  const identity = user ?? me.name ?? "Unknown";

  return (
    <section className="gp-panel gp-sys-panel" aria-label="System and connection">
      <div className="gp-health-top">
        <div className="gp-health-title">
          <h2>System &amp; connection</h2>
          <span className={"gp-pill " + (source.kind === "dataverse" ? "is-ok" : "is-neutral")}>{connMode}</span>
        </div>
        <Button size="small" appearance="subtle" disabled={refreshing} onClick={() => void ctx.refresh()}>
          {refreshing ? "Refreshing…" : "Refresh data"}
        </Button>
      </div>
      <dl className="gp-health-meta">
        <div>
          <dt>Data source</dt>
          <dd title={source.badge.title}>{source.kind === "dataverse" ? "Dataverse" : "Local sample data"}</dd>
        </div>
        <div>
          <dt>Signed in as</dt>
          <dd>{identity} · {role === "admin" ? "Admin" : "Member"}</dd>
        </div>
        <div>
          <dt>Sync status</dt>
          <dd>{syncLabel} · {saveLabel}</dd>
        </div>
        <div>
          <dt>Loaded records</dt>
          <dd>{data.projects.length} exhibitions · {data.galleries.length} galleries · {data.phases.length} phases · {users.length} people</dd>
        </div>
      </dl>
    </section>
  );
}
