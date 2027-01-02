// Project IT_SERVICES. Version 0.3.1.5. Change CHG-ITS-20261229-001. Date 29 Dec 2026. Purpose: a customer charged twice ends in a
// full money refund done by a person: listed for the owner, no credits, alert until refunded, idempotent. No live call, no real money.
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { makeD1 } from "./d1-sqlite.js";
import { MNP_HOST } from "../functions/_lib.js";
import { queueCredit, runCreditOutbox, creditOutboxStatus } from "../functions/_mnp.js";
import { upsertPayment, upsertRefund } from "../functions/_central.js";
import { buildReport } from "../functions/_report.js";
import { refundsDue } from "../functions/_refunds.js";

const BINGO = "corporate-bingo.pages.dev", NOW = Date.now();
let d, env, answer, calls, realFetch = globalThis.fetch;
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const row = (id) => d.raw.query("SELECT status, last_error FROM credit_outbox WHERE rzp_payment_id=?").get(id);

async function paid(id, { site = MNP_HOST, ref = "ord_1", amount = 239900, order = "order_" + id, at = NOW - 60_000, test: isTest = false } = {}) {
  d.raw.query("INSERT OR IGNORE INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
    .run(order, site, "sales", "p", "x", ref, "org@example.com", "INR", amount, "paid", at);
  const notes = { site, payment_ref: ref, ...(isTest ? { is_test: "1" } : {}) };
  await upsertPayment(d.db, at, { event: "payment.captured", payload: { payment: { entity: { id, order_id: order, amount, currency: "INR", status: "captured", notes } } } }, site, at);
}
const refund = (id, amount, rid = "rfnd_" + id) => upsertRefund(d.db, { id: rid, payment_id: id, amount, currency: "INR", status: "processed" }, MNP_HOST);

beforeEach(() => {
  d = makeD1(); calls = 0; answer = () => json({ paid: true, payment: {} });
  env = { DB: d.db, MNP_BASE_URL: "https://moneypenny.example", MNP_KEY_ID: "k", MNP_KEY_SECRET: "s" };
  globalThis.fetch = async (url) => (String(url).startsWith("https://moneypenny.example") ? (calls++, answer()) : json({ items: [] }));
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("Moneypenny double charge", () => {
  test("an accepted notice with refund_due gives no credit: listed, alerting, and closed by a full refund only", async () => {
    await paid("pay_A", { ref: "ord_1" });
    await queueCredit(env, d.db, "pay_A", NOW);
    expect(row("pay_A").status).toBe("sent");
    await paid("pay_B", { ref: "ord_2" });
    answer = () => json({ paid: true, credited: 0, payment: { refund_due_minor: 239900, refund_reason: "double_charge" } });
    await queueCredit(env, d.db, "pay_B", NOW);
    expect(row("pay_B")).toEqual({ status: "dead", last_error: "double_charge" });
    expect((await refundsDue(d.db)).map((r) => [r.rzp_payment_id, r.due_minor])).toEqual([["pay_B", 239900]]);
    expect((await runCreditOutbox(env, d.db, NOW)).dead_total).toBe(1);
    await refund("pay_B", 100000, "rfnd_part");
    expect((await refundsDue(d.db))[0].due_minor).toBe(139900);
    expect((await runCreditOutbox(env, d.db, NOW)).dead_total).toBe(1);
    await refund("pay_B", 139900, "rfnd_rest");
    await refund("pay_B", 139900, "rfnd_rest"); // the same notice twice
    expect(await refundsDue(d.db)).toEqual([]);
    const before = calls;
    expect((await runCreditOutbox(env, d.db, NOW, 25, { requeue: true })).dead_total).toBe(0);
    expect(calls).toBe(before); // never sent again
  });

  test("the dead-row list and the status route drop a double charge once it is refunded in full, as the run count does", async () => {
    await paid("pay_A", { ref: "ord_1" });
    answer = () => json({ paid: true, credited: 0, payment: { refund_due_minor: 239900, refund_reason: "double_charge" } });
    await queueCredit(env, d.db, "pay_A", NOW);
    const open = (st) => [st.dead_total, st.dead_rows.map((r) => r.rzp_payment_id)];
    expect(open(await creditOutboxStatus(d.db))).toEqual([1, ["pay_A"]]);
    expect(open(await runCreditOutbox(env, d.db, NOW))).toEqual([1, ["pay_A"]]);
    await refund("pay_A", 239900);
    expect(open(await creditOutboxStatus(d.db))).toEqual([0, []]);
    expect(open(await runCreditOutbox(env, d.db, NOW))).toEqual([0, []]);
  });

  test("a second payment on the same order (refused order_already_paid) is listed; the credited one is not", async () => {
    await paid("pay_A", { ref: "ord_1" });
    await queueCredit(env, d.db, "pay_A", NOW);
    await paid("pay_B", { ref: "ord_1", at: NOW - 30_000 });
    answer = () => json({ ok: false, error: { code: "order_already_paid" } }, 409);
    await queueCredit(env, d.db, "pay_B", NOW);
    expect((await refundsDue(d.db)).map((r) => r.rzp_payment_id)).toEqual(["pay_B"]);
  });
});

describe("other websites and the report", () => {
  test("the later payment of one reference is listed; tests, single and refunded payments are not", async () => {
    await paid("pay_1", { site: BINGO, ref: "g1", at: NOW - 90_000 });
    await paid("pay_2", { site: BINGO, ref: "g1", at: NOW - 60_000 });
    await paid("pay_3", { site: BINGO, ref: "g2" });
    await paid("pay_t1", { site: BINGO, ref: "t", test: true, amount: 100 });
    await paid("pay_t2", { site: BINGO, ref: "t", test: true, amount: 100 });
    expect((await refundsDue(d.db)).map((r) => r.rzp_payment_id)).toEqual(["pay_2"]);
    const rep = await buildReport(env, "monthly");
    expect(rep.subject.startsWith("REFUND DUE (1) - ")).toBe(true);
    expect(rep.markdown).toContain("pay_2");
    expect(rep.markdown).toContain("dashboard.razorpay.com");
    await refund("pay_2", 239900);
    expect(await refundsDue(d.db)).toEqual([]);
    expect((await buildReport(env, "monthly")).subject.startsWith("Ledger report")).toBe(true);
  });
});
