/* Reading an exported Outlook reply: headers, encodings, multipart nesting, the body as text with the chain. */
import test from "node:test";
import assert from "node:assert/strict";
import { bodyText, decodeWords, emlBytes, htmlToText, parseEml, RULE } from "../src/domain/eml.ts";

/** An Outlook-style reply: encoded subject, multipart/related > multipart/alternative, QP HTML, an attached logo. */
export const OUTLOOK_REPLY = [
  "From: \"Thome, Michael\" <michael.thome@gov.ab.ca>",
  "To: \"Iqbal, Sana\" <sana.iqbal@gov.ab.ca>",
  "CC: Exhibition Projects <ExhibitionProjects@gov.ab.ca>",
  "Subject: =?utf-8?B?UkU6IEZPUiBBUFBST1ZBTCAtIEhvY2tleSDigJM=?=",
  " =?utf-8?Q?_Smudging_Honorarium_[EXP-3F2A9C1B]?=",
  "Date: Thu, 16 Jul 2026 19:46:00 +0000",
  "MIME-Version: 1.0",
  "Content-Type: multipart/related; boundary=\"rel_1\"; type=\"multipart/alternative\"",
  "",
  "--rel_1",
  "Content-Type: multipart/alternative; boundary=\"alt_1\"",
  "",
  "--alt_1",
  "Content-Type: text/plain; charset=\"utf-8\"",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Approved.",
  "",
  "--alt_1",
  "Content-Type: text/html; charset=\"utf-8\"",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "<html><head><style>p{margin:0}</style></head><body><p>Approved. Please use VE27=E2=80=9103.</p><p>&nbsp;</p>=",
  "<div style=3D\"border:none;border-top:solid #E1E1E1 1.0pt;padding:3.0pt 0in 0in 0in\"><p><b>From:</b> Iqbal, Sana &lt;=",
  "sana.iqbal@gov.ab.ca&gt;<br><b>Sent:</b> Wednesday, November 18, 2026 9:02 AM<br><b>To:</b> Thome, Michael<br>=",
  "<b>Subject:</b> FOR APPROVAL - Hockey - Smudging Honorarium [EXP-3F2A9C1B]</p></div>",
  "<p>Requesting EO approval to spend up to $600 in support of Hockey.</p><p><span>TITLE:</span> Smudging Honorarium<br>",
  "<span>TOTAL COST:</span> $600</p></body></html>",
  "",
  "--alt_1--",
  "",
  "--rel_1",
  "Content-Type: image/png; name=\"logo.png\"",
  "Content-Disposition: attachment; filename=\"logo.png\"",
  "Content-Transfer-Encoding: base64",
  "",
  "iVBORw0KGgo=",
  "--rel_1--",
  ""
].join("\r\n");

test("headers: unfolded and decoded, adjacent encoded words joined", () => {
  const m = parseEml(OUTLOOK_REPLY);
  assert.equal(m.subject, "RE: FOR APPROVAL - Hockey – Smudging Honorarium [EXP-3F2A9C1B]");
  assert.equal(m.from, "\"Thome, Michael\" <michael.thome@gov.ab.ca>");
  assert.equal(m.cc, "Exhibition Projects <ExhibitionProjects@gov.ab.ca>");
  assert.equal(m.sentAt, "2026-07-16T19:46:00.000Z");
  assert.equal(decodeWords("=?iso-8859-1?Q?Caf=E9?="), "Café");
});

test("body: the HTML part wins, quoted-printable and UTF-8 decoded, attachments skipped", () => {
  const m = parseEml(new TextEncoder().encode(OUTLOOK_REPLY));
  assert.ok(m.html?.includes("VE27‑03"), "QP soft breaks and UTF-8 bytes decode");
  assert.equal(m.text?.trim(), "Approved.");
  const body = bodyText(m);
  assert.deepEqual(body.split("\n"), [
    "Approved. Please use VE27‑03.",
    RULE,
    "From: Iqbal, Sana <sana.iqbal@gov.ab.ca>",
    "Sent: Wednesday, November 18, 2026 9:02 AM",
    "To: Thome, Michael",
    "Subject: FOR APPROVAL - Hockey - Smudging Honorarium [EXP-3F2A9C1B]",
    "",
    "Requesting EO approval to spend up to $600 in support of Hockey.",
    "",
    "TITLE: Smudging Honorarium",
    "TOTAL COST: $600"
  ]);
});

test("htmlToText: entities, rules, no runs of blank lines, styles and comments gone", () => {
  assert.equal(htmlToText("<style>x{}</style><!-- c --><p>A &amp; B&#8217;s</p><p></p><p></p><hr><hr><p>C&#x2014;D</p>"), `A & B’s\n${RULE}\nC—D`);
});

test("a base64 single-part message and plain text fallback", () => {
  const raw = ["From: a@b.ca", "Subject: Hi", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", btoa("Approved\r\nThanks")].join("\r\n");
  const m = parseEml(raw);
  assert.equal(bodyText(m), "Approved\nThanks");
  assert.equal(m.sentAt, undefined, "no Date header, no moment");
});

test("emlBytes: raw text, base64, and a { $content } file object all give the message", () => {
  const raw = "From: a@b.ca\r\nSubject: Hi\r\n\r\nBody";
  const dec = (b: Uint8Array) => new TextDecoder().decode(b);
  assert.equal(dec(emlBytes(raw)), raw);
  assert.equal(dec(emlBytes(btoa(raw))), raw);
  assert.equal(dec(emlBytes({ $content: btoa(raw), "$content-type": "message/rfc822" })), raw);
  assert.throws(() => emlBytes(""), /no email/);
});
