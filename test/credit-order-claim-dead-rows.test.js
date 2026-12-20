/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose: shows W3 (a repeat call within the limits in docs section 3 gets one Razorpay order; claim row first; unique index) and W4 (dead credit rows listed for the owner
 *   without any payer e-mail; read-only status route guarded by the reconcile key).
 * Real migrations in an in-memory SQLite (test/d1-sqlite.js). Razorpay and Moneypenny are stand-ins: no live call, no real money.
 * The status route is imported inside the tests (not at the top), so on the base commit only the tests that need it fail, not the whole file.
 */
import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
import { makeD1 } from "./d1-sqlite.js";
import { MNP_HOST } from "../functions/_lib.js";
import { onRequestPost as orderRoute } from "../functions/api/pay/credit-order.js";
import { onRequestPost as runRoute } from "../functions/api/pay/credit-outbox-run.js";
import { handleRazorpayWebhook } from "../functions/_central.js";
import { onRequestPost as gameOrderRoute } from "../functions/api/pay/order.js";

const SECRET = "test_secret_value", WH = "whsec_test", MNP_SECRET = "mnp-purchase-secret", RK = "recon-key";
const sign = (o, p) => createHmac("sha256", SECRET).update(`${o}|${p}`).digest("hex");
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
const sha = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (x) => x.toString(16).padStart(2, "0")).join("");
let d, env, orders, rzp, seq, mnp, failOrders, orderDelayMs, hangOrders, bodyStall, realFetch = globalThis.fetch;
let gateNext = false, gateHold = null, gatedEntered = 0; // gateNext: hold the next Razorpay call that enters the mock; gatedEntered counts such calls
const row = (sql, ...a) => d.raw.query(sql).get(...a);
const rows = (sql, ...a) => d.raw.query(sql).all(...a);
const body = (o = {}) => ({ site: MNP_HOST, payment_ref: "ord_AAA", mp_order_ref: "gp:G1:1", credits: 3400, amount_minor: 239900, currency: "INR", payer_email: "org@example.com", game_id: "G1", ...o });
const order = (b = body(), key = "mk") => orderRoute({ request: new Request("https://x/api/pay/credit-order", { method: "POST", headers: { "x-site-key": key }, body: JSON.stringify(b) }), env });
const captured = (o = {}) => ({ id: "pay_G1", order_id: "order_G1", amount: 239900, currency: "INR", status: "captured", method: "upi", email: "typed.in.card.window@example.org", created_at: 1, notes: { site: MNP_HOST, game_id: "G1" }, ...o });
const hook = (pay, id = "evt1") => {
  const ev = JSON.stringify({ id, event: "payment.captured", created_at: 1, payload: { payment: { entity: pay } } });
  return handleRazorpayWebhook(new Request("https://x/api/pay/webhook", { method: "POST", headers: { "x-razorpay-signature": createHmac("sha256", WH).update(ev).digest("hex"), "x-razorpay-event-id": id }, body: ev }), env, "corporate-tambola.pages.dev");
};
const run = () => runRoute({ request: new Request("https://x/api/pay/credit-outbox-run", { method: "POST", headers: { "x-reconcile-key": RK } }), env });
// the status route is loaded here, not at the top of the file (see the header comment)
const statusCall = async (key) => (await import("../functions/api/pay/credit-outbox-status.js")).onRequestGet({ request: new Request("https://x/api/pay/credit-outbox-status", { method: "GET", headers: key === undefined ? {} : { "x-reconcile-key": key } }), env });
const ALLOWED_DEAD_FIELDS = ["amount_minor", "attempts", "created_ms", "currency", "last_error", "mp_order_id", "rzp_payment_id"];

