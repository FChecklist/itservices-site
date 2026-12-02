// Site-wide rules from the owner's rulings of 2 Dec 2026. Run: bun test test/site-rules.test.js
//  1. No seller address anywhere: the only place the site names is "India". The old address words are built from pieces here, so this file itself does not hold them.
//  2. The 139 mark is ONLY in Devanagari, first element of the body of every page and first thing in every e-mail body we send. It is a static symbol:
//     marked lang="hi" translate="no" class "notranslate", and it appears in no language / translation file.
import { describe, expect, test, beforeAll } from "bun:test";
import { readFileSync, existsSync, readdirSync, statSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { makeD1 } from "./d1-sqlite.js";
import { receiptOf } from "../functions/_testmail.js";
import { buildReport } from "../functions/_report.js";
import { MARK139_MAIL, MARK139_TEXT } from "../functions/_lib.js";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const run = (cmd) => Bun.spawnSync(cmd, { cwd: ROOT });
const DEVANAGARI = "१३९"; // the three digits 1, 3, 9 in Devanagari

// ---- files ------------------------------------------------------------------------------------------------------------
// every file git knows about (tracked, or new and not ignored), so a file that is only about to be committed is checked too
const files = () => new TextDecoder().decode(run(["git", "ls-files", "--cached", "--others", "--exclude-standard"]).stdout).split("\n").map((s) => s.trim()).filter((p) => p && existsSync(join(ROOT, p)));
const textOf = (p) => readFileSync(join(ROOT, p)).toString("utf8");
const walk = (dir) => readdirSync(dir).flatMap((n) => { const q = join(dir, n); return statSync(q).isDirectory() ? walk(q) : [q]; });

// ---- 1. no address ------------------------------------------------------------------------------------------------------
const ADDRESS_WORDS = [["Ghazi", "abad"], ["Ship", "ra"], ["Krishna", " Vista"], ["Indira", "puram"], ["B-11", "05"], ["2010", "14"], ["Uttar", " Pradesh"], ["Sector", " 14"], ["Guru", "gram"], ["Gur", "gaon"]].map((a) => a.join("").toLowerCase());
const hitsIn = (text) => ADDRESS_WORDS.filter((w) => text.toLowerCase().includes(w));

describe("no seller address is published or kept in this repository", () => {
  test("none of the old address words is in any tracked file (text or binary)", () => {
    const bad = [];
    for (const p of files()) { const buf = readFileSync(join(ROOT, p)); const found = hitsIn(buf.toString("latin1")).concat(hitsIn(buf.toString("utf8"))); if (found.length) bad.push(p + ": " + [...new Set(found)].join(", ")); }
    expect(bad).toEqual([]);
  });
  test("the word list itself is not empty (a broken list would pass everything)", () => { expect(ADDRESS_WORDS.length).toBe(10); expect(ADDRESS_WORDS.every((w) => w.length >= 6)).toBe(true); });
});

// ---- 2. the 139 mark ----------------------------------------------------------------------------------------------------
/** Checks one mark element; returns the list of things wrong with it (empty = fine). */
function markProblems(div, { inline }) {
  const bad = [];
  const m = div.match(/^<div ([^>]*)><span([^>]*)>([^<]*)<\/span><\/div>$/);
  if (!m) return ["not exactly <div ...><span>text</span></div>"];
  const [, a, spanAttrs, inner] = m;
  if (!/\bclass="mark139 notranslate"/.test(a)) bad.push("class must be \"mark139 notranslate\"");
  if (!/\blang="hi"/.test(a)) bad.push('lang="hi" missing');
  if (!/\btranslate="no"/.test(a)) bad.push('translate="no" missing');
  if (!/\baria-hidden="true"/.test(a)) bad.push('aria-hidden="true" missing');
  if (inner !== DEVANAGARI) bad.push("the mark text must be exactly the three Devanagari digits, found: " + JSON.stringify(inner));
  if (inline && !/style="[^"]*text-align:center/.test(a)) bad.push("mail mark must be centred with inline style");
  if (inline && !/style="[^"]*font:700 6px/.test(spanAttrs)) bad.push("mail mark must be 6px bold inline");
  if (!inline && spanAttrs.trim()) bad.push("page mark span carries no attributes (the CSS is in site.css)");
  return bad;
}
const MARK_DIV = /<div class="mark139[^>]*>.*?<\/div>/s;
/** A page: the mark is the very first thing after <body>, and the only mark in the page. */
function pageProblems(html) {
  const i = html.indexOf("<body>");
  if (i < 0) return ["no <body>"];
  const after = html.slice(i + 6);
  const m = after.match(MARK_DIV);
  if (!m || m.index !== 0) return ["the 139 mark is not the first element of <body>"];
  if ((html.match(/class="mark139/g) ?? []).length !== 1) return ["the mark appears more than once"];
  return markProblems(m[0], { inline: false });
}
/** A mail: the html holds exactly one mark, and it comes before any heading or text of the mail. */
function mailProblems(html, text) {
  const bad = [];
  const m = html.match(MARK_DIV);
  if (!m) bad.push("html has no 139 mark");
  else {
    bad.push(...markProblems(m[0], { inline: true }));
    const before = html.slice(0, m.index).replace(/<div[^>]*>/g, "").trim();
    if (before) bad.push("something comes before the mark in the html");
    if ((html.match(/class="mark139/g) ?? []).length !== 1) bad.push("the mark appears more than once in the html");
  }
  if (!String(text).startsWith(DEVANAGARI)) bad.push("the plain-text part does not start with the Devanagari mark");
  return bad;
}

describe("the 139 mark on every page", () => {
  let built = [];
  beforeAll(() => {
    const r = run(["python", "-X", "utf8", "build.py"]);
    expect(r.exitCode).toBe(0);
    // The pay frame (/payframe/) is the invisible Razorpay carrier shown inside another site's page; the page around it carries that site's own mark. It is the one page left out.
    built = walk(join(ROOT, "dist")).filter((p) => p.endsWith(".html")).map((p) => relative(join(ROOT, "dist"), p).replace(/\\/g, "/")).filter((p) => p !== "payframe/index.html");
  });
  test("the build makes the pages we expect (so the check below cannot pass on nothing)", () => {
    for (const p of ["index.html", "about/index.html", "contact/index.html", "privacy/index.html", "terms/index.html", "refund/index.html", "shipping/index.html", "paytest/index.html", "console/index.html", "404.html", "offline/index.html"]) expect(built).toContain(p);
  });
  test("every page starts its body with the Devanagari mark, exactly once, with lang=hi translate=no and class notranslate", () => {
    const bad = built.map((p) => [p, pageProblems(readFileSync(join(ROOT, "dist", p), "utf8"))]).filter(([, b]) => b.length).map(([p, b]) => p + ": " + b.join("; "));
    expect(bad).toEqual([]);
  });
  test("the mark is drawn 6px bold, dark blue, with a thin dark red line, centred at the top", () => {
    const css = textOf("site.css");
    const rule = css.match(/\.mark139\s*\{[^}]*\}/)?.[0] ?? "", span = css.match(/\.mark139 span\s*\{[^}]*\}/)?.[0] ?? "";
    expect(rule).toMatch(/position:fixed/); expect(rule).toMatch(/top:0/); expect(rule).toMatch(/left:50%/); expect(rule).toMatch(/translateX\(-50%\)/);
    expect(span).toMatch(/font:700 6px/); expect(span).toMatch(/color:#1A1ACC/); expect(span).toMatch(/border-bottom:1px solid #8B0000/);
  });
  test("the built pages hold none of the old address words", () => {
    const bad = walk(join(ROOT, "dist")).filter((p) => !/\.(png|webp|woff2)$/.test(p)).filter((p) => hitsIn(readFileSync(p, "utf8")).length).map((p) => relative(ROOT, p));
    expect(bad).toEqual([]);
  });
  test("a page with the mark left out, or with Latin digits, is caught by the checker (the checker itself is checked)", () => {
    const good = '<html><body>' + readFileSync(join(ROOT, "dist/index.html"), "utf8").match(MARK_DIV)[0] + "<main>x</main></body></html>";
    expect(pageProblems(good)).toEqual([]);
    expect(pageProblems(good.replace(MARK_DIV, "")).length).toBeGreaterThan(0);
    expect(pageProblems(good.replace(DEVANAGARI, "139")).length).toBeGreaterThan(0);
    expect(pageProblems(good.replace(DEVANAGARI, "١٣٩")).length).toBeGreaterThan(0); // Arabic-Indic digits
    expect(pageProblems(good.replace(' translate="no"', "")).length).toBeGreaterThan(0);
    expect(pageProblems(good.replace("<main>", "<p>hi</p><main>").replace(MARK_DIV, (m) => m) .replace("<body>", "<body><p>first</p>")).length).toBeGreaterThan(0);
  });
});

describe("the 139 mark in every e-mail the site sends", () => {
  const realFetch = globalThis.fetch;
  test("the payment-test receipt (html and plain text)", () => {
    const { html, text } = receiptOf({ payer_user: "Asha", txn_id: "ITS-1", rzp_payment_id: "pay_1", amount_minor: 100, captured_ms: Date.now() });
    expect(mailProblems(html, text)).toEqual([]);
  });
  test("the owner's ledger report (html and plain text)", async () => {
    const d = makeD1();
    globalThis.fetch = async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }); // Razorpay replaced by a stand-in
    try {
      const rep = await buildReport({ DB: d.db, RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s" }, "monthly", Date.now());
      expect(mailProblems(rep.html, rep.markdown)).toEqual([]);
    } finally { globalThis.fetch = realFetch; }
  });
  test("the shared mail mark is Devanagari only, and the checker catches a missing or Latin mark", () => {
    expect(markProblems(MARK139_MAIL, { inline: true })).toEqual([]);
    expect(MARK139_TEXT.trim()).toBe(DEVANAGARI);
    const r = receiptOf({ payer_user: "A", txn_id: "ITS-1", rzp_payment_id: "pay_1", amount_minor: 100, captured_ms: Date.now() });
    expect(mailProblems(r.html.replace(MARK139_MAIL, ""), r.text).length).toBeGreaterThan(0);
    expect(mailProblems(r.html.replace(DEVANAGARI, "139"), r.text).length).toBeGreaterThan(0);
    expect(mailProblems(r.html, r.text.replace(DEVANAGARI, "139")).length).toBeGreaterThan(0);
  });
  test("every place in the code that sends mail through Resend builds its body from a template that carries the mark", () => {
    const senders = files().filter((p) => /\.(js|mjs)$/.test(p) && !p.startsWith("test/") && /api\.resend\.com/.test(textOf(p)));
    expect(senders.length).toBeGreaterThan(0);
    for (const p of senders) { const t = textOf(p); const uses = /MARK139_MAIL|receiptOf|buildReport/.test(t); expect([p, uses]).toEqual([p, true]); }
  });
});

describe("the 139 mark is in no language / translation file, and in no Latin or other-script form there", () => {
  const LANG_PATH = /(^|[\\/._-])(i18n|l10n|locales?|langs?|languages?|translations?|translate|dictionary|dictionaries|messages|strings)([\\/._-]|\.|$)/i;
  // any run of decimal digits of any script, turned into plain 0-9
  function plainDigitRuns(t) {
    const isNd = (cp) => /\p{Nd}/u.test(String.fromCodePoint(cp));
    const value = (cp) => { let s = cp; while (isNd(s - 1)) s--; return (cp - s) % 10; };
    const runs = []; let cur = "";
    for (const ch of t) { const cp = ch.codePointAt(0); if (isNd(cp)) cur += value(cp); else { if (cur) runs.push(cur); cur = ""; } }
    if (cur) runs.push(cur); return runs;
  }
  const problem = (p, t) => /१३९/.test(t) || /(?<![\p{L}\p{N}])139(?![\p{L}\p{N}])/u.test(t) || plainDigitRuns(t).some((r) => r === "139") ? p : null;
  test("no file whose name says it is a language, locale or translation file holds the mark in any digits", () => {
    const langFiles = files().filter((p) => LANG_PATH.test(p));
    const bad = langFiles.map((p) => problem(p, textOf(p))).filter(Boolean);
    expect(bad).toEqual([]);
  });
  test("the Devanagari mark is written only in the files that draw it", () => {
    const allowed = new Set(["build.py", "functions/_lib.js", "static/console.html", "test/site-rules.test.js"]);
    const bad = files().filter((p) => !/\.(png|webp|woff2|pyc)$/.test(p) && textOf(p).includes(DEVANAGARI) && !allowed.has(p));
    expect(bad).toEqual([]);
  });
  test("the language-file check catches the mark in a dictionary (Devanagari, Latin and Arabic-Indic digits)", () => {
    expect(problem("x", '{"mark":"' + DEVANAGARI + '"}')).toBe("x");
    expect(problem("x", '{"mark":"139"}')).toBe("x");
    expect(problem("x", '{"mark":"١٣٩"}')).toBe("x");
    expect(problem("x", '{"price":"Rs 1390"}')).toBe(null);
    expect(LANG_PATH.test("static/lang/hi.json")).toBe(true);
    expect(LANG_PATH.test("test/privacy.test.js")).toBe(false);
  });
});
