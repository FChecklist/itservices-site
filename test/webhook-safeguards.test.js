// Why this file exists (project IT_SERVICES, 2026-12-23): it closes the evidence for ChatGPT audit risk 2 (payment safeguards) for the central Razorpay webhook,
// POST /api/pay/webhook (functions/_central.js). Before today no test sent a wrong signature, a repeated event id, a refund event or a failing website to it.
// These tests only describe what the code does TODAY; they change nothing in functions/. Where today's behaviour looks risky, the test name says so plainly.
// TEST mode only: the secret below is a made-up test value, the website address is a ".invalid" stand-in, and fetch is replaced so nothing leaves this machine
// (no Razorpay, no Moneypenny, no e-mail). Real migrations run in an in-memory SQLite. Run: bun test
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { createHmac } from "node:crypto";
import { makeD1 } from "./d1-sqlite.js";
import { onRequestPost as webhookRoute } from "../functions/api/pay/webhook.js";

const WH = "test_webhook_secret";
const SITE = "corporate-bingo.pages.dev";            // a game with a webhook address, so there is somewhere to pass the message on to
const NO_HOOK_SITE = "rajat-agarwal-startup-coach.pages.dev"; // registered, but its webhook address is empty
const T0 = 1_700_000_000;                            // fixed Razorpay-style time in seconds, so rows are easy to compare
const signWith = (secret, raw) => createHmac("sha256", secret).update(raw).digest("hex");

let d, env, hooks, strays, realFetch = globalThis.fetch;
const row = (sql, ...a) => d.raw.query(sql).get(...a);
const rows = (sql, ...a) => d.raw.query(sql).all(...a);
const count = (table) => row(`SELECT COUNT(*) AS n FROM ${table}`).n;
const calls = (host = SITE) => hooks.calls.filter((c) => c.host === host);

beforeEach(() => {
  d = makeD1();
  // every website address in this test database points at a stand-in that cannot be reached from outside
  d.raw.query("UPDATE site SET webhook_url='https://hook.invalid/' || host WHERE webhook_url IS NOT NULL").run();
  env = { DB: d.db, RAZORPAY_WEBHOOK_SECRET: WH }; // no Razorpay key, no Resend key, no Moneypenny key: none of those can be called
  hooks = { calls: [], status: 200, down: false }; strays = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith("https://hook.invalid/")) {
      if (hooks.down) throw new Error("connection refused");
      hooks.calls.push({ host: url.slice("https://hook.invalid/".length), headers: init.headers, text: new TextDecoder().decode(init.body) });
      return new Response(JSON.stringify({ site_answer: hooks.status }), { status: hooks.status, headers: { "content-type": "application/json" } });
    }
    strays.push(url); throw new Error("no network in tests: " + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; expect(strays).toEqual([]); }); // nothing but the stand-in website was ever called

/** One Razorpay payment, as it appears inside a webhook message. */
const pay = (o = {}) => ({ id: "pay_TEST1", order_id: "order_TEST1", amount: 239900, currency: "INR", status: "captured", method: "upi", fee: 5660, tax: 863, amount_refunded: 0, created_at: T0, notes: { site: SITE, product: "corporate_bingo", variation: "bingo_pack_100", payment_ref: "ref_1" }, ...o });
const captured = (id = "evt_cap_1", p = pay()) => ({ id, event: "payment.captured", created_at: T0, payload: { payment: { entity: p } } });
const refundEntity = (o = {}) => ({ id: "rfnd_TEST1", payment_id: "pay_TEST1", amount: 100000, currency: "INR", status: "processed", created_at: T0 + 100, ...o });
const refundEvent = (id, rf = refundEntity(), p = null) => ({ id, event: "refund.processed", created_at: T0 + 100, payload: { ...(p ? { payment: { entity: p } } : {}), refund: { entity: rf } } });
/** Sends a message to the real route exactly as Razorpay would. sig: undefined = a correct signature, a string = that signature, null = no signature header at all. */
async function send(ev, { sig, eventId = ev.id, secret = WH, body } = {}) {
  const raw = body ?? JSON.stringify(ev);
  const headers = {}; if (eventId) headers["x-razorpay-event-id"] = eventId;
  if (sig !== null) headers["x-razorpay-signature"] = sig === undefined ? signWith(secret, raw) : sig;
  return webhookRoute({ request: new Request("https://x/api/pay/webhook", { method: "POST", headers, body: raw }), env });
}

