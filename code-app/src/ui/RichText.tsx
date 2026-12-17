/**
 * Rich text (Markdown-lite) viewer and toolbar-assisted editor for Notes / formal briefs.
 */
import { Button, Textarea, Tooltip } from "@fluentui/react-components";
import {
  Edit16Regular,
  Eye16Regular,
  Link16Regular,
  TextBold16Regular,
  TextBulletList16Regular,
  TextItalic16Regular,
  TextNumberListLtr16Regular,
  TextQuote16Regular
} from "@fluentui/react-icons";
import { Fragment, useRef, useState, type ReactNode } from "react";
import {
  applyRichFormat,
  BRIEF_TEMPLATE,
  continueRichList,
  NOTES_MAX_LENGTH,
  parseRichText,
  type RichBlock,
  type RichFormat,
  type RichInline,
  type TextEdit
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
export function RichTextView({ text, className }: { text: string; className?: string }) {
  const blocks = parseRichText(text);
  if (!blocks.length) return null;
  return (
    <div className={className ? `gp-rich ${className}` : "gp-rich"}>
      {blocks.map(renderBlock)}
    </div>
  );
}

/** Toolbar-assisted rich text area storing compact Markdown-lite text. */
export function RichTextEditor({
  value,
  onChange,
  placeholder,
  ariaLabel,
  minRows = 6,
  maxLength = NOTES_MAX_LENGTH,
  autoFocus,
  showTemplateButton = false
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
  const [preview, setPreview] = useState(false);
  const taRef = useRef<HTMLTextAreaElement>(null);

  const commitEdit = (edit: TextEdit) => {
    onChange(edit.value);
    requestAnimationFrame(() => {
      const ta = taRef.current;
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(edit.selectionStart, edit.selectionEnd);
    });
  };

  const format = (kind: RichFormat) => {
    const ta = taRef.current;
    const start = ta?.selectionStart ?? value.length;
    const end = ta?.selectionEnd ?? value.length;
    if (preview) setPreview(false);
    commitEdit(applyRichFormat(value, start, end, kind));
  };

  const insertBriefTemplate = () => {
    setPreview(false);
    const cursor = BRIEF_TEMPLATE.indexOf("\n") + 1;
    commitEdit({ value: BRIEF_TEMPLATE, selectionStart: cursor, selectionEnd: cursor });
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
              appearance="subtle"
              type="button"
              className="gp-rte-btn gp-rte-hbtn"
              disabled={preview}
              aria-label="Heading"
              onClick={() => format("heading")}
            >
              H
            </Button>
          </Tooltip>
          <Tooltip content="Bold (Ctrl+B)" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<TextBold16Regular />}
              aria-label="Bold"
              onClick={() => format("bold")}
            />
          </Tooltip>
          <Tooltip content="Italic (Ctrl+I)" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<TextItalic16Regular />}
              aria-label="Italic"
              onClick={() => format("italic")}
            />
          </Tooltip>
          <span className="gp-rte-sep" aria-hidden="true" />
          <Tooltip content="Bulleted list" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<TextBulletList16Regular />}
              aria-label="Bulleted list"
              onClick={() => format("ul")}
            />
          </Tooltip>
          <Tooltip content="Numbered list" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<TextNumberListLtr16Regular />}
              aria-label="Numbered list"
              onClick={() => format("ol")}
            />
          </Tooltip>
          <Tooltip content="Callout / quote" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<TextQuote16Regular />}
              aria-label="Quote"
              onClick={() => format("quote")}
            />
          </Tooltip>
          <Tooltip content="Insert link (Ctrl+K)" relationship="label">
            <Button
              size="small"
              appearance="subtle"
              type="button"
              className="gp-rte-btn"
              disabled={preview}
              icon={<Link16Regular />}
              aria-label="Insert link"
              onClick={() => format("link")}
            />
          </Tooltip>
          {showTemplateButton && !value.trim() && (
            <>
              <span className="gp-rte-sep" aria-hidden="true" />
              <Button
                size="small"
                appearance="subtle"
                type="button"
                className="gp-rte-tpl"
                onClick={insertBriefTemplate}
              >
                Brief outline
              </Button>
            </>
          )}
        </div>
        <Button
          size="small"
          appearance="subtle"
          type="button"
          className="gp-rte-mode"
          icon={preview ? <Edit16Regular /> : <Eye16Regular />}
          onClick={() => setPreview((p) => !p)}
        >
          {preview ? "Write" : "Preview"}
        </Button>
      </div>

      {preview ? (
        <div className="gp-rte-preview" style={{ minHeight: `${minRows * 22 + 16}px` }}>
          {value.trim() ? (
            <RichTextView text={value} />
          ) : (
            <p className="gp-muted gp-small" style={{ margin: 0 }}>Nothing to preview yet.</p>
          )}
        </div>
      ) : (
        <Textarea
          ref={taRef}
          className="gp-rte-input"
          value={value}
          onChange={(_, d) => onChange(d.value)}
          rows={minRows}
          resize="vertical"
          placeholder={placeholder}
          aria-label={ariaLabel}
          autoFocus={autoFocus}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
              const k = e.key.toLowerCase();
              if (k === "b") { e.preventDefault(); format("bold"); return; }
              if (k === "i") { e.preventDefault(); format("italic"); return; }
              if (k === "k") { e.preventDefault(); format("link"); return; }
            }
            if (e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
              const ta = taRef.current;
              if (!ta) return;
              const next = continueRichList(value, ta.selectionStart, ta.selectionEnd);
              if (next) {
                e.preventDefault();
                commitEdit(next);
              }
            }
          }}
        />
      )}

      <div className="gp-rte-foot">
        <span className="gp-rte-hint">Headings, lists, bold, links · Ctrl+B / I / K</span>
        <span className={"gp-rte-count" + (overLimit ? " is-over" : nearLimit ? " is-near" : "")}>
          {len.toLocaleString()} / {maxLength.toLocaleString()}
        </span>
      </div>
    </div>
  );
}
