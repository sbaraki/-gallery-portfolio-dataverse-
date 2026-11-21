/** Reading an exported Outlook message (.eml, RFC 5322 + MIME) for the approval record: the headers people see
 *  (From, Sent, To, Cc, Subject) and the body as text, quoted chain included. Pure, no DOM, so Node tests run it
 *  (tests/eml.test.ts). Only what an Outlook export holds: multipart nesting, base64 and quoted-printable,
 *  encoded-word headers, and the charsets TextDecoder knows. */

export interface ParsedEmail {
  /** Header values, decoded; keys in lower case. */
  headers: Record<string, string>;
  from: string; to: string; cc: string; subject: string;
  /** The Date header as an ISO moment, when it parses. */
  sentAt?: string;
  html?: string;
  text?: string;
}

/** Bytes as a "binary" string: one char per byte, so per-part decoding can pick the right charset later. */
const binary = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
};
const toBytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function decodeCharset(bytes: Uint8Array, charset = "utf-8"): string {
  try { return new TextDecoder(charset.toLowerCase().replace(/^(us-ascii|ascii)$/, "utf-8")).decode(bytes); }
  catch { return new TextDecoder("utf-8").decode(bytes); }
}

function fromBase64(s: string): Uint8Array {
  const clean = s.replace(/[^A-Za-z0-9+/=]/g, "");
  try { return toBytes(atob(clean)); } catch { return new Uint8Array(); }
}