beforeEach(async () => {
  d = makeD1(); orders = []; rzp = new Map(); seq = 0; failOrders = false; orderDelayMs = 0; hangOrders = false; bodyStall = false; gateNext = false; gatedEntered = 0; mnp = { calls: [], status: 200, down: false };
  env = { DB: d.db, RAZORPAY_KEY_ID: "rzp_test_abc", RAZORPAY_KEY_SECRET: SECRET, RAZORPAY_WEBHOOK_SECRET: WH, RECONCILE_KEY: RK, MNP_BASE_URL: "https://moneypenny.example", MNP_KEY_ID: "mk_purchase", MNP_KEY_SECRET: MNP_SECRET };
  d.raw.query("UPDATE site SET key_hash=?, active=1 WHERE host=?").run(await sha("mk"), MNP_HOST);
  d.raw.query("UPDATE site SET key_hash=? WHERE host=?").run(await sha("bk"), "corporate-bingo.pages.dev");
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith("https://moneypenny.example")) {
      if (mnp.down) throw new Error("connection refused");
      mnp.calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return json(mnp.status === 200 ? { ok: true } : { ok: false, error: { code: "payer_mismatch" } }, mnp.status);
    }
    if (url.endsWith("/v1/orders") && init.method === "POST") {
      if (gateNext) { gateNext = false; gatedEntered++; await gateHold; } // the test releases this call
      if (orderDelayMs) await new Promise((r) => setTimeout(r, orderDelayMs)); // lets two calls overlap, as they do on the live site
      // a hung Razorpay call: it only ends when the caller's timeout signal fires, as a real hung request would
      if (hangOrders) return new Promise((_, rej) => init.signal?.addEventListener("abort", () => rej(new Error("request aborted by timeout"))));
      // a body stall: the headers arrive (HTTP 200) but the body never finishes. Only the caller's abort ends it, as a real fetch body does.
      if (bodyStall) return new Response(new ReadableStream({ start(c) { init.signal?.addEventListener("abort", () => c.error(new Error("body aborted by timeout"))); } }), { status: 200, headers: { "content-type": "application/json" } });
      if (failOrders) return json({ error: { description: "razorpay is down" } }, 500);
      const b = JSON.parse(init.body); const o = { id: "order_G" + ++seq, ...b }; orders.push(o); return json(o);
    }
    const m = url.match(/\/payments\/(pay_\w+)$/);
    if (m) return rzp.has(m[1]) ? json(rzp.get(m[1])) : json({ error: { description: "not found" } }, 404);
    return json({ error: { description: "unexpected " + url } }, 500);
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

describe("W3: a repeat within the documented limits gets one Razorpay order", () => {
  test("two calls at the same moment open ONE Razorpay order, and both get that order back", async () => {
    orderDelayMs = 30;
    const [a, b] = await Promise.all([order(), order()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const ja = await a.json(), jb = await b.json();
    expect(orders.length).toBe(1);
    expect(jb.orderId).toBe(ja.orderId);
    expect(ja.repeat).toBeUndefined(); // the first call created the order
    expect(jb.repeat).toBe(true); // the second call waited for the claim and answered with the same order
    expect(rows("SELECT rzp_order_id, status FROM pay_order WHERE site_payment_ref='ord_AAA'")).toEqual([{ rzp_order_id: ja.orderId, status: "created" }]);
  });
  test("a repeat after the first call returns the same order, marked repeat, and makes no second Razorpay order", async () => {
    const a = await (await order()).json();
    const r = await order();
    expect(r.status).toBe(200);
    const b = await r.json();
    expect(b).toMatchObject({ ok: true, orderId: a.orderId, repeat: true, amount_minor: 239900, currency: "INR" });
    expect(orders.length).toBe(1);
  });
  test("the answer for a valid new order keeps its shape: ok, txn_id, keyId, orderId, amount_minor, currency", async () => {
    const j = await (await order()).json();
    expect(Object.keys(j).sort()).toEqual(["amount_minor", "currency", "keyId", "ok", "orderId", "txn_id"]);
    expect(j.txn_id).toBe("MNP-ord_AAA");
  });
  test("a Razorpay failure removes the claim: the payer gets an error, no row is left, and a retry makes one order", async () => {
    failOrders = true;
    const r = await order();
    expect(r.status).toBe(502);
    expect(rows("SELECT * FROM pay_order WHERE site_payment_ref='ord_AAA'").length).toBe(0);
    failOrders = false;
    const ok = await order();
    expect(ok.status).toBe(200);
    expect(orders.length).toBe(1);
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE status='claiming'").n).toBe(0);
  });
  test("after a successful call, no claim_ row remains and the recorded id starts with order_", async () => {
    await order();
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE rzp_order_id LIKE 'claim\\_%' ESCAPE '\\'").n).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE rzp_order_id NOT LIKE 'order\\_%' ESCAPE '\\'").n).toBe(0);
  });
  test("a FRESH claim (under 2 minutes old) is waited for, answers 409, and is not taken over", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms) VALUES('claim_fresh',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'claiming',?)").run(MNP_HOST, Date.now());
    const r = await order();
    expect(r.status).toBe(409);
    expect(orders.length).toBe(0);
    expect(row("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_AAA'").rzp_order_id).toBe("claim_fresh");
  }, 30000);
  test("a STALE claim (older than 2 minutes, its call died) is taken over: one new order, and the row takes its order id", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms) VALUES('claim_stale',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'claiming',?)").run(MNP_HOST, Date.now() - 180_000);
    const r = await order();
    expect(r.status).toBe(200);
    const j = await r.json();
    expect(j).toMatchObject({ ok: true, orderId: "order_G1" });
    expect(j.repeat).toBeUndefined();
    expect(orders.length).toBe(1);
    expect(rows("SELECT rzp_order_id, status FROM pay_order WHERE site_payment_ref='ord_AAA'")).toEqual([{ rzp_order_id: "order_G1", status: "created" }]);
  });
  test("two calls find the same stale claim: only one takes it over, so one Razorpay order, and both get it", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms) VALUES('claim_stale2',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'claiming',?)").run(MNP_HOST, Date.now() - 180_000);
    orderDelayMs = 30;
    const [a, b] = await Promise.all([order(), order()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await a.json()).orderId).toBe((await b.json()).orderId);
    expect(orders.length).toBe(1);
  });
  test("a claim with a different amount is refused with 409 at once, while it is still being set up", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms) VALUES('claim_other',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'claiming',?)").run(MNP_HOST, Date.now());
    const t0 = Date.now();
    expect((await order(body({ credits: 5100, amount_minor: 349900 }))).status).toBe(409);
    expect(Date.now() - t0).toBeLessThan(1000); // no waiting: the mismatch is seen first
    expect((await order(body({ payer_email: "other@example.com" }))).status).toBe(409);
    expect(orders.length).toBe(0);
  });
  test("a repeat with a different amount under the same payment_ref is still refused with 409 (also for a recorded order)", async () => {
    await order();
    expect((await order(body({ credits: 5100, amount_minor: 349900 }))).status).toBe(409);
    expect((await order(body({ payer_email: "other@example.com" }))).status).toBe(409);
    expect(orders.length).toBe(1);
  });
  test("a Razorpay call that never answers gives up after the timeout: 502, the claim is removed, and a retry works", async () => {
    env.CREDIT_ORDER_TIMEOUT_MS = "50";
    hangOrders = true;
    // The test's own bound: the hung call never answers on its own, so the test races the call against a 3-second timer.
    // If the timeout were removed, the race ends after 3 seconds with a failing expect; the test does not wait for the call.
    const t0 = Date.now();
    const r = await Promise.race([order(), new Promise((res) => setTimeout(() => res("NO ANSWER within 3 seconds"), 3000))]);
    expect(typeof r).not.toBe("string");
    expect(r.status).toBe(502);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(rows("SELECT * FROM pay_order WHERE site_payment_ref='ord_AAA'").length).toBe(0);
    hangOrders = false;
    expect((await order()).status).toBe(200);
    expect(orders.length).toBe(1);
  });
  test("the database fails after Razorpay opened the order: 502, the row stays a claim, and a repeat call after 2 minutes takes it over (a second order)", async () => {
    const real = env.DB;
    let failStep3 = true;
    env.DB = { batch: real.batch, prepare: (s) => { if (failStep3 && s.startsWith("UPDATE pay_order SET rzp_order_id=?, status='created'")) return { bind: () => ({ run: async () => { throw new Error("database unavailable"); } }) }; return real.prepare(s); } };
    const r = await order();
    expect(r.status).toBe(502);
    expect(orders.length).toBe(1);
    expect(row("SELECT status FROM pay_order WHERE site_payment_ref='ord_AAA'").status).toBe("claiming");
    failStep3 = false;
    d.raw.query("UPDATE pay_order SET created_ms=? WHERE site_payment_ref='ord_AAA'").run(Date.now() - 180_000);
    const again = await order();
    expect(again.status).toBe(200);
    expect(orders.length).toBe(2); // LIMIT: the first order is not recorded in pay_order; this test does not check whether Razorpay has a payment on it
    expect(row("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_AAA'").rzp_order_id).toBe((await again.json()).orderId);
  });
  test("a first call slower than about 5 seconds gives the second call a 409 (stated limit), and still only one Razorpay order", async () => {
    orderDelayMs = 5600; // longer than the repeat call's wait of about 5 seconds
    const [a, b] = await Promise.all([order(), order()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(409);
    expect(await b.json()).toMatchObject({ error: "this payment is still being set up, try again in a moment" });
    expect(orders.length).toBe(1);
  }, 60000);
  test("the claim-ownership check: if a refused claim were treated as owned, two Razorpay orders result and one is never recorded (this test fails then)", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms,txn_id,game_id) VALUES('order_WIN2',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'created',?,'MNP-ord_AAA','G1')").run(MNP_HOST, Date.now());
    let hide = true;
    const real = env.DB;
    env.DB = { batch: real.batch, prepare: (s) => { if (hide && s.startsWith("SELECT * FROM pay_order WHERE site=? AND site_payment_ref=?")) { hide = false; return { bind: () => ({ first: async () => null }) }; } return real.prepare(s); } };
    await order();
    expect(orders.length).toBe(0); // a second Razorpay order here would be the bug: one order created and never recorded
    expect(rows("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_AAA'").map((r) => r.rzp_order_id)).toEqual(["order_WIN2"]);
  });
  test("the unique index refuses a racing claim: the call reads the winner's recorded order and opens no order of its own", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_email,currency,amount_minor,status,created_ms,txn_id,game_id) VALUES('order_WIN',?,'sales','moneypenny_credits','credits_3400','ord_AAA','org@example.com','INR',239900,'created',?,'MNP-ord_AAA','G1')").run(MNP_HOST, Date.now());
    // the winner is hidden from the first look only, as if it was written just after that look (the race)
    let hide = true;
    const real = env.DB;
    env.DB = { batch: real.batch, prepare: (s) => { if (hide && s.startsWith("SELECT * FROM pay_order WHERE site=? AND site_payment_ref=?")) { hide = false; return { bind: () => ({ first: async () => null }) }; } return real.prepare(s); } };
    const res = await order();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ orderId: "order_WIN", repeat: true });
    expect(orders.length).toBe(0);
  });
});

