/** The approval record as a PDF, drawn in the browser from domain/approvalRecord.ts (the same content as the email).
 *  Loaded only when someone downloads a record, so pdf-lib stays out of the main bundle. */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { recordMoment, type ApprovalRecord } from "../domain/approvalRecord.ts";
import { chainLines, type ChainRecord } from "../domain/emailApproval.ts";
import { storedFileName } from "../dataverse.js";

const PAGE = { w: 612, h: 792, margin: 56 }; // US Letter, 0.78" margins
const RED = rgb(0.75, 0.1, 0.1);
const INK = rgb(0.12, 0.12, 0.12);
const MUTED = rgb(0.4, 0.4, 0.4);
const RULE = rgb(0.8, 0.8, 0.8);

/** The standard PDF fonts only carry Windows-1252: swap the few characters people type that it lacks. */
const winAnsi = (s: string) => s
  .replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[‐-‒―]/g, "-")
  .replace(/[^\x20-\x7E -ÿ–—…€\n]/g, "?");

class Writer {
  page: PDFPage;
  y: number;
  private doc: PDFDocument;
  private font: PDFFont;
  private bold: PDFFont;
  constructor(doc: PDFDocument, font: PDFFont, bold: PDFFont) {
    this.doc = doc; this.font = font; this.bold = bold;
    this.page = doc.addPage([PAGE.w, PAGE.h]);
    this.y = PAGE.h - PAGE.margin;
  }
  private room(h: number) {
    if (this.y - h < PAGE.margin + 24) { this.page = this.doc.addPage([PAGE.w, PAGE.h]); this.y = PAGE.h - PAGE.margin; }
  }
  /** Words wrapped to the width left after `indent`. */
  private wrap(text: string, f: PDFFont, size: number, width: number): string[] {
    const out: string[] = [];
    for (const para of winAnsi(text).split("\n")) {
      let line = "";
      for (const word of para.split(/\s+/)) {
        const next = line ? line + " " + word : word;
        if (f.widthOfTextAtSize(next, size) <= width || !line) line = next;
        else { out.push(line); line = word; }
      }
      out.push(line);
    }
    return out;
  }
  text(text: string, { size = 11, bold = false, color = INK, indent = 0, gap = 4 } = {}) {
    const f = bold ? this.bold : this.font;
    for (const line of this.wrap(text, f, size, PAGE.w - PAGE.margin * 2 - indent)) {
      this.room(size + gap);
      this.y -= size;
      this.page.drawText(line, { x: PAGE.margin + indent, y: this.y, size, font: f, color });
      this.y -= gap;
    }
  }
  /** "LABEL: value", the label in the template's red capitals. */
  field(label: string, value: string) {
    const size = 11, lw = this.bold.widthOfTextAtSize(label + ":", size) + 4;
    const lines = this.wrap(value, this.font, size, PAGE.w - PAGE.margin * 2 - lw);
    lines.forEach((line, i) => {
      this.room(size + 5);
      this.y -= size;
      if (i === 0) this.page.drawText(label + ":", { x: PAGE.margin, y: this.y, size, font: this.bold, color: RED });
      this.page.drawText(line, { x: PAGE.margin + lw, y: this.y, size, font: this.font, color: INK });
      this.y -= 5;
    });
  }
  /** Outlook's header rows: a bold label in a fixed column, the value wrapped beside it. */
  pair(label: string, value: string, { size = 10.5, width = 64 } = {}) {
    const lines = this.wrap(value, this.font, size, PAGE.w - PAGE.margin * 2 - width);
    lines.forEach((line, i) => {
      this.room(size + 4);
      this.y -= size;
      if (i === 0) this.page.drawText(winAnsi(label + ":"), { x: PAGE.margin, y: this.y, size, font: this.bold, color: INK });
      this.page.drawText(line, { x: PAGE.margin + width, y: this.y, size, font: this.font, color: INK });
      this.y -= 4;
    });
  }
  /** A label run in with its text ("From: Iqbal, Sana"), as quoted headers read inside a message. */
  runIn(label: string, value: string, size = 10.5) {
    const lw = this.bold.widthOfTextAtSize(winAnsi(label + ":") + " ", size);
    const lines = this.wrap(value, this.font, size, PAGE.w - PAGE.margin * 2 - lw);
    lines.forEach((line, i) => {
      this.room(size + 4);
      this.y -= size;
      if (i === 0) this.page.drawText(winAnsi(label + ":"), { x: PAGE.margin, y: this.y, size, font: this.bold, color: INK });
      this.page.drawText(line, { x: PAGE.margin + lw, y: this.y, size, font: this.font, color: INK });
      this.y -= 4;
    });
  }
  heavyRule() {
    this.room(14);
    this.y -= 6;
    this.page.drawLine({ start: { x: PAGE.margin, y: this.y }, end: { x: PAGE.w - PAGE.margin, y: this.y }, thickness: 2, color: INK });
    this.y -= 12;
  }
  space(h = 10) { this.y -= h; }
  rule() {
    this.room(16);
    this.y -= 8;
    this.page.drawLine({ start: { x: PAGE.margin, y: this.y }, end: { x: PAGE.w - PAGE.margin, y: this.y }, thickness: 0.75, color: RULE });
    this.y -= 12;
  }
  /** Classification and provenance on every page. */
  footer(lines: string[]) {
    const pages = this.doc.getPages();
    pages.forEach((p, i) => {
      const parts = [...lines, `Page ${i + 1} of ${pages.length}`];
      parts.forEach((t, j) => p.drawText(winAnsi(t), { x: PAGE.margin, y: PAGE.margin - 10 - j * 11, size: 8, font: j === 0 ? this.bold : this.font, color: MUTED }));
    });
  }
}