function fromQuotedPrintable(s: string, header = false): Uint8Array {
  const t = header ? s.replace(/_/g, " ") : s.replace(/=\r?\n/g, "");
  return toBytes(t.replace(/=([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
}

/** "=?utf-8?B?...?=" and "=?utf-8?Q?...?=" words; adjacent encoded words join without the space between them. */
export function decodeWords(v: string): string {
  return v
    .replace(/(=\?[^?]+\?[BbQq]\?[^?]*\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, cs: string, enc: string, text: string) =>
      decodeCharset(enc.toUpperCase() === "B" ? fromBase64(text) : fromQuotedPrintable(text, true), cs));
}

function splitHead(raw: string): { head: string; body: string } {
  const m = /\r?\n\r?\n/.exec(raw);
  return m ? { head: raw.slice(0, m.index), body: raw.slice(m.index + m[0].length) } : { head: raw, body: "" };
}

function parseHeaders(head: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const k = line.slice(0, i).trim().toLowerCase();
    if (!(k in out)) out[k] = line.slice(i + 1).trim();
  }
  return out;
}

/** "text/html; charset=\"utf-8\"" -> { type: "text/html", params: { charset: "utf-8" } } */
function contentType(v = "text/plain"): { type: string; params: Record<string, string> } {
  const [type, ...rest] = v.split(";");
  const params: Record<string, string> = {};
  for (const p of rest) {
    const i = p.indexOf("=");
    if (i > 0) params[p.slice(0, i).trim().toLowerCase()] = p.slice(i + 1).trim().replace(/^"(.*)"$/, "$1");
  }
  return { type: type.trim().toLowerCase(), params };
}

function walk(raw: string, found: { html?: string; text?: string }, depth = 0) {
  if (depth > 8) return;
  const { head, body } = splitHead(raw);
  const h = parseHeaders(head);
  const ct = contentType(h["content-type"]);
  if (/attachment/i.test(h["content-disposition"] ?? "")) return;
  if (ct.type.startsWith("multipart/") && ct.params.boundary) {
    const b = "--" + ct.params.boundary;
    const parts = body.split(b).slice(1);
    for (const p of parts) {
      if (p.startsWith("--")) break;
      walk(p.replace(/^\r?\n/, ""), found, depth + 1);
    }
    return;
  }
  if (ct.type !== "text/html" && ct.type !== "text/plain") return;
  const enc = (h["content-transfer-encoding"] ?? "").toLowerCase();
  const bytes = enc === "base64" ? fromBase64(body) : enc === "quoted-printable" ? fromQuotedPrintable(body) : toBytes(body);
  const text = decodeCharset(bytes, ct.params.charset);
  if (ct.type === "text/html") found.html ??= text; else found.text ??= text;
}

export function parseEml(input: Uint8Array | string): ParsedEmail {
  const raw = typeof input === "string" ? input : binary(input);
  const headers = Object.fromEntries(Object.entries(parseHeaders(splitHead(raw).head)).map(([k, v]) => [k, decodeWords(v)]));
  const found: { html?: string; text?: string } = {};
  walk(raw, found);
  const t = Date.parse(headers.date ?? "");
  return {
    headers, from: headers.from ?? "", to: headers.to ?? "", cc: headers.cc ?? "", subject: headers.subject ?? "",
    ...(Number.isNaN(t) ? {} : { sentAt: new Date(t).toISOString() }), ...found
  };
}

/** A line that stands for a horizontal rule in htmlToText's output. */
export const RULE = "――RULE――";

const ENTITIES: Record<string, string> = {
  nbsp: " ", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", rsquo: "’", lsquo: "‘", ldquo: "“",
  rdquo: "”", ndash: "–", mdash: "—", hellip: "…", copy: "©", reg: "®", middot: "·", bull: "•"
};

/** An email body's HTML as the text a reader sees, one paragraph per line, rules kept as RULE lines. Outlook marks the
 *  start of each quoted message with a top-bordered block or an <hr>: both become rules. */
export function htmlToText(html: string): string {
  const s = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(head|style|script|title|xml)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/\s+/g, " ") // in HTML a line break in the source is just a space
    .replace(/<hr\b[^>]*>/gi, `\n${RULE}\n`)
    .replace(/<div\b[^>]*border-top:\s*solid[^>]*>/gi, `\n${RULE}\n`)
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|tr|h[1-6]|li|table|blockquote)>/gi, "\n")
    .replace(/<(p|h[1-6]|li|table|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) ? String.fromCodePoint(n) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
  const lines = s.split(/\r?\n/).map((l) => l.replace(/[ \t ]+/g, " ").trim());
  const out: string[] = [];
  // Paragraphs stay apart by one blank line; a rule needs none around it, and two rules in a row are one.
  for (const l of lines) {
    if (l === RULE) {
      while (out.length && !out[out.length - 1]) out.pop();
      if (out[out.length - 1] !== RULE) out.push(l);
      continue;
    }
    if (!l && (!out.length || !out[out.length - 1] || out[out.length - 1] === RULE)) continue;
    out.push(l);
  }
  while (out.length && (!out[out.length - 1] || out[out.length - 1] === RULE)) out.pop();
  while (out.length && out[0] === RULE) out.shift();
  return out.join("\n");
}

/** The body a person reads: the HTML part as text, else the plain-text part. */
export const bodyText = (m: ParsedEmail) => (m.html ? htmlToText(m.html) : (m.text ?? "").replace(/\r\n/g, "\n").trim());

/** What the Outlook connector's Export email returns, as the .eml bytes: raw MIME text, base64 of it, or a
 *  { $content } file object. */
export function emlBytes(result: unknown): Uint8Array {
  if (result instanceof Uint8Array) return result;
  if (result instanceof ArrayBuffer) return new Uint8Array(result);
  if (result && typeof result === "object" && "$content" in result) return emlBytes((result as { $content: unknown }).$content);
  if (typeof result !== "string" || !result) throw new Error("Outlook returned no email to save.");
  const looksRaw = /^[\w-]+:\s/m.test(result.slice(0, 2000)) && /\r?\n/.test(result);
  if (looksRaw) return new TextEncoder().encode(result);
  const bytes = fromBase64(result);
  if (!bytes.length) throw new Error("Outlook returned an email this app can't read.");
  return bytes;
}