describe("W3: the unique index (migration 0016) and the duplicate finder", () => {
  test("the database refuses a second credit row for the same site and payment_ref (unique conflict)", () => {
    const ins = (id) => d.raw.query("INSERT OR IGNORE INTO pay_order(rzp_order_id,site,product,plan,site_payment_ref,currency,amount_minor,status,created_ms) VALUES(?,?,'moneypenny_credits','credits_3400','ord_X','INR',239900,'created',1)").run(id, MNP_HOST);
    expect(ins("order_1").changes).toBe(1);
    expect(ins("order_2").changes).toBe(0);
    expect(rows("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_X'").length).toBe(1);
  });
  test("the index covers credit orders only: game orders may reuse a payment_ref, as before", () => {
    const ins = (id, product) => d.raw.query("INSERT OR IGNORE INTO pay_order(rzp_order_id,site,product,plan,site_payment_ref,currency,amount_minor,status,created_ms) VALUES(?,?,?,'p','ord_G',?,?,'created',1)").run(id, MNP_HOST, product, "INR", 100);
    expect(ins("order_g1", "corporate_bingo").changes).toBe(1);
    expect(ins("order_g2", "corporate_bingo").changes).toBe(1);
    expect(ins("order_c1", "moneypenny_credits").changes).toBe(1);
  });
  test("migration 0016 stops when duplicate credit rows already exist, and the duplicate finder lists them", () => {
    const raw = new Database(":memory:");
    const dir = join(import.meta.dir, "..", "migrations");
    const files = readdirSync(dir).filter((x) => x.endsWith(".sql")).sort();
    for (const f of files.filter((x) => !x.startsWith("0016"))) raw.exec(readFileSync(join(dir, f), "utf8"));
    raw.query("INSERT INTO pay_order(rzp_order_id,site,product,plan,site_payment_ref,currency,amount_minor,status,created_ms) VALUES('order_d1',?,'moneypenny_credits','credits_3400','ord_D','INR',239900,'created',1)").run(MNP_HOST);
    raw.query("INSERT INTO pay_order(rzp_order_id,site,product,plan,site_payment_ref,currency,amount_minor,status,created_ms) VALUES('order_d2',?,'moneypenny_credits','credits_3400','ord_D','INR',239900,'created',2)").run(MNP_HOST);
    // run the statement itself (comment lines removed first: bun:sqlite exec() does not report this error when comments precede it)
    const stmt = readFileSync(join(dir, "0016_credit_order_claim_unique.sql"), "utf8").split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");
    expect(() => raw.query(stmt).run()).toThrow();
    // the read-only duplicate finder in the docs must find exactly that pair
    const doc = readFileSync(join(import.meta.dir, "..", "docs", "CREDIT-ORDER-CLAIM-AND-DEAD-ROWS.md"), "utf8");
    const sql = doc.split("-- BEGIN duplicate-finder")[1].split("-- END duplicate-finder")[0];
    const found = raw.query(sql).all();
    expect(found.length).toBe(1);
    expect(found[0]).toMatchObject({ site: MNP_HOST, site_payment_ref: "ord_D", n: 2 });
    expect(sql.trim().toUpperCase().startsWith("SELECT")).toBe(true);
  });
});

