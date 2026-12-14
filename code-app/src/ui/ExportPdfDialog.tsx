/** Export the current Roadmap view as a 11x17 Tabloid Landscape vector PDF snapshot. */
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle,
  Field, Input, Radio, RadioGroup, Spinner, Switch
} from "@fluentui/react-components";
import { DocumentPdf16Regular } from "@fluentui/react-icons";
import { useMemo, useState, type FormEvent } from "react";
import type { Me } from "../domain/access.ts";
import { isISODay } from "../domain/dates.ts";
import type { RoadmapFilter, SortOrder } from "../domain/roadmap.ts";
import {
  pdfRangePreset, planRoadmapPdf, renderRoadmapPdf, roadmapPdfFileName,
  type PdfDetail
} from "../domain/roadmapPdf.ts";
import type { ISODay, Portfolio } from "../domain/types.ts";
import { useReturnFocus } from "./bits.tsx";
import { downloadBytes } from "./files.ts";

export function ExportPdfDialog({
  data, today, filter, sort, sortLabel, collapsed, expanded, me, defaultShowKeyDates, canExpand = true, onClose, onExported, onError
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
  canExpand?: boolean;
  onClose(): void;
  onExported(fileName: string, pages: number): void;
  onError(message: string): void;
}) {
  useReturnFocus();
  const [detail, setDetail] = useState<PdfDetail>(() => (canExpand ? "current" : "summary"));
  const effectiveDetail: PdfDetail = canExpand ? detail : "summary";
  const [rangeMode, setRangeMode] = useState<"full" | "18m" | "24m" | "custom">("full");
  const [showKeyDates, setShowKeyDates] = useState(defaultShowKeyDates);
  const [busy, setBusy] = useState(false);

  // Baseline auto-fitted plan (used to seed custom start/end dates when the user switches to Custom).
  const autoPlan = useMemo(() => planRoadmapPdf(
    data,
    { today, filter, sort, collapsed, expanded, me },
    { detail: effectiveDetail, showKeyDates, sortLabel }
  ), [data, today, filter, sort, collapsed, expanded, me, effectiveDetail, showKeyDates, sortLabel]);

  const [customStart, setCustomStart] = useState<string>(() => autoPlan.scale.start);
  const [customEnd, setCustomEnd] = useState<string>(() => autoPlan.scale.end);

  const datesValid = isISODay(customStart) && isISODay(customEnd);
  const rangeValid = rangeMode !== "custom" || (datesValid && customEnd > customStart);
  const rangeError = rangeMode !== "custom" ? undefined
    : !datesValid ? "Enter valid start and end dates (1900\u20132100)."
    : customEnd <= customStart ? "End date must be after start date."
    : undefined;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!rangeValid || busy) return;
    setBusy(true);
    try {
      const plan = rangeMode === "full" ? autoPlan
        : (rangeMode === "18m" || rangeMode === "24m") ? (() => {
          const { start, end } = pdfRangePreset(today, rangeMode);
          return planRoadmapPdf(
            data,
            { today, filter, sort, collapsed, expanded, me },
            { detail: effectiveDetail, start, end, showKeyDates, sortLabel }
          );
        })()
        : planRoadmapPdf(
          data,
          { today, filter, sort, collapsed, expanded, me },
          { detail: effectiveDetail, start: customStart, end: customEnd, showKeyDates, sortLabel }
        );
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

  return (
    <Dialog open modalType="modal" onOpenChange={(_, d) => { if (!d.open && !busy) onClose(); }}>
      <DialogSurface className="gp-dialog gp-pdf-dialog">
        <form onSubmit={handleSubmit}>
          <DialogBody>
            <DialogTitle>Export roadmap PDF</DialogTitle>
            <DialogContent className="gp-form">
              {canExpand && (
                <Field label="Detail">
                  <RadioGroup value={detail} onChange={(_, d) => setDetail(d.value as PdfDetail)}>
                    <Radio value="current" label="Match current view" />
                    <Radio value="summary" label="Collapsed" />
                    <Radio value="expanded" label="Expanded" />
                  </RadioGroup>
                </Field>
              )}

              <Field label="Date range" validationMessage={rangeError}>
                <RadioGroup value={rangeMode} onChange={(_, d) => {
                  const next = d.value as "full" | "18m" | "24m" | "custom";
                  if (next === "custom" && (!isISODay(customStart) || !isISODay(customEnd))) {
                    setCustomStart(autoPlan.scale.start);
                    setCustomEnd(autoPlan.scale.end);
                  }
                  setRangeMode(next);
                }}>
                  <Radio value="full" label="Fit full range" />
                  <Radio value="18m" label="Next 18 months" />
                  <Radio value="24m" label="Next 2 years" />
                  <Radio value="custom" label="Custom range" />
                </RadioGroup>
                {rangeMode === "custom" && (
                  <div className="gp-pdf-dates">
                    <Field label="From" size="small">
                      <Input type="date" size="small" min="1900-01-01" max="2100-12-31" value={customStart} onChange={(_, d) => setCustomStart(d.value)} />
                    </Field>
                    <Field label="To" size="small">
                      <Input type="date" size="small" min="1900-01-01" max="2100-12-31" value={customEnd} onChange={(_, d) => setCustomEnd(d.value)} />
                    </Field>
                  </div>
                )}
              </Field>

              <div className="gp-pdf-switches">
                <label className="gp-viewpop-row">
                  <span>Include key dates</span>
                  <Switch checked={showKeyDates} onChange={(_, d) => setShowKeyDates(d.checked)} aria-label="Include key dates" />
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