describe("gap 1: a wrong x-razorpay-signature", () => {
  test("control: a correct signature is verified, filed in the ledger, logged as ok, and passed on", async () => {
    const res = await send(captured());
    expect(res.status).toBe(200);
    expect(row("SELECT status, amount_minor, fee_minor, site FROM payment WHERE rzp_payment_id='pay_TEST1'")).toEqual({ status: "paid", amount_minor: 239900, fee_minor: 5660, site: SITE });
    expect(row("SELECT signature_ok, outcome, forward_status FROM webhook_log")).toEqual({ signature_ok: 1, outcome: "passed on", forward_status: 200 });
    expect(calls().length).toBe(1);
  });

  test("TODAY: a wrong signature is NOT refused here; it is logged as unverified, nothing is filed, and the message is passed on untouched to the website to check again", async () => {
    const ev = captured(), raw = JSON.stringify(ev), bad = "0".repeat(64);
    const res = await send(ev, { sig: bad });
    expect(res.status).toBe(200);                       // this is the website's own answer, handed back; central itself did not refuse
    expect(count("payment")).toBe(0);                   // nothing unverified reaches the central ledger
    expect(count("refund")).toBe(0);
    expect(calls().length).toBe(1);                     // ...but the website is still told
    expect(calls()[0].text).toBe(raw);                  // the exact bytes, so the website can check the signature itself
    expect(calls()[0].headers["x-razorpay-signature"]).toBe(bad); // the wrong signature goes along unchanged
    expect(calls()[0].headers["x-razorpay-event-id"]).toBe("evt_cap_1");
    const log = rows("SELECT * FROM webhook_log");
    expect(log.length).toBe(1);
    expect(log[0]).toMatchObject({ signature_ok: 0, outcome: "bad signature here", forward_status: null, site: SITE, rzp_payment_id: "pay_TEST1" });
    expect(log[0].raw_body).toBeNull();                 // privacy rule: the message itself (e-mail, mobile, UPI id) is never stored
    expect(log[0].raw_sig).toBe(bad.slice(0, 12));      // only the first 12 characters of the signature are kept
  });

  test("the website's own refusal is what the caller gets: a website that answers 400 makes the central webhook answer 400", async () => {
    hooks.status = 400;
    const res = await send(captured(), { sig: "0".repeat(64) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ site_answer: 400 });
    expect(count("payment")).toBe(0);
  });

  test("every kind of wrong signature is treated the same: wrong secret, one character off, wrong letter case, wrong length, or a body changed after signing", async () => {
    const ev = captured(), raw = JSON.stringify(ev), right = signWith(WH, raw);
    const flipped = right.slice(0, -1) + (right.endsWith("0") ? "1" : "0");
    const tries = [
      { sig: signWith("some_other_secret", raw) },               // signed with a secret we do not hold
      { sig: flipped },                                          // one character off
      { sig: right.toUpperCase() },                              // right value, wrong letter case: still not equal
      { sig: "deadbeef" },                                       // far too short
      { sig: right + "00" },                                     // too long
      { sig: right, body: JSON.stringify({ ...ev, id: "evt_other" }) }, // good signature, but for a different body
    ];
    for (const [i, t] of tries.entries()) {
      const res = await send(ev, t);
      expect(res.status).toBe(200);                              // never a crash; the (stand-in) website answered
      expect(calls().length).toBe(i + 1);
      expect(count("payment")).toBe(0);
    }
    expect(rows("SELECT signature_ok, outcome FROM webhook_log").every((r) => r.signature_ok === 0 && r.outcome === "bad signature here")).toBe(true);
    expect(count("webhook_log")).toBe(tries.length);
  });

  test("a message with no signature header, or a blank one, is refused with 400 and nothing is logged or passed on", async () => {
    for (const sig of [null, " ", ""]) { // a blank header value reaches the code as "", the same as no header
      const res = await send(captured(), { sig });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "missing signature" });
    }
    expect(hooks.calls.length).toBe(0);
    expect(count("webhook_log")).toBe(0);
    expect(count("payment")).toBe(0);
  });

  test("TODAY: with no webhook secret set here, even a correctly signed message is 'unverified', is not filed, and is passed on", async () => {
    delete env.RAZORPAY_WEBHOOK_SECRET;
    const res = await send(captured());
    expect(res.status).toBe(200);
    expect(count("payment")).toBe(0);                  // so a missing secret silently stops the ledger being filled by webhook (reconcile is the backstop)
    expect(calls().length).toBe(1);
    expect(row("SELECT signature_ok, outcome FROM webhook_log")).toEqual({ signature_ok: 0, outcome: "no secret configured here" });
  });

  test("a wrong signature for a website with no webhook address answers 400 'bad signature' and is still logged", async () => {
    const ev = captured("evt_nohook", pay({ notes: { site: NO_HOOK_SITE } }));
    const res = await send(ev, { sig: "0".repeat(64) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "bad signature" });
    expect(hooks.calls.length).toBe(0);
    expect(row("SELECT signature_ok, site FROM webhook_log")).toEqual({ signature_ok: 0, site: NO_HOOK_SITE });
  });
});

