// Why this file exists (project IT_SERVICES, 2026-12-23): it closes the evidence for ChatGPT audit risk 2 (payment safeguards) for DISPUTES (chargebacks).
// A lost dispute is money taken back, yet upsertDispute (functions/_central.js) had no test of its own. These tests send Razorpay-shaped dispute messages to
// POST /api/pay/webhook and check the dispute row, the profit and loss, the owner report, the "waiting for a reply" list, the block on the Moneypenny credit push and the commission route.
// They describe what the code does TODAY and change nothing in functions/. Where today's behaviour looks risky, the test name starts with "TODAY:" and says so plainly.
// TEST mode only: made-up secrets, ".invalid" stand-in addresses, fetch replaced, in-memory SQLite from the real migrations. No Razorpay, Moneypenny or e-mail call is possible. Run: bun test
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { createHmac } from "node:crypto";
import { makeD1 } from "./d1-sqlite.js";
import { MNP_HOST } from "../functions/_lib.js";
import { onRequestPost as webhookRoute } from "../functions/api/pay/webhook.js";
import { onRequestPost as commissionRoute } from "../functions/api/pay/commission.js";
import { onRequestPost as outboxRoute } from "../functions/api/pay/credit-outbox-run.js";
import { buildReport } from "../functions/_report.js";

const WH = "test_webhook_secret", RK = "test_recon_key";
const SITE = "corporate-bingo.pages.dev";            // a game with a webhook address
const TAMBOLA = "corporate-tambola.pages.dev";       // the default site of the webhook route
const T0 = 1_700_000_000;                            // fixed Razorpay-style time in seconds
const signWith = (secret, raw) => createHmac("sha256", secret).update(raw).digest("hex");
const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");

let d, env, hooks, mnp, strays, realFetch = globalThis.fetch;
const realNow = Date.now;
const row = (sql, ...a) => d.raw.query(sql).get(...a);
const rows = (sql, ...a) => d.raw.query(sql).all(...a);
const count = (table) => row(`SELECT COUNT(*) AS n FROM ${table}`).n;
const calls = (host = SITE) => hooks.calls.filter((c) => c.host === host);
/** Runs fn with the clock stopped at ms (the webhook stamps rows with Date.now()). */
const at = async (ms, fn) => { Date.now = () => ms; try { return await fn(); } finally { Date.now = realNow; } };

function setup() {
  d = makeD1();
  d.raw.query("UPDATE site SET webhook_url='https://hook.invalid/' || host WHERE webhook_url IS NOT NULL").run(); // every website address points at an unreachable stand-in
  env = { DB: d.db, RAZORPAY_WEBHOOK_SECRET: WH, RECONCILE_KEY: RK, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_key_secret", RAZORPAY_BASE_URL: "https://razorpay.invalid/v1",
          MNP_BASE_URL: "https://moneypenny.invalid", MNP_KEY_ID: "mk_test", MNP_KEY_SECRET: "test_mnp_secret" };
  hooks = { calls: [] }; mnp = { calls: [], down: false }; strays = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith("https://hook.invalid/")) { hooks.calls.push({ host: url.slice("https://hook.invalid/".length), headers: init.headers }); return new Response("{}", { status: 200, headers: { "content-type": "application/json" } }); }
    if (url.startsWith("https://moneypenny.invalid/")) { if (mnp.down) throw new Error("connection refused"); mnp.calls.push({ url }); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } }); }
    if (url.startsWith("https://razorpay.invalid/v1/payments?")) return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }); // the owner report asks for Razorpay's own figures
    strays.push(url); throw new Error("no network in tests: " + url);
  };
}
beforeEach(setup);
afterEach(() => { globalThis.fetch = realFetch; Date.now = realNow; expect(strays).toEqual([]); }); // only stand-ins were ever called

