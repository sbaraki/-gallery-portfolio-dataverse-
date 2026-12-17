/**
 * Rich text (Markdown-lite) viewer and WYSIWYG ("preview by default") editor for Notes and Details.
 */
import { Button, Input, Tooltip } from "@fluentui/react-components";
import {
  Link16Regular,
  TextBold16Regular,
  TextBulletList16Regular,
  TextItalic16Regular,
  TextNumberListLtr16Regular,
  TextQuote16Regular
} from "@fluentui/react-icons";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  NOTES_MAX_LENGTH,
  parseRichText,
  richTextToHtml,
  safeRichHref,
  type RichBlock,
  type RichFormat,
  type RichInline
} from "../domain/richText.ts";

function renderInlines(nodes: readonly RichInline[], keyPrefix: string): ReactNode[] {
  return nodes.map((n, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (n.type) {
      case "text":
        return <Fragment key={key}>{n.text}</Fragment>;
      case "bold":
        return <strong key={key}>{renderInlines(n.children, key)}</strong>;
      case "italic":
        return <em key={key}>{renderInlines(n.children, key)}</em>;
      case "code":
        return <code key={key}>{n.text}</code>;
      case "link":
        return (
          <a key={key} href={n.href} target="_blank" rel="noopener noreferrer">
            {n.label}
          </a>
        );
    }
  });
}

function renderLines(lines: readonly RichInline[][], keyPrefix: string): ReactNode {
  return lines.map((line, idx) => (
    <Fragment key={`${keyPrefix}-l${idx}`}>
      {idx > 0 && <br />}
      {renderInlines(line, `${keyPrefix}-l${idx}`)}
    </Fragment>
  ));
}

function renderBlock(block: RichBlock, idx: number): ReactNode {
  const key = `b${idx}`;
  switch (block.type) {
    case "heading": {
      const cls = `gp-rich-h gp-rich-h${block.level}`;
      if (block.level === 1) return <h4 key={key} className={cls}>{renderInlines(block.inlines, key)}</h4>;
      if (block.level === 2) return <h4 key={key} className={cls}>{renderInlines(block.inlines, key)}</h4>;
      return <h5 key={key} className={cls}>{renderInlines(block.inlines, key)}</h5>;
    }
    case "paragraph":
      return <p key={key}>{renderLines(block.lines, key)}</p>;
    case "ul":
      return (
        <ul key={key} className={block.items.some((it) => it.checked !== undefined) ? "gp-rich-checklist" : undefined}>
          {block.items.map((it, i) => (
            <li key={`${key}-i${i}`} className={it.checked ? "is-checked" : undefined}>
              {it.checked !== undefined && (
                <span className="gp-rich-check" aria-hidden="true">{it.checked ? "✓" : "○"}</span>
              )}
              <span>{renderInlines(it.inlines, `${key}-i${i}`)}</span>
            </li>
          ))}
        </ul>
      );
    case "ol":
      return (
        <ol key={key}>
          {block.items.map((it, i) => (
            <li key={`${key}-i${i}`}>{renderInlines(it.inlines, `${key}-i${i}`)}</li>
          ))}
        </ol>
      );
    case "quote":
      return <blockquote key={key}>{renderLines(block.lines, key)}</blockquote>;
    case "hr":
      return <hr key={key} />;
  }
}

/** Read-only formatted view of Markdown-lite Notes / brief text. */
export function RichTextView({ text, className, plain = false }: { text: string; className?: string; plain?: boolean }) {
  const blocks = parseRichText(text);
  if (!blocks.length) return null;
  const base = plain ? "gp-rich" : "gp-notes gp-rich";
  return (
    <div className={className ? `${base} ${className}` : base}>
      {blocks.map(renderBlock)}
    </div>
  );
}

