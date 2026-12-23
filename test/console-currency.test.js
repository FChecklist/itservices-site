// Project: IT_SERVICES | Version: 0.3.5 | Change ID: CHG-ITS-20261223-WO20 | Date: 2026-12-23
// Purpose (AUD-ITS-02): the owner's console must never add rupees and US dollars together. Since 0.3.0 the ledger holds US$ payments too
// (amount_minor is paise for INR and cents for USD), so one sum of amount_minor over both is a wrong number. The data route gives each
// currency its own total, and the console page shows each with its own sign (₹ and US$). Run: bun test
import { describe, expect, test, beforeEach } from "bun:test";
import { readFileSync } from "node:fs";
import { makeD1 } from "./d1-sqlite.js";
import { hmacHex } from "../functions/_lib.js";
import { onRequestPost as login } from "../functions/api/console/login.js";
import { onRequestGet as data } from "../functions/api/console/data.js";

const OWNER = "owner@example.com", PASS = "4821", KEY = "k".repeat(40), TAM = "corporate-tambola.pages.dev", BINGO = "corporate-bingo.pages.dev";
let d, env;
beforeEach(async () => {
  d = makeD1();
  env = { DB: d.db, CONSOLE_KEY: KEY, CONSOLE_PASS_MAC: await hmacHex(KEY, "pass:" + PASS), CONSOLE_EMAIL: OWNER };
});
const pay = (id, site, currency, minor, status = "paid", isTest = 0) =>
  d.raw.query("INSERT INTO payment(rzp_payment_id,site,payer_email,currency,amount_minor,status,is_test,captured_ms,updated_ms) VALUES(?,?,?,?,?,?,?,?,?)").run(id, site, "payer@example.test", currency, minor, status, isTest, Date.now(), Date.now());
async function consoleData() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("no live call in tests"); };
  try {
    const r = await login({ request: new Request("https://x/api/console/login", { method: "POST", body: JSON.stringify({ email: OWNER, passcode: PASS }) }), env });
    const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0];
    const res = await data({ request: new Request("https://x/api/console/data", { headers: { cookie } }), env });
    expect(res.status).toBe(200);
    return await res.json();
  } finally { globalThis.fetch = realFetch; }
}

describe("AUD-ITS-02: the data route keeps each currency apart", () => {
  test("one site paid ₹2,399 and US$34: the route answers { INR: 239900, USD: 3400 }, never one sum of 243300", async () => {
    pay("pay_in", TAM, "INR", 239900);
    pay("pay_us", TAM, "USD", 3400);
    const j = await consoleData();
    const tam = j.sites.find((s) => s.host === TAM);
    expect(tam.paidOrders).toBe(2);
    expect(tam.revenue).toEqual({ INR: 239900, USD: 3400 });
    // the old single number (paise and cents added together) is gone, so nothing can show it
    expect(tam.revenueMinor).toBeUndefined();
    expect(JSON.stringify(j.sites)).not.toContain("243300");
  });
  test("payment tests and failed payments count in no currency; a site with no paid order has an empty money list", async () => {
    pay("pay_t", TAM, "INR", 100, "paid", 1);
    pay("pay_f", TAM, "USD", 3400, "failed");
    pay("pay_b", BINGO, "INR", 349900);
    const j = await consoleData();
    expect(j.sites.find((s) => s.host === TAM).revenue).toEqual({});
    expect(j.sites.find((s) => s.host === BINGO).revenue).toEqual({ INR: 349900 });
  });
});

// The console page (static/console.js) is run here with a small stand-in for the browser page, fed the route's answer.
function renderConsole(answer) {
  const els = {};
  const el = (id) => (els[id] ??= { id, innerHTML: "", textContent: "", value: "", hidden: false, addEventListener() {} });
  const document = { getElementById: el };
  const fetch = async (url) => new Response(JSON.stringify(String(url).includes("/api/console/data") ? answer : { games: [] }), { status: 200 });
  const src = readFileSync(new URL("../static/console.js", import.meta.url), "utf8");
  new Function("document", "window", "fetch", "navigator", src)(document, {}, fetch, {});
  return els;
}
const settle = () => new Promise((r) => setTimeout(r, 20));
const answer = (sites) => ({ asOf: "2026-12-23T00:00:00.000Z", factsAsOf: "23 Dec 2026", tambola: { error: "not connected" }, payers: [], sites });

describe("AUD-ITS-02: the console page shows rupees and US dollars apart", () => {
  test("the all-sites tile and the site row show ₹2,399 and US$ 34 apart, never ₹2,433 (paise and cents added)", async () => {
    const els = renderConsole(answer([{ host: TAM, name: "Corporate Tambola", url: null, active: true, live: null, tests: null, paidOrders: 2, failedOrders: 0, revenue: { INR: 239900, USD: 3400 }, lastPaid: null }]));
    await settle();
    for (const html of [els.tiles.innerHTML, els.sites.innerHTML]) {
      expect(html).toContain("₹2,399");
      expect(html).toContain("US$ 34");
      expect(html).not.toContain("2,433");
    }
  });
  test("two sites: the all-sites tile adds rupees to rupees and dollars to dollars only", async () => {
    const els = renderConsole(answer([
      { host: TAM, name: "Corporate Tambola", url: null, active: true, live: null, tests: null, paidOrders: 2, failedOrders: 0, revenue: { INR: 239900, USD: 3400 }, lastPaid: null },
      { host: BINGO, name: "Corporate Bingo", url: null, active: true, live: null, tests: null, paidOrders: 1, failedOrders: 0, revenue: { USD: 5100 }, lastPaid: null },
    ]));
    await settle();
    expect(els.tiles.innerHTML).toContain("₹2,399 · US$ 85");
    expect(els.sites.innerHTML).toContain("<td>US$ 51</td>");
  });
  test("no paid order anywhere: the tile and the row read ₹0, and the page never writes USD or Rs", async () => {
    const els = renderConsole(answer([{ host: BINGO, name: "Corporate Bingo", url: null, active: true, live: null, tests: null, paidOrders: 0, failedOrders: 0, revenue: {}, lastPaid: null }]));
    await settle();
    expect(els.tiles.innerHTML).toContain("₹0");
    expect(els.sites.innerHTML).toContain("<td>₹0</td>");
    expect(els.tiles.innerHTML + els.sites.innerHTML).not.toMatch(/USD|Rs\b/);
  });
});
