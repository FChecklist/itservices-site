// Why this file exists (project IT_SERVICES, 2026-12-23): it closes the evidence for ChatGPT audit risk 2 (payment safeguards) for SETTLEMENTS (Razorpay paying money to the bank).
// upsertSettlement (functions/_central.js) keeps the bank reference (UTR) that the owner matches against the bank statement, yet no test ran it. These tests send Razorpay-shaped
// settlement messages to POST /api/pay/webhook and check the settlement row, the owner report, where the message goes, and that a failing ledger write never stops the pass-on.
// They describe what the code does TODAY and change nothing in functions/. Where today's behaviour looks risky, the test name starts with "TODAY:" and says so plainly.
// TEST mode only: made-up secrets, ".invalid" stand-in addresses, fetch replaced, in-memory SQLite from the real migrations. No Razorpay, Moneypenny or e-mail call is possible. Run: bun test
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { createHmac } from "node:crypto";
import { makeD1 } from "./d1-sqlite.js";
import { onRequestPost as webhookRoute } from "../functions/api/pay/webhook.js";
import { buildReport } from "../functions/_report.js";

const WH = "test_webhook_secret";
const SITE = "corporate-bingo.pages.dev";
const TAMBOLA = "corporate-tambola.pages.dev";       // the default site of the webhook route
const T0 = 1_700_000_000;                            // 2023-11-14 22:13:20 UTC, a fixed Razorpay-style time in seconds
const signWith = (secret, raw) => createHmac("sha256", secret).update(raw).digest("hex");

let d, env, hooks, strays, realFetch = globalThis.fetch;
const realNow = Date.now;
const row = (sql, ...a) => d.raw.query(sql).get(...a);
const rows = (sql, ...a) => d.raw.query(sql).all(...a);
const count = (table) => row(`SELECT COUNT(*) AS n FROM ${table}`).n;
const calls = (host) => hooks.calls.filter((c) => c.host === host);
/** Runs fn with the clock stopped at ms (the webhook stamps rows with Date.now()). */
const at = async (ms, fn) => { Date.now = () => ms; try { return await fn(); } finally { Date.now = realNow; } };

beforeEach(() => {
  d = makeD1();
  d.raw.query("UPDATE site SET webhook_url='https://hook.invalid/' || host WHERE webhook_url IS NOT NULL").run(); // every website address points at an unreachable stand-in
  env = { DB: d.db, RAZORPAY_WEBHOOK_SECRET: WH, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: "test_key_secret", RAZORPAY_BASE_URL: "https://razorpay.invalid/v1" };
  hooks = { calls: [], down: false }; strays = [];
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith("https://hook.invalid/")) {
      if (hooks.down) throw new Error("connection refused");
      hooks.calls.push({ host: url.slice("https://hook.invalid/".length), headers: init.headers });
      return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
    }
    if (url.startsWith("https://razorpay.invalid/v1/payments?")) return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { "content-type": "application/json" } }); // the owner report asks for Razorpay's own figures
    strays.push(url); throw new Error("no network in tests: " + url);
  };
});
afterEach(() => { globalThis.fetch = realFetch; Date.now = realNow; expect(strays).toEqual([]); }); // only stand-ins were ever called

/** One Razorpay settlement entity (shape from Razorpay's public docs for settlement.processed). Amounts are in paise. */
const settlement = (o = {}) => ({ id: "setl_TEST1", entity: "settlement", amount: 1000000, status: "processed", fees: 23600, tax: 3600, utr: "TESTUTR0001", created_at: T0 + 100, ...o });
const settlementEvent = (id = "evt_s1", s = settlement()) => ({ id, event: "settlement.processed", created_at: T0 + 200, payload: { settlement: { entity: s } } });
const pay = (o = {}) => ({ id: "pay_TEST1", order_id: "order_TEST1", amount: 239900, currency: "INR", status: "captured", method: "upi", fee: 5660, tax: 863, amount_refunded: 0, created_at: T0, notes: { site: SITE, product: "corporate_bingo", variation: "bingo_pack_100", payment_ref: "ref_1" }, ...o });
const captured = (id = "evt_cap_1") => ({ id, event: "payment.captured", created_at: T0, payload: { payment: { entity: pay() } } });
/** Sends a message to the real route exactly as Razorpay would. sig: undefined = a correct signature, a string = that signature. */
async function send(ev, { sig, eventId = ev.id } = {}) {
  const raw = JSON.stringify(ev), headers = {};
  if (eventId) headers["x-razorpay-event-id"] = eventId;
  headers["x-razorpay-signature"] = sig === undefined ? signWith(WH, raw) : sig;
  return webhookRoute({ request: new Request("https://x/api/pay/webhook", { method: "POST", headers, body: raw }), env });
}