describe("W4: dead credit rows are listed for the owner, without the payer e-mail column", () => {
  beforeEach(async () => { await order(); });
  test("the run answer lists the dead row with only the allowed fields, and the two test e-mails are not in the answer", async () => {
    mnp.status = 409;
    await hook(captured());
    const res = await run();
    expect(res.status).toBe(503);
    const text = await res.text();
    const j = JSON.parse(text);
    expect(j.alert).toBe("credit_push_dead");
    expect(j.dead_total).toBe(1);
    expect(j.dead_rows.length).toBe(1);
    expect(Object.keys(j.dead_rows[0]).sort()).toEqual(ALLOWED_DEAD_FIELDS);
    expect(j.dead_rows[0]).toMatchObject({ rzp_payment_id: "pay_G1", mp_order_id: "ord_AAA", last_error: "payer_mismatch", attempts: 1, amount_minor: 239900, currency: "INR" });
    expect(text).not.toContain("org@example.com");
    expect(text).not.toContain("typed.in.card.window@example.org");
  });
  test("a payment refunded before delivery goes dead and is listed with its reason; nothing is sent", async () => {
    mnp.down = true;
    await hook(captured());
    d.raw.query("UPDATE payment SET refunded_minor=amount_minor WHERE rzp_payment_id='pay_G1'").run();
    mnp.down = false;
    d.raw.query("UPDATE credit_outbox SET next_ms=0").run();
    const res = await run();
    expect(res.status).toBe(503);
    const j = await res.json();
    expect(mnp.calls.length).toBe(0);
    expect(j.dead_rows).toEqual([expect.objectContaining({ rzp_payment_id: "pay_G1", last_error: "refunded_or_disputed" })]);
  });
  test("the list holds at most 20 rows, while dead_total stays exact", async () => {
    const ins = d.raw.query("INSERT INTO credit_outbox(rzp_payment_id,rzp_order_id,mp_order_id,payer_email,amount_minor,currency,status,attempts,next_ms,created_ms,last_error) VALUES(?,?,?,?,?,?,'dead',10,0,?,'payer_mismatch')");
    for (let i = 0; i < 25; i++) ins.run(`pay_X${String(i).padStart(2, "0")}`, `order_X${i}`, `ord_X${i}`, "x@example.com", 100, "INR", 1000 + i);
    // beforeEach only opens one order (a pay_order row, no payment and no credit_outbox row), so the dead count is exactly the 25 rows added here
    const j = await (await statusCall(RK)).json();
    expect(j.dead_total).toBe(25);
    expect(j.dead_rows.length).toBe(20);
    expect(j.dead_rows[0].rzp_payment_id).toBe("pay_X00");
    const ran = await (await run()).json();
    expect(ran.dead_total).toBe(25);
    expect(ran.dead_rows.length).toBe(20);
  });
  test("the list is the oldest dead rows first", async () => {
    const ins = d.raw.query("INSERT INTO credit_outbox(rzp_payment_id,rzp_order_id,mp_order_id,payer_email,amount_minor,currency,status,attempts,next_ms,created_ms,last_error) VALUES(?,?,?,?,?,?,'dead',10,0,?,'payer_mismatch')");
    ins.run("pay_NEWER", "order_N1", "ord_N1", "n@example.com", 100, "INR", 9000);
    ins.run("pay_OLDER", "order_O1", "ord_O1", "o@example.com", 100, "INR", 5);
    const j = await (await statusCall(RK)).json();
    expect(j.dead_rows.map((r) => r.rzp_payment_id)).toEqual(["pay_OLDER", "pay_NEWER"]);
  });
});

