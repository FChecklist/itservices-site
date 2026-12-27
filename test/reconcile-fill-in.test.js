// Why this file exists (project IT_SERVICES, 2026-12-23): it closes the evidence for ChatGPT audit risk 2 (payment safeguards) for the 30-minute comparison with Razorpay,
// POST /api/pay/reconcile (functions/api/pay/reconcile.js). The older tests only check "ok" and the receipt count. These check that the FEE, TAX and REFUND figures
// are really filled in from Razorpay's side, that a fee is never wiped, and that running it twice changes nothing.
// TEST mode only: keys are made-up test values, Razorpay is a stand-in served by a replaced fetch (address ".invalid"), nothing leaves this machine
// (no Razorpay, no Moneypenny, no e-mail). Real migrations run in an in-memory SQLite. Run: bun test
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { makeD1 } from "./d1-sqlite.js";
import { onRequestPost as reconcileRoute } from "../functions/api/pay/reconcile.js";

const SITE = "corporate-bingo.pages.dev", RK = "test_recon_key";
const T0 = 1_700_000_000;

let d, env, rzp, refunds, strays, realFetch = globalThis.fetch;
const row = (sql, ...a) => d.raw.query(sql).get(...a);
const rows = (sql, ...a) => d.raw.query(sql).all(...a);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  d = makeD1(); rzp = new Map(); refunds = []; strays = [];
  env = { DB: d.db, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_key_secret", RECONCILE_KEY: RK, RAZORPAY_BASE_URL: "https://razorpay.invalid/v1" }; // no Resend key: no e-mail can go
  globalThis.fetch = async (url) => {
    url = String(url);
    if (url.startsWith("https://razorpay.invalid/v1/payments?")) return json({ items: [...rzp.values()] });
    if (url.startsWith("https://razorpay.invalid/v1/refunds?")) return json({ items: refunds });
    strays.push(url); throw new Error("no network in tests: " + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; expect(strays).toEqual([]); }); // only the stand-in Razorpay was ever called

/** A payment as Razorpay's list answers it. fee / tax / amount_refunded are left out when not given, as Razorpay does before they are known. */
const rzpPay = (o = {}) => ({ id: "pay_TEST1", order_id: "order_TEST1", amount: 239900, currency: "INR", status: "captured", method: "upi", created_at: T0, notes: { site: SITE, product: "corporate_bingo", variation: "bingo_pack_100", payment_ref: "ref_1" }, ...o });
const rzpRefund = (o = {}) => ({ id: "rfnd_TEST1", payment_id: "pay_TEST1", amount: 5000, currency: "INR", status: "processed", created_at: T0 + 100, ...o });
/** A payment already in the central ledger (as an earlier webhook or verify call would have filed it). */
const filed = (o = {}) => {
  const r = { rzp_payment_id: "pay_TEST1", rzp_order_id: "order_TEST1", site: SITE, status: "paid", currency: "INR", amount_minor: 239900, created_ms: T0 * 1000, captured_ms: T0 * 1000, updated_ms: 1, fee_minor: null, tax_minor: null, refunded_minor: 0, reconciled_ms: null, ...o };
  const cols = Object.keys(r);
  d.raw.query(`INSERT INTO payment(${cols.join(",")}) VALUES(${cols.map(() => "?").join(",")})`).run(...Object.values(r));
};
const run = async () => { const res = await reconcileRoute({ request: new Request("https://x/api/pay/reconcile?days=1", { method: "POST", headers: { "x-reconcile-key": RK } }), env }); return { status: res.status, body: await res.json() }; };
const pay1 = () => row("SELECT status, amount_minor, fee_minor, tax_minor, refunded_minor, reconciled_ms, updated_ms FROM payment WHERE rzp_payment_id='pay_TEST1'");

describe("gap 5: reconcile fills in fee, tax and refunds", () => {
  test("the route is closed without the key and says nothing; with the key it runs against the stand-in only", async () => {
    const res = await reconcileRoute({ request: new Request("https://x/api/pay/reconcile", { method: "POST", headers: { "x-reconcile-key": "wrong" } }), env });
    expect(res.status).toBe(404);
    expect((await run()).status).toBe(200);
  });

  test("fee and tax missing in the ledger are filled from Razorpay; nothing new is 'filed', the payment stays paid and its amount is untouched", async () => {
    filed();
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863 }));
    const { status, body } = await run();
    expect(status).toBe(200);
    expect(body).toMatchObject({ ok: true, seen: 1, filed: 0, refunds: 0, unassigned: 0, amount_mismatch: 0 });
    const p = pay1();
    expect(p).toMatchObject({ status: "paid", amount_minor: 239900, fee_minor: 5660, tax_minor: 863, refunded_minor: 0 });
    expect(p.reconciled_ms).toBeGreaterThan(0);        // stamped as compared with Razorpay
    expect(row("SELECT razorpay_seen, filed FROM recon_run")).toEqual({ razorpay_seen: 1, filed: 0 });
  });

  test("a second run changes nothing: the row is not touched again once its fee is known", async () => {
    filed();
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863 }));
    await run();
    d.raw.query("UPDATE payment SET updated_ms=777").run();  // a marker: any further write by reconcile would overwrite it
    const again = await run();
    expect(again.body).toMatchObject({ ok: true, filed: 0 });
    expect(pay1()).toMatchObject({ fee_minor: 5660, tax_minor: 863, updated_ms: 777 });
    expect(row("SELECT COUNT(*) AS n FROM payment").n).toBe(1);
    expect(row("SELECT COUNT(*) AS n FROM recon_run").n).toBe(2);
  });

  test("a payment Razorpay shows but the ledger never got (webhook lost) is filed WITH its fee and tax, and the answer counts it", async () => {
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863 }));
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, seen: 1, filed: 1 });
    expect(pay1()).toMatchObject({ status: "paid", amount_minor: 239900, fee_minor: 5660, tax_minor: 863, refunded_minor: 0 });
    expect(row("SELECT site, site_payment_ref, currency FROM payment")).toEqual({ site: SITE, site_payment_ref: "ref_1", currency: "INR" });
  });

  test("refund fill-in: a refund Razorpay shows but the ledger missed (webhook lost) is filed as a refund row and raises refunded_minor", async () => {
    filed({ fee_minor: 5660, tax_minor: 863 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, amount_refunded: 5000, refund_status: "partial" }));
    refunds.push(rzpRefund());
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, filed: 0, refunds: 1 });
    expect(pay1()).toMatchObject({ status: "paid", amount_minor: 239900, refunded_minor: 5000 });
    expect(rows("SELECT rzp_refund_id, rzp_payment_id, site, currency, amount_minor, status FROM refund")).toEqual([{ rzp_refund_id: "rfnd_TEST1", rzp_payment_id: "pay_TEST1", site: SITE, currency: "INR", amount_minor: 5000, status: "processed" }]);
  });

  test("refund fill-in from the payment itself: Razorpay's refunded total raises refunded_minor even when its refund list shows no row for it (no refund row is invented)", async () => {
    filed({ fee_minor: 5660, tax_minor: 863 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, amount_refunded: 5000 })); // refunds list stays empty, e.g. the refund is older than the days asked for
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, filed: 0, refunds: 0 });
    expect(pay1()).toMatchObject({ status: "paid", refunded_minor: 5000 });
    expect(row("SELECT COUNT(*) AS n FROM refund").n).toBe(0);
  });

  test("refund fill-in is safe to repeat: the same refund seen on a second run is still one row and the total is not doubled", async () => {
    filed({ fee_minor: 5660, tax_minor: 863 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, amount_refunded: 5000 }));
    refunds.push(rzpRefund());
    await run(); await run();
    expect(row("SELECT COUNT(*) AS n FROM refund").n).toBe(1);
    expect(pay1().refunded_minor).toBe(5000);
  });

  test("two part-refunds in Razorpay's refund list are summed into refunded_minor", async () => {
    filed({ fee_minor: 5660, tax_minor: 863 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, amount_refunded: 8000 }));
    refunds.push(rzpRefund({ id: "rfnd_A", amount: 5000 }), rzpRefund({ id: "rfnd_B", amount: 3000 }));
    const { body } = await run();
    expect(body.refunds).toBe(2);
    expect(row("SELECT COUNT(*) AS n FROM refund").n).toBe(2);
    expect(pay1().refunded_minor).toBe(8000);
  });

  test("a fully refunded payment (Razorpay status 'refunded') that was never filed is filed as 'paid' with its fee, tax and refunded_minor = amount", async () => {
    rzp.set("pay_TEST1", rzpPay({ status: "refunded", fee: 5660, tax: 863, amount_refunded: 239900, refund_status: "full" }));
    refunds.push(rzpRefund({ amount: 239900 }));
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, filed: 1, refunds: 1 });
    expect(pay1()).toMatchObject({ status: "paid", amount_minor: 239900, fee_minor: 5660, tax_minor: 863, refunded_minor: 239900 });
    expect(row("SELECT amount_minor, status FROM refund")).toEqual({ amount_minor: 239900, status: "processed" });
  });

  test("a fee already in the ledger is never wiped: a refund fill-in from a Razorpay answer that shows no fee keeps the fee, tax and compared-time", async () => {
    filed({ fee_minor: 5660, tax_minor: 863, reconciled_ms: 4242 });
    rzp.set("pay_TEST1", rzpPay({ amount_refunded: 5000 })); // no fee, no tax in this answer
    refunds.push(rzpRefund());
    await run();
    expect(pay1()).toMatchObject({ fee_minor: 5660, tax_minor: 863, reconciled_ms: 4242, refunded_minor: 5000 });
  });

  test("refunded_minor never goes down: a Razorpay answer that shows less refunded than the ledger has leaves the ledger figure alone", async () => {
    filed({ fee_minor: 5660, tax_minor: 863, refunded_minor: 5000 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, amount_refunded: 0 }));
    await run();
    expect(pay1().refunded_minor).toBe(5000);
  });

  test("a refund of a payment the ledger does not hold is skipped: no refund row, and it is not counted", async () => {
    refunds.push(rzpRefund({ id: "rfnd_ORPHAN", payment_id: "pay_NOT_FILED" }));
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, refunds: 0 });
    expect(row("SELECT COUNT(*) AS n FROM refund").n).toBe(0);
  });

  test("a Razorpay payment with no website tag is reported as unassigned and is NOT filed (so no fee or refund is invented for it)", async () => {
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863, notes: [] })); // Razorpay answers [] when there are no notes
    const { body } = await run();
    expect(body).toMatchObject({ ok: true, seen: 1, filed: 0, unassigned: 1 });
    expect(row("SELECT COUNT(*) AS n FROM payment").n).toBe(0);
  });

  test("an amount that differs between Razorpay and the ledger is reported as a mismatch, and the ledger amount is not overwritten", async () => {
    filed({ amount_minor: 100 });
    rzp.set("pay_TEST1", rzpPay({ fee: 5660, tax: 863 }));
    const { body } = await run();
    expect(body.amount_mismatch).toBe(1);
    expect(JSON.parse(row("SELECT amount_mismatch FROM recon_run").amount_mismatch)).toEqual([{ id: "pay_TEST1", ledger: 100, razorpay: 239900 }]);
    expect(pay1().amount_minor).toBe(100);             // reconcile reports it; it does not silently rewrite the money figure
  });

  test("Razorpay refusing the request answers 502 with the counts so far, and writes no recon_run row", async () => {
    globalThis.fetch = async () => json({ error: { description: "test stand-in refuses" } }, 500);
    const { status, body } = await run();
    expect(status).toBe(502);
    expect(body).toMatchObject({ error: "test stand-in refuses", seen: 0, filed: 0 });
    expect(row("SELECT COUNT(*) AS n FROM recon_run").n).toBe(0);
  });
});
