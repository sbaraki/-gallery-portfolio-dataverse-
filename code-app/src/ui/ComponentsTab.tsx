/** Lean Components tab inside the Project Modal (Plan | Components | Spending | Log).
 *  - List view: scope + planning estimate + live handoff status derived from Plan checklist items.
 *  - Quick-add: requires only Name, Component Group, Target FY, with optional auto-creation of a linked
 *    DD handoff checklist item pre-populated with the 4 standard design expectations.
 *  - Gate View (Executive / Manager): lead framing note + confidence context, FY 2026-27 & FY 2027-28
 *    4-layer exposure cards, Ready for Production % bar, and exception table. */
import {
  Button, Checkbox, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, Textarea, Tooltip
} from "@fluentui/react-components";
import {
  Add16Regular, CheckmarkCircle16Filled, Delete16Regular, Edit16Regular, Folder16Regular,
  Open12Regular, Warning16Filled
} from "@fluentui/react-icons";
import { useMemo, useState } from "react";
import { tempId } from "../data/store.ts";
import { teamUsers } from "../domain/access.ts";
import {
  BUILD_ROUTE_LABEL, BUILD_ROUTE_ORDER, BuildRoute,
  CONFIDENCE_LABEL, CONFIDENCE_ORDER, Confidence
} from "../domain/choices.ts";
import {
  componentReadiness, gateViewSummary, nextComponentCode, projectComponents,
  removeComponent, saveComponent
} from "../domain/components.ts";
import { fiscalLabel, fiscalYearOf } from "../domain/dates.ts";
import { fiscalPlanOf, fiscalYearChoices } from "../domain/project.ts";
import type { Component, Project } from "../domain/types.ts";
import { money, Person } from "./bits.tsx";
import type { Ctx } from "./ctx.ts";
import { AssigneeField, Choice } from "./forms.tsx";
import { ConfirmDialog } from "./setupForms.tsx";

type ViewMode = "list" | "gate";

function safeHref(url?: string): string | undefined {
  if (!url?.trim()) return undefined;
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch { return undefined; }
}