const BLOCK_TAGS = new Set(["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "blockquote", "hr"]);

function wrapDelim(inner: string, delim: string): string {
  if (!inner.trim()) return inner;
  const lead = /^\s*/.exec(inner)?.[0] ?? "";
  const trail = /\s*$/.exec(inner)?.[0] ?? "";
  const core = inner.slice(lead.length, inner.length - trail.length);
  return core ? `${lead}${delim}${core}${delim}${trail}` : inner;
}

function serializeInline(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/\u00a0/g, " ").replace(/\r/g, "");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName.toLowerCase();
  if (tag === "br") return "\n";
  if (BLOCK_TAGS.has(tag)) {
    const inner = serializeBlocks(el);
    return inner ? `\n${inner}\n` : "\n";
  }
  const inner = Array.from(el.childNodes).map(serializeInline).join("");
  const fw = el.style?.fontWeight;
  const isBoldSpan = tag === "span" && (fw === "bold" || fw === "bolder" || (Number(fw) >= 600));
  const isItalicSpan = tag === "span" && el.style?.fontStyle === "italic";
  if (tag === "strong" || tag === "b" || isBoldSpan) return wrapDelim(inner, "**");
  if (tag === "em" || tag === "i" || isItalicSpan) return wrapDelim(inner, "*");
  if (tag === "code") return inner.trim() ? `\`${inner}\`` : inner;
  if (tag === "a") {
    const href = safeRichHref(el.getAttribute("href") ?? "");
    const label = inner.trim() || href || "";
    return href ? `[${label}](${href})` : inner;
  }
  return inner;
}

function serializeBlocks(root: HTMLElement): string {
  const blocks: string[] = [];
  let inlineBuf = "";

  const flushInline = () => {
    const trimmed = inlineBuf.replace(/^\n+|\n+$/g, "");
    if (trimmed.trim()) blocks.push(trimmed);
    inlineBuf = "";
  };

  for (const child of Array.from(root.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      inlineBuf += (child.textContent ?? "").replace(/\u00a0/g, " ").replace(/\r/g, "");
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
      flushInline();
      const txt = serializeInline(el).replace(/\s+/g, " ").trim();
      if (txt) blocks.push(`## ${txt}`);
    } else if (tag === "h5" || tag === "h6") {
      flushInline();
      const txt = serializeInline(el).replace(/\s+/g, " ").trim();
      if (txt) blocks.push(`### ${txt}`);
    } else if (tag === "ul") {
      flushInline();
      const items = Array.from(el.querySelectorAll(":scope > li"))
        .map((li) => `- ${Array.from(li.childNodes).map(serializeInline).join("").trim()}`)
        .filter((line) => line.length > 2);
      if (items.length) blocks.push(items.join("\n"));
    } else if (tag === "ol") {
      flushInline();
      const items = Array.from(el.querySelectorAll(":scope > li"))
        .map((li, i) => `${i + 1}. ${Array.from(li.childNodes).map(serializeInline).join("").trim()}`)
        .filter((line) => !/^\d+\.\s*$/.test(line));
      if (items.length) blocks.push(items.join("\n"));
    } else if (tag === "blockquote") {
      flushInline();
      const txt = Array.from(el.childNodes).map(serializeInline).join("").trim();
      if (txt) {
        blocks.push(txt.split("\n").map((l) => `> ${l}`).join("\n"));
      }
    } else if (tag === "hr") {
      flushInline();
      blocks.push("---");
    } else if (tag === "p" || tag === "div") {
      flushInline();
      const hasNestedBlock = Array.from(el.children).some((c) => BLOCK_TAGS.has(c.tagName.toLowerCase()));
      const txt = hasNestedBlock
        ? serializeBlocks(el)
        : Array.from(el.childNodes).map(serializeInline).join("").replace(/^\n+|\n+$/g, "");
      if (txt.trim()) blocks.push(txt);
    } else {
      inlineBuf += serializeInline(el);
    }
  }
  flushInline();
  return blocks.join("\n\n").trim();
}

/** Simple WYSIWYG ("preview by default") rich text box storing compact Markdown-lite text. */
export function RichTextEditor({
  value,
  onChange,
  placeholder,
  ariaLabel,
  minRows = 6,
  maxLength = NOTES_MAX_LENGTH,
  autoFocus
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  minRows?: number;
  maxLength?: number;
  autoFocus?: boolean;
  showTemplateButton?: boolean;
}) {
  const editorRef = useRef<HTMLDivElement>(null);
  const lastEmittedRef = useRef<string | undefined>(undefined);
  const savedRangeRef = useRef<Range | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [activeFormats, setActiveFormats] = useState({ bold: false, italic: false, heading: false, ul: false, ol: false, quote: false });

  const refreshActiveFormats = () => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (!el || !sel || !sel.anchorNode || !el.contains(sel.anchorNode)) return;
    const block = (document.queryCommandValue("formatBlock") || "").toLowerCase();
    setActiveFormats({
      bold: document.queryCommandState("bold"),
      italic: document.queryCommandState("italic"),
      ul: document.queryCommandState("insertUnorderedList"),
      ol: document.queryCommandState("insertOrderedList"),
      heading: block === "h4" || block === "h3" || block === "h2" || block === "h1",
      quote: block === "blockquote"
    });
  };

  useEffect(() => {
    try { document.execCommand("styleWithCSS", false, "false"); } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (lastEmittedRef.current === value) return;
    el.innerHTML = richTextToHtml(value);
    lastEmittedRef.current = value;
  }, [value]);

  useEffect(() => {
    if (autoFocus) {
      editorRef.current?.focus();
    }
  }, [autoFocus]);

  const syncFromDom = () => {
    const el = editorRef.current;
    if (!el) return;
    const next = serializeBlocks(el);
    lastEmittedRef.current = next;
    onChange(next);
  };

  const applyCmd = (kind: RichFormat) => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement !== el) el.focus();
    if (kind === "link") {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
        savedRangeRef.current = sel.getRangeAt(0).cloneRange();
      } else {
        savedRangeRef.current = null;
      }
      setLinkUrl("");
      setLinkOpen(true);
      return;
    }
    try { document.execCommand("styleWithCSS", false, "false"); } catch { /* ignore */ }
    switch (kind) {
      case "bold":
        document.execCommand("bold");
        break;
      case "italic":
        document.execCommand("italic");
        break;
      case "ul":
        document.execCommand("insertUnorderedList");
        break;
      case "ol":
        document.execCommand("insertOrderedList");
        break;
      case "heading": {
        const cur = (document.queryCommandValue("formatBlock") || "").toLowerCase();
        document.execCommand("formatBlock", false, cur === "h4" ? "p" : "h4");
        break;
      }
      case "quote": {
        const cur = (document.queryCommandValue("formatBlock") || "").toLowerCase();
        document.execCommand("formatBlock", false, cur === "blockquote" ? "p" : "blockquote");
        break;
      }
    }
    syncFromDom();
    refreshActiveFormats();
  };

  const applyLink = () => {
    const el = editorRef.current;
    const href = safeRichHref(linkUrl);
    setLinkOpen(false);
    if (!el || !href) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && savedRangeRef.current) {
      sel.removeAllRanges();
      sel.addRange(savedRangeRef.current);
    }
    if (sel && !sel.isCollapsed) {
      document.execCommand("createLink", false, href);
    } else {
      const a = document.createElement("a");
      a.href = href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.textContent = href;
      if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        r.insertNode(a);
        r.setStartAfter(a);
        r.collapse(true);
      } else {
        el.appendChild(a);
      }
    }
    savedRangeRef.current = null;
    syncFromDom();
  };

  const len = value.length;
  const nearLimit = len > maxLength * 0.85;
  const overLimit = len > maxLength;

  return (
    <div className={"gp-rte" + (overLimit ? " is-over" : "")}>
      <div className="gp-rte-bar" role="toolbar" aria-label="Formatting">
        <div className="gp-rte-tools">
          <Tooltip content="Section heading" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.heading ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn gp-rte-hbtn"
              aria-label="Heading"
              aria-pressed={activeFormats.heading}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("heading")}
            >
              H
            </Button>
          </Tooltip>
          <Tooltip content="Bold (Ctrl+B)" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.bold ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn"
              icon={<TextBold16Regular />}
              aria-label="Bold"
              aria-pressed={activeFormats.bold}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("bold")}
            />
          </Tooltip>
          <Tooltip content="Italic (Ctrl+I)" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.italic ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn"
              icon={<TextItalic16Regular />}
              aria-label="Italic"
              aria-pressed={activeFormats.italic}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("italic")}
            />
          </Tooltip>
          <span className="gp-rte-sep" aria-hidden="true" />
          <Tooltip content="Bulleted list" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.ul ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn"
              icon={<TextBulletList16Regular />}
              aria-label="Bulleted list"
              aria-pressed={activeFormats.ul}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("ul")}
            />
          </Tooltip>
          <Tooltip content="Numbered list" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.ol ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn"
              icon={<TextNumberListLtr16Regular />}
              aria-label="Numbered list"
              aria-pressed={activeFormats.ol}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("ol")}
            />
          </Tooltip>
          <Tooltip content="Callout / quote" relationship="label">
            <Button
              size="small"
              appearance={activeFormats.quote ? "secondary" : "subtle"}
              type="button"
              className="gp-rte-btn"
              icon={<TextQuote16Regular />}
              aria-label="Quote"
              aria-pressed={activeFormats.quote}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("quote")}
            />
          </Tooltip>
          <Tooltip content="Insert link (Ctrl+K)" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              icon={<Link16Regular />}
              aria-label="Insert link"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => applyCmd("link")}
            />
          </Tooltip>
        </div>
      </div>

      {linkOpen && (
        <div className="gp-rte-linkbar">
          <Input
            size="small"
            value={linkUrl}
            onChange={(_, d) => setLinkUrl(d.value)}
            placeholder="https://…"
            aria-label="Link URL"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") { e.preventDefault(); applyLink(); }
              if (e.key === "Escape") { e.preventDefault(); setLinkOpen(false); editorRef.current?.focus(); }
            }}
          />
          <Button size="small" appearance="primary" type="button" disabled={!safeRichHref(linkUrl)} onClick={applyLink}>Apply</Button>
          <Button size="small" appearance="subtle" type="button" onClick={() => { setLinkOpen(false); editorRef.current?.focus(); }}>Cancel</Button>
        </div>
      )}

      <div
        ref={editorRef}
        className="gp-rte-editable gp-rich"
        contentEditable
        role="textbox"
        aria-multiline="true"
        aria-label={ariaLabel}
        data-placeholder={placeholder}
        style={{ minHeight: `${minRows * 22 + 16}px` }}
        onInput={() => { syncFromDom(); refreshActiveFormats(); }}
        onKeyUp={refreshActiveFormats}
        onMouseUp={refreshActiveFormats}
        onPaste={(e) => {
          const text = e.clipboardData?.getData("text/plain");
          if (text !== undefined) {
            e.preventDefault();
            document.execCommand("insertText", false, text);
            syncFromDom();
          }
        }}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
            const k = e.key.toLowerCase();
            if (k === "b") { e.preventDefault(); applyCmd("bold"); }
            else if (k === "i") { e.preventDefault(); applyCmd("italic"); }
            else if (k === "k") { e.preventDefault(); applyCmd("link"); }
          }
        }}
      />

      <div className="gp-rte-foot">
        <span className="gp-rte-hint">Headings, lists, bold, links · Ctrl+B / I / K</span>
        <span className={"gp-rte-count" + (overLimit ? " is-over" : nearLimit ? " is-near" : "")}>
          {len.toLocaleString()} / {maxLength.toLocaleString()}
        </span>
      </div>
    </div>
  );
}