/** One Razorpay payment, as it appears inside a webhook message. */
const pay = (o = {}) => ({ id: "pay_TEST1", order_id: "order_TEST1", amount: 239900, currency: "INR", status: "captured", method: "upi", fee: 5660, tax: 863, amount_refunded: 0, created_at: T0, notes: { site: SITE, product: "corporate_bingo", variation: "bingo_pack_100", payment_ref: "ref_1" }, ...o });
const captured = (id = "evt_cap_1", p = pay()) => ({ id, event: "payment.captured", created_at: T0, payload: { payment: { entity: p } } });
/** One Razorpay dispute entity (shape from Razorpay's public webhook docs for payment.dispute.*). */
const dispute = (o = {}) => ({ id: "disp_TEST1", payment_id: "pay_TEST1", amount: 239900, currency: "INR", amount_deducted: 0, reason_code: "GOODS_SERVICES_NOT_PROVIDED", reason_description: "Test dispute reason", respond_by: T0 + 7 * 86400, status: "open", phase: "chargeback", created_at: T0 + 200, ...o });
const disputeEvent = (id, event, dp = dispute(), p = pay()) => ({ id, event, created_at: T0 + 300, payload: { ...(p ? { payment: { entity: p } } : {}), dispute: { entity: dp } } });
const lost = (o = {}) => disputeEvent("evt_lost", "payment.dispute.lost", dispute({ status: "lost", amount_deducted: 239900, ...o }));
const refundEvent = (id, amount) => ({ id, event: "refund.processed", created_at: T0 + 400, payload: { payment: { entity: pay({ amount_refunded: amount }) }, refund: { entity: { id: "rfnd_TEST1", payment_id: "pay_TEST1", amount, currency: "INR", status: "processed", created_at: T0 + 400 } } } });
/** Sends a message to the real route exactly as Razorpay would. sig: undefined = a correct signature, a string = that signature. */
async function send(ev, { sig, eventId = ev.id } = {}) {
  const raw = JSON.stringify(ev), headers = {};
  if (eventId) headers["x-razorpay-event-id"] = eventId;
  headers["x-razorpay-signature"] = sig === undefined ? signWith(WH, raw) : sig;
  return webhookRoute({ request: new Request("https://x/api/pay/webhook", { method: "POST", headers, body: raw }), env });
}
const issues = (name) => rows("SELECT issue, site, ids FROM ledger_issues WHERE issue=?", name);

