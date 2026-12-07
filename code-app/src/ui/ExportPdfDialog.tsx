/** Export the current Roadmap view as a 11x17 Tabloid Landscape vector PDF snapshot. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Radio, RadioGroup, Spinner, Switch
} from "@fluentui/react-components";
import { DocumentPdf16Regular } from "@fluentui/react-icons";
import { useMemo, useState, type FormEvent } from "react";
import type { Me } from "../domain/access.ts";
import { fmtDay, isISODay } from "../domain/dates.ts";
import type { RoadmapFilter, SortOrder } from "../domain/roadmap.ts";
import {
  planRoadmapPdf, renderRoadmapPdf, roadmapPdfFileName,
  type PdfDetail
} from "../domain/roadmapPdf.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { useReturnFocus } from "./bits.tsx";
import { downloadBytes } from "./files.ts";

export function ExportPdfDialog({
  data, today, filter, sort, sortLabel, collapsed, expanded, me, defaultShowKeyDates, onClose, onExported, onError
}: {
  data: Portfolio;
  today: ISODay;
  filter: RoadmapFilter;
  sort: SortOrder;
  sortLabel: string;
  collapsed: Set<string>;
  expanded: Set<string>;
  me: Me;
  defaultShowKeyDates: boolean;
  onClose(): void;
  onExported(fileName: string, pages: number): void;
  onError(message: string): void;
}) {
  useReturnFocus();
  const [detail, setDetail] = useState<PdfDetail>("current");
  const [rangeMode, setRangeMode] = useState<"full" | "custom">("full");
  const [showKeyDates, setShowKeyDates] = useState(defaultShowKeyDates);
  const [showLegend, setShowLegend] = useState(true);
  const [busy, setBusy] = useState(false);

  // Baseline auto-fitted plan (used to seed custom start/end dates when the user switches to Custom).
  const autoPlan = useMemo(() => planRoadmapPdf(
    data,
    { today, filter, sort, collapsed, expanded, me },
    { detail, showKeyDates, showLegend, sortLabel }
  ), [data, today, filter, sort, collapsed, expanded, me, detail, showKeyDates, showLegend, sortLabel]);

  const [customStart, setCustomStart] = useState<string>(() => autoPlan.scale.start);
  const [customEnd, setCustomEnd] = useState<string>(() => autoPlan.scale.end);

  const rangeValid = rangeMode === "full" || (isISODay(customStart) && isISODay(customEnd) && customEnd > customStart);

  const plan = useMemo(() => {
    if (rangeMode === "full" || !rangeValid) return autoPlan;
    return planRoadmapPdf(
      data,
      { today, filter, sort, collapsed, expanded, me },
      { detail, start: customStart, end: customEnd, showKeyDates, showLegend, sortLabel }
    );
  }, [autoPlan, rangeMode, rangeValid, data, today, filter, sort, collapsed, expanded, me, detail, customStart, customEnd, showKeyDates, showLegend, sortLabel]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rangeValid || busy) return;
    setBusy(true);
    try {
      const bytes = await renderRoadmapPdf(plan);
      const fileName = roadmapPdfFileName(data, filter, today);
      downloadBytes(bytes, fileName, "application/pdf");
      onExported(fileName, plan.pages.length);
      onClose();
    } catch (err) {
      onError(`Could not generate PDF: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  };

  const pageWord = plan.pages.length === 1 ? "page" : "pages";
  const projWord = plan.projectCount === 1 ? "project" : "projects";

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface className="gp-dialog gp-pdf-dialog">
        <form onSubmit={handleSubmit}>
          <DialogBody>
            <DialogTitle>Export roadmap PDF</DialogTitle>
            <DialogContent className="gp-form">
              <div className="gp-pdf-summary" role="status" aria-live="polite">
                <div className="gp-pdf-summary-main">
                  <span>{plan.projectCount} {projWord}</span>
                  <span aria-hidden="true">·</span>
                  <span>{fmtDay(plan.scale.start, true)} – {fmtDay(plan.scale.end, true)}</span>
                  <span aria-hidden="true">·</span>
                  <strong>{plan.pages.length} {pageWord}</strong>
                </div>
                <div className="gp-pdf-summary-sub">
                  11×17 Tabloid Landscape{plan.filterSummary ? ` · ${plan.filterSummary}` : ""}
                </div>
              </div>

              <Field label="Detail">
                <RadioGroup value={detail} onChange={(_, d) => setDetail(d.value as PdfDetail)}>
                  <Radio value="current" label="Match current view" />
                  <Radio value="summary" label="Summary only (10,000 ft overview)" />
                  <Radio value="expanded" label="All phases expanded" />
                </RadioGroup>
              </Field>

              <Field label="Date range" validationMessage={!rangeValid ? "End date must be after start date." : undefined}>
                <RadioGroup value={rangeMode} onChange={(_, d) => {
                  const next = d.value as "full" | "custom";
                  if (next === "custom" && (!isISODay(customStart) || !isISODay(customEnd))) {
                    setCustomStart(autoPlan.scale.start);
                    setCustomEnd(autoPlan.scale.end);
                  }
                  setRangeMode(next);
                }}>
                  <Radio value="full" label="Fit full range" />
                  <Radio value="custom" label="Custom range" />
                </RadioGroup>
                {rangeMode === "custom" && (
                  <div className="gp-pdf-dates">
                    <Field label="From" size="small">
                      <Input type="date" size="small" value={customStart} onChange={(_, d) => setCustomStart(d.value)} />
                    </Field>
                    <Field label="To" size="small">
                      <Input type="date" size="small" value={customEnd} onChange={(_, d) => setCustomEnd(d.value)} />
                    </Field>
                  </div>
                )}
              </Field>

              <div className="gp-pdf-switches">
                <label className="gp-viewpop-row">
                  <span>Include key dates</span>
                  <Switch checked={showKeyDates} onChange={(_, d) => setShowKeyDates(d.checked)} aria-label="Include key dates" />
                </label>
                <label className="gp-viewpop-row">
                  <span>Include legend</span>
                  <Switch checked={showLegend} onChange={(_, d) => setShowLegend(d.checked)} aria-label="Include legend" />
                </label>
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
              <Button
                type="submit"
                appearance="primary"
                icon={busy ? <Spinner size="tiny" /> : <DocumentPdf16Regular />}
                disabled={busy || !rangeValid}
              >
                {busy ? "Generating\u2026" : "Export PDF"}
              </Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}