describe("a settlement message is filed", () => {
  test("a settlement.processed message files one complete settlement row, with its bank reference, and invents no payment, refund or dispute", async () => {
    const res = await send(settlementEvent());
    expect(res.status).toBe(200);
    expect(rows("SELECT * FROM settlement")).toEqual([{ settlement_id: "setl_TEST1", utr: "TESTUTR0001", currency: "INR", amount_minor: 1000000, fees_minor: 23600, tax_minor: 3600, status: "processed", created_ms: (T0 + 100) * 1000, updated_ms: expect.any(Number) }]);
    expect([count("payment"), count("refund"), count("dispute")]).toEqual([0, 0, 0]);
  });

  test("the same settlement message sent again, under the same or a new event id, is still one row with the same figures", async () => {
    const ev = settlementEvent();
    await send(ev); await send(ev); await send({ ...ev, id: "evt_s1_manual_retry" });
    expect(count("settlement")).toBe(1);
    expect(row("SELECT utr, amount_minor, fees_minor, tax_minor, status FROM settlement")).toEqual({ utr: "TESTUTR0001", amount_minor: 1000000, fees_minor: 23600, tax_minor: 3600, status: "processed" });
  });

  test("the same settlement moves forward on ONE row (created -> processed), keeps the time it was first filed, keeps its bank reference when a later message has none, and takes a new one when it comes", async () => {
    await send(settlementEvent("evt_a", settlement({ status: "created", utr: undefined })));
    expect(row("SELECT utr, status FROM settlement")).toEqual({ utr: null, status: "created" });
    await send(settlementEvent("evt_b", settlement({ status: "processed", utr: "TESTUTR0001", created_at: T0 + 9999 })));
    expect(row("SELECT utr, status, created_ms FROM settlement")).toEqual({ utr: "TESTUTR0001", status: "processed", created_ms: (T0 + 100) * 1000 }); // created_ms is the FIRST message's
    await send(settlementEvent("evt_c", settlement({ utr: undefined })));
    expect(row("SELECT utr FROM settlement").utr).toBe("TESTUTR0001");               // a message with no reference does not erase it
    await send(settlementEvent("evt_d", settlement({ utr: "TESTUTR0002" })));
    expect(row("SELECT utr FROM settlement").utr).toBe("TESTUTR0002");               // a new reference replaces it
    expect(count("settlement")).toBe(1);
  });

  test("TODAY: the bank reference is protected against an empty later message, but the amount, fees and tax are NOT: a later message without them blanks them", async () => {
    await send(settlementEvent("evt_a"));
    await send(settlementEvent("evt_b", { id: "setl_TEST1", status: "processed" })); // same settlement, no utr, no figures
    expect(row("SELECT utr, amount_minor, fees_minor, tax_minor, status FROM settlement")).toEqual({ utr: "TESTUTR0001", amount_minor: null, fees_minor: null, tax_minor: null, status: "processed" });
  });

  test("a bare-minimum settlement (only an id) is filed with empty fields and the time it arrived; zero figures are stored as empty, not as 0", async () => {
    const arrived = T0 * 1000 + 5000;
    await at(arrived, () => send(settlementEvent("evt_min", { id: "setl_MIN" })));
    expect(row("SELECT utr, currency, amount_minor, fees_minor, tax_minor, status, created_ms, updated_ms FROM settlement WHERE settlement_id='setl_MIN'")).toEqual({ utr: null, currency: "INR", amount_minor: null, fees_minor: null, tax_minor: null, status: null, created_ms: arrived, updated_ms: arrived });
    await send(settlementEvent("evt_zero", settlement({ id: "setl_ZERO", amount: 0, fees: 0, tax: 0 })));
    expect(row("SELECT amount_minor, fees_minor, tax_minor FROM settlement WHERE settlement_id='setl_ZERO'")).toEqual({ amount_minor: null, fees_minor: null, tax_minor: null });
  });

  test("a settlement entity with no id is ignored without an error", async () => {
    const res = await send(settlementEvent("evt_noid", settlement({ id: undefined })));
    expect(res.status).toBe(200);
    expect(count("settlement")).toBe(0);
  });

  test("a settlement message with a WRONG signature files nothing, so a forged message cannot plant a bank reference; it is passed on for the website to check", async () => {
    const res = await send(settlementEvent("evt_forged", settlement({ utr: "FORGEDUTR" })), { sig: "0".repeat(64) });
    expect(res.status).toBe(200);                          // the (stand-in) website's own answer
    expect(count("settlement")).toBe(0);
    expect(row("SELECT signature_ok, outcome FROM webhook_log")).toEqual({ signature_ok: 0, outcome: "bad signature here" });
    expect(calls(TAMBOLA).length).toBe(1);
  });
});