describe("a dispute message is filed", () => {
  test("a dispute.created message for a known payment files one complete dispute row under the payment's own site and passes the message on", async () => {
    await send(captured());
    const res = await send(disputeEvent("evt_d1", "payment.dispute.created"));
    expect(res.status).toBe(200);
    expect(rows("SELECT * FROM dispute")).toEqual([{ rzp_dispute_id: "disp_TEST1", rzp_payment_id: "pay_TEST1", site: SITE, currency: "INR", amount_minor: 239900, amount_deducted_minor: 0, reason_code: "GOODS_SERVICES_NOT_PROVIDED", reason_description: "Test dispute reason", phase: "chargeback", status: "open", respond_by_ms: (T0 + 7 * 86400) * 1000, created_ms: (T0 + 200) * 1000, updated_ms: expect.any(Number) }]);
    expect(row("SELECT status, refunded_minor FROM payment")).toEqual({ status: "paid", refunded_minor: 0 }); // a dispute does not touch the payment row
    expect(calls().length).toBe(2);                        // the capture and the dispute were both passed on
  });

  test("the same dispute moves forward on ONE row (open -> under_review -> lost); the reason, deadline, start time and original amount stay as first filed", async () => {
    await send(captured());
    await send(disputeEvent("evt_d1", "payment.dispute.created"));
    await send(disputeEvent("evt_d2", "payment.dispute.under_review", dispute({ status: "under_review", phase: "chargeback" })));
    expect(row("SELECT status FROM dispute").status).toBe("under_review");
    await send(lost({ phase: "arbitration", reason_description: "changed text", respond_by: T0 + 99, amount: 1 }));
    expect(count("dispute")).toBe(1);
    expect(row("SELECT status, phase, amount_deducted_minor, amount_minor, reason_description, respond_by_ms, created_ms FROM dispute")).toEqual({ status: "lost", phase: "arbitration", amount_deducted_minor: 239900, amount_minor: 239900, reason_description: "Test dispute reason", respond_by_ms: (T0 + 7 * 86400) * 1000, created_ms: (T0 + 200) * 1000 });
  });

  test("a won dispute keeps amount_deducted at 0", async () => {
    await send(captured());
    await send(disputeEvent("evt_d1", "payment.dispute.created"));
    await send(disputeEvent("evt_d3", "payment.dispute.won", dispute({ status: "won" })));
    expect(row("SELECT status, amount_deducted_minor FROM dispute")).toEqual({ status: "won", amount_deducted_minor: 0 });
  });

  test("the same dispute message sent again, under the same or a new event id, is still one row", async () => {
    await send(captured());
    const ev = disputeEvent("evt_d1", "payment.dispute.created");
    await send(ev); await send(ev); await send({ ...ev, id: "evt_d1_manual_retry" });
    expect(count("dispute")).toBe(1);
  });

  test("a dispute entity with no id, or no payment_id, is ignored without an error", async () => {
    await send(captured());
    expect((await send(disputeEvent("evt_x1", "payment.dispute.created", dispute({ id: undefined })))).status).toBe(200);
    expect((await send(disputeEvent("evt_x2", "payment.dispute.created", dispute({ payment_id: undefined })))).status).toBe(200);
    expect(count("dispute")).toBe(0);
    expect(row("SELECT status FROM payment").status).toBe("paid");
  });

  test("a bare-minimum dispute entity (only id and payment_id) is still filed, with zeros, empty fields and the time it arrived", async () => {
    await send(captured());
    const arrived = T0 * 1000 + 5000;
    await at(arrived, () => send(disputeEvent("evt_min", "payment.dispute.created", { id: "disp_MIN", payment_id: "pay_TEST1" })));
    expect(row("SELECT amount_minor, amount_deducted_minor, reason_code, phase, status, respond_by_ms, created_ms, updated_ms FROM dispute")).toEqual({ amount_minor: 0, amount_deducted_minor: 0, reason_code: null, phase: null, status: null, respond_by_ms: null, created_ms: arrived, updated_ms: arrived });
  });

  test("a dispute message with a WRONG signature files nothing (no dispute row, no payment row), so a forged chargeback cannot reach the books; it is passed on for the website to check", async () => {
    const res = await send(disputeEvent("evt_forged", "payment.dispute.lost", dispute({ status: "lost", amount_deducted: 239900 })), { sig: "0".repeat(64) });
    expect(res.status).toBe(200);                          // the (stand-in) website's own answer
    expect(count("dispute")).toBe(0);
    expect(count("payment")).toBe(0);
    expect(rows("SELECT * FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([]);
    expect(row("SELECT signature_ok, outcome FROM webhook_log")).toEqual({ signature_ok: 0, outcome: "bad signature here" });
    expect(calls().length).toBe(1);
  });

  test("TODAY: a dispute message with NO payment part is filed and passed on under the DEFAULT site (Tambola), not under the site that owns the payment", async () => {
    await send(captured());                                // the payment belongs to SITE
    await send(disputeEvent("evt_d_nopay", "payment.dispute.created", dispute(), null)); // Razorpay's own samples carry the payment part, so this is a corner case
    expect(row("SELECT site FROM dispute").site).toBe(TAMBOLA);
    expect(calls(TAMBOLA).length).toBe(1);
    expect(calls(SITE).length).toBe(1);                    // only the earlier capture went to the game
  });
});

describe("what the books do with a dispute", () => {
  test("an open or under-review dispute is a ledger problem 'dispute_open_needs_reply'; won, lost and closed are not; moving to won clears it", async () => {
    await send(captured());
    await send(disputeEvent("evt_d1", "payment.dispute.created"));
    expect(issues("dispute_open_needs_reply")).toEqual([{ issue: "dispute_open_needs_reply", site: SITE, ids: "disp_TEST1" }]);
    await send(disputeEvent("evt_d2", "payment.dispute.under_review", dispute({ status: "under_review" })));
    expect(issues("dispute_open_needs_reply").length).toBe(1);
    await send(disputeEvent("evt_d3", "payment.dispute.won", dispute({ status: "won" })));
    expect(issues("dispute_open_needs_reply")).toEqual([]);
    for (const [i, status] of ["lost", "closed"].entries()) { await send(disputeEvent("evt_s" + i, "payment.dispute." + status, dispute({ status, amount_deducted: 0 }))); expect(issues("dispute_open_needs_reply")).toEqual([]); }
  });

  test("a LOST dispute with an amount taken back is an expense line 'dispute_lost' in the profit and loss; open, won, or lost with nothing deducted add no line", async () => {
    await send(captured());
    await send(disputeEvent("evt_d1", "payment.dispute.created"));
    await send(disputeEvent("evt_d3", "payment.dispute.won", dispute({ status: "won" })));
    await send(lost({ amount_deducted: 0 }));              // lost, but nothing deducted (yet)
    expect(rows("SELECT * FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([]);
    await send(lost());
    expect(rows("SELECT line_type, direction, site, currency, amount, rzp_payment_id, own_id, status FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([{ line_type: "dispute_lost", direction: "out", site: SITE, currency: "INR", amount: 2399, rzp_payment_id: "pay_TEST1", own_id: "disp_TEST1", status: "lost" }]);
  });

  test("TODAY: a lost dispute on a PAYMENT TEST still lands in the profit and loss as an expense, although the test's sale (and its refund) are left out", async () => {
    await send(captured("evt_t1", pay({ amount: 100, notes: { site: SITE, product: "corporate_bingo", is_test: "1", payment_ref: "t1" } })));
    await send(disputeEvent("evt_t2", "payment.dispute.lost", dispute({ amount: 100, status: "lost", amount_deducted: 100 }), pay({ amount: 100, notes: { site: SITE, is_test: "1" } })));
    expect(row("SELECT is_test FROM payment").is_test).toBe(1);
    expect(rows("SELECT * FROM pnl_lines WHERE line_type='sale'")).toEqual([]);   // the test is not revenue...
    expect(rows("SELECT amount FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([{ amount: 1 }]); // ...but its lost dispute is an expense
  });

  test("the owner report lists a dispute that waits for a reply, with its reason and amount, in two places; once won, both lists are clear of it", async () => {
    await send(captured());
    await send(disputeEvent("evt_d1", "payment.dispute.created"));
    const waiting = async () => (await buildReport(env, "monthly", Date.now())).markdown;
    let md = await waiting();
    const sec = md.split("## B. Disputes waiting for a reply")[1].split("\n## ")[0];
    expect(sec).toContain("disp_TEST1");
    expect(sec).toContain("Corporate Bingo");
    expect(sec).toContain("chargeback");
    expect(sec).toContain("₹2,399.00");
    expect(sec).toContain("Test dispute reason");
    expect(md.split("## Ledger problems")[1].split("\n## ")[0]).toContain("dispute_open_needs_reply");
    await send(disputeEvent("evt_d3", "payment.dispute.won", dispute({ status: "won" })));
    md = await waiting();
    expect(md.split("## B. Disputes waiting for a reply")[1].split("\n## ")[0]).not.toContain("disp_TEST1");
    expect(md.split("## Ledger problems")[1].split("\n## ")[0]).not.toContain("dispute_open_needs_reply");
  });

  test("TODAY: the SAME lost dispute gives TWO different 'Net cash' figures in one owner report: the monthly profit and loss subtracts it, the financial-year table (view pnl_summary) does not", async () => {
    const t = T0 * 1000 + 3600_000;                       // everything happens in one month and one financial year
    await at(t, async () => { await send(captured()); await send(lost()); });
    // the same facts, straight from the view: net_cash ignores the lost dispute, net_after_accrued (no commission here) includes it
    expect(row("SELECT revenue, gateway_fee, gateway_tax, net_cash, net_after_accrued FROM pnl_summary")).toEqual({ revenue: 2399, gateway_fee: 47.97, gateway_tax: 8.63, net_cash: 2342.4, net_after_accrued: -56.6 });
    const md = (await buildReport(env, "monthly", t + 3600_000)).markdown;
    const cells = (line) => line.split("|").map((c) => c.trim()).slice(1, -1);
    const find = (heading) => cells(md.split(heading)[1].split("\n## ")[0].split("\n").find((l) => l.startsWith("| Corporate Bingo |")));
    const month = find("## B. Profit and loss"), fy = find("## B. Financial year");
    const NET_CASH = 8;                                   // column index of "Net cash" in both tables
    expect(month[NET_CASH]).toBe("₹-56.60");              // revenue - fee - GST - the lost dispute
    expect(fy[NET_CASH]).toBe("₹2,342.40");               // revenue - fee - GST only: the lost dispute is missing
    expect(month.join(" ")).not.toMatch(/dispute/i);      // and neither table has a "lost disputes" column to show where the money went
  });
});

describe("a dispute and the credit push to Moneypenny", () => {
  const mnpOrder = () => d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms,game_id) VALUES('order_TEST1',?,'sales','credits_3400','ord_TEST','org@example.com','INR',239900,'created',1,'G1')").run(MNP_HOST);
  const mnpPay = () => pay({ notes: { site: MNP_HOST, game_id: "G1" } });
  const run = (q = "") => outboxRoute({ request: new Request("https://x/api/pay/credit-outbox-run" + q, { method: "POST", headers: { "x-reconcile-key": RK } }), env });
  const dispute4 = (status) => disputeEvent("evt_" + status, "payment.dispute." + status, dispute({ status, amount_deducted: status === "lost" ? 239900 : 0 }), mnpPay());

  test("a dispute that arrives before the push (Moneypenny was down) stops the credits for good: the row goes dead, nothing is pushed, a re-queue does not push it, and the run raises the alert", async () => {
    mnpOrder(); mnp.down = true;
    await send(captured("evt_cap_mnp", mnpPay()));
    expect(row("SELECT status, attempts FROM credit_outbox")).toEqual({ status: "pending", attempts: 1 });
    await send(dispute4("open"));                          // the dispute reaches us through the webhook, not by hand
    mnp.down = false;
    d.raw.query("UPDATE credit_outbox SET next_ms=0").run();
    const res = await run();
    expect(mnp.calls.length).toBe(0);
    expect(row("SELECT status, last_error FROM credit_outbox")).toEqual({ status: "dead", last_error: "refunded_or_disputed" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, alert: "credit_push_dead", dead_total: 1 });
    expect((await run("?requeue=1")).status).toBe(503);
    expect(mnp.calls.length).toBe(0);
  });

  test("whatever the dispute's status (even already won, or closed), it still blocks the push: a person decides", async () => {
    for (const status of ["open", "under_review", "won", "lost", "closed"]) {
      setup(); mnpOrder(); mnp.down = true;
      await send(captured("evt_cap_mnp", mnpPay()));
      await send(dispute4(status));
      mnp.down = false; d.raw.query("UPDATE credit_outbox SET next_ms=0").run();
      await run();
      expect([status, row("SELECT status FROM credit_outbox").status, mnp.calls.length]).toEqual([status, "dead", 0]);
    }
  });

  test("a dispute that arrives AFTER the credits were pushed does not call Moneypenny and leaves the row 'sent' (a person acts, see docs/REFUNDS.md)", async () => {
    mnpOrder();
    await send(captured("evt_cap_mnp", mnpPay()));
    expect(mnp.calls.length).toBe(1);
    expect(row("SELECT status FROM credit_outbox").status).toBe("sent");
    await send(dispute4("lost"));
    await run();
    expect(mnp.calls.length).toBe(1);                      // still only the one push
    expect(row("SELECT status FROM credit_outbox").status).toBe("sent");
    expect(count("dispute")).toBe(1);                      // but the dispute is on record, so the books and the owner report see it
  });
});

describe("a dispute and commission", () => {
  const commission = async () => { d.raw.query("UPDATE site SET key_hash=? WHERE host=?").run(await sha("test_site_key"), SITE); return commissionRoute({ request: new Request("https://x/api/pay/commission", { method: "POST", headers: { "x-site-key": "test_site_key" }, body: JSON.stringify({ site: SITE, site_ref: "c1", rzp_payment_id: "pay_TEST1", partner_code: "P1", amount_minor: 100, status: "accrued" }) }), env }); };

  test("TODAY: a commission is still accepted on a payment whose dispute was LOST, and the ledger problem list does not flag it; a FULL REFUND of the same payment is flagged", async () => {
    await send(captured());
    await send(lost());
    expect((await commission()).status).toBe(200);         // the route only asks "is it a paid sale"
    expect(row("SELECT status FROM payout").status).toBe("planned");
    expect(issues("commission_on_unpaid_or_refunded_payment")).toEqual([]);   // nothing flags the money taken back by the chargeback
    await send(refundEvent("evt_rf", 239900));
    expect(issues("commission_on_unpaid_or_refunded_payment").length).toBe(1); // the same payment, refunded in full, IS flagged
  });
});

describe("TODAY: a dispute's status can move BACKWARDS", () => {
  test("TODAY: an older dispute message that arrives late (a Razorpay retry) puts a LOST dispute back to 'open' and its deducted amount back to 0: the loss leaves the profit and loss and the dispute shows as 'waiting for a reply'", async () => {
    await send(captured());
    await send(lost());
    expect(rows("SELECT amount FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([{ amount: 2399 }]);
    await send(disputeEvent("evt_d1_late", "payment.dispute.created"));  // the 'created' message, delivered after 'lost'
    expect(row("SELECT status, amount_deducted_minor FROM dispute")).toEqual({ status: "open", amount_deducted_minor: 0 });
    expect(rows("SELECT * FROM pnl_lines WHERE line_type='dispute_lost'")).toEqual([]);
    expect(issues("dispute_open_needs_reply").length).toBe(1);
    // the payment row has the opposite protection: a late 'authorized' message cannot undo 'paid'
    await send({ id: "evt_late_auth", event: "payment.authorized", created_at: T0 - 60, payload: { payment: { entity: pay({ status: "authorized", fee: null, tax: null }) } } });
    expect(row("SELECT status FROM payment").status).toBe("paid");
  });

  test("TODAY: a lost dispute's date in the profit and loss is the time of the LAST message about it, so a repeated message moves the loss into a later month", async () => {
    const nov = Date.UTC(2026, 10, 30, 6, 0, 0), dec = Date.UTC(2026, 11, 2, 6, 0, 0);
    await at(nov, async () => { await send(captured()); await send(lost()); });
    expect(row("SELECT date_ms FROM pnl_lines WHERE line_type='dispute_lost'").date_ms).toBe(nov);
    await at(dec, () => send(lost(), { eventId: "evt_lost_again" }));      // Razorpay sends the same 'lost' message again
    expect(count("dispute")).toBe(1);
    expect(row("SELECT date_ms FROM pnl_lines WHERE line_type='dispute_lost'").date_ms).toBe(dec);
  });
});