describe("gap 2: the same event id twice, and the table event_seen", () => {
  test("TODAY: event_seen is never written, so a repeated event id is processed AGAIN and only the upserts keep the ledger at one row; the website is told twice", async () => {
    const ev = captured("evt_dup_1");
    const first = await send(ev), second = await send(ev);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.text()).not.toContain("duplicate"); // the 'duplicate' answer in _central.js is never reached in practice
    expect(count("event_seen")).toBe(0);                    // nothing in the code inserts into this table
    expect(count("payment")).toBe(1);                       // ON CONFLICT upsert: still one payment
    expect(row("SELECT status, amount_minor, fee_minor, refunded_minor, captured_ms FROM payment")).toEqual({ status: "paid", amount_minor: 239900, fee_minor: 5660, refunded_minor: 0, captured_ms: T0 * 1000 });
    expect(calls().length).toBe(2);                         // the website gets the duplicate too, so it must be safe to receive one twice
    expect(rows("SELECT rzp_event_id, forward_status FROM webhook_log")).toEqual([{ rzp_event_id: "evt_dup_1", forward_status: 200 }, { rzp_event_id: "evt_dup_1", forward_status: 200 }]);
  });

  test("the reading side works if a row ever exists: an event id already in event_seen is answered 'duplicate', not filed, not passed on, not logged", async () => {
    d.raw.query("INSERT INTO event_seen(rzp_event_id, first_ms, event, site) VALUES('evt_seen_1', 1, 'payment.captured', ?)").run(SITE); // by hand: no code path does this
    const res = await send(captured("evt_seen_1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, duplicate: "evt_seen_1" });
    expect(count("payment")).toBe(0);
    expect(hooks.calls.length).toBe(0);
    expect(count("webhook_log")).toBe(0);
  });

  test("a different event id for the same payment (a manual retry in Razorpay's dashboard) is also absorbed: one payment row", async () => {
    await send(captured("evt_a")); await send(captured("evt_b"));
    expect(count("payment")).toBe(1);
    expect(row("SELECT status FROM payment").status).toBe("paid");
  });

  test("TODAY: the audit log takes the event id from the message BODY, not from the x-razorpay-event-id header, so a body with no id is logged with a NULL event id", async () => {
    const { id, ...bodyWithoutId } = captured("evt_header_only");   // Razorpay's documented sample bodies carry no top-level id; the id travels in the header
    const res = await send(bodyWithoutId, { eventId: "evt_header_only" });
    expect(res.status).toBe(200);
    expect(row("SELECT rzp_event_id, event, signature_ok FROM webhook_log")).toEqual({ rzp_event_id: null, event: "payment.captured", signature_ok: 1 });
    expect(calls()[0].headers["x-razorpay-event-id"]).toBe("evt_header_only"); // the header itself is still passed on to the website
  });

  test("an older event arriving late (authorized, failed) cannot move a paid payment back", async () => {
    await send(captured("evt_1"));
    await send({ id: "evt_2", event: "payment.authorized", created_at: T0 - 60, payload: { payment: { entity: pay({ status: "authorized", fee: null, tax: null }) } } });
    await send({ id: "evt_3", event: "payment.failed", created_at: T0 - 30, payload: { payment: { entity: pay({ status: "failed", fee: null, tax: null }) } } });
    const p = row("SELECT status, captured_ms, fee_minor FROM payment");
    expect(p).toEqual({ status: "paid", captured_ms: T0 * 1000, fee_minor: 5660 }); // status, capture time and the fee all survive
  });
});

describe("gap 3: the refund webhook path", () => {
  test("a refund event for a known payment files the refund row and raises refunded_minor", async () => {
    await send(captured());
    const res = await send(refundEvent("evt_rf_1", refundEntity(), pay({ amount_refunded: 100000, refund_status: "partial" })));
    expect(res.status).toBe(200);
    expect(rows("SELECT * FROM refund")).toEqual([{ rzp_refund_id: "rfnd_TEST1", rzp_payment_id: "pay_TEST1", site: SITE, currency: "INR", amount_minor: 100000, status: "processed", created_ms: (T0 + 100) * 1000, updated_ms: expect.any(Number) }]);
    expect(row("SELECT status, amount_minor, refunded_minor FROM payment")).toEqual({ status: "paid", amount_minor: 239900, refunded_minor: 100000 });
    expect(calls().length).toBe(2);                    // the capture and the refund were both passed on
  });

  test("a refund message with only the refund part (no payment part) still sets refunded_minor, from the refund rows", async () => {
    await send(captured());
    const res = await send(refundEvent("evt_rf_2"));
    expect(res.status).toBe(200);
    expect(count("refund")).toBe(1);
    expect(row("SELECT refunded_minor FROM payment").refunded_minor).toBe(100000);
  });

  test("TODAY: a refund message with NO payment part is filed and passed on under the DEFAULT site (Tambola), not under the site that owns the payment", async () => {
    await send(captured());                               // the payment belongs to SITE (the game), found from its notes
    await send(refundEvent("evt_rf_nopaypart"));          // site can only come from payment/order notes, and this message has none
    expect(row("SELECT site FROM refund").site).toBe("corporate-tambola.pages.dev");
    expect(row("SELECT site, refunded_minor FROM payment")).toEqual({ site: SITE, refunded_minor: 100000 }); // the amount is still right
    expect(calls("corporate-tambola.pages.dev").length).toBe(1); // forwarded to Tambola's webhook...
    expect(calls(SITE).length).toBe(1);                          // ...and not to the game's (only the earlier capture went there)
  });

  test("two part-refunds add up; the same refund sent again, under the same or a new event id, is counted once", async () => {
    await send(captured());
    await send(refundEvent("evt_rf_a", refundEntity({ id: "rfnd_A", amount: 100000 })));
    await send(refundEvent("evt_rf_b", refundEntity({ id: "rfnd_B", amount: 50000 })));
    expect(row("SELECT refunded_minor FROM payment").refunded_minor).toBe(150000);
    await send(refundEvent("evt_rf_a", refundEntity({ id: "rfnd_A", amount: 100000 })));   // same event id again
    await send(refundEvent("evt_rf_a2", refundEntity({ id: "rfnd_A", amount: 100000 })));  // same refund, new event id
    expect(count("refund")).toBe(2);
    expect(row("SELECT refunded_minor FROM payment").refunded_minor).toBe(150000);         // never doubled
  });

  test("a refund's status moves forward on the same row (created -> processed), it does not add a second row", async () => {
    await send(captured());
    await send(refundEvent("evt_rf_c", refundEntity({ status: "created" })));
    expect(row("SELECT status FROM refund").status).toBe("created");
    await send(refundEvent("evt_rf_p", refundEntity({ status: "processed" })));
    expect(rows("SELECT status FROM refund")).toEqual([{ status: "processed" }]);
  });

  test("a full refund (Razorpay status 'refunded') keeps the ledger status 'paid' and shows the refund in refunded_minor = amount", async () => {
    await send(captured());
    await send(refundEvent("evt_rf_full", refundEntity({ amount: 239900 }), pay({ status: "refunded", amount_refunded: 239900, refund_status: "full" })));
    expect(row("SELECT status, amount_minor, refunded_minor FROM payment")).toEqual({ status: "paid", amount_minor: 239900, refunded_minor: 239900 });
  });

  test("a late payment message that still says 'nothing refunded' cannot erase a refund (refunded_minor only goes up)", async () => {
    await send(captured());
    await send(refundEvent("evt_rf_d", refundEntity(), pay({ amount_refunded: 100000 })));
    await send(captured("evt_late", pay({ amount_refunded: 0 })));
    expect(row("SELECT refunded_minor FROM payment").refunded_minor).toBe(100000);
  });

  test("a refund for a payment the ledger has never seen is filed as a refund row, no payment row is invented, and the answer is still 200", async () => {
    const res = await send(refundEvent("evt_rf_orphan", refundEntity({ id: "rfnd_ORPHAN", payment_id: "pay_NOT_FILED" })));
    expect(res.status).toBe(200);
    expect(row("SELECT rzp_payment_id, amount_minor FROM refund")).toEqual({ rzp_payment_id: "pay_NOT_FILED", amount_minor: 100000 });
    expect(count("payment")).toBe(0);
  });

  test("a refund entity with no id or no payment_id is ignored without an error", async () => {
    await send(captured());
    expect((await send(refundEvent("evt_rf_noid", refundEntity({ id: undefined })))).status).toBe(200);
    expect((await send(refundEvent("evt_rf_nopay", refundEntity({ payment_id: undefined })))).status).toBe(200);
    expect(count("refund")).toBe(0);
    expect(row("SELECT refunded_minor FROM payment").refunded_minor).toBe(0);
  });
});

describe("gap 4: when passing the message on fails", () => {
  test("the website cannot be reached: 502 so Razorpay retries; the ledger is still filed and the failure is logged", async () => {
    hooks.down = true;
    const res = await send(captured());
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "site unavailable" });
    expect(row("SELECT status FROM payment").status).toBe("paid"); // a failed pass-on does not undo the ledger entry
    expect(row("SELECT signature_ok, outcome, forward_status FROM webhook_log")).toEqual({ signature_ok: 1, outcome: "pass-on failed", forward_status: 502 });
  });

  test("the website answers with an error (500): that status is handed back unchanged, so Razorpay retries this too", async () => {
    hooks.status = 500;
    const res = await send(captured());
    expect(res.status).toBe(500);
    expect(row("SELECT outcome, forward_status FROM webhook_log")).toEqual({ outcome: "passed on", forward_status: 500 });
    expect(count("payment")).toBe(1);
  });

  test("the retry after a 502 is NOT swallowed as a duplicate: the website finally gets the event and the ledger still has one row", async () => {
    hooks.down = true;
    expect((await send(captured("evt_retry"))).status).toBe(502);
    hooks.down = false;
    expect((await send(captured("evt_retry"))).status).toBe(200); // same event id, as Razorpay's own retry sends it
    expect(calls().length).toBe(1);                               // the website was reached once, on the retry
    expect(count("payment")).toBe(1);
    expect(rows("SELECT outcome, forward_status FROM webhook_log ORDER BY id")).toEqual([{ outcome: "pass-on failed", forward_status: 502 }, { outcome: "passed on", forward_status: 200 }]);
  });

  test("an unverified message whose website is down also answers 502, and writes no pass-on log line", async () => {
    hooks.down = true;
    const res = await send(captured(), { sig: "0".repeat(64) });
    expect(res.status).toBe(502);
    expect(rows("SELECT outcome FROM webhook_log")).toEqual([{ outcome: "bad signature here" }]);
  });

  test("a website with no webhook address: answer 200 'recorded' and the log says so (Razorpay does not retry)", async () => {
    const res = await send(captured("evt_nohook", pay({ notes: { site: NO_HOOK_SITE } })));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, recorded: true });
    expect(row("SELECT outcome, forward_status FROM webhook_log")).toEqual({ outcome: "recorded; site has no webhook", forward_status: null });
    expect(hooks.calls.length).toBe(0);
  });

  test("TODAY: if the database cannot be read when looking up the website's address, the answer is 200 'recorded' and nothing is passed on, so Razorpay will NOT retry", async () => {
    const real = d.db;
    env.DB = { prepare: (sql) => { if (sql.includes("SELECT webhook_url")) throw new Error("D1 temporarily unavailable"); return real.prepare(sql); }, batch: real.batch };
    const res = await send(captured("evt_dbdown"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, recorded: true });
    expect(hooks.calls.length).toBe(0);                          // the website never hears about this payment from the webhook
    expect(row("SELECT status FROM payment").status).toBe("paid"); // the ledger entry itself was made
  });
});