/** Render the record. `generatedAt` is an ISO moment (now, when downloading). */
export async function approvalPdf(r: ApprovalRecord, generatedAt: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(r.subject));
  doc.setSubject(`Approval record ${r.recordId}`);
  doc.setProducer("Exhibitions Roadmap");
  doc.setCreator("Exhibitions Roadmap");
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  const a = r.approval;

  w.text(r.subject, { size: 14, bold: true, gap: 10 });
  w.text("Approved.", { size: 12, bold: true, gap: 6 });
  w.text(`${a.by}${a.title ? `, ${a.title}` : ""}`);
  w.text(a.when, { color: MUTED });
  if (a.budgetReference) { w.space(4); w.field("BUDGET REFERENCE", a.budgetReference); }
  if (a.note) { w.space(4); w.text(a.note); }
  if (a.cc.length) { w.space(4); w.text(`CC: ${a.cc.join("; ")}`, { color: MUTED, size: 10 }); }

  w.rule();
  w.text(r.request.intro, { gap: 10 });
  for (const l of r.request.lines) w.field(l.label, l.value);
  if (r.request.submitted) { w.space(6); w.text(r.request.submitted, { color: MUTED, size: 10 }); }

  w.footer([`Classification: ${r.classification}`, `Record ${r.recordId} · Generated by Exhibitions Roadmap on ${recordMoment(generatedAt)}`]);
  return doc.save();
}

/** The record of an emailed approval: the EO's reply as Outlook prints it — the mailbox owner's name, a heavy rule,
 *  From / Sent / To / Cc / Subject, then the message as written, the quoted chain included. */
export async function chainPdf(r: ChainRecord, generatedAt: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(winAnsi(r.subject));
  doc.setSubject(`Approval record ${r.ref}`);
  doc.setProducer("Exhibitions Roadmap");
  doc.setCreator("Exhibitions Roadmap");
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));

  w.text(r.mailbox, { size: 13, bold: true, gap: 2 });
  w.heavyRule();
  for (const h of r.headers) w.pair(h.label, h.value);
  w.space(12);
  for (const l of chainLines(r.body)) {
    if (l.kind === "rule") w.rule();
    else if (l.kind === "field") w.runIn(l.label, l.value);
    else if (!l.text) w.space(6);
    else w.text(l.text, { size: 10.5, gap: 3 });
  }
  if (r.appended) {
    w.rule();
    w.text(r.appended.heading, { bold: true, gap: 8 });
    w.text(r.appended.block.intro, { gap: 8 });
    for (const f of r.appended.block.lines) w.field(f.label, f.value);
    if (r.appended.block.submitted) { w.space(6); w.text(r.appended.block.submitted, { color: MUTED, size: 10 }); }
  }

  w.footer([`Classification: ${r.classification}`, `Request ${r.ref} · Saved from Outlook by Exhibitions Roadmap on ${recordMoment(generatedAt)}`]);
  return doc.save();
}

/** Show a PDF in a browser tab opened beforehand (`win`, opened during the click so it isn't blocked as a pop-up).
 *  Opening it in the browser avoids Windows' "could harm your computer" preview block on downloaded files; when no
 *  tab could be opened it falls back to a download. */
export function showPdf(win: Window | null, bytes: Uint8Array, fileName: string): void {
  if (!win || win.closed) return downloadPdf(bytes, fileName);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  win.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 120_000);
}

/** Hand a PDF to the browser as a download. */
export function downloadPdf(bytes: Uint8Array, fileName: string, type = "application/pdf"): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = storedFileName(fileName); // Chromium drops a download name with "–" or "·" in it
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
