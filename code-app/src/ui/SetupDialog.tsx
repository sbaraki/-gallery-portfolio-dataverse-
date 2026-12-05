/** Settings admin dialog: opened from the header gear — Sites & galleries, Key dates, Templates, and the
 *  EO/PM email + notification settings the intake flow reads from muse_setting. A centred wide dialog on the
 *  design system's dialog ladder (`.gp-dialog.gp-dialog-wide`, 760px); Archive / Data health / System info
 *  lived on the retired Portfolio/Settings screens and are cut. */
import { Button, Dialog, DialogBody, DialogSurface, DialogTitle, Dropdown, Input, Option, Tab, TabList, Tooltip } from "@fluentui/react-components";
import {
  Add16Regular, Add20Regular, Checkmark16Regular,
  ChevronDown16Regular, ChevronRight16Regular, Delete16Regular, Dismiss16Regular, Dismiss20Regular, Edit16Regular,
  PanelRight16Regular
} from "@fluentui/react-icons";
import { Fragment, useMemo, useState } from "react";
import { KEY_DATE_TYPE_LABEL, KeyDateType, keyDateKind } from "../domain/choices.ts";
import { fmtDay } from "../domain/dates.ts";
import { isFinished } from "../domain/list.ts";
import { removeGallery, removeKeyDate, removeLocation, removeProject, restoreProject, saveGallery, saveKeyDate, subPhaseOf } from "../domain/setup.ts";
import { tempId } from "../data/store.ts";
import type { Gallery, KeyDate, Location, PlanTemplate } from "../domain/types.ts";
import { keyDateClass, SaveErrorBar } from "./bits.tsx";
import { useInPlaceDraft } from "./InlineEdit.tsx";
import type { Ctx } from "./ctx.ts";
import { DiscardDialog, hasAnyDrafts } from "./Modal.tsx";
import { ConfirmDialog, LocationForm, RenameTemplateDialog } from "./setupForms.tsx";
import { describeTemplate, readTemplate, removeTemplate } from "../domain/templates.ts";
import { SpendingSettings } from "./SpendingSettings.tsx";
import { NotificationSettings } from "./NotificationSettings.tsx";

/** A phase's usual duration in plain words: "about 6 weeks", or days when it's shorter than a week. */
const about = (days: number) => (days >= 5 ? `about ${Math.round(days / 5)} week${Math.round(days / 5) === 1 ? "" : "s"}` : `${days} day${days === 1 ? "" : "s"}`);

type SettingsTab = "places" | "keydates" | "templates" | "archive" | "email";
type Confirm = { title: string; body?: string; action: string; run(): void };

