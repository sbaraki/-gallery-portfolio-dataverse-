/**
 * Pure Markdown-lite rich text parser and editor helpers for Notes / formal briefs.
 * Zero dependencies, unit-tested (tests/richText.test.ts).
 *
 * Stored as plain/Markdown text in Dataverse memo columns (2,000-char limit),
 * keeping backwards compatibility with existing plain-text notes and legacy
 * `- [ ]` checklist lines while enabling structured headings, lists, emphasis,
 * blockquotes, and links.
 */

export type RichInline =
  | { type: "text"; text: string }
  | { type: "bold"; children: RichInline[] }
  | { type: "italic"; children: RichInline[] }
  | { type: "code"; text: string }
  | { type: "link"; label: string; href: string };

export type RichListItem = {
  inlines: RichInline[];
  checked?: boolean;
};

export type RichBlock =
  | { type: "heading"; level: 1 | 2 | 3; inlines: RichInline[] }
  | { type: "paragraph"; lines: RichInline[][] }
  | { type: "ul"; items: RichListItem[] }
  | { type: "ol"; items: RichListItem[] }
  | { type: "quote"; lines: RichInline[][] }
  | { type: "hr" };

export type RichFormat = "heading" | "bold" | "italic" | "ul" | "ol" | "quote" | "link";

export interface TextEdit {
  value: string;
  selectionStart: number;
  selectionEnd: number;
}

export const NOTES_MAX_LENGTH = 2000;

export const BRIEF_TEMPLATE = [
  "## Objective",
  "",
  "## Scope & Deliverables",
  "- ",
  "",
  "## Constraints & Dependencies",
  "- "
].join("\n");

const SAFE_HREF_RE = /^(https?:\/\/|mailto:)/i;

/** Only allow safe http(s) and mailto URLs in rendered links. */
export function safeRichHref(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return undefined;
  return SAFE_HREF_RE.test(trimmed) ? trimmed : undefined;
}

function pushText(out: RichInline[], text: string) {
  if (!text) return;
  const prev = out[out.length - 1];
  if (prev?.type === "text") {
    prev.text += text;
  } else {
    out.push({ type: "text", text });
  }
}

