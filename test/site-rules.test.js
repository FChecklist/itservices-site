// Site-wide rules from the owner's rulings of 2 Dec 2026. Run: bun test test/site-rules.test.js
//  1. No seller address anywhere: the only place the site names is "India". The old address words are built from pieces here, so this file itself does not hold them.
//  1b. One exception, owner ruling 3 Dec 2026: Terms section 9 (arbitration seat and courts) names the city of the owner's choice. The guard allows exactly that one sentence (ALLOWED_CLAUSE) and nothing else.
//  2. The 139 mark is ONLY in Devanagari, first element of the body of every page and first thing in every e-mail body we send. It is a static symbol:
//     marked lang="hi" translate="no" class "notranslate", and it appears in no language / translation file.
import { describe, expect, test, beforeAll, setDefaultTimeout } from "bun:test";

// bunfig.toml [test] timeout is not honoured by bun 1.4.4 (audit its-B, 4 Dec 2026): these tests build the
// whole site, so they set their own 120 s limit here, for tests and hooks alike.
setDefaultTimeout(120000);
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
const ADDRESS_WORDS = [["Ghazi", "abad"], ["Ship", "ra"], ["Krishna", " Vista"], ["Indira", "puram"], ["B-11", "05"], ["2010", "14"], ["Uttar", " Pradesh"], ["Sector", " 14"], ["Guru", "gram"], ["Gur", "gaon"], ["No", "ida"], ["Del", "hi"], ["Mum", "bai"], ["Benga", "luru"], ["Hydera", "bad"], ["Chen", "nai"], ["Kol", "kata"], ["Pu", "ne"]].map((a) => a.join("").toLowerCase());
// The street words match anywhere; the city names (checked on 2 Dec 2026: none appears legitimately anywhere in this repository) match as whole words only, so "punefix" style accidents are not flagged but a city in page text is.
const CITY = new Set(ADDRESS_WORDS.slice(10)); // the eight city names, built from the same pieces
const CITYWORD = ADDRESS_WORDS[11], OTHERCITY = ADDRESS_WORDS[12]; // the city of the allowed clause, and a different one
// The one allowed sentence (built from pieces so this file holds no bare city word). It must appear in build.py and in the built terms page, and nowhere else.
const ALLOWED_CLAUSE = ["The seat of arbitration and the courts are in New Del", "hi, India, and the language is English."].join("");
const hitsIn = (text) => { const t = text.split(ALLOWED_CLAUSE).join("").toLowerCase(); return ADDRESS_WORDS.filter((w) => (CITY.has(w) ? new RegExp("(?<![a-z])" + w + "(?![a-z])").test(t) : t.includes(w))); };

describe("no seller address is published or kept in this repository", () => {
  test("none of the old address words is in any tracked file (text or binary)", () => {
    const bad = [];
    for (const p of files()) { const buf = readFileSync(join(ROOT, p)); const found = hitsIn(buf.toString("latin1")).concat(hitsIn(buf.toString("utf8"))); if (found.length) bad.push(p + ": " + [...new Set(found)].join(", ")); }
    expect(bad).toEqual([]);
  });
  test("the allowed clause is in build.py exactly once and in no other tracked file (so the exception cannot spread)", () => {
    const where = files().filter((p) => !/\.(png|webp|woff2)$/.test(p) && textOf(p).includes(ALLOWED_CLAUSE));
    expect(where).toEqual(["build.py"]);
    expect(textOf("build.py").split(ALLOWED_CLAUSE).length - 1).toBe(1);
  });
  test("the guard still fails on a city word anywhere else, and on a changed clause (the guard itself is checked)", () => {
    expect(hitsIn("Contact: " + OTHERCITY + " office")).toEqual([OTHERCITY]);
    expect(hitsIn("Offices in " + CITYWORD + ".")).toEqual([CITYWORD]);
    expect(hitsIn(ALLOWED_CLAUSE + " Offices in " + CITYWORD + ".")).toEqual([CITYWORD]); // the clause does not excuse a second mention
    expect(hitsIn(ALLOWED_CLAUSE.replace("New " + CITYWORD[0].toUpperCase() + CITYWORD.slice(1), OTHERCITY[0].toUpperCase() + OTHERCITY.slice(1)))).toEqual([OTHERCITY]); // a different city in the clause
    expect(hitsIn(ALLOWED_CLAUSE.replace("New ", ""))).toEqual([CITYWORD]); // a changed clause is no longer the allowed one
    expect(hitsIn(ALLOWED_CLAUSE)).toEqual([]);
  });
  test("the word list itself is not empty (a broken list would pass everything)", () => { expect(ADDRESS_WORDS.length).toBe(18); expect(ADDRESS_WORDS.every((w) => w.length >= 4)).toBe(true); });
});