export function ComponentsTab({ ctx, project, onJumpToPlan }: {
  ctx: Ctx;
  project: Project;
  /** Jump to the Plan tab filtered to one component. */
  onJumpToPlan(componentId: string): void;
}) {
  const { data, today } = ctx;
  const canEdit = ctx.can("admin");
  const [mode, setMode] = useState<ViewMode>("list");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Component>();
  const [removing, setRemoving] = useState<Component>();

  const components = useMemo(() => projectComponents(data, project.id), [data, project.id]);
  const projectGateIds = useMemo(
    () => new Set(data.gates.filter((g) => g.projectId === project.id).map((g) => g.id)),
    [data.gates, project.id]
  );
  const projectCriteria = useMemo(
    () => data.gateCriteria.filter((c) => projectGateIds.has(c.gateId)),
    [data.gateCriteria, projectGateIds]
  );
  const groupById = useMemo(() => new Map(data.componentGroups.map((g) => [g.id, g])), [data.componentGroups]);
  const catById = useMemo(() => new Map(data.budgetCategories.map((b) => [b.id, b])), [data.budgetCategories]);
  const projExpenses = useMemo(() => data.expenses.filter((e) => e.projectId === project.id), [data.expenses, project.id]);
  const fiscalPlan = useMemo(
    () => fiscalPlanOf(project, data.phases, data.gates, projExpenses, data.expenseLines, today),
    [project, data.phases, data.gates, projExpenses, data.expenseLines, today]
  );
  const gateView = useMemo(
    () => gateViewSummary(project, components, projectCriteria, projExpenses, data.expenseLines, fiscalPlan, today),
    [project, components, projectCriteria, projExpenses, data.expenseLines, fiscalPlan, today]
  );

  const totalEstimate = useMemo(
    () => components.reduce((s, c) => s + (c.estimate ?? 0), 0),
    [components]
  );

  return (
    <section className="gp-sb-section gp-comp-tab">
      <div className="gp-tab-head">
        <div className="gp-seg" role="group" aria-label="Components view">
          <button type="button" className="gp-seg-btn" aria-pressed={mode === "list"} onClick={() => setMode("list")}>
            List <span className="gp-count">{components.length}</span>
          </button>
          <button type="button" className="gp-seg-btn" aria-pressed={mode === "gate"} onClick={() => setMode("gate")}>
            Gate view
          </button>
        </div>
        <div className="gp-tab-head-acts">
          {canEdit && !adding && !editing && (
            <Button appearance="primary" size="small" icon={<Add16Regular />} onClick={() => setAdding(true)}>
              Add component
            </Button>
          )}
        </div>
      </div>

      {adding && (
        <ComponentQuickAddForm
          ctx={ctx}
          project={project}
          onCancel={() => setAdding(false)}
          onSaved={() => setAdding(false)}
        />
      )}

      {editing && (
        <ComponentEditForm
          ctx={ctx}
          project={project}
          component={editing}
          onCancel={() => setEditing(undefined)}
          onSaved={() => setEditing(undefined)}
        />
      )}

      {mode === "gate" ? (
        <GateViewPanel
          gateView={gateView}
          groupById={groupById}
          onJumpToPlan={onJumpToPlan}
          onEdit={canEdit ? (c) => setEditing(c) : undefined}
        />
      ) : (
        <>
          {components.length > 0 ? (
            <div className="gp-comp-table-wrap">
              <table className="gp-ledger-table gp-comp-table" aria-label="Project components">
                <thead>
                  <tr>
                    <th className="gp-col-sm">ID</th>
                    <th>Component</th>
                    <th className="gp-col-md">Group</th>
                    <th className="gp-col-md">Owner</th>
                    <th className="gp-col-sm">Route</th>
                    <th className="gp-col-sm">Target FY</th>
                    <th className="gp-col-num">Estimate</th>
                    <th className="gp-col-md">Handoff status</th>
                    {canEdit && <th className="gp-col-act" aria-label="Actions" />}
                  </tr>
                </thead>
                <tbody>
                  {components.map((c) => {
                    const group = c.groupId ? groupById.get(c.groupId) : undefined;
                    const bcat = c.budgetCategoryId ? catById.get(c.budgetCategoryId) : undefined;
                    const r = componentReadiness(c, projectCriteria);
                    const href = safeHref(c.folderUrl);
                    const confLabel = CONFIDENCE_LABEL[c.confidence ?? Confidence.Medium] ?? "Medium";
                    const routeLabel = BUILD_ROUTE_LABEL[c.buildRoute ?? BuildRoute.TBD] ?? "TBD";
                    return (
                      <tr key={c.id} className={"gp-ledger-row gp-comp-row" + (r.status === "open-risk" ? " is-risk" : "")}>
                        <td className="gp-col-sm">
                          <span className="gp-comp-pill">{c.code ?? "—"}</span>
                        </td>
                        <td className="gp-td-main">
                          <div className="gp-comp-name-row">
                            <span className="gp-sb-title">{c.name}</span>
                            {href && (
                              <Tooltip content="Open SharePoint folder" relationship="label">
                                <a className="gp-comp-folder" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open SharePoint folder for ${c.name}`}>
                                  <Folder16Regular aria-hidden="true" />
                                  <Open12Regular aria-hidden="true" />
                                </a>
                              </Tooltip>
                            )}
                          </div>
                          {bcat && <span className="gp-cell-sub">{bcat.name}</span>}
                          {c.proceedingWithOpenRisk && c.decisionNote && (
                            <span className="gp-comp-note">{c.decisionNote}</span>
                          )}
                        </td>
                        <td className="gp-col-md gp-muted">{group?.name ?? "—"}</td>
                        <td className="gp-col-md">
                          {c.owner ? <Person name={c.owner} users={ctx.users} size={16} className="gp-muted" /> : <span className="gp-muted">—</span>}
                        </td>
                        <td className="gp-col-sm">
                          <span className={"gp-route-tag" + (c.buildRoute === BuildRoute.TBD || c.buildRoute === undefined ? " is-tbd" : "")}>
                            {routeLabel}
                          </span>
                        </td>
                        <td className="gp-col-sm gp-num gp-muted">{c.targetFy ? fiscalLabel(c.targetFy, true) : "—"}</td>
                        <td className="gp-col-num gp-num">
                          <div>{c.estimate !== undefined ? money(c.estimate) : "—"}</div>
                          <span className={"gp-conf-tag is-" + confLabel.toLowerCase()}>{confLabel}</span>
                        </td>
                        <td className="gp-col-md">
                          <HandoffBadge readiness={r} onJump={() => onJumpToPlan(c.id)} />
                        </td>
                        {canEdit && (
                          <td className="gp-col-act">
                            <span className="gp-comp-row-acts">
                              <Tooltip content={`Edit ${c.code ?? c.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Edit16Regular />} aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)} />
                              </Tooltip>
                              <Tooltip content={`Remove ${c.code ?? c.name}`} relationship="label">
                                <Button size="small" appearance="subtle" icon={<Delete16Regular />} aria-label={`Remove ${c.name}`} onClick={() => setRemoving(c)} />
                              </Tooltip>
                            </span>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={6} className="gp-muted">Total planning estimates (scratchpad — not commitments)</td>
                    <td className="gp-col-num gp-num"><strong>{money(totalEstimate)}</strong></td>
                    <td colSpan={canEdit ? 2 : 1} className="gp-muted">
                      {gateView.readyCount}/{gateView.total} ready ({gateView.readyPct}%)
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          ) : (
            <p className="gp-empty">
              No components yet. Add components to track scope, working estimates by fiscal year, and Design Development handoff readiness.
            </p>
          )}
        </>
      )}

      {removing && (
        <ConfirmDialog
          title={`Remove ${removing.code ?? removing.name}?`}
          action="Remove"
          body="Unlinks any Plan checklist items, Spending requests, or Log items referencing this component. Can't be undone."
          onCancel={() => setRemoving(undefined)}
          onConfirm={() => {
            const out = removeComponent(removing, data);
            if (out.ok) ctx.apply(`Removed ${removing.code ?? removing.name}`, out, "admin");
            setRemoving(undefined);
          }}
        />
      )}
    </section>
  );
}

function HandoffBadge({ readiness, onJump }: {
  readiness: ReturnType<typeof componentReadiness>;
  onJump(): void;
}) {
  if (readiness.status === "ready") {
    return (
      <span className="gp-handoff is-ready">
        <CheckmarkCircle16Filled aria-hidden="true" />
        <span>Ready for Production</span>
      </span>
    );
  }
  if (readiness.status === "open-risk") {
    return (
      <button type="button" className="gp-handoff is-risk is-btn" onClick={onJump} title="View linked Plan checklist items">
        <Warning16Filled aria-hidden="true" />
        <span>Proceeding with Open Risk</span>
      </button>
    );
  }
  if (readiness.status === "open") {
    return (
      <button type="button" className="gp-handoff is-open is-btn" onClick={onJump} title="Jump to Plan filtered to this component">
        <span>{readiness.label}</span>
      </button>
    );
  }
  return (
    <button type="button" className="gp-handoff is-muted is-btn" onClick={onJump} title="Jump to Plan filtered to this component">
      <span>{readiness.label}</span>
    </button>
  );
}

/* ----------------------------------------------------- Gate View panel */

function GateViewPanel({ gateView, groupById, onJumpToPlan, onEdit }: {
  gateView: ReturnType<typeof gateViewSummary>;
  groupById: ReadonlyMap<string, { id: string; name: string }>;
  onJumpToPlan(componentId: string): void;
  onEdit?(c: Component): void;
}) {
  const { confidenceCounts: conf } = gateView;
  return (
    <div className="gp-gate-view">
      <div className="gp-gv-framing" role="note">
        <strong>Project Lead Framing:</strong> Component estimates are working planning figures for scope alignment—not formal EO commitments or budget overruns.
        <span className="gp-gv-conf-mix">
          Estimate confidence: <b>{conf.high} High</b> · <b>{conf.medium} Medium</b> · <b>{conf.low} Low</b>
        </span>
      </div>

      <div className="gp-gv-ready-card">
        <div className="gp-gv-ready-head">
          <span className="gp-gv-ready-title">Ready for Production</span>
          <span className="gp-gv-ready-stat">
            <strong>{gateView.readyPct}%</strong> ({gateView.readyCount} of {gateView.total} components)
            {gateView.openRiskCount > 0 && ` · ${gateView.openRiskCount} proceeding with open risk`}
          </span>
        </div>
        <div className="gp-gv-bar" role="progressbar" aria-valuenow={gateView.readyPct} aria-valuemin={0} aria-valuemax={100} aria-label="Ready for Production percentage">
          <div className="gp-gv-bar-fill" style={{ width: `${gateView.readyPct}%` }} />
        </div>
      </div>

      <div className="gp-gv-fy-grid">
        {gateView.fyCards.map((card) => (
          <div key={card.label} className="gp-gv-fy-card">
            <div className="gp-gv-fy-head">
              <h4>{card.label}</h4>
              <span className="gp-muted">{card.componentCount} {card.componentCount === 1 ? "component" : "components"}</span>
            </div>
            <dl className="gp-gv-fy-metrics">
              <div>
                <dt>Budget</dt>
                <dd>{card.budget !== undefined ? money(card.budget) : "—"}</dd>
              </div>
              <div>
                <dt>Estimate</dt>
                <dd>{money(card.estimate)}</dd>
              </div>
              <div>
                <dt>Committed</dt>
                <dd>{money(card.committed)}</dd>
              </div>
              <div>
                <dt>Spent</dt>
                <dd>{money(card.spent)}</dd>
              </div>
            </dl>
          </div>
        ))}
      </div>

      <div className="gp-gv-exceptions">
        <h4>Exceptions ({gateView.exceptions.length})</h4>
        {gateView.exceptions.length === 0 ? (
          <p className="gp-empty">All components are Ready for Production.</p>
        ) : (
          <table className="gp-ledger-table gp-comp-table" aria-label="Gate readiness exceptions">
            <thead>
              <tr>
                <th className="gp-col-sm">ID</th>
                <th>Component</th>
                <th className="gp-col-md">Group</th>
                <th className="gp-col-sm">Target FY</th>
                <th className="gp-col-num">Estimate</th>
                <th>Open Plan items / Decision note</th>
              </tr>
            </thead>
            <tbody>
              {gateView.exceptions.map(({ component: c, readiness: r }) => (
                <tr key={c.id} className={"gp-ledger-row" + (r.status === "open-risk" ? " is-risk" : "")}>
                  <td className="gp-col-sm"><span className="gp-comp-pill">{c.code ?? "—"}</span></td>
                  <td className="gp-td-main">
                    {onEdit ? (
                      <button type="button" className="gp-link-btn gp-sb-title" onClick={() => onEdit(c)}>{c.name}</button>
                    ) : (
                      <span className="gp-sb-title">{c.name}</span>
                    )}
                  </td>
                  <td className="gp-col-md gp-muted">{c.groupId ? groupById.get(c.groupId)?.name ?? "—" : "—"}</td>
                  <td className="gp-col-sm gp-num gp-muted">{c.targetFy ? fiscalLabel(c.targetFy, true) : "—"}</td>
                  <td className="gp-col-num gp-num">{c.estimate !== undefined ? money(c.estimate) : "—"}</td>
                  <td>
                    <div className="gp-gv-exc-detail">
                      <HandoffBadge readiness={r} onJump={() => onJumpToPlan(c.id)} />
                      {c.proceedingWithOpenRisk && c.decisionNote && (
                        <span className="gp-comp-note">{c.decisionNote}</span>
                      )}
                      {!c.proceedingWithOpenRisk && r.openItems.length > 0 && (
                        <ul className="gp-gv-open-list">
                          {r.openItems.map((item) => (
                            <li key={item.id}>
                              <button type="button" className="gp-link-btn" onClick={() => onJumpToPlan(c.id)}>
                                {item.name}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/* ----------------------------------------------------- Quick-add & Edit */

function ComponentQuickAddForm({ ctx, project, onCancel, onSaved }: {
  ctx: Ctx; project: Project; onCancel(): void; onSaved(): void;
}) {
  const { data, today } = ctx;
  const groups = data.componentGroups;
  const fyChoices = fiscalYearChoices(today, 2026);
  const defaultFy = fyChoices.includes(2026) ? 2026 : fiscalYearOf(today);

  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState(groups[0]?.id ?? "");
  const [targetFy, setTargetFy] = useState<number>(defaultFy);
  const [estimate, setEstimate] = useState("");
  const [buildRoute, setBuildRoute] = useState<number>(BuildRoute.TBD);
  const [confidence, setConfidence] = useState<number>(Confidence.Medium);
  const [owner, setOwner] = useState(ctx.user ?? "");
  const [folderUrl, setFolderUrl] = useState("");
  const [createDd, setCreateDd] = useState(true);
  const [tried, setTried] = useState(false);

  const projComps = useMemo(() => projectComponents(data, project.id), [data, project.id]);
  const selectedGroup = groups.find((g) => g.id === groupId);
  const suggestedCode = useMemo(() => nextComponentCode(projComps, selectedGroup), [projComps, selectedGroup]);
  const ownerOptions = useMemo(() => teamUsers(data, ctx.users, project.id), [data, ctx.users, project.id]);

  const parsedEst = estimate.trim() ? Number(estimate.replace(/[$,\s]/g, "")) : undefined;
  const out = useMemo(() => saveComponent(
    undefined,
    project.id,
    {
      name,
      groupId: groupId || undefined,
      targetFy,
      estimate: parsedEst,
      buildRoute,
      confidence,
      owner: owner || undefined,
      folderUrl: folderUrl || undefined,
      createDdChecklistItem: createDd
    },
    data,
    tempId
  ), [project.id, name, groupId, targetFy, parsedEst, buildRoute, confidence, owner, folderUrl, createDd, data]);

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    ctx.apply(`Component ${suggestedCode} added`, out, "admin");
    onSaved();
  };

  return (
    <form className="gp-comp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="gp-comp-form-head">
        <strong>Quick-add component</strong>
        <span className="gp-comp-pill">{suggestedCode}</span>
      </div>
      <div className="gp-comp-form-grid">
        <Field label="Name" required className="gp-span-2">
          <Input size="small" autoFocus placeholder="e.g. Central feature vitrines" value={name} onChange={(_, d) => setName(d.value)} />
        </Field>
        <Field label="Component group" required>
          <Dropdown
            size="small"
            value={selectedGroup?.name ?? ""}
            selectedOptions={groupId ? [groupId] : []}
            onOptionSelect={(_, d) => d.optionValue && setGroupId(d.optionValue)}
          >
            {groups.map((g) => <Option key={g.id} value={g.id} text={g.name}>{g.name}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Target fiscal year" required>
          <Dropdown
            size="small"
            value={fiscalLabel(targetFy)}
            selectedOptions={[String(targetFy)]}
            onOptionSelect={(_, d) => d.optionValue && setTargetFy(Number(d.optionValue))}
          >
            {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Estimate (optional)">
          <Input size="small" inputMode="decimal" contentBefore="$" placeholder="0" value={estimate} onChange={(_, d) => setEstimate(d.value)} />
        </Field>
        <Choice label="Confidence" value={confidence} options={CONFIDENCE_LABEL} order={CONFIDENCE_ORDER} onChange={(v) => setConfidence(v ?? Confidence.Medium)} />
        <Choice label="Build route" value={buildRoute} options={BUILD_ROUTE_LABEL} order={BUILD_ROUTE_ORDER} onChange={(v) => setBuildRoute(v ?? BuildRoute.TBD)} />
        <AssigneeField users={ownerOptions} me={ctx.user} value={owner} onChange={setOwner} label="Owner" required={false} />
        <Field label="SharePoint folder link (optional)" className="gp-span-2">
          <Input size="small" placeholder="https://…" value={folderUrl} onChange={(_, d) => setFolderUrl(d.value)} />
        </Field>
      </div>
      <Checkbox
        checked={createDd}
        onChange={(_, d) => setCreateDd(!!d.checked)}
        label="Auto-create linked Design Development checklist item with the 4 standard DD handoff criteria"
      />
      {tried && !out.ok && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      <div className="gp-comp-form-acts">
        <Button size="small" appearance="primary" type="submit">Add component</Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

function ComponentEditForm({ ctx, project, component, onCancel, onSaved }: {
  ctx: Ctx; project: Project; component: Component; onCancel(): void; onSaved(): void;
}) {
  const { data, today } = ctx;
  const groups = data.componentGroups;
  const budgetCats = data.budgetCategories;
  const fyChoices = fiscalYearChoices(today, component.targetFy ?? 2026);
  const ownerOptions = useMemo(() => teamUsers(data, ctx.users, project.id), [data, ctx.users, project.id]);

  const [code, setCode] = useState(component.code ?? "");
  const [name, setName] = useState(component.name);
  const [groupId, setGroupId] = useState(component.groupId ?? "");
  const [budgetCategoryId, setBudgetCategoryId] = useState(component.budgetCategoryId ?? "");
  const [owner, setOwner] = useState(component.owner ?? "");
  const [buildRoute, setBuildRoute] = useState<number>(component.buildRoute ?? BuildRoute.TBD);
  const [estimate, setEstimate] = useState(component.estimate !== undefined ? String(component.estimate) : "");
  const [confidence, setConfidence] = useState<number>(component.confidence ?? Confidence.Medium);
  const [targetFy, setTargetFy] = useState<number>(component.targetFy ?? 2026);
  const [folderUrl, setFolderUrl] = useState(component.folderUrl ?? "");
  const [openRisk, setOpenRisk] = useState(!!component.proceedingWithOpenRisk);
  const [decisionNote, setDecisionNote] = useState(component.decisionNote ?? "");
  const [tried, setTried] = useState(false);

  const parsedEst = estimate.trim() ? Number(estimate.replace(/[$,\s]/g, "")) : undefined;
  const out = useMemo(() => saveComponent(
    component,
    project.id,
    {
      code,
      name,
      groupId: groupId || undefined,
      budgetCategoryId: budgetCategoryId || undefined,
      owner: owner || undefined,
      buildRoute,
      estimate: parsedEst,
      confidence,
      targetFy,
      folderUrl: folderUrl || undefined,
      proceedingWithOpenRisk: openRisk,
      decisionNote: openRisk ? decisionNote : undefined
    },
    data,
    tempId
  ), [component, project.id, code, name, groupId, budgetCategoryId, owner, buildRoute, parsedEst, confidence, targetFy, folderUrl, openRisk, decisionNote, data]);

  const submit = () => {
    setTried(true);
    if (!out.ok) return;
    if (out.patches.length) ctx.apply(`Saved ${code || component.name}`, out, "admin");
    onSaved();
  };

  return (
    <form className="gp-comp-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <div className="gp-comp-form-head">
        <strong>Edit component</strong>
        <span className="gp-comp-pill">{code || component.code}</span>
      </div>
      <div className="gp-comp-form-grid">
        <Field label="Component ID">
          <Input size="small" value={code} onChange={(_, d) => setCode(d.value)} />
        </Field>
        <Field label="Name" required className="gp-span-2">
          <Input size="small" value={name} onChange={(_, d) => setName(d.value)} />
        </Field>
        <Field label="Component group" required>
          <Dropdown
            size="small"
            value={groups.find((g) => g.id === groupId)?.name ?? ""}
            selectedOptions={groupId ? [groupId] : []}
            onOptionSelect={(_, d) => d.optionValue && setGroupId(d.optionValue)}
          >
            {groups.map((g) => <Option key={g.id} value={g.id} text={g.name}>{g.name}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Budget category">
          <Dropdown
            size="small"
            placeholder="None"
            value={budgetCats.find((b) => b.id === budgetCategoryId)?.name ?? ""}
            selectedOptions={[budgetCategoryId]}
            onOptionSelect={(_, d) => setBudgetCategoryId(d.optionValue ?? "")}
          >
            <Option value="">None</Option>
            {budgetCats.map((b) => <Option key={b.id} value={b.id} text={b.name}>{b.name}</Option>)}
          </Dropdown>
        </Field>
        <AssigneeField users={ownerOptions} me={ctx.user} value={owner} onChange={setOwner} label="Owner" required={false} />
        <Choice label="Build route" value={buildRoute} options={BUILD_ROUTE_LABEL} order={BUILD_ROUTE_ORDER} onChange={(v) => setBuildRoute(v ?? BuildRoute.TBD)} />
        <Field label="Target fiscal year" required>
          <Dropdown
            size="small"
            value={fiscalLabel(targetFy)}
            selectedOptions={[String(targetFy)]}
            onOptionSelect={(_, d) => d.optionValue && setTargetFy(Number(d.optionValue))}
          >
            {fyChoices.map((y) => <Option key={y} value={String(y)} text={fiscalLabel(y)}>{fiscalLabel(y)}</Option>)}
          </Dropdown>
        </Field>
        <Field label="Estimate">
          <Input size="small" inputMode="decimal" contentBefore="$" value={estimate} onChange={(_, d) => setEstimate(d.value)} />
        </Field>
        <Choice label="Confidence" value={confidence} options={CONFIDENCE_LABEL} order={CONFIDENCE_ORDER} onChange={(v) => setConfidence(v ?? Confidence.Medium)} />
        <Field label="SharePoint folder link" className="gp-span-2">
          <Input size="small" placeholder="https://…" value={folderUrl} onChange={(_, d) => setFolderUrl(d.value)} />
        </Field>
      </div>
      <div className="gp-comp-risk-box">
        <Checkbox
          checked={openRisk}
          onChange={(_, d) => setOpenRisk(!!d.checked)}
          label="Proceeding with Open Risk (gate exception)"
        />
        {openRisk && (
          <Field label="Decision note" required>
            <Textarea size="small" rows={2} placeholder="Short note explaining the gate exception…" value={decisionNote} onChange={(_, d) => setDecisionNote(d.value)} />
          </Field>
        )}
      </div>
      {tried && !out.ok && <MessageBar intent="warning"><MessageBarBody>{out.reason}</MessageBarBody></MessageBar>}
      <div className="gp-comp-form-acts">
        <Button size="small" appearance="primary" type="submit">Save changes</Button>
        <Button size="small" appearance="subtle" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