describe("W4: the read-only status route", () => {
  beforeEach(async () => { await order(); });
  test("a wrong key or a missing key is refused with 404 and learns nothing (no counts, no list)", async () => {
    for (const key of ["wrong", "", undefined]) {
      const r = await statusCall(key);
      expect(r.status).toBe(404);
      expect(await r.text()).toBe("Not found");
    }
    env.RECONCILE_KEY = undefined;
    expect((await statusCall(RK)).status).toBe(404); // no key set on the site: refuses everything
  });
  test("the right key answers the counts by status and the same dead list, and changes no row", async () => {
    mnp.status = 409;
    await hook(captured());
    const r = await statusCall(RK);
    expect(r.status).toBe(200);
    const text = await r.text();
    const j = JSON.parse(text);
    expect(j).toMatchObject({ ok: true, counts: { pending: 0, sent: 0, dead: 1 }, dead_total: 1 });
    expect(j.dead_rows.map((x) => x.rzp_payment_id)).toEqual(["pay_G1"]);
    expect(text).not.toContain("org@example.com");
    expect(row("SELECT status FROM credit_outbox WHERE rzp_payment_id='pay_G1'").status).toBe("dead");
    expect(mnp.calls.length).toBe(1); // the status route sent nothing (the one call is the refused attempt in the webhook)
  });
  test("the status route is not a sweep: it does not send a pending row", async () => {
    mnp.down = true;
    await hook(captured());
    mnp.down = false;
    const j = await (await statusCall(RK)).json();
    expect(j.counts.pending).toBe(1);
    expect(mnp.calls.length).toBe(0);
  });
});

