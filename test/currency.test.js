// Owner decisions 6 Dec 2026: Moneypenny credit orders in INR (India) or US$ (rest of world), from the one price table
// (housie common.js TB.PACKS). Anything else is refused. The amount goes to Razorpay in the smallest unit (paise / cents).
// The US$ receipt has no GST line; the INR receipt is unchanged. Razorpay is a stand-in; no live call.
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { makeD1 } from "./d1-sqlite.js";
import { MNP_HOST } from "../functions/_lib.js";
import { onRequestPost as orderRoute, DEFAULT_PACKS_USD } from "../functions/api/pay/credit-order.js";
import { receiptOf } from "../functions/_testmail.js";

const TABLE = [[3400, 239900, 3400], [5100, 349900, 5100], [6700, 469900, 6700], [8400, 589900, 8400], [10100, 709900, 10100], [16900, 1179900, 16900], [25300, 1769900, 25300], [42100, 2949900, 42100]];
const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");
let d, env, orders, realFetch = globalThis.fetch;
const body = (o = {}) => ({ site: MNP_HOST, payment_ref: "ord_U", credits: 3400, amount_minor: 3400, currency: "USD", payer_email: "org@example.com", ...o });
const order = (b) => orderRoute({ request: new Request("https://x/api/pay/credit-order", { method: "POST", headers: { "x-site-key": "mk" }, body: JSON.stringify(b) }), env });

beforeEach(async () => {
  d = makeD1(); orders = [];
  env = { DB: d.db, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "s", RAZORPAY_WEBHOOK_SECRET: "w" };
  d.raw.query("UPDATE site SET key_hash=?, active=1 WHERE host=?").run(await sha("mk"), MNP_HOST);
  globalThis.fetch = async (url, init = {}) => { const b = JSON.parse(init.body); const o = { id: "order_" + orders.length, ...b }; orders.push(o); return new Response(JSON.stringify(o), { headers: { "content-type": "application/json" } }); };
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("credit-order in INR and US$", () => {
  test("every size: the table amount in both currencies opens a Razorpay order in the smallest unit with that currency", async () => {
    for (const [c, inr, usd] of TABLE) {
      expect(DEFAULT_PACKS_USD[String(c)]).toBe(usd);
      for (const [cur, amt] of [["INR", inr], ["USD", usd]]) {
        const res = await order(body({ payment_ref: `p${c}${cur}`, credits: c, amount_minor: amt, currency: cur }));
        expect(res.status).toBe(200);
        const o = orders.at(-1);
        expect([o.amount, o.currency]).toEqual([amt, cur]);
        expect(d.raw.query("SELECT currency, amount_minor FROM pay_order WHERE site_payment_ref=?").get(`p${c}${cur}`)).toEqual({ currency: cur, amount_minor: amt });
      }
    }
  });
  test("a US$ order at the INR figure, or an INR order at the US$ figure, is refused", async () => {
    expect((await order(body({ amount_minor: 239900 }))).status).toBe(400);
    expect((await order(body({ currency: "INR", amount_minor: 3400 }))).status).toBe(400);
    expect(orders.length).toBe(0);
  });
  test("an unsupported currency is refused, nothing goes to Razorpay", async () => {
    for (const cur of ["EUR", "usd", "", "GBP"]) expect((await order(body({ currency: cur }))).status).toBe(400);
    expect(orders.length).toBe(0);
  });
});

describe("receipt", () => {
  const row = { payer_user: "A", txn_id: "ITS-1", rzp_payment_id: "pay_1", captured_ms: Date.now() };
  test("US$ receipt: US$ amount, no GST line", () => {
    const r = receiptOf({ ...row, amount_minor: 3400, currency: "USD" });
    expect(r.text).toContain("USD 34");
    expect(r.text + r.html).not.toContain("GST");
  });
  test("INR receipt unchanged", () => {
    const r = receiptOf({ ...row, amount_minor: 100, currency: "INR" });
    expect(r.text).toContain("Amount: ₹1 (no GST is charged)");
    expect(receiptOf({ ...row, amount_minor: 100 }).text).toBe(r.text);
  });
});
