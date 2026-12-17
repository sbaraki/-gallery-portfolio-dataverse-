import assert from "node:assert/strict";
import test from "node:test";
import {
  applyRichFormat,
  BRIEF_TEMPLATE,
  continueRichList,
  parseInlines,
  parseRichText,
  richTextToHtml,
  safeRichHref
} from "../src/domain/richText.ts";

test("parseRichText parses headings, lists, quotes, rules, and paragraphs", () => {
  const md = [
    "## Objective",
    "Deliver the **final** brief for *gallery* review.",
    "",
    "### Scope",
    "- Vitrine fabrication",
    "- [x] Lighting spec",
    "",
    "1. First milestone",
    "2. Second milestone",
    "",
    "> Confirm with conservation before ordering.",
    "---",
    "See `muse_notes` at https://example.com/brief."
  ].join("\n");

  const blocks = parseRichText(md);
  assert.equal(blocks.length, 8);
  assert.equal(blocks[0].type, "heading");
  if (blocks[0].type === "heading") assert.equal(blocks[0].level, 2);

  assert.equal(blocks[1].type, "paragraph");
  assert.equal(blocks[2].type, "heading");
  assert.equal(blocks[3].type, "ul");
  if (blocks[3].type === "ul") {
    assert.equal(blocks[3].items.length, 2);
    assert.equal(blocks[3].items[0].checked, undefined);
    assert.equal(blocks[3].items[1].checked, true);
  }

  assert.equal(blocks[4].type, "ol");
  if (blocks[4].type === "ol") assert.equal(blocks[4].items.length, 2);

  assert.equal(blocks[5].type, "quote");
  assert.equal(blocks[6].type, "hr");
  assert.equal(blocks[7].type, "paragraph");
});

test("parseInlines preserves snake_case and rejects unsafe link schemes", () => {
  const snake = parseInlines("Field muse_notes_v2 stays literal.");
  assert.deepEqual(snake, [{ type: "text", text: "Field muse_notes_v2 stays literal." }]);

  const unsafe = parseInlines("[click](javascript:alert(1))");
  assert.equal(unsafe.some((n) => n.type === "link"), false);
  assert.equal(safeRichHref("javascript:alert(1)"), undefined);
  assert.equal(safeRichHref("https://contoso.sharepoint.com/brief"), "https://contoso.sharepoint.com/brief");

  const linked = parseInlines("Read [the brief](https://example.com/a) and https://example.com/b.");
  const links = linked.filter((n) => n.type === "link");
  assert.equal(links.length, 2);
  if (links[0].type === "link" && links[1].type === "link") {
    assert.equal(links[0].label, "the brief");
    assert.equal(links[1].href, "https://example.com/b");
  }
});

test("applyRichFormat wraps/unwraps bold, italic, toggles line prefixes, and inserts links", () => {
  const b1 = applyRichFormat("Hello world", 6, 11, "bold");
  assert.equal(b1.value, "Hello **world**");
  assert.equal(b1.selectionStart, 8);
  assert.equal(b1.selectionEnd, 13);

  const b2 = applyRichFormat(b1.value, b1.selectionStart, b1.selectionEnd, "bold");
  assert.equal(b2.value, "Hello world");

  const h = applyRichFormat("Objective", 0, 9, "heading");
  assert.equal(h.value, "## Objective");
  const hOff = applyRichFormat(h.value, 3, 12, "heading");
  assert.equal(hOff.value, "Objective");

  const ul = applyRichFormat("One\nTwo", 0, 7, "ul");
  assert.equal(ul.value, "- One\n- Two");

  const ol = applyRichFormat("One\nTwo", 0, 7, "ol");
  assert.equal(ol.value, "1. One\n2. Two");

  const lk = applyRichFormat("Check spec", 6, 10, "link");
  assert.equal(lk.value, "Check [spec](https://)");
  assert.equal(lk.value.slice(lk.selectionStart, lk.selectionEnd), "https://");
});

test("continueRichList continues numbered/bulleted lists and exits on empty item", () => {
  const nextBullet = continueRichList("- First item", 12, 12);
  assert.ok(nextBullet);
  assert.equal(nextBullet.value, "- First item\n- ");

  const nextNum = continueRichList("1. First item", 13, 13);
  assert.ok(nextNum);
  assert.equal(nextNum.value, "1. First item\n2. ");

  const exitBullet = continueRichList("- First item\n- ", 15, 15);
  assert.ok(exitBullet);
  assert.equal(exitBullet.value, "- First item\n");

  const plain = continueRichList("Just a line", 11, 11);
  assert.equal(plain, undefined);
});

test("BRIEF_TEMPLATE parses into structured headings and lists", () => {
  const blocks = parseRichText(BRIEF_TEMPLATE);
  assert.ok(blocks.some((b) => b.type === "heading"));
  assert.ok(blocks.some((b) => b.type === "ul"));
});

test("richTextToHtml converts Markdown-lite text into escaped HTML for WYSIWYG preview", () => {
  const html = richTextToHtml("## Scope\n- **Bold** & <script>\n- [Spec](https://example.com)");
  assert.ok(html.includes("<h4>Scope</h4>"));
  assert.ok(html.includes("<strong>Bold</strong> &amp; &lt;script&gt;"));
  assert.ok(html.includes('<a href="https://example.com" target="_blank" rel="noopener noreferrer">Spec</a>'));
  assert.equal(richTextToHtml("   "), "");
});