/** Shared "Notes" section with quick inline Edit / Add notes and WYSIWYG rich text across Scope, Budget, and Log. */
export function NotesSection({
  value,
  canEdit,
  recordKey,
  itemName,
  placeholder = "Notes, context, or constraints…",
  onSave
}: {
  value?: string;
  canEdit: boolean;
  recordKey: string;
  itemName: string;
  placeholder?: string;
  onSave: (next: string, done: (ok: boolean) => void) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? "");

  useEffect(() => {
    setEditing(false);
    setDraft(value ?? "");
  }, [recordKey]);

  const hasText = !!value?.trim();

  return (
    <section className="gp-sec">
      <div className="gp-sc-head">
        <h3>Notes</h3>
        {canEdit && !editing && (
          <Button
            size="small"
            appearance="subtle"
            onClick={() => { setDraft(value ?? ""); setEditing(true); }}
          >
            {hasText ? "Edit" : "Add notes"}
          </Button>
        )}
      </div>
      {editing ? (
        <form
          className="gp-notes-edit"
          onSubmit={(e) => {
            e.preventDefault();
            onSave(draft, (ok) => { if (ok) setEditing(false); });
          }}
        >
          <RichTextEditor
            value={draft}
            onChange={setDraft}
            minRows={6}
            placeholder={placeholder}
            ariaLabel={`Notes for ${itemName}`}
            autoFocus
          />
          <div className="gp-subtask-form-acts">
            <Button size="small" appearance="primary" type="submit">Save</Button>
            <Button size="small" appearance="subtle" type="button" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      ) : hasText ? (
        <RichTextView text={value!} />
      ) : (
        <p className="gp-muted gp-small">No notes yet.</p>
      )}
    </section>
  );
}
