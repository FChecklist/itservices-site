// IT_SERVICES · v0.3.4 · WO-04 + WO-04b (D-06 answer A) · 2026-12-23 · Run: bun test test/refund-page.test.js
// Owner answer D-06 A (23 Dec 2026): one refund sentence everywhere. IT Services sells software services, not games, so the
// owner's sentence is used with "with the game" replaced by "with your account" (owner answer for products that are not games).
// These checks read the built refund page: the exact sentence is on it, the words "no refund" are not, the games wording
// is not, and the Devanagari mark is still the first thing in the body (the full mark check stays in site-rules.test.js).
import { expect, test, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

setDefaultTimeout(120000);
const root = join(import.meta.dir, "..");
const built = spawnSync(process.platform === "win32" ? "python" : "python3", ["-X", "utf8", "build.py"], { cwd: root });
const page = () => readFileSync(join(root, "dist/refund/index.html"), "utf8");
// plain page text: tags removed and spaces folded, so a sentence split by markup or a line break is still found
const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

// The one cancelled-payment sentence (owner, 31 Dec 2026: the same sentence on every site; "game" reads "order" here).
const SENTENCE = "If a paid order is cancelled before its start, the payment comes back as Moneypenny Credits in the same currency, valid for at least 365 days from the day of cancellation; a wrong or double charge is refunded in full.";

test("the build works", () => { expect(built.status).toBe(0); });

test("the refund page carries the owner's sentence word for word: in the opening lines, the at-a-glance table and section 2.3", () => {
  const html = page();
  expect(html.split(SENTENCE).length - 1).toBe(3);
  expect(html).toContain(`<p class="intro">This is a software business.`);
  expect(html.match(/<p class="intro">[^]*?<\/p>/)[0]).toContain(SENTENCE);
  expect(html).toContain(`<td>One order</td><td>${SENTENCE}</td>`);
  expect(html).toContain(`<h3>2.3 After payment</h3><p>${SENTENCE}</p>`);
});

test('the refund page never says "no refund" (any case), nor "no refund is given"', () => {
  const t = textOf(page());
  expect(t.toLowerCase()).not.toContain("no refund");
  expect(t).not.toContain("no refund is given");
});

test('the games wording "with the game" is not on the IT Services refund page (it sells software services, not games)', () => {
  expect(textOf(page())).not.toContain("with the game");
});

// The mark is built from its code points so this file does not hold it (site-rules.test.js allows it only in the files that draw it).
const MARK = String.fromCharCode(0x0967, 0x0969, 0x096f);
test("the refund page still starts its body with the Devanagari mark", () => {
  const body = page().split(/<body[^>]*>/)[1] ?? "";
  expect(body.startsWith(`<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true"><span>${MARK}</span></div>`)).toBe(true);
});

// 23 Dec 2026, v0.3.4, WO-04b (owner answer A): the Terms page section 5 carries the same one refund sentence as the
// refund page, and the words "no refund after payment" are on no built page at all. The refund page version line is 3.1.
const terms = () => readFileSync(join(root, "dist/terms/index.html"), "utf8");
// every built HTML page under dist/, so a new page cannot bring the old wording back unnoticed
const allPages = (dir = join(root, "dist")) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? allPages(p) : n.endsWith(".html") ? [p] : [];
});

test("the Terms page section 5 carries the owner's sentence word for word", () => {
  const sec5 = terms().match(/<h2>5\. Cancelling, rescheduling and refunds<\/h2><p>[^]*?<\/p>/);
  expect(sec5).not.toBeNull();
  expect(sec5[0]).toContain(SENTENCE);
  expect(terms().split(SENTENCE).length - 1).toBe(1);
});

test('"no refund after payment" appears on no built page (any case)', () => {
  const pages = allPages();
  expect(pages.length).toBeGreaterThan(5);
  for (const p of pages) expect([p, textOf(readFileSync(p, "utf8")).toLowerCase().includes("no refund after payment")]).toEqual([p, false]);
});

test("the refund page and the Terms page carry the same refund sentence, and Terms has no games wording", () => {
  expect(page()).toContain(SENTENCE);
  expect(terms()).toContain(SENTENCE);
  expect(textOf(terms())).not.toContain("with the game");
});

test("the refund page version line reads Version 3.2, and the Shipping page keeps its own Version 3.0 line", () => {
  expect(page()).toContain(`<p class="ver">Version 3.2 · Effective 31 December 2026 · `);
  expect(terms()).toContain(`<p class="ver">Version 1.2 · Effective 31 December 2026`);
  expect(readFileSync(join(root, "dist/shipping/index.html"), "utf8")).toContain(`<p class="ver">Version 3.0 · Effective 29 October 2026 · `);
});

test("the Terms page still starts its body with the Devanagari mark", () => {
  const body = terms().split(/<body[^>]*>/)[1] ?? "";
  expect(body.startsWith(`<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true"><span>${MARK}</span></div>`)).toBe(true);
});
