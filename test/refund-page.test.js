// IT_SERVICES · v0.3.3 · WO-04 (D-06 answer A) · 2026-12-23 · Run: bun test test/refund-page.test.js
// Owner answer D-06 A (23 Dec 2026): one refund sentence everywhere. IT Services sells software services, not games, so the
// owner's sentence is used with "with the game" replaced by "with your account" (owner answer for products that are not games).
// These checks read the built refund page: the exact sentence is on it, the words "no refund" are not, the games wording
// is not, and the Devanagari mark is still the first thing in the body (the full mark check stays in site-rules.test.js).
import { expect, test, setDefaultTimeout } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";

setDefaultTimeout(120000);
const root = join(import.meta.dir, "..");
const built = spawnSync(process.platform === "win32" ? "python" : "python3", ["-X", "utf8", "build.py"], { cwd: root });
const page = () => readFileSync(join(root, "dist/refund/index.html"), "utf8");
// plain page text: tags removed and spaces folded, so a sentence split by markup or a line break is still found
const textOf = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

// The one sentence, word for word (owner's fixed sentence with "with the game" -> "with your account").
const SENTENCE = "A cancelled or unused amount stays with your account as credit for 365 days; a wrong or double charge is refunded in full.";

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