describe("the game order route cannot write a credit row (audit PAY3-A1 item 3)", () => {
  test("order.js refuses product moneypenny_credits (also padded or in another case) before any Razorpay call, and writes no row", async () => {
    const res = await gameOrderRoute({ request: new Request("https://x/api/pay/order", { method: "POST", headers: { "x-site-key": "bk" }, body: JSON.stringify({ site: "corporate-bingo.pages.dev", product: "moneypenny_credits", plan: "credits_3400", amount_minor: 239900, currency: "INR", payment_ref: "ord_G9" }) }), env });
    expect(res.status).toBe(400);
    // the same refusal for a padded value and another case: the check trims and lower-cases the product (order.js)
    const padded = await gameOrderRoute({ request: new Request("https://x/api/pay/order", { method: "POST", headers: { "x-site-key": "bk" }, body: JSON.stringify({ site: "corporate-bingo.pages.dev", product: " Moneypenny_Credits ", plan: "credits_3400", amount_minor: 239900, currency: "INR", payment_ref: "ord_G9" }) }), env });
    expect(padded.status).toBe(400);
    expect(orders.length).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE site_payment_ref='ord_G9'").n).toBe(0);
  });
  test("order.js still opens an ordinary game order (nothing else changed)", async () => {
    const res = await gameOrderRoute({ request: new Request("https://x/api/pay/order", { method: "POST", headers: { "x-site-key": "bk" }, body: JSON.stringify({ site: "corporate-bingo.pages.dev", product: "corporate_bingo", plan: "bingo_pack_100", amount_minor: 239900, currency: "INR", payment_ref: "pay_1" }) }), env });
    expect(res.status).toBe(200);
    expect(orders.length).toBe(1);
  });
});

describe("audit PAY3-B3: a stalled reply body, a failed claim DELETE, and a game row with the same payment_ref", () => {
  test("the 8-second limit covers the reply BODY (this test sets CREDIT_ORDER_TIMEOUT_MS to 50, so the default is not exercised): a body that stalls gives 502, the claim is deleted, and a retry works (fails without the order-id check)", async () => {
    env.CREDIT_ORDER_TIMEOUT_MS = "50";
    bodyStall = true;
    // bound of this test itself: if the body stall were not ended by the timeout, the call would never return. Race it against 3 s and FAIL at once.
    const r = await Promise.race([order(), new Promise((res) => setTimeout(() => res("NO ANSWER within 3 seconds"), 3000))]);
    expect(typeof r).not.toBe("string");
    expect(r.status).toBe(502);
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE site_payment_ref='ord_AAA'").n).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE status='claiming'").n).toBe(0);
    bodyStall = false;
    const again = await order();
    expect(again.status).toBe(200);
    expect(orders.length).toBe(1);
  });
  test("a failed claim DELETE still answers 502; the claim stays until a repeat call after 2 minutes takes it over", async () => {
    const real = env.DB;
    env.DB = { batch: real.batch, prepare: (s) => { if (s.startsWith("DELETE FROM pay_order")) return { bind: () => ({ run: async () => { throw new Error("database unavailable"); } }) }; return real.prepare(s); } };
    failOrders = true;
    const r = await order();
    expect(r.status).toBe(502);
    expect(row("SELECT status FROM pay_order WHERE site_payment_ref='ord_AAA'").status).toBe("claiming");
    env.DB = real;
    failOrders = false;
    d.raw.query("UPDATE pay_order SET created_ms=? WHERE site_payment_ref='ord_AAA'").run(Date.now() - 180_000);
    expect((await order()).status).toBe(200);
    expect(orders.length).toBe(1);
  });
  test("a game row (another product) with the same payment_ref does not block a credit order", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,currency,amount_minor,status,created_ms) VALUES('order_GAME',?,'sales','corporate_bingo','p','ord_AAA','INR',1,'created',1)").run(MNP_HOST);
    const r = await order();
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ orderId: "order_G1" });
    expect(orders.length).toBe(1);
  });
});

