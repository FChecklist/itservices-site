/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (W3, 0.3.3): one Razorpay order per credit payment_ref, through a claim table (credit_order_claim, migration 0016).
 *   A claim is a row in credit_order_claim, never a placeholder row in pay_order. A pay_order row is written only for a real Razorpay order.
 *   Limits: docs/CREDIT-ORDER-CLAIM-AND-DEAD-ROWS.md section 3.
 */
import { json, readJson, authSite, rzpFetch, razorpayReady, txnIdOf, MNP_HOST } from "../../_lib.js";
// POST /api/pay/credit-order   header x-site-key: <Moneypenny's key>.   Called ONLY by Moneypenny (the credit ledger). No game, console or browser calls this.
// Opens ONE Razorpay order for a credit pack bought for a game. Moneypenny names the pack and the amount, but the amount is not taken on trust:
// this service holds its own price list (env.CREDIT_PACKS, a JSON object of credits -> amount in minor units, INR; unset = Moneypenny's live inr_packs, below; US$: env.CREDIT_PACKS_USD, unset = DEFAULT_PACKS_USD)
// and refuses with 400 any order whose credits is not in the list, or whose amount_minor does not match that pack in that currency (INR or USD; anything else is refused). Then it files the order
// and returns what the payment window needs. Body:
//   { site, payment_ref (Moneypenny's own order id), mp_order_ref?, credits, amount_minor, currency: "INR"|"USD", payer_email, game_id? }
// Repeat calls with the same payment_ref (what each one gets is in docs section 2):
//   - the first call recorded its order: the same order, repeat: true;
//   - the first call still runs after about 5 s: HTTP 409 and no order;
//   - the first call failed (its claim was deleted), or its claim is older than 2 minutes and is taken over: a NEW Razorpay order.
// The payer e-mail is fixed HERE and kept on the order (pay_order.payer_email). credit-verify reports that stored e-mail, not one typed into the card window.
//
// Safe to call twice with the same payment_ref: the same Razorpay order comes back (a retry never makes a second order).
// How Moneypenny reads the answers (AUD-XCH-01; Moneypenny 0.5.9, src/itservices-rail.js `inProgress`; Change CHG-ITS-20261223-WO20, 2026-12-23):
//   - 409 {"error":"in_progress"} (exactly this body) means "another call is still opening this order": Moneypenny waits and asks again later.
//     This route may give that answer ONLY for a state a retry can change (a claim held by another call: the claim-wait branch below).
//   - every other 409 (for example "this payment_ref was used for a different order"), and 400, 401, 403, 404 and 422, are final: a retry cannot
//     change them, so Moneypenny sends the order to its dead letters at once. Never give the in_progress text to a refusal.
//   - 502 and 503 are waits on Moneypenny's side too. test/credit-order-busy.test.js pins all of this.
// The payer e-mail is fixed HERE and kept on the order; credit-verify and the webhook report this one, never one typed into the card window later.
// Moneypenny's live inr_packs (credits -> paise). The owner may override with the CREDIT_PACKS variable (JSON), for example {"100":100} for a one rupee test.
export const DEFAULT_PACKS = { "3400": 239900, "5100": 349900, "6700": 469900, "8400": 589900, "10100": 709900, "16900": 1179900, "25300": 1769900, "42100": 2949900 };
// US$ list (owner decision 6 Dec 2026, the one price table housie common.js TB.PACKS): credits -> cents. Override: CREDIT_PACKS_USD (JSON). No GST on US$.
export const DEFAULT_PACKS_USD = { "3400": 3400, "5100": 5100, "6700": 6700, "8400": 8400, "10100": 10100, "16900": 16900, "25300": 25300, "42100": 42100 };
function listOf(v, def) {
  if (v === undefined || v === null || String(v).trim() === "") return def;
  try { const p = typeof v === "string" ? JSON.parse(v) : v; return p && typeof p === "object" && !Array.isArray(p) ? p : null; }
  catch { return null; }
}
// Version 0.3.1.3, CHG-ITS-20261228-002: the two variables above are read ONLY when CREDIT_PACKS_ON is exactly "1". Without it the built-in prices apply,
// whatever the variables hold, so a value already stored on the project cannot change a price just because new code is deployed.
const packsOf = (env, cur) => {
  const on = env.CREDIT_PACKS_ON === "1";
  return cur === "USD" ? listOf(on ? env.CREDIT_PACKS_USD : undefined, DEFAULT_PACKS_USD) : listOf(on ? env.CREDIT_PACKS : undefined, DEFAULT_PACKS);
};
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;
// A claim older than this may be taken over, by one conditional UPDATE. WHY 2 minutes, and what is NOT guaranteed: the database calls in this
// path have no time limit, so a first call can still run after 2 minutes; see docs section 3.
const CLAIM_STALE_MS = 120_000;
// The Razorpay call may take at most this long, headers and reply body. WHY: without a limit a hung call never ends.
// The owner may override it with CREDIT_ORDER_TIMEOUT_MS (milliseconds); tests use a short value.
const DEFAULT_RZP_TIMEOUT_MS = 8_000;
// KILL SWITCH (env CREDIT_ORDER_PAUSED; the value must be exactly "1"). An ops tool only: no deploy or rollback step requires it.
// While it is "1" this route answers 503 {"error":"paused"} as its first check, before the body, the database or Razorpay, so it creates
// and deletes no row. It also answers a repeat for a recorded order with 503 while paused. The payer sees the credit purchase as unavailable.
// It exists only in 0.3.3; old code has no such check.
export async function onRequestPost({ request, env }) {
  if (env.CREDIT_ORDER_PAUSED === "1") return json({ error: "paused" }, 503);
  const b = await readJson(request);
  if (!b) return json({ error: "bad request" }, 400);
  const site = await authSite(request, env, b.site);
  if (!site || site.host !== MNP_HOST) return json({ error: "unknown site or wrong key" }, 401);
  if (!razorpayReady(env)) return json({ error: "payments are not configured" }, 503);
  const credits = Number(b.credits), amount = Number(b.amount_minor), cur = String(b.currency ?? "");
  if (!Number.isInteger(credits) || credits < 1 || credits > 1_000_000_000) return json({ error: "bad credits" }, 400);
  if (cur !== "INR" && cur !== "USD") return json({ error: "bad currency" }, 400);
  if (!Number.isInteger(amount) || amount < 100 || amount > 5_000_000_00) return json({ error: "bad amount" }, 400);
  // price list: the credits must be a listed pack of that currency's list (INR paise or US$ cents), at exactly the listed amount (a broken CREDIT_PACKS value refuses every order, it never falls back to the caller's number)
  const packs = packsOf(env, cur);
  if (!packs) return json({ error: "credit price list is not valid" }, 503);
  if (!Object.prototype.hasOwnProperty.call(packs, String(credits))) return json({ error: "unknown credit pack" }, 400);
  if (packs[String(credits)] !== amount) return json({ error: "amount does not match the pack price" }, 400);
  const ref = String(b.payment_ref ?? "");
  if (!/^[A-Za-z0-9_-]{1,60}$/.test(ref)) return json({ error: "bad payment_ref" }, 400);
  const payer = String(b.payer_email ?? "").trim().toLowerCase();
  if (!EMAIL.test(payer)) return json({ error: "bad payer e-mail" }, 400);
  if (b.game_id !== undefined && b.game_id !== null && b.game_id !== "" && !/^[A-Za-z0-9_-]{1,40}$/.test(String(b.game_id))) return json({ error: "bad game id" }, 400);
  const gameId = b.game_id ? String(b.game_id) : "";
  const plan = `credits_${credits}`;
  const txn = txnIdOf(site.host, ref);
  const rzpTimeoutMs = Number(env.CREDIT_ORDER_TIMEOUT_MS) > 0 ? Number(env.CREDIT_ORDER_TIMEOUT_MS) : DEFAULT_RZP_TIMEOUT_MS;

  // STEP 1, a recorded order wins. If a credit order for this payment_ref is already in pay_order, the same order is returned (or 409 if the
  // amount, currency, plan or payer differ). The switch check (line 44) runs before this, so while the switch is on a repeat is also answered 503.
  const recordedAnswer = (prior) => {
    if (prior.amount_minor !== amount || prior.currency !== cur || prior.plan !== plan || (prior.payer_email ?? "") !== payer) return json({ error: "this payment_ref was used for a different order" }, 409);
    return json({ ok: true, txn_id: prior.txn_id, keyId: env.RAZORPAY_KEY_ID, orderId: prior.rzp_order_id, amount_minor: prior.amount_minor, currency: prior.currency, repeat: true });
  };
  // only credit rows count here: a game row that uses the same payment_ref must not block a credit order
  const findRecorded = () => env.DB.prepare("SELECT * FROM pay_order WHERE site=? AND site_payment_ref=? AND product='moneypenny_credits'").bind(site.host, ref).first();
  const earlier = await findRecorded();
  if (earlier) return recordedAnswer(earlier);

  // STEP 2, the claim. One plain INSERT into credit_order_claim (primary key: site and payment_ref). Success = this call may create the Razorpay
  // order. A primary-key clash on credit_order_claim is the ONLY error treated as "held by another call". Any other database error is rethrown
  // (the Worker answers 500 before any Razorpay call).
  const WAIT_TRIES = 20, WAIT_MS = 250; // about 5 seconds in all (20 x 250 ms)
  const newClaimId = () => "claim_" + crypto.randomUUID().replace(/-/g, "");
  const insertClaim = async (id) => {
    try {
      await env.DB.prepare("INSERT INTO credit_order_claim(site,site_payment_ref,claim_id,created_ms) VALUES(?,?,?,?)").bind(site.host, ref, id, Date.now()).run();
      return true;
    } catch (e) {
      if (/UNIQUE constraint failed.*credit_order_claim/i.test(String(e?.message ?? e))) return false;
      throw e;
    }
  };
  const releaseClaim = (id) => env.DB.prepare("DELETE FROM credit_order_claim WHERE site=? AND site_payment_ref=? AND claim_id=?").bind(site.host, ref, id).run()
    .catch(() => console.error("credit-order: the claim could not be released; a repeat after 2 minutes can take it over"));
  let mine = null;
  for (let tries = 0; mine === null; tries++) {
    const id = newClaimId();
    if (await insertClaim(id)) {
      // we own the claim now. An order recorded by an earlier owner (its claim was released after its insert) is answered, never duplicated
      const recordedNow = await findRecorded();
      if (recordedNow) { await releaseClaim(id); return recordedAnswer(recordedNow); }
      mine = id; break;
    }
    // held by another call: answer its recorded order if it has one; take the claim over if it is older than 2 minutes; otherwise wait.
    const recorded = await findRecorded();
    if (recorded) return recordedAnswer(recorded);
    const held = await env.DB.prepare("SELECT claim_id, created_ms FROM credit_order_claim WHERE site=? AND site_payment_ref=?").bind(site.host, ref).first();
    if (held && Date.now() - Number(held.created_ms) >= CLAIM_STALE_MS) {
      // one conditional UPDATE: only a call that sees the same stale claim can take it (rows changed = 1 means this call owns it now)
      const takeId = newClaimId();
      const took = await env.DB.prepare("UPDATE credit_order_claim SET claim_id=?, created_ms=? WHERE site=? AND site_payment_ref=? AND claim_id=? AND created_ms=?")
        .bind(takeId, Date.now(), site.host, ref, held.claim_id, held.created_ms).run();
      if ((took?.meta?.changes ?? 0) === 1) { mine = takeId; break; }
    }
    if (tries >= WAIT_TRIES) return json({ error: "in_progress" }, 409);
    await new Promise((r) => setTimeout(r, WAIT_MS));
  }

  // STEP 3, the Razorpay order. Limited to rzpTimeoutMs (headers and reply body). A failure of any kind, or a reply without an order id,
  // releases our own claim and answers 502 with no order id, so the payer can retry.
  const notes = { site: site.host, stream: "sales", product: "moneypenny_credits", plan, variation: plan, payment_ref: ref, credits: String(credits), ...(gameId ? { game_id: gameId } : {}), ...(txn ? { txn_id: txn } : {}) };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), rzpTimeoutMs);
  let order;
  try {
    order = await rzpFetch(env, "/orders", { method: "POST", body: JSON.stringify({ amount, currency: cur, receipt: ref.slice(0, 40), notes }), signal: ctl.signal });
    // WHY this check: rzpFetch (functions/_lib.js:18) swallows an error while it reads the reply body. If the limit fires during a body stall,
    // rzpFetch returns {} and does not throw. A reply with no order id is therefore a failure here.
    if (!order || typeof order.id !== "string" || !order.id.startsWith("order_")) throw new Error("Razorpay did not return an order id");
  } catch (e) {
    clearTimeout(timer);
    await releaseClaim(mine);
    return json({ error: String(e.message ?? e).slice(0, 200) }, 502);
  }
  clearTimeout(timer);

  // STEP 4, record the real order. ONE statement: the pay_order row is written only while our claim row still holds our claim_id. If a takeover
  // happened during the Razorpay call, nothing is inserted and this call answers 502 with no order id (the takeover's order is the one recorded).
  // A pay_order row is written only here, and only for a real Razorpay order.
  let recorded = 0;
  try {
    const ins = await env.DB.prepare("INSERT INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_user,payer_email,payer_phone,currency,amount_minor,status,created_ms,txn_id,game_id) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM credit_order_claim WHERE site=? AND site_payment_ref=? AND claim_id=?)")
      .bind(order.id, site.host, "sales", "moneypenny_credits", plan, ref, null, payer, null, cur, amount, "created", Date.now(), txn, gameId || null, site.host, ref, mine).run();
    recorded = ins?.meta?.changes ?? 0;
  } catch (e) {
    console.error("credit-order: could not record the Razorpay order:", String(e?.message ?? e).slice(0, 120));
  }
  await releaseClaim(mine);
  if (recorded !== 1) return json({ error: "a Razorpay order was created but could not be recorded, so no order id is returned" }, 502);
  return json({ ok: true, txn_id: txn, keyId: env.RAZORPAY_KEY_ID, orderId: order.id, amount_minor: amount, currency: cur });
}
export const onRequest = () => new Response("Not found", { status: 404 });