export function SetupDialog({ ctx, onClose }: { ctx: Ctx; onClose(): void }) {
  const { data, today } = ctx;
  const admin = ctx.can("admin");
  const [tab, setTab] = useState<SettingsTab>("places");
  const [loc, setLoc] = useState<Location | "new">();
  const [confirm, setConfirm] = useState<Confirm>();
  const [renaming, setRenaming] = useState<PlanTemplate>();
  const [openTemplates, setOpenTemplates] = useState<Set<string>>(() => new Set());
  const [leaving, setLeaving] = useState(false);
  const templates = useMemo(() => [...data.templates].sort((a, b) => a.name.localeCompare(b.name)), [data.templates]);
  const archivedProjects = useMemo(
    () => data.projects.filter(isFinished).sort((a, b) => a.name.localeCompare(b.name)),
    [data.projects]
  );
  const keyDates = useMemo(() => [...data.keyDates].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.name.localeCompare(b.name)), [data.keyDates]);
  const [kdWhen, setKdWhen] = useState<"upcoming" | "past">("upcoming");
  const isPast = (k: KeyDate) => !!k.start && (k.end ?? k.start) < today;
  const pastKeyDates = keyDates.filter(isPast).reverse();
  const upcomingKeyDates = keyDates.filter((k) => !isPast(k));

  // The shared draft guard: unsaved typing in any section asks before the dialog closes.
  const close = () => (hasAnyDrafts() ? setLeaving(true) : onClose());

  const toggleTemplate = (id: string) => setOpenTemplates((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const askRemove = (title: string, out: ReturnType<typeof removeGallery>, label: string) => {
    if (!out.ok) { ctx.toast(out.reason, "warning"); return; }
    setConfirm({ title, action: "Delete", body: "Can't be undone.", run: () => ctx.apply(label, out, "admin") });
  };

  return (
    <>
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open) close(); }}>
      <DialogSurface className="gp-dialog gp-dialog-wide gp-settings-dialog" aria-label="Settings">
        <div className="gp-modal-head">
          <div className="gp-modal-titles">
            <DialogTitle as="h2" className="gp-modal-title">Settings</DialogTitle>
          </div>
          <div className="gp-modal-tools">
            <Tooltip content="Close" relationship="label">
              <Button appearance="subtle" icon={<Dismiss20Regular />} aria-label="Close Settings" onClick={close} />
            </Tooltip>
          </div>
        </div>
        <div className="gp-settings-tabs">
          <div className="gp-settings-tabrow">
            <TabList className="gp-page-tabs" selectedValue={tab} aria-label="Settings sections"
              onTabSelect={(_, d) => setTab(d.value as SettingsTab)}>
              <Tab value="places">Sites &amp; galleries <span className="gp-tabcount">{data.galleries.length}</span></Tab>
              <Tab value="keydates">Key dates <span className="gp-tabcount">{upcomingKeyDates.length}</span></Tab>
              <Tab value="templates">Templates <span className="gp-tabcount">{templates.length}</span></Tab>
              <Tab value="archive">Archive <span className="gp-tabcount">{archivedProjects.length}</span></Tab>
              <Tab value="email">Email &amp; notifications</Tab>
            </TabList>
            {tab === "places" && admin && (
              <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={() => setLoc("new")}>New site</Button>
            )}
          </div>
        </div>
        <DialogBody className="gp-settings-body">
            <SaveErrorBar ctx={ctx} />

            {tab === "places" && (
              <SitesGalleriesSheet
                ctx={ctx}
                admin={admin}
                onNewSite={() => setLoc("new")}
                onEditSite={(l) => setLoc(l)}
                onDeleteSite={(l) => askRemove(`Delete ${l.name}?`, removeLocation(l, data), `Deleted ${l.name}`)}
                onDeleteGallery={(g) => askRemove(`Delete ${g.name}?`, removeGallery(g, data), `Deleted ${g.name}`)}
              />
            )}

            {tab === "keydates" && (
              <KeyDatesSheet
                ctx={ctx}
                admin={admin}
                upcoming={upcomingKeyDates}
                past={pastKeyDates}
                when={kdWhen}
                onWhen={setKdWhen}
                onRemove={(k) => askRemove(`Delete ${k.name}?`, removeKeyDate(k), `Deleted ${k.name}`)}
              />
            )}

            {tab === "templates" && (
              <section className="gp-sheet-frame" aria-label="Templates">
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
                ) : <p className="gp-empty">No templates yet.</p>}
              </section>
            )}

            {tab === "archive" && (
              <section className="gp-sheet-frame" aria-label="Archived projects">
                {archivedProjects.length ? (
                  <ul className="gp-tpl-list">
                    {archivedProjects.map((p) => {
                      const gal = data.galleries.find((g) => g.id === p.galleryId);
                      const site = data.locations.find((l) => l.id === gal?.locationId);
                      const where = [site?.name, gal?.name].filter(Boolean).join(" › ");
                      const dates = p.opening ? (p.closing ? `${fmtDay(p.opening, true)} – ${fmtDay(p.closing, true)}` : `Opens ${fmtDay(p.opening, true)}`) : undefined;
                      const meta = [where, dates].filter(Boolean).join(" · ");
                      return (
                        <li key={p.id} className="gp-tpl-item">
                          <div className="gp-tpl-row">
                            <div className="gp-tpl-toggle" style={{ cursor: "default" }}>
                              <span className="gp-tpl-name">{p.name}</span>
                              {meta && <span className="gp-tpl-desc">{meta}</span>}
                            </div>
                            {admin && (
                              <div className="gp-tpl-acts">
                                <Button size="small" appearance="subtle" onClick={() => {
                                  const out = restoreProject(p);
                                  if (out.ok && out.patches.length) ctx.apply(`Restored ${p.name}`, out, "admin");
                                }}>Restore</Button>
                                <Tooltip content={`Delete ${p.name}`} relationship="label">
                                  <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${p.name}`}
                                    onClick={() => setConfirm({
                                      title: `Delete ${p.name}?`,
                                      action: "Delete project",
                                      body: "Permanently deletes this project and all of its phases, gates, log items, and spending. Can't be undone.",
                                      run: () => {
                                        const out = removeProject(p, data, true);
                                        if (out.ok) ctx.apply(`Deleted ${p.name}`, out, "admin", { final: true });
                                      }
                                    })} />
                                </Tooltip>
                              </div>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : <p className="gp-empty">No archived projects.</p>}
              </section>
            )}

            {tab === "email" && (
              <div className="gp-config-stack">
                <section className="gp-panel gp-panel-flush" aria-label="Email and notifications">
                  <div className="gp-cfg-rows">
                    <SpendingSettings ctx={ctx} />
                    <NotificationSettings ctx={ctx} />
                  </div>
                </section>
              </div>
            )}

            {loc && <LocationForm ctx={ctx} location={loc === "new" ? undefined : loc} onCancel={() => setLoc(undefined)} />}
            {renaming && <RenameTemplateDialog ctx={ctx} template={renaming} onCancel={() => setRenaming(undefined)} />}
            {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(undefined)} onConfirm={() => { confirm.run(); setConfirm(undefined); }} />}
        </DialogBody>
      </DialogSurface>
    </Dialog>
    {leaving && <DiscardDialog onDiscard={onClose} onKeep={() => setLeaving(false)} />}
    </>
  );
}

/* ----------------------------------------------------- Sites & galleries */

function SitesGalleriesSheet({ ctx, admin, onNewSite, onEditSite, onDeleteSite, onDeleteGallery }: {
  ctx: Ctx; admin: boolean;
  onNewSite(): void;
  onEditSite(l: Location): void;
  onDeleteSite(l: Location): void;
  onDeleteGallery(g: Gallery): void;
}) {
  const { data } = ctx;
  const [edit, setEdit] = useState<{ locationId: string; gallery?: Gallery; name: string }>();
  const [err, setErr] = useState<string>();
  const [savedId, setSavedId] = useState<string>();
  useInPlaceDraft(!!edit && (edit.name.trim() !== (edit.gallery?.name ?? "")));

  const projectCounts = useMemo(() => {
    const map = new Map<string, { active: number; archived: number }>();
    for (const p of data.projects) {
      const cur = map.get(p.galleryId) ?? { active: 0, archived: 0 };
      if (isFinished(p)) cur.archived += 1; else cur.active += 1;
      map.set(p.galleryId, cur);
    }
    return map;
  }, [data.projects]);

  const totals = useMemo(() => {
    let active = 0;
    let archived = 0;
    for (const c of projectCounts.values()) { active += c.active; archived += c.archived; }
    return { active, archived };
  }, [projectCounts]);

  const commit = () => {
    if (!edit) return;
    const out = saveGallery(edit.gallery, { name: edit.name, locationId: edit.locationId }, data, tempId);
    if (!out.ok) { setErr(out.reason); return; }
    setErr(undefined);
    const label = edit.gallery ? `${edit.name.trim()} saved` : `${edit.name.trim()} added`;
    const id = edit.gallery?.id;
    ctx.apply(label, out, "admin", {
      onDone: (ok) => {
        if (ok) {
          setEdit(undefined);
          if (id) { setSavedId(id); setTimeout(() => setSavedId(undefined), 900); }
        }
      }
    });
  };

  if (!data.locations.length) {
    return (
      <section className="gp-panel gp-empty-panel">
        <p className="gp-muted">No sites yet.</p>
        {admin && <Button appearance="primary" size="small" icon={<Add20Regular />} onClick={onNewSite}>Add site</Button>}
      </section>
    );
  }

  return (
    <>
      <div className="gp-sheet-summary">
        <div className="gp-sheet-summary-metrics">
          <span><strong className="gp-sc-strong">{data.locations.length}</strong> {data.locations.length === 1 ? "site" : "sites"}</span>
          <span className="gp-muted">·</span>
          <span><strong className="gp-sc-strong">{data.galleries.length}</strong> {data.galleries.length === 1 ? "gallery" : "galleries"}</span>
          <span className="gp-muted">·</span>
          <span><strong className="gp-sc-strong">{totals.active}</strong> active</span>
          {totals.archived > 0 && (
            <>
              <span className="gp-muted">·</span>
              <span className="gp-muted">{totals.archived} archived</span>
            </>
          )}
        </div>
      </div>

      <div className="gp-sheet-frame is-dense">
        <div className="gp-sheet-scroll">
          <table className="gp-sheet-table gp-sheet-setup" aria-label="Sites and galleries">
            <thead>
              <tr>
                <th className="gp-col-setup-name">Gallery</th>
                <th className="gp-col-num gp-col-setup-num">Active</th>
                <th className="gp-col-num gp-col-setup-num">Archived</th>
                <th className="gp-col-setup-act"><span className="gp-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {data.locations.map((l) => {
                const galleries = data.galleries.filter((g) => g.locationId === l.id);
                const siteActive = galleries.reduce((s, g) => s + (projectCounts.get(g.id)?.active ?? 0), 0);
                const addingHere = edit && !edit.gallery && edit.locationId === l.id;
                return (
                  <Fragment key={l.id}>
                    <tr className="gp-sheet-grouphead">
                      <td colSpan={4}>
                        <div className="gp-setup-sitebar">
                          <span className="gp-setup-siteleft">
                            {l.color && <span className="gp-dot" style={{ background: l.color }} aria-hidden="true" />}
                            <span className="gp-sc-strong">{l.name}</span>
                            <span className="gp-muted">
                              · {galleries.length} {galleries.length === 1 ? "gallery" : "galleries"}
                              {siteActive > 0 ? ` · ${siteActive} active` : ""}
                            </span>
                          </span>
                          {admin && (
                            <span className="gp-site-acts">
                              <Button size="small" appearance="subtle" icon={<Edit16Regular />} onClick={() => onEditSite(l)}>Edit site</Button>
                              <Tooltip content={`Delete ${l.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Delete ${l.name}`} onClick={() => onDeleteSite(l)} />
                              </Tooltip>
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                    {galleries.map((g) => {
                      const c = projectCounts.get(g.id) ?? { active: 0, archived: 0 };
                      const isEditing = edit?.gallery?.id === g.id;
                      if (isEditing && edit) {
                        return (
                          <Fragment key={g.id}>
                            <tr className="gp-sheet-row is-row-editing"
                              onKeyDown={(e) => {
                                if (e.key === "Enter") { e.preventDefault(); commit(); }
                                if (e.key === "Escape") { e.preventDefault(); setEdit(undefined); setErr(undefined); }
                              }}>
                              <td className="gp-col-setup-name">
                                <Input autoFocus size="small" className="gp-sheet-cellinput" aria-label="Gallery name" placeholder="Gallery name"
                                  value={edit.name} onChange={(_, d) => { setEdit({ ...edit, name: d.value }); setErr(undefined); }} />
                              </td>
                              <td className="gp-col-num gp-muted">{c.active}</td>
                              <td className="gp-col-num gp-muted">{c.archived}</td>
                              <td className="gp-col-setup-act">
                                <span className="gp-act-inline">
                                  <button type="button" className="gp-cell-btn is-ok" aria-label="Save" onClick={commit}><Checkmark16Regular /></button>
                                  <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => { setEdit(undefined); setErr(undefined); }}><Dismiss16Regular /></button>
                                </span>
                              </td>
                            </tr>
                            {err && <tr className="gp-sheet-errrow"><td colSpan={4}>{err}</td></tr>}
                          </Fragment>
                        );
                      }
                      return (
                        <tr key={g.id} className={"gp-sheet-row" + (savedId === g.id ? " is-saved" : "")}>
                          <td className="gp-col-setup-name">
                            {admin ? (
                              <button type="button" className="gp-cell-trigger gp-cell-trigger-left"
                                onClick={() => { setEdit({ locationId: l.id, gallery: g, name: g.name }); setErr(undefined); }}>
                                <span className="gp-sc-strong">{g.name}</span>
                              </button>
                            ) : (
                              <span className="gp-sc-strong">{g.name}</span>
                            )}
                          </td>
                          <td className={"gp-col-num" + (c.active === 0 ? " gp-muted" : "")}>{c.active || "—"}</td>
                          <td className="gp-col-num gp-muted">{c.archived || "—"}</td>
                          <td className="gp-col-setup-act">
                            <span className="gp-act-inline gp-team-hoveract">
                              <Tooltip content={`Inspect ${g.name}`} relationship="label">
                                <button type="button" className="gp-icon-link" aria-label={`Inspect ${g.name}`}
                                  onClick={() => ctx.open({ type: "gallery", id: g.id })}>
                                  <PanelRight16Regular />
                                </button>
                              </Tooltip>
                              {admin && (
                                <>
                                  <button type="button" className="gp-inline-addbtn" onClick={() => ctx.newProject(g.id)}>+ Project</button>
                                  <Tooltip content={`Delete ${g.name}`} relationship="label">
                                    <button type="button" className="gp-icon-link" aria-label={`Delete ${g.name}`} onClick={() => onDeleteGallery(g)}>
                                      <Delete16Regular />
                                    </button>
                                  </Tooltip>
                                </>
                              )}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                    {!galleries.length && !addingHere && (
                      <tr className="gp-sheet-row"><td colSpan={4} className="gp-muted">No galleries yet.</td></tr>
                    )}
                    {addingHere && edit && (
                      <>
                        <tr className="gp-sheet-row is-row-editing"
                          onKeyDown={(e) => {
                            if (e.key === "Enter") { e.preventDefault(); commit(); }
                            if (e.key === "Escape") { e.preventDefault(); setEdit(undefined); setErr(undefined); }
                          }}>
                          <td className="gp-col-setup-name">
                            <Input autoFocus size="small" className="gp-sheet-cellinput" aria-label="Gallery name" placeholder="New gallery name"
                              value={edit.name} onChange={(_, d) => { setEdit({ ...edit, name: d.value }); setErr(undefined); }} />
                          </td>
                          <td className="gp-col-num gp-muted">—</td>
                          <td className="gp-col-num gp-muted">—</td>
                          <td className="gp-col-setup-act">
                            <span className="gp-act-inline">
                              <button type="button" className="gp-cell-btn is-ok" aria-label="Add gallery" onClick={commit}><Checkmark16Regular /></button>
                              <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => { setEdit(undefined); setErr(undefined); }}><Dismiss16Regular /></button>
                            </span>
                          </td>
                        </tr>
                        {err && <tr className="gp-sheet-errrow"><td colSpan={4}>{err}</td></tr>}
                      </>
                    )}
                    {admin && !addingHere && (
                      <tr className="gp-sheet-row gp-spend-addrow">
                        <td colSpan={4}>
                          <button type="button" className="gp-addrow-btn"
                            onClick={() => { setEdit({ locationId: l.id, name: "" }); setErr(undefined); }}>
                            <Add16Regular /> Add gallery
                          </button>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="gp-sheet-totals">
                <td className="gp-col-setup-name"><strong className="gp-sc-strong">Totals ({data.locations.length} sites · {data.galleries.length} galleries)</strong></td>
                <td className="gp-col-num"><strong className="gp-sc-strong">{totals.active}</strong></td>
                <td className="gp-col-num"><strong className="gp-sc-strong">{totals.archived}</strong></td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------- Key dates */

type KeyDateDraft = { item?: KeyDate; name: string; type: number; start: string; end: string };

function KeyDatesSheet({ ctx, admin, upcoming, past, when, onWhen, onRemove }: {
  ctx: Ctx; admin: boolean; upcoming: KeyDate[]; past: KeyDate[]; when: "upcoming" | "past";
  onWhen(w: "upcoming" | "past"): void; onRemove(k: KeyDate): void;
}) {
  const shown = when === "past" ? past : upcoming;
  const [edit, setEdit] = useState<KeyDateDraft>();
  const [focusCol, setFocusCol] = useState<"name" | "start" | "end">("name");
  const [err, setErr] = useState<string>();
  const [savedId, setSavedId] = useState<string>();
  useInPlaceDraft(!!edit);

  const openEdit = (k?: KeyDate, col: "name" | "start" | "end" = "name") => {
    setFocusCol(col);
    setErr(undefined);
    setEdit({
      item: k,
      name: k?.name ?? "",
      type: keyDateKind(k?.type) ?? KeyDateType.Holiday,
      start: k?.start ?? "",
      end: k?.end ?? ""
    });
  };

  const commit = () => {
    if (!edit) return;
    const out = saveKeyDate(edit.item, { name: edit.name, type: edit.type, start: edit.start, end: edit.end }, tempId);
    if (!out.ok) { setErr(out.reason); return; }
    setErr(undefined);
    const id = edit.item?.id;
    ctx.apply(edit.item ? `${edit.name.trim()} saved` : `Added ${edit.name.trim()}`, out, "admin", {
      onDone: (ok) => {
        if (ok) {
          setEdit(undefined);
          if (id) { setSavedId(id); setTimeout(() => setSavedId(undefined), 900); }
        }
      }
    });
  };

  const renderEditRow = (d: KeyDateDraft) => (
    <>
      <tr className="gp-sheet-row is-row-editing"
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); commit(); }
          if (e.key === "Escape") { e.preventDefault(); setEdit(undefined); setErr(undefined); }
        }}>
        <td className="gp-col-kd-name">
          <Input autoFocus={focusCol === "name"} size="small" className="gp-sheet-cellinput" aria-label="Name" placeholder="Key date name"
            value={d.name} onChange={(_, x) => { setEdit({ ...d, name: x.value }); setErr(undefined); }} />
        </td>
        <td className="gp-col-kd-type">
          <Dropdown size="small" className="gp-sheet-cellselect" aria-label="Type"
            value={KEY_DATE_TYPE_LABEL[d.type] ?? "Other"} selectedOptions={[String(d.type)]}
            onOptionSelect={(_, x) => x.optionValue && setEdit({ ...d, type: Number(x.optionValue) })}>
            {Object.entries(KEY_DATE_TYPE_LABEL).map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
          </Dropdown>
        </td>
        <td className="gp-col-kd-date">
          <Input autoFocus={focusCol === "start"} size="small" type="date" className="gp-sheet-cellinput" aria-label="Start date"
            value={d.start} onChange={(_, x) => { setEdit({ ...d, start: x.value }); setErr(undefined); }} />
        </td>
        <td className="gp-col-kd-date">
          <Input autoFocus={focusCol === "end"} size="small" type="date" className="gp-sheet-cellinput" aria-label="End date"
            value={d.end} min={d.start || undefined} onChange={(_, x) => { setEdit({ ...d, end: x.value }); setErr(undefined); }} />
        </td>
        <td className="gp-col-kd-act">
          <span className="gp-act-inline">
            <button type="button" className="gp-cell-btn is-ok" aria-label="Save" onClick={commit}><Checkmark16Regular /></button>
            <button type="button" className="gp-cell-btn" aria-label="Cancel" onClick={() => { setEdit(undefined); setErr(undefined); }}><Dismiss16Regular /></button>
          </span>
        </td>
      </tr>
      {err && <tr className="gp-sheet-errrow"><td colSpan={5}>{err}</td></tr>}
    </>
  );

  return (
    <>
      <div className="gp-port-toolbar">
        <div className="gp-seg" role="group" aria-label="Key dates filter">
          <button type="button" className="gp-seg-btn" aria-pressed={when === "upcoming"} onClick={() => { setEdit(undefined); onWhen("upcoming"); }}>
            Upcoming <span className="gp-count">{upcoming.length}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={when === "past"} onClick={() => { setEdit(undefined); onWhen("past"); }}>
            Past <span className="gp-count">{past.length}</span>
          </button>
        </div>
      </div>

      <div className="gp-sheet-frame is-dense">
        <div className="gp-sheet-scroll">
          <table className="gp-sheet-table gp-sheet-kd" aria-label="Key dates">
            <thead>
              <tr>
                <th className="gp-col-kd-name">Name</th>
                <th className="gp-col-kd-type">Type</th>
                <th className="gp-col-kd-date">Start</th>
                <th className="gp-col-kd-date">End</th>
                <th className="gp-col-kd-act"><span className="gp-sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.map((k) => {
                if (edit?.item?.id === k.id) return <Fragment key={k.id}>{renderEditRow(edit)}</Fragment>;
                return (
                  <tr key={k.id} className={"gp-sheet-row" + (savedId === k.id ? " is-saved" : "") + (when === "past" ? " gp-muted" : "")}>
                    <td className="gp-col-kd-name">
                      {admin ? (
                        <button type="button" className="gp-cell-trigger gp-cell-trigger-left" onClick={() => openEdit(k, "name")}>
                          <span className="gp-sc-strong">{k.name}</span>
                        </button>
                      ) : <span className="gp-sc-strong">{k.name}</span>}
                    </td>
                    <td className="gp-col-kd-type">
                      <span className={"gp-kd-chip " + keyDateClass(k.type)}>{KEY_DATE_TYPE_LABEL[keyDateKind(k.type) ?? 0] ?? "Other"}</span>
                    </td>
                    <td className="gp-col-kd-date">
                      {admin ? (
                        <button type="button" className="gp-cell-trigger gp-cell-trigger-left" onClick={() => openEdit(k, "start")}>
                          {k.start ? fmtDay(k.start, true) : <span className="gp-muted">—</span>}
                        </button>
                      ) : (k.start ? fmtDay(k.start, true) : <span className="gp-muted">—</span>)}
                    </td>
                    <td className="gp-col-kd-date">
                      {admin ? (
                        <button type="button" className="gp-cell-trigger gp-cell-trigger-left" onClick={() => openEdit(k, "end")}>
                          {k.end ? fmtDay(k.end, true) : <span className="gp-muted">—</span>}
                        </button>
                      ) : (k.end ? fmtDay(k.end, true) : <span className="gp-muted">—</span>)}
                    </td>
                    <td className="gp-col-kd-act">
                      {admin && (
                        <span className="gp-act-inline gp-team-hoveract">
                          <Tooltip content={`Delete ${k.name}`} relationship="label">
                            <button type="button" className="gp-icon-link" aria-label={`Delete ${k.name}`} onClick={() => onRemove(k)}>
                              <Delete16Regular />
                            </button>
                          </Tooltip>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!shown.length && !edit && (
                <tr className="gp-sheet-row"><td colSpan={5} className="gp-empty-cell">{when === "past" ? "No past key dates." : "Nothing coming up."}</td></tr>
              )}
              {edit && !edit.item && renderEditRow(edit)}
              {admin && !edit && (
                <tr className="gp-sheet-row gp-spend-addrow">
                  <td colSpan={5}>
                    <button type="button" className="gp-addrow-btn" onClick={() => openEdit(undefined, "name")}>
                      <Add16Regular /> Add key date
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