// ---- 2. the 139 mark ----------------------------------------------------------------------------------------------------
// The owner-approved look, copied verbatim from the home site's site.css. Any change to these two rules fails here on purpose.
const HOME_RULE = '.mark139{position:absolute;top:0;left:0;right:0;margin:0;padding:1px 0 0;text-align:center;line-height:1;pointer-events:none;user-select:none;z-index:2147483647;font-family:"Noto Sans Devanagari","Mukta","Nirmala UI","Mangal","Kohinoor Devanagari","Devanagari Sangam MN",sans-serif;font-size:6px;font-weight:700;color:#0B2A6B}';
const HOME_SPAN = ".mark139 span{display:inline-block;border-bottom:.5px solid #7A1010;padding-bottom:.5px}";
// The e-mail mark carries the same declarations, in the same order, verbatim; only the font names' double quotes become single quotes because they sit inside a style="..." attribute.
const HOME_DECLS = HOME_RULE.slice(HOME_RULE.indexOf("{") + 1, -1).replace(/"/g, "'");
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
  if (inline) {
    const st = (a.match(/\bstyle="([^"]*)"/) ?? [])[1];
    if (st !== HOME_DECLS) bad.push("mail mark style is not the home-site declarations verbatim: " + st);
    const sp = (spanAttrs.match(/\bstyle="([^"]*)"/) ?? [])[1];
    if (sp !== HOME_SPAN.slice(HOME_SPAN.indexOf("{") + 1, -1)) bad.push("mail mark line must be the home-site span declarations verbatim: " + sp);
  }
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
    const r = run(["python3", "-X", "utf8", "build.py"]);
    expect(r.exitCode).toBe(0);
    // Owner ruling 3 Dec 2026: the pay frame (/payframe/) carries the mark too, so no page is exempt any more.
    built = walk(join(ROOT, "dist")).filter((p) => p.endsWith(".html")).map((p) => relative(join(ROOT, "dist"), p).replace(/\\/g, "/"));
  });
  test("the build makes the pages we expect (so the check below cannot pass on nothing)", () => {
    for (const p of ["index.html", "about/index.html", "contact/index.html", "privacy/index.html", "terms/index.html", "refund/index.html", "shipping/index.html", "paytest/index.html", "console/index.html", "404.html", "offline/index.html", "payframe/index.html"]) expect(built).toContain(p);
  });
  test("every page starts its body with the Devanagari mark, exactly once, with lang=hi translate=no and class notranslate", () => {
    const bad = built.map((p) => [p, pageProblems(readFileSync(join(ROOT, "dist", p), "utf8"))]).filter(([, b]) => b.length).map(([p, b]) => p + ": " + b.join("; "));
    expect(bad).toEqual([]);
  });
  test("the mark is drawn exactly as on the home site: 6px, bold 700, #0B2A6B, line .5px #7A1010, centred at the top (site.css and the console page)", () => {
    for (const f of ["site.css", "static/console.html"]) { const t = textOf(f); expect([f, t.includes(HOME_RULE)]).toEqual([f, true]); expect([f, t.includes(HOME_SPAN)]).toEqual([f, true]); }
    const css = textOf("site.css");
    expect((css.match(/\.mark139\s*\{/g) ?? []).length).toBe(1); // one rule, not a second one overriding it
    expect(HOME_RULE).toMatch(/font-size:6px;font-weight:700;color:#0B2A6B/); expect(HOME_SPAN).toContain("#7A1010");
  });
  test("the pay frame carries the mark first in its body, drawn with the home-site rules verbatim, and keeps its page and script (its allowed list and frame-ancestors are pinned in payframe-allowlist.test.js)", () => {
    const pf = readFileSync(join(ROOT, "dist/payframe/index.html"), "utf8");
    expect(pageProblems(pf)).toEqual([]);
    expect(pf.includes(HOME_RULE) && pf.includes(HOME_SPAN)).toBe(true);
    expect(pf).toContain('<script src="/payframe/pay.js"></script>');
    expect(pf).toContain("html,body{margin:0;height:100%;background:transparent}");
    expect(readFileSync(join(ROOT, "dist/_headers"), "utf8")).toContain("frame-ancestors https://corporatetambola.com ");
  });
  test("the allowed clause is in the built terms page exactly once and in no other built file", () => {
    const hits = walk(join(ROOT, "dist")).filter((p) => /\.(html|js|css|txt|xml)$/.test(p) && readFileSync(p, "utf8").includes(ALLOWED_CLAUSE)).map((p) => relative(join(ROOT, "dist"), p).replace(/\\/g, "/"));
    expect(hits).toEqual(["terms/index.html"]);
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
  test("every place in the code that sends mail builds its body from a template that carries the mark", () => {
    // functions/_mail.js only carries a mail that its caller built, so the rule is checked on every caller of sendMail (and on any other file that names a mail provider).
    const senders = files().filter((p) => /\.(js|mjs)$/.test(p) && !p.startsWith("test/") && p !== "functions/_mail.js" && /api\.resend\.com|email\/sending\/send|\bsendMail\(/.test(textOf(p)));
    expect(senders.length).toBeGreaterThan(0);
    for (const p of senders) { const t = textOf(p); const uses = /MARK139_MAIL|receiptOf|buildReport/.test(t); expect([p, uses]).toEqual([p, true]); }
  });
});

describe("the 139 mark is in no language / translation file, and in no Latin or other-script form there", () => {
  const LANG_PATH = /(^|[\/._-])(i18n|l10n|locales?|langs?|languages?|translations?|translate|dictionary|dictionaries|messages|strings)([\/._-]|\.|$)/i;
  // any run of decimal digits of any script, turned into plain 0-9
  function plainDigitRuns(t) {
    const isNd = (cp) => /\p{Nd}/u.test(String.fromCodePoint(cp));
    const value = (cp) => { let s = cp; while (isNd(s - 1)) s--; return (cp - s) % 10; };
    const runs = []; let cur = "";
    for (const ch of t) { const cp = ch.codePointAt(0); if (isNd(cp)) cur += value(cp); else { if (cur) runs.push(cur); cur = ""; } }
    if (cur) runs.push(cur); return runs;
  }
  // A Latin 139 used AS the mark: <span>139</span>, or a lone quoted "139" / '139' value (a dictionary entry), or a msgstr "139". An amount, price, phone number, paise value or
  // a number inside a longer string is not matched. Prose that talks about the mark ("the 139 mark") is not matched either.
  const LATIN_AS_MARK = /<span[^>]*>\s*139\s*<\/span>|(?<![\w.])(["'`])139\1(?![\w.])|msgstr\s+"139"/;
  const SCANNED = /\.(json|js|mjs|ts|txt|po|html|css|py)$/i; // every tracked source / data / dictionary file, on any path
  const markInWrongForm = (p, t) => /१३९/.test(t) || LATIN_AS_MARK.test(t) || plainDigitRuns(t).some((r) => r === "139") && LANG_PATH.test(p) ? p : null;
  test("no file on a language-ish path holds the mark in any digits", () => {
    const bad = files().filter((p) => LANG_PATH.test(p)).map((p) => markInWrongForm(p, textOf(p))).filter(Boolean);
    expect(bad).toEqual([]);
  });
  test("no tracked .json/.js/.ts/.txt/.po (or any source) file anywhere, whatever its name, holds the mark outside the files that draw it, nor a Latin 139 used as the mark", () => {
    const draws = new Set(["build.py", "functions/_lib.js", "static/console.html", "test/site-rules.test.js"]);
    const bad = files().filter((p) => SCANNED.test(p) && p !== "test/site-rules.test.js").filter((p) => LATIN_AS_MARK.test(textOf(p)) || (!draws.has(p) && textOf(p).includes(DEVANAGARI)));
    expect(bad).toEqual([]);
  });
  test("the Devanagari mark is written only in the files that draw it", () => {
    const allowed = new Set(["build.py", "functions/_lib.js", "static/console.html", "test/site-rules.test.js"]);
    const bad = files().filter((p) => !/\.(png|webp|woff2|pyc)$/.test(p) && textOf(p).includes(DEVANAGARI) && !allowed.has(p));
    expect(bad).toEqual([]);
  });
  test("the detectors catch the mark in a dictionary and a stray Latin 139 mark, and leave amounts alone", () => {
    expect(markInWrongForm("x", '{"mark":"' + DEVANAGARI + '"}')).toBe("x");
    expect(LATIN_AS_MARK.test('<div class="mark139"><span>139</span></div>')).toBe(true);
    expect(LATIN_AS_MARK.test('{"mark":"139"}')).toBe(true);
    expect(LATIN_AS_MARK.test("const m = '139';")).toBe(true);
    expect(markInWrongForm("static/lang/hi.json", '{"mark":"١٣٩"}')).toBe("static/lang/hi.json");
    for (const ok of ['{"price":"Rs 1390"}', "amount_minor: 139", "paise 139 only", '<span>Rs 139</span>', '"+91 139 000"', "the 139 mark", '"1399"', "1.139", '<span>139.50</span>']) expect([ok, LATIN_AS_MARK.test(ok)]).toEqual([ok, false]);
    expect(LANG_PATH.test("static/lang/hi.json")).toBe(true);
    expect(LANG_PATH.test("test/privacy.test.js")).toBe(false);
  });
});

// ---- 3. owner wording rules (3 Dec 2026) --------------------------------------------------------------------------------
// No we / our / us, no "erase", no "free" / "free of charge", no "Rs" (the rupee sign is used) in the pages, build.py or the e-mails.
// Words are matched whole and in any case; "we'll", "Our", "RS" are caught, "freedom"/"user"/"focus" are not.
const WORDING = /(?<![\w'-])(we|our|ours|ourselves|us|erase|erased|erases|erasing|erasure|free|rs)(?![\w-])/gi;
// BOSS ruling 6 Dec 2026: the owner's currency token "US$" (exact, capital letters, with the dollar sign) is allowed; a whole-word "us" is still refused.
const wordingHits = (text) => [...String(text).replace(/(?<![\w'-])US\$/g, "").matchAll(WORDING)].map((m) => m[0]);
describe("owner wording: the US$ token", () => {
  test("US$34 and the country name pass; whole-word us (any case) and us$ / Us$ are still caught", () => {
    expect(wordingHits("Amount: US$34. Paid from the United States.")).toEqual([]);
    expect(wordingHits("Write to us today")).toEqual(["us"]);
    expect(wordingHits("US citizens")).toEqual(["US"]);
    expect(wordingHits("us$34 Us$34")).toEqual(["us", "Us"]);
  });
});
const visible = (html) => html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, " ").replace(/<(?!\/?[a-z])/gi, "<");
describe("owner wording: no we/our/us, erase, free, free of charge or Rs", () => {
  const SOURCES = ["build.py", "tools/ufooter.py", "static/paytest.js", "static/console.js", "static/console.html", "functions/_testmail.js", "functions/_report.js"];
  // console.js sends the wire value action: "free" to the games service; that protocol word is not wording shown to anyone.
  const sourceText = (p) => textOf(p).split('action: "free"').join("");
  beforeAll(() => { expect(run(["python3", "-X", "utf8", "build.py"]).exitCode).toBe(0); });
  test("the source files that make pages and e-mails hold none of the words", () => {
    const bad = SOURCES.map((p) => [p, wordingHits(sourceText(p))]).filter(([, h]) => h.length).map(([p, h]) => p + ": " + [...new Set(h)].join(", "));
    expect(bad).toEqual([]);
  });
  // Every string literal in functions/ can reach a visitor (error text, mail, reports), so all of them are scanned,
  // comments excluded. The bare wire value "free" (console protocol, links.js) is not wording shown to anyone.
  test("no string literal in functions/ holds any of the words", () => {
    const LIT = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
    const bad = walk(join(ROOT, "functions")).filter((p) => p.endsWith(".js")).flatMap((p) => {
      const code = readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      return (code.match(LIT) || []).filter((s) => s !== '"free"' && wordingHits(s).length).map((s) => `${relative(ROOT, p)}: ${s}`);
    });
    expect(bad).toEqual([]);
  });
  test("no built page holds any of the words (text, titles, descriptions, alt text; scripts and styles are code, not wording)", () => {
    const bad = walk(join(ROOT, "dist")).filter((p) => p.endsWith(".html")).map((p) => [relative(join(ROOT, "dist"), p).replace(/\\/g, "/"), wordingHits(visible(readFileSync(p, "utf8")))]).filter(([, h]) => h.length).map(([p, h]) => p + ": " + [...new Set(h)].join(", "));
    expect(bad).toEqual([]);
  });
  test("the rendered e-mails (receipt and ledger report, html and text) hold none of the words, and show the rupee sign", async () => {
    const { html, text } = receiptOf({ payer_user: "Asha", txn_id: "ITS-1", rzp_payment_id: "pay_1", amount_minor: 100, captured_ms: Date.now() });
    expect(wordingHits(visible(html) + "\n" + text)).toEqual([]);
    expect(text).toContain("₹1");
    const d = makeD1(), realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } });
    try {
      const rep = await buildReport({ DB: d.db, RAZORPAY_KEY_ID: "k", RAZORPAY_KEY_SECRET: "s" }, "monthly", Date.now());
      expect(wordingHits(visible(rep.html) + "\n" + rep.markdown)).toEqual([]);
    } finally { globalThis.fetch = realFetch; }
  });
  test("the checker catches each banned word, in any case, and leaves look-alikes alone (the checker itself is checked)", () => {
    for (const bad of ["We build", "our price", "Contact us", "to erase it", "Erased", "it is free", "Free of charge", "Pay Rs 1", "RS 5", "we'll reply", "Let us talk"]) expect([bad, wordingHits(bad).length > 0]).toEqual([bad, true]);
    for (const ok of ["Pay ₹1", "freedom", "user", "focus", "status", "versus", "Razorpay", "at no charge", "delete your data", "business", "cursor"]) expect([ok, wordingHits(ok)]).toEqual([ok, []]);
  });
});