describe("deploy window: the 0.3.3 code WITHOUT migration 0016 loses no recorded order", () => {
  test("with the unique index absent and both prior lookups hidden (the race), two calls get two orders, both recorded, none left as a claim", async () => {
    d.raw.exec("DROP INDEX pay_order_credit_ref_uq");
    // hide the first prior lookup of each of the two calls, so both claim (the window the index would otherwise close)
    let hidden = 0;
    const real = env.DB;
    env.DB = { batch: real.batch, prepare: (s) => { if (hidden < 2 && s.startsWith("SELECT * FROM pay_order WHERE site=? AND site_payment_ref=? AND product=")) { hidden++; return { bind: () => ({ first: async () => null }) }; } return real.prepare(s); } };
    orderDelayMs = 30;
    const [a, b] = await Promise.all([order(), order()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const ids = [(await a.json()).orderId, (await b.json()).orderId];
    expect(new Set(ids).size).toBe(2);
    expect(rows("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_AAA' ORDER BY rzp_order_id").map((r) => r.rzp_order_id)).toEqual([...ids].sort());
    expect(row("SELECT COUNT(*) AS n FROM pay_order WHERE status='claiming'").n).toBe(0);
    expect(orders.length).toBe(2);
  });
});

describe("W3: a takeover while the first call waits in Razorpay: step 3 changes zero rows", () => {
  test("the first call's step-3 UPDATE changes 0 rows: it answers 502 with no order id, and the takeover's order is the one recorded", async () => {
    let release;
    gateHold = new Promise((r) => { release = r; });
    gateNext = true;
    const first = order(); // its claim row is written, then its Razorpay call is held by the gate
    let takeoverOrder = null;
    try {
      for (let i = 0; i < 400 && gatedEntered < 1; i++) await new Promise((r) => setTimeout(r, 5));
      expect(gatedEntered).toBe(1);
      // make the claim stale; the repeat call takes it over and records its own order (its Razorpay call is not held)
      d.raw.query("UPDATE pay_order SET created_ms=? WHERE site_payment_ref='ord_AAA'").run(Date.now() - 180_000);
      const second = await order();
      expect(second.status).toBe(200);
      takeoverOrder = (await second.json()).orderId;
    } finally {
      release(); // always let the held call finish, so a failure here cannot hang the test
    }
    const firstRes = await first;
    expect(firstRes.status).toBe(502);
    const firstBody = await firstRes.json();
    expect(firstBody.orderId).toBeUndefined();
    expect(row("SELECT rzp_order_id FROM pay_order WHERE site_payment_ref='ord_AAA'").rzp_order_id).toBe(takeoverOrder);
    expect(orders.length).toBe(2);
  });
});

describe("W4: the sweep files missing credit payments oldest first; stranded payments do not use its limit", () => {
  test("26 missing credit payments are all filed across two sweeps, and 25 older stranded payments are never filed", async () => {
    const pay = d.raw.query("INSERT INTO payment(rzp_payment_id,rzp_order_id,site,status,amount_minor,currency,created_ms,updated_ms) VALUES(?,?,?,?,?,?,?,?)");
    // 25 stranded payments: paid, with NO credit order. They are the oldest rows in the table.
    for (let i = 0; i < 25; i++) pay.run(`pay_S${i}`, `order_S${i}`, MNP_HOST, "paid", 239900, "INR", 1 + i, 1 + i);
    // 26 missing credit payments: each has a credit order, and no webhook ran, so no credit_outbox row exists.
    for (let i = 0; i < 26; i++) {
      const { orderId } = await (await order(body({ payment_ref: `ord_M${i}` }))).json();
      pay.run(`pay_M${i}`, orderId, MNP_HOST, "paid", 239900, "INR", 1000 + i, 1000 + i);
    }
    const filed = () => rows("SELECT rzp_payment_id FROM credit_outbox").map((r) => r.rzp_payment_id);
    await run(); // first sweep: at most 25 rows
    expect(filed().length).toBe(25);
    expect(filed()).toContain("pay_M0");
    await run(); // second sweep: the 26th row
    const all = filed();
    expect(all.length).toBe(26);
    for (let i = 0; i < 26; i++) expect(all).toContain(`pay_M${i}`);
    expect(all.some((id) => id.startsWith("pay_S"))).toBe(false);
  });
});

describe("W4: the sweep's filing rule, and payments whose filing throws", () => {
  // one payment row, reused by the tests below
  const payIns = () => d.raw.query("INSERT INTO payment(rzp_payment_id,rzp_order_id,site,status,amount_minor,currency,created_ms,updated_ms) VALUES(?,?,?,?,?,?,?,?)");
  test("a captured game order on the Moneypenny host with a payer e-mail is filed by the sweep, as before this change", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,currency,amount_minor,status,created_ms,payer_email) VALUES('order_GAMES',?,'sales','corporate_bingo','p','ord_GS','INR',239900,'created',1,'org@example.com')").run(MNP_HOST);
    payIns().run("pay_GAMES", "order_GAMES", MNP_HOST, "paid", 239900, "INR", 1, 1);
    const res = await (await run()).json();
    expect(res.queued).toBe(1);
    expect(rows("SELECT rzp_payment_id FROM credit_outbox").map((r) => r.rzp_payment_id)).toEqual(["pay_GAMES"]);
    expect(mnp.calls.length).toBe(1);
  });
  test("a captured game order on the Moneypenny host with a payer e-mail is filed by the webhook, as before this change", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,currency,amount_minor,status,created_ms,payer_email) VALUES('order_GAMEW',?,'sales','corporate_bingo','p','ord_GW','INR',239900,'created',1,'org@example.com')").run(MNP_HOST);
    await hook(captured({ id: "pay_GAMEW", order_id: "order_GAMEW" }), "evtGAMEW");
    expect(rows("SELECT rzp_payment_id FROM credit_outbox").map((r) => r.rzp_payment_id)).toEqual(["pay_GAMEW"]);
    expect(mnp.calls.length).toBe(1);
  });
  test("a credit order with an empty e-mail is not filed", async () => {
    d.raw.query("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,currency,amount_minor,status,created_ms,payer_email) VALUES('order_EMPTY',?,'sales','moneypenny_credits','credits_3400','ord_EM','INR',239900,'created',1,'')").run(MNP_HOST);
    payIns().run("pay_EMPTY", "order_EMPTY", MNP_HOST, "paid", 239900, "INR", 2, 2);
    const res = await (await run()).json();
    expect(res.queued).toBe(0);
    expect(rows("SELECT rzp_payment_id FROM credit_outbox").length).toBe(0);
    expect(mnp.calls.length).toBe(0);
  });
  test("25 payments whose filing throws do not stop a newer credit payment from being filed, and the run answer counts the 25 errors", async () => {
    for (let i = 0; i < 25; i++) {
      const { orderId } = await (await order(body({ payment_ref: `ord_B${i}` }))).json();
      payIns().run(`pay_BAD${String(i).padStart(2, "0")}`, orderId, MNP_HOST, "paid", 239900, "INR", 1 + i, 1 + i);
    }
    const { orderId: goodOrder } = await (await order(body({ payment_ref: "ord_GOOD" }))).json();
    payIns().run("pay_GOOD", goodOrder, MNP_HOST, "paid", 239900, "INR", 5000, 5000);
    // the outbox insert throws for the 25 BAD payments only (a stand-in for a database failure on those rows)
    const real = env.DB;
    env.DB = { batch: real.batch, prepare: (s) => {
      if (!s.startsWith("INSERT OR IGNORE INTO credit_outbox")) return real.prepare(s);
      return { bind: (...a) => ({ run: async () => { if (String(a[0]).startsWith("pay_BAD")) throw new Error("simulated database failure"); return real.prepare(s).bind(...a).run(); } }) };
    } };
    const res = await (await run()).json();
    expect(res.errors).toBe(25);
    expect(res.queued).toBe(1);
    const filed = rows("SELECT rzp_payment_id FROM credit_outbox").map((r) => r.rzp_payment_id);
    expect(filed).toEqual(["pay_GOOD"]);
  });
});

describe("kill switch: CREDIT_ORDER_PAUSED=1 pauses credit orders before any database or Razorpay call", () => {
  test("paused answers 503 with a payer-safe body, calls no Razorpay, and writes no row", async () => {
    env.CREDIT_ORDER_PAUSED = "1";
    const r = await order();
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "paused" });
    expect(orders.length).toBe(0);
    expect(row("SELECT COUNT(*) AS n FROM pay_order").n).toBe(0);
  });
  test("unpaused (switch not set to 1) opens the order as before", async () => {
    env.CREDIT_ORDER_PAUSED = "0";
    const r = await order();
    expect(r.status).toBe(200);
    expect(orders.length).toBe(1);
  });
});
