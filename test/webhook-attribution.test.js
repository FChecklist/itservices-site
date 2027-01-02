// Project IT_SERVICES. Version 0.3.1.3. Change CHG-ITS-20261228-002. Date 28 Dec 2026.
// Purpose: a notice whose payment has empty tags must still be filed under the website of its order, with one receipt however often Razorpay sends it.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { makeD1 } from "./d1-sqlite.js";
import { ITS_HOST } from "../functions/_lib.js";
import { handleRazorpayWebhook } from "../functions/_central.js";
import { onRequestPost as reconcileRoute } from "../functions/api/pay/reconcile.js";
import { buildReport } from "../functions/_report.js";

const WH = "whsec_test", DEFAULT = "corporate-tambola.pages.dev", BINGO = "corporate-bingo.pages.dev";
const realFetch = globalThis.fetch;
let d, env, mails, sent, answer, failMail, rzpItems;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
beforeEach(() => {
  d = makeD1(); mails = []; sent = []; answer = 200; failMail = false; rzpItems = [];
  env = { DB: d.db, RAZORPAY_WEBHOOK_SECRET: WH, RESEND_API_KEY: "re_test", RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_secret_value", RECONCILE_KEY: "rk" };
  globalThis.fetch = async (url) => {
    url = String(url);
    if (url.includes("api.resend.com")) { if (failMail) return json({}, 500); mails.push(url); return json({ id: "m" }); }
    if (url.includes("/payments?")) return json({ items: rzpItems });
    if (url.includes("/refunds?")) return json({ items: [] });
    sent.push(url);
    if (answer === "down") throw new Error("network");
    return json({}, answer);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const order = (site, over = {}) => d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_user,payer_email,currency,amount_minor,status,created_ms,txn_id,is_test,test_from) VALUES('order_X1',?,'sales',?,?,'pt_1','Asha','asha@example.com','INR',100,'created',1,'ITS-pt_1',?,?)")
  .run(site, over.product ?? "payment_test", over.product ?? "payment_test", over.is_test ?? 1, over.test_from ?? "ITS");
const payment = (notes) => ({ id: "pay_X1", order_id: "order_X1", amount: 100, currency: "INR", status: "captured", email: "asha@example.com", notes });
async function hook(event, payload, id = "evt1") {
  const body = JSON.stringify({ event, payload });
  const res = await handleRazorpayWebhook(new Request("https://x/api/pay/webhook", { method: "POST", headers: { "x-razorpay-signature": createHmac("sha256", WH).update(body).digest("hex"), "x-razorpay-event-id": id }, body }), env, DEFAULT);
  return res.status;
}
const captured = (notes, id) => hook("payment.captured", { payment: { entity: payment(notes) } }, id);
const row = () => d.raw.query("SELECT * FROM payment WHERE rzp_payment_id='pay_X1'").get();
const logs = () => d.raw.query("SELECT site, outcome, forward_status FROM webhook_log").all();

describe("a payment with empty tags", () => {
  for (const [name, empty] of [["[]", []], ["{}", {}]]) {
    test(`${name}: the order's tags name the website; our own test is not passed on and gets one receipt over all retries`, async () => {
      order(ITS_HOST);
      const orderPaid = () => hook("order.paid", { payment: { entity: payment(empty) }, order: { entity: { id: "order_X1", notes: { site: ITS_HOST, plan: "payment_test", variation: "payment_test", is_test: "1" } } } }, "evt2");
      for (const status of [await captured(empty), await orderPaid(), await captured(empty), await orderPaid()]) expect(status).toBe(200);
      expect(sent).toEqual([]);
      expect(mails.length).toBe(1);
      expect(row()).toMatchObject({ site: ITS_HOST, product: "payment_test", product_type: "payment_test", is_test: 1, txn_id: "ITS-pt_1", site_payment_ref: "pt_1" });
      expect(logs().every((l) => l.site === ITS_HOST && l.forward_status === null)).toBe(true);
    });
  }
  test("an order notice whose payment tags are empty uses the order's tags even without our own record", async () => {
    expect(await hook("order.paid", { payment: { entity: payment([]) }, order: { entity: { id: "order_X1", notes: { site: BINGO } } } })).toBe(200);
    expect(sent).toEqual([`https://${BINGO}/api/payments/webhook`]);
    expect(row().site).toBe(BINGO);
  });
  test("another website's payment is passed on to it, by our own order record", async () => {
    order(BINGO, { product: "corporate_bingo", is_test: 0, test_from: null });
    expect(await captured([])).toBe(200);
    expect(sent).toEqual([`https://${BINGO}/api/payments/webhook`]);
    expect(row()).toMatchObject({ site: BINGO, product: "corporate_bingo", is_test: 0 });
  });
  test("a row filed under the wrong website moves to the order's website and the receipt goes out once", async () => {
    d.raw.query("INSERT INTO payment(rzp_payment_id,rzp_order_id,site,status,currency,amount_minor,notes,is_test,payer_email,captured_ms,updated_ms) VALUES('pay_X1','order_X1',?,'paid','INR',100,'[]',1,'asha@example.com',1,1)").run(DEFAULT);
    order(ITS_HOST);
    await captured([]); await captured([]);
    expect(row()).toMatchObject({ site: ITS_HOST, product: "payment_test", site_payment_ref: "pt_1" });
    expect(JSON.parse(row().notes).site).toBe(ITS_HOST);
    expect(mails.length).toBe(1);
  });
  test("a filed website is not moved by a notice when there is no order record", async () => {
    await captured({ site: BINGO });
    await captured([]);
    expect(row().site).toBe(BINGO);
  });
  test("a receipt that could not be sent is tried again on the next notice, not doubled", async () => {
    order(ITS_HOST);
    failMail = true; await captured([]);
    expect(row().receipt_ms).toBeNull();
    failMail = false; await captured([], "evt2"); await captured([], "evt3"); // the next notice is a new event with its own id
    expect(mails.length).toBe(1);
  });
  test("the 30-minute comparison files it under our own order record", async () => {
    order(ITS_HOST);
    rzpItems = [{ ...payment([]), created_at: Math.floor(Date.now() / 1000), fee: 2, tax: 0 }];
    const res = await reconcileRoute({ request: new Request("https://x/api/pay/reconcile", { method: "POST", headers: { "x-reconcile-key": "rk" } }), env });
    expect(await res.json()).toMatchObject({ filed: 1, unassigned: 0 });
    expect(row().site).toBe(ITS_HOST);
    expect(mails.length).toBe(1);
  });
});

describe("when a website does not accept a notice", () => {
  test("guessed website, final refusal: answered 200 and logged", async () => {
    for (const [i, s] of [400, 404, 422].entries()) { answer = s; expect(await captured([], "evt" + i)).toBe(200); } // three different events
    expect(logs().map((l) => l.forward_status)).toEqual([400, 404, 422]);
    expect(logs()[0].outcome).toContain("not retried");
  });
  test("guessed website, temporary or access failure: still retried", async () => {
    for (const s of [401, 408, 429, 500, 503]) { answer = s; expect(await captured([])).toBe(s); }
    answer = "down"; expect(await captured([])).toBe(502);
  });
  test("named website: its refusal goes back to Razorpay and is logged", async () => {
    answer = 400;
    expect(await captured({ site: BINGO })).toBe(400);
    expect(logs()[0]).toMatchObject({ site: BINGO, forward_status: 400, outcome: "site refused: left for Razorpay to retry" });
  });
  test("the owner report shows refused notices", async () => {
    answer = 400; await captured({ site: BINGO });
    const r = await buildReport(env, "daily", Date.now() + 86400_000);
    expect(r.markdown).toContain("Payment notices a website did not accept");
    expect(r.markdown).toContain("site refused: left for Razorpay to retry");
  });
});