describe("where a settlement message goes, and what it is not linked to", () => {
  test("TODAY: a settlement message names no payment and no website, so it is logged and passed on under the DEFAULT site (Tambola)", async () => {
    await send(settlementEvent());
    expect(rows("SELECT event, site, rzp_payment_id, rzp_order_id, amount_minor, signature_ok, outcome, forward_status FROM webhook_log")).toEqual([{ event: "settlement.processed", site: TAMBOLA, rzp_payment_id: null, rzp_order_id: null, amount_minor: null, signature_ok: 1, outcome: "passed on", forward_status: 200 }]);
    expect(calls(TAMBOLA).length).toBe(1);                 // a bank-level message, handed to one game's webhook
    expect(hooks.calls.length).toBe(1);
  });

  test("TODAY: nothing links a payment to its settlement: payment.settlement_id, settlement_utr and settled_ms stay empty, and so do those columns in view payment_attempts", async () => {
    await send(captured());
    await send(settlementEvent());
    expect(row("SELECT settlement_id, settlement_utr, settled_ms FROM payment")).toEqual({ settlement_id: null, settlement_utr: null, settled_ms: null });
    expect(row("SELECT settlement_id, settlement_utr, settled_ist FROM payment_attempts")).toEqual({ settlement_id: null, settlement_utr: null, settled_ist: null });
  });

  test("a failing settlement write never stops the pass-on: the answer is still 200, the website is still told, and the failure is logged as a ledger error", async () => {
    const real = d.db;
    env.DB = { prepare: (sql) => { if (sql.includes("INSERT INTO settlement")) throw new Error("D1 temporarily unavailable"); return real.prepare(sql); }, batch: real.batch };
    const res = await send(settlementEvent());
    expect(res.status).toBe(200);
    expect(count("settlement")).toBe(0);
    expect(calls(TAMBOLA).length).toBe(1);
    const log = rows("SELECT signature_ok, outcome, forward_status FROM webhook_log ORDER BY id");
    expect(log.length).toBe(2);
    expect(log[0]).toMatchObject({ signature_ok: 1, forward_status: null });
    expect(log[0].outcome).toMatch(/^ledger error: .*D1 temporarily unavailable/);
    expect(log[1]).toEqual({ signature_ok: 1, outcome: "passed on", forward_status: 200 });
  });

  test("if the pass-on fails (502), the settlement is still filed, and Razorpay's retry files nothing twice", async () => {
    hooks.down = true;
    expect((await send(settlementEvent("evt_retry"))).status).toBe(502);
    expect(count("settlement")).toBe(1);
    hooks.down = false;
    expect((await send(settlementEvent("evt_retry"))).status).toBe(200);
    expect(count("settlement")).toBe(1);
    expect(calls(TAMBOLA).length).toBe(1);                 // reached once, on the retry
  });
});

describe("the owner report lists settlements to the bank", () => {
  test("the report lists a settlement of this month with its bank reference, status, amount, fees and date; an earlier month's is left out; a settlement with unknown figures shows ₹0.00", async () => {
    const now = T0 * 1000 + 3600_000;                      // report time: the same month as the settlement (November 2023)
    await send(settlementEvent("evt_this", settlement({ id: "setl_THIS" })));
    await send(settlementEvent("evt_old", settlement({ id: "setl_OLD", utr: "OLDUTR", created_at: T0 - 40 * 86400 })));
    await send(settlementEvent("evt_blank", { id: "setl_BLANK", created_at: T0 + 300 }));
    const md = (await buildReport(env, "monthly", now)).markdown;
    const sec = md.split("## A. Settlements to the bank")[1].split("\n## ")[0];
    const cells = (id) => sec.split("\n").find((l) => l.startsWith("| " + id + " |"))?.split("|").map((c) => c.trim()).slice(1, -1);
    expect(cells("setl_THIS")).toEqual(["setl_THIS", "TESTUTR0001", "processed", "₹10,000.00", "₹236.00", "2023-11-15"]); // the date is the IST day of Razorpay's created_at
    expect(sec).not.toContain("setl_OLD");
    expect(cells("setl_BLANK")).toEqual(["setl_BLANK", "", "", "₹0.00", "₹0.00", "2023-11-15"]);
  });

  test("with no settlement in the period the section says none", async () => {
    const md = (await buildReport(env, "monthly", T0 * 1000 + 3600_000)).markdown;
    expect(md.split("## A. Settlements to the bank")[1].split("\n## ")[0]).toContain("_none_");
  });
});
