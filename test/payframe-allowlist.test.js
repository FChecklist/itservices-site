// The pay frame (/payframe/) opens Razorpay Checkout only for approved parent pages. Two lists must agree: ALLOWED in payframe/pay.js (checked by the script itself)
// and frame-ancestors in _headers (checked by the browser). startup.rajatsir.com (Rajat Sir, Startup Coach) was added on 2 Dec 2026 (RS-8); a parent that is in
// one list but not the other fails in the browser with no clear message. Both lists live in build.py. Run: bun test
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { makeD1 } from "./d1-sqlite.js";

const src = readFileSync(new URL("../build.py", import.meta.url), "utf8");
const allowed = () => [...src.match(/var ALLOWED = \[([^\]]*)\]/)[1].matchAll(/"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
const ancestors = () => src.match(/frame-ancestors (https:\/\/[^;]+);/)[1].split(/\s+/);
const NEW = "https://startup.rajatsir.com";

describe("pay frame: parents that may open it", () => {
  test("startup.rajatsir.com is in the script's ALLOWED list, exactly once", () => {
    expect(allowed().filter((o) => o === NEW)).toHaveLength(1);
  });
  test("startup.rajatsir.com is in the _headers frame-ancestors of /payframe/*, exactly once", () => {
    expect(ancestors().filter((o) => o === NEW)).toHaveLength(1);
  });
  test("every frame-ancestors origin is also in ALLOWED (the script would otherwise ignore the page the browser let in)", () => {
    for (const o of ancestors()) expect(allowed()).toContain(o);
  });
  test("both directions: the frame-ancestors set equals the ALLOWED set (an ALLOWED origin the browser never lets in is dead)", () => {
    expect([...new Set(allowed())].sort()).toEqual([...new Set(ancestors())].sort());
    expect(allowed()).toHaveLength(new Set(allowed()).size);
  });
  test("only exact https origins are listed: no wildcard, no bare 'rajatsir.com' apex, no http", () => {
    for (const o of [...allowed(), ...ancestors()]) expect(o).toMatch(/^https:\/\/[a-z0-9.-]+$/);
    expect(allowed().join(" ")).not.toContain("*");
    expect(allowed()).not.toContain("https://rajatsir.com");
    expect(allowed()).not.toContain("https://www.rajatsir.com");
  });
  test("every other page still cannot be framed: the global header keeps frame-ancestors 'none' and X-Frame-Options DENY", () => {
    expect(src).toContain("X-Frame-Options: DENY");
    expect(src).toContain("frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  });
});

// Project IT Services, v0.4.1, 25 Dec 2026. The DPDP app (repository veridian-dpdp) serves its Billing page from these two
// addresses and opens this frame there, so each one has to be in both lists.
describe("pay frame: DPDP app", () => {
  for (const o of ["https://dpdp.veridian-aios.com", "https://app.veridian-aios.com"]) {
    test(`${o} is in ALLOWED and in frame-ancestors, exactly once each`, () => {
      expect(allowed().filter((x) => x === o)).toHaveLength(1);
      expect(ancestors().filter((x) => x === o)).toHaveLength(1);
    });
  }
});

// REG-S1002 (RS-8, owner answer D-11 A, 23 Dec 2026), the IT Services part: the pay link lets startup.rajatsir.com in (above), and this
// repository holds no US$ price for Rajat Sir (so none can be shown to a payer from Bangladesh): the coach's price rows are rupees only.
// The Rajat Sir page itself (its direct Razorpay fallback and its own price text) is in the rajatsir-site repository, not here.
describe("REG-S1002: no US$ price for Rajat Sir in this repository", () => {
  test("every plan_catalog row of the startup coach site is in INR; none is in USD", () => {
    const d = makeD1();
    const rows = d.raw.query("SELECT plan, currency FROM plan_catalog WHERE site='rajat-agarwal-startup-coach.pages.dev'").all();
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.currency !== "INR")).toEqual([]);
  });
  test("no page this site builds names Bangladesh or quotes a US$ price for coaching", () => {
    expect(src).not.toMatch(/bangladesh/i);
    expect(src.replace(/US\$1(?![0-9])/g, "")).not.toMatch(/US\$\s?[0-9]/); // "US$1" is the payment test button (buys nothing), not a coaching price
  });
});