/** Parse inline Markdown spans: `code`, [label](url), bare https:// URLs, **bold**, *italic*, _italic_. */
export function parseInlines(input: string, depth = 0): RichInline[] {
  const out: RichInline[] = [];
  let i = 0;

  while (i < input.length) {
    // 1. Inline code: `...`
    if (input[i] === "`") {
      const end = input.indexOf("`", i + 1);
      if (end > i + 1) {
        out.push({ type: "code", text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // 2. Markdown link: [label](url)
    if (input[i] === "[") {
      const closeBracket = input.indexOf("]", i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket);
          const href = safeRichHref(input.slice(closeBracket + 2, closeParen));
          if (href) {
            out.push({ type: "link", label, href });
            i = closeParen + 1;
            continue;
          }
        }
      }
    }

    // 3. Bare URL: https://... or http://...
    if (
      (input.startsWith("https://", i) || input.startsWith("http://", i)) &&
      (i === 0 || /[\s(]/.test(input[i - 1]))
    ) {
      let end = i;
      while (end < input.length && !/[\s<>]/.test(input[end])) end++;
      let rawUrl = input.slice(i, end);
      while (/[.,;:!?)]$/.test(rawUrl)) {
        rawUrl = rawUrl.slice(0, -1);
        end--;
      }
      const href = safeRichHref(rawUrl);
      if (href && rawUrl.length > 8) {
        out.push({ type: "link", label: rawUrl, href });
        i = end;
        continue;
      }
    }

    // 4. Bold: **...** or __...__
    if (depth < 3 && (input.startsWith("**", i) || input.startsWith("__", i))) {
      const marker = input.slice(i, i + 2);
      const end = input.indexOf(marker, i + 2);
      if (end > i + 2 && !/\s/.test(input[i + 2]) && !/\s/.test(input[end - 1])) {
        out.push({ type: "bold", children: parseInlines(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // 5. Italic: *...* or _..._ (underscore only at word boundary so snake_case stays intact)
    if (depth < 3 && (input[i] === "*" || input[i] === "_")) {
      const marker = input[i];
      const prevChar = i > 0 ? input[i - 1] : " ";
      const validStart = marker === "*" || /[\s([{"']/.test(prevChar);
      if (validStart && input[i + 1] !== marker) {
        let end = input.indexOf(marker, i + 1);
        while (end !== -1 && marker === "_" && end + 1 < input.length && /\w/.test(input[end + 1])) {
          end = input.indexOf(marker, end + 1);
        }
        if (end > i + 1 && !/\s/.test(input[i + 1]) && !/\s/.test(input[end - 1])) {
          out.push({ type: "italic", children: parseInlines(input.slice(i + 1, end), depth + 1) });
          i = end + 1;
          continue;
        }
      }
    }

    pushText(out, input[i]);
    i++;
  }

  return out;
}

const HEADING_RE = /^(#{1,3})\s+(.+)$/;
const HR_RE = /^(?:-{3,}|\*{3,})\s*$/;
const UL_RE = /^[-*]\s+(?:\[([ xX])\]\s+)?(.*)$/;
const OL_RE = /^\d+\.\s+(.*)$/;
const QUOTE_RE = /^>\s?(.*)$/;

/** Parse Markdown-lite text into structured blocks. */
export function parseRichText(raw: string): RichBlock[] {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  if (!text) return [];

  const lines = text.split("\n");
  const blocks: RichBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    if (HR_RE.test(line.trim())) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    const heading = HEADING_RE.exec(line.trim());
    if (heading) {
      const level = heading[1].length as 1 | 2 | 3;
      blocks.push({ type: "heading", level, inlines: parseInlines(heading[2].trim()) });
      i++;
      continue;
    }

    if (QUOTE_RE.test(line)) {
      const quoteLines: RichInline[][] = [];
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        const m = QUOTE_RE.exec(lines[i])!;
        quoteLines.push(parseInlines(m[1]));
        i++;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    if (UL_RE.test(line)) {
      const items: RichListItem[] = [];
      while (i < lines.length && UL_RE.test(lines[i])) {
        const m = UL_RE.exec(lines[i])!;
        const checked = m[1] !== undefined ? m[1].toLowerCase() === "x" : undefined;
        items.push({ inlines: parseInlines(m[2]), checked });
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (OL_RE.test(line)) {
      const items: RichListItem[] = [];
      while (i < lines.length && OL_RE.test(lines[i])) {
        const m = OL_RE.exec(lines[i])!;
        items.push({ inlines: parseInlines(m[1]) });
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    const paraLines: RichInline[][] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !HR_RE.test(lines[i].trim()) &&
      !HEADING_RE.test(lines[i].trim()) &&
      !QUOTE_RE.test(lines[i]) &&
      !UL_RE.test(lines[i]) &&
      !OL_RE.test(lines[i])
    ) {
      paraLines.push(parseInlines(lines[i]));
      i++;
    }
    if (paraLines.length) {
      blocks.push({ type: "paragraph", lines: paraLines });
    }
  }

  return blocks;
}

/* --------------------------------------------------------- editor helpers */

function wrapSelection(
  value: string,
  selStart: number,
  selEnd: number,
  prefix: string,
  suffix: string,
  placeholder: string
): TextEdit {
  const start = Math.min(selStart, selEnd);
  const end = Math.max(selStart, selEnd);
  const selected = value.slice(start, end);

  // Toggle off if already wrapped immediately outside or inside selection
  if (
    start >= prefix.length &&
    value.slice(start - prefix.length, start) === prefix &&
    value.slice(end, end + suffix.length) === suffix
  ) {
    const next = value.slice(0, start - prefix.length) + selected + value.slice(end + suffix.length);
    return {
      value: next,
      selectionStart: start - prefix.length,
      selectionEnd: end - prefix.length
    };
  }
  if (selected.startsWith(prefix) && selected.endsWith(suffix) && selected.length >= prefix.length + suffix.length) {
    const inner = selected.slice(prefix.length, selected.length - suffix.length);
    const next = value.slice(0, start) + inner + value.slice(end);
    return {
      value: next,
      selectionStart: start,
      selectionEnd: start + inner.length
    };
  }

  const content = selected || placeholder;
  const next = value.slice(0, start) + prefix + content + suffix + value.slice(end);
  return {
    value: next,
    selectionStart: start + prefix.length,
    selectionEnd: start + prefix.length + content.length
  };
}

function toggleLinePrefix(
  value: string,
  selStart: number,
  selEnd: number,
  mode: "heading" | "ul" | "ol" | "quote"
): TextEdit {
  const start = Math.min(selStart, selEnd);
  const end = Math.max(selStart, selEnd);
  const blockStart = value.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const nextNl = value.indexOf("\n", end);
  const blockEnd = nextNl === -1 ? value.length : nextNl;

  const lines = value.slice(blockStart, blockEnd).split("\n");

  const stripPrefix = (line: string) => {
    if (mode === "heading") return line.replace(/^#{1,3}\s+/, "");
    if (mode === "ul") return line.replace(/^[-*]\s+/, "");
    if (mode === "ol") return line.replace(/^\d+\.\s+/, "");
    return line.replace(/^>\s?/, "");
  };

  const hasPrefix = (line: string) => {
    if (mode === "heading") return /^#{1,3}\s+/.test(line);
    if (mode === "ul") return /^[-*]\s+/.test(line);
    if (mode === "ol") return /^\d+\.\s+/.test(line);
    return /^>\s?/.test(line);
  };

  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  const allHave = nonEmpty.length > 0 ? nonEmpty.every(hasPrefix) : lines.every(hasPrefix);

  const transformed = lines.map((line, idx) => {
    if (allHave) return stripPrefix(line);
    const clean = stripPrefix(line);
    if (mode === "heading") return `## ${clean}`;
    if (mode === "ul") return `- ${clean}`;
    if (mode === "ol") return `${idx + 1}. ${clean}`;
    return `> ${clean}`;
  });

  const replacement = transformed.join("\n");
  const next = value.slice(0, blockStart) + replacement + value.slice(blockEnd);
  const cursorPos = blockStart + replacement.length;
  return {
    value: next,
    selectionStart: lines.length === 1 ? cursorPos : blockStart,
    selectionEnd: cursorPos
  };
}

/** Apply a formatting action to the current editor value and selection. */
export function applyRichFormat(
  value: string,
  selStart: number,
  selEnd: number,
  format: RichFormat
): TextEdit {
  switch (format) {
    case "bold":
      return wrapSelection(value, selStart, selEnd, "**", "**", "bold text");
    case "italic":
      return wrapSelection(value, selStart, selEnd, "*", "*", "italic text");
    case "heading":
    case "ul":
    case "ol":
    case "quote":
      return toggleLinePrefix(value, selStart, selEnd, format);
    case "link": {
      const start = Math.min(selStart, selEnd);
      const end = Math.max(selStart, selEnd);
      const selected = value.slice(start, end).trim();
      if (selected && safeRichHref(selected)) {
        const label = "link text";
        const inserted = `[${label}](${selected})`;
        return {
          value: value.slice(0, start) + inserted + value.slice(end),
          selectionStart: start + 1,
          selectionEnd: start + 1 + label.length
        };
      }
      const label = selected || "link text";
      const url = "https://";
      const inserted = `[${label}](${url})`;
      return {
        value: value.slice(0, start) + inserted + value.slice(end),
        selectionStart: start + label.length + 3,
        selectionEnd: start + label.length + 3 + url.length
      };
    }
  }
}

/** Continue or exit a Markdown list when Enter is pressed on a list line. */
export function continueRichList(value: string, selStart: number, selEnd: number): TextEdit | undefined {
  if (selStart !== selEnd) return undefined;
  const lineStart = value.lastIndexOf("\n", Math.max(0, selStart - 1)) + 1;
  const beforeCursor = value.slice(lineStart, selStart);

  const ulMatch = /^([-*]\s+(?:\[[ xX]\]\s+)?)(.*)$/.exec(beforeCursor);
  if (ulMatch) {
    if (!ulMatch[2].trim()) {
      // Empty list item -> exit list
      const next = value.slice(0, lineStart) + value.slice(selStart);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const prefix = ulMatch[1].replace(/\[[xX]\]/, "[ ]");
    const next = value.slice(0, selStart) + "\n" + prefix + value.slice(selStart);
    const pos = selStart + 1 + prefix.length;
    return { value: next, selectionStart: pos, selectionEnd: pos };
  }

  const olMatch = /^(\d+)\.\s+(.*)$/.exec(beforeCursor);
  if (olMatch) {
    if (!olMatch[2].trim()) {
      const next = value.slice(0, lineStart) + value.slice(selStart);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    const nextNum = Number(olMatch[1]) + 1;
    const prefix = `${nextNum}. `;
    const next = value.slice(0, selStart) + "\n" + prefix + value.slice(selStart);
    const pos = selStart + 1 + prefix.length;
    return { value: next, selectionStart: pos, selectionEnd: pos };
  }

  return undefined;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlinesToHtml(nodes: readonly RichInline[]): string {
  return nodes.map((n) => {
    switch (n.type) {
      case "text": return escapeHtml(n.text);
      case "bold": return `<strong>${inlinesToHtml(n.children)}</strong>`;
      case "italic": return `<em>${inlinesToHtml(n.children)}</em>`;
      case "code": return `<code>${escapeHtml(n.text)}</code>`;
      case "link": return `<a href="${escapeHtml(n.href)}" target="_blank" rel="noopener noreferrer">${escapeHtml(n.label)}</a>`;
    }
  }).join("");
}

/** Convert Markdown-lite text into sanitized HTML for WYSIWYG editing. */
export function richTextToHtml(raw: string): string {
  if (!raw.trim()) return "";
  return parseRichText(raw).map((block) => {
    switch (block.type) {
      case "heading": {
        const tag = block.level === 3 ? "h5" : "h4";
        return `<${tag}>${inlinesToHtml(block.inlines)}</${tag}>`;
      }
      case "paragraph":
        return `<p>${block.lines.map(inlinesToHtml).join("<br>")}</p>`;
      case "ul":
        return `<ul>${block.items.map((it) => `<li>${it.checked !== undefined ? `${it.checked ? "✓ " : "○ "}` : ""}${inlinesToHtml(it.inlines)}</li>`).join("")}</ul>`;
      case "ol":
        return `<ol>${block.items.map((it) => `<li>${inlinesToHtml(it.inlines)}</li>`).join("")}</ol>`;
      case "quote":
        return `<blockquote>${block.lines.map(inlinesToHtml).join("<br>")}</blockquote>`;
      case "hr":
        return "<hr>";
    }
  }).join("");
}

/** Collapse Markdown-lite formatting into clean single-line plain text for table row previews. */
export function plainRichPreview(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^\s{0,3}(#{1,3}\s+|>\s?|[-*]\s+(?:\[[ xX]\]\s+)?|\d+\.\s+|---+)/gm, "")
    .replace(/(\*\*|\*|`|__|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
