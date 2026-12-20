/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (W3, audit F-045 / M10): two calls with the same payment_ref should not open two Razorpay orders while the first call is still running.
 *   The order row is CLAIMED in the database before Razorpay is asked. The unique index from migration 0016 makes the second claim fail,
 *   so the second call waits for the first call's row instead of opening its own order.
 *   LIMIT (stated plainly): after an AMBIGUOUS Razorpay error (timeout, lost reply) or a stale claim taken over after 2 minutes, a
 *   later call CAN open a second Razorpay order. The first order is then stray: no order id reached the payer. Whether Razorpay would accept a payment on it is not verified.
 *   Version 0.3.3 fix for the stranded payer (audit M1): a claim older than 2 minutes is taken over, and Razorpay calls time out after 8 seconds.
 */
import { json, readJson, authSite, rzpFetch, razorpayReady, txnIdOf, MNP_HOST } from "../../_lib.js";
// POST /api/pay/credit-order   header x-site-key: <Moneypenny's key>.   Called ONLY by Moneypenny (the credit ledger). No game, console or browser calls this.
// Opens ONE Razorpay order for a credit pack bought for a game. Moneypenny names the pack and the amount, but the amount is not taken on trust:
// this service holds its own price list (env.CREDIT_PACKS, a JSON object of credits -> amount in minor units, INR; unset = Moneypenny's live inr_packs, below; US$: env.CREDIT_PACKS_USD, unset = DEFAULT_PACKS_USD)
// and refuses with 400 any order whose credits is not in the list, or whose amount_minor does not match that pack in that currency (INR or USD; anything else is refused). Then it files the order
// and returns what the payment window needs. Body:
//   { site, payment_ref (Moneypenny's own order id), mp_order_ref?, credits, amount_minor, currency: "INR"|"USD", payer_email, game_id? }
// A repeat call with the same payment_ref gets the same order (repeat: true) if the first call has recorded it. If the first call is still
// running, the repeat waits about 5 seconds and then gets HTTP 409 with no order. A stale-claim takeover (after 2 minutes) or an ambiguous
// Razorpay error can open a second Razorpay order: see the LIMIT in the header comment.
// The payer e-mail is fixed HERE and kept on the order; credit-verify and the webhook report this one, never one typed into the card window later.
// Moneypenny's live inr_packs (credits -> paise). The owner may override with the CREDIT_PACKS variable (JSON), for example {"100":100} for a one rupee test.
const DEFAULT_PACKS = { "3400": 239900, "5100": 349900, "6700": 469900, "8400": 589900, "10100": 709900, "16900": 1179900, "25300": 1769900, "42100": 2949900 };
// US$ list (owner decision 6 Dec 2026, the one price table housie common.js TB.PACKS): credits -> cents. Override: CREDIT_PACKS_USD (JSON). No GST on US$.
export const DEFAULT_PACKS_USD = { "3400": 3400, "5100": 5100, "6700": 6700, "8400": 8400, "10100": 10100, "16900": 16900, "25300": 25300, "42100": 42100 };
function listOf(v, def) {
  if (v === undefined || v === null || String(v).trim() === "") return def;
  try { const p = typeof v === "string" ? JSON.parse(v) : v; return p && typeof p === "object" && !Array.isArray(p) ? p : null; }
  catch { return null; }
}
const packsOf = (env, cur) => (cur === "USD" ? listOf(env.CREDIT_PACKS_USD, DEFAULT_PACKS_USD) : listOf(env.CREDIT_PACKS, DEFAULT_PACKS));
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,24}$/;
// A claim older than this may be taken over by a repeat call: the call that made it is presumed dead.
// WHY 2 minutes, and what is NOT guaranteed: the Razorpay call is limited to 8 seconds, but the database calls in this path (the claim insert,
// the prior SELECT, the step-3 UPDATE) have NO time limit. So a first call that is still alive can, in principle, still be running after 2 minutes.
// Then a takeover runs alongside it. The step-3 check then makes that first call stop without recording over the new claim, but if Razorpay
// created its order, that order stays unrecorded. This is a stated limit (CHANGELOG 0.3.3, docs section 5).
const CLAIM_STALE_MS = 120_000;
// How long a Razorpay call may take. WHY: without a limit a hung call never ends, and its claim is never released.
// The owner may override it with CREDIT_ORDER_TIMEOUT_MS (milliseconds); tests use a short value.
const DEFAULT_RZP_TIMEOUT_MS = 8_000;
export async function onRequestPost({ request, env }) {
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

  // STEP 1, the claim. Look for an earlier call for the same payment_ref. If there is none, insert our own row FIRST, with a placeholder
  // order id. The unique index (migration 0016) refuses a second claim, so only one call can own the claim.
  // WHY the placeholder: pay_order's order id is the primary key and must be filled, but Razorpay has not given us an id yet.
  // The placeholder starts with "claim_", and a Razorpay order id starts with "order_", so the two never collide. verify.js rejects any id
// that does not match ^order_\w+$ before it looks anything up (verify.js line 14), so it never looks up a claim_ id.
  const WAIT_TRIES = 20, WAIT_MS = 250; // a repeat waits about 5 seconds in all; a first call still running after that makes the repeat answer 409
  let claim = null;
  for (let tries = 0; ; tries++) {
    // a repeat of the same Moneypenny order returns the same Razorpay order (this check also covers a claim made by another call)
    // only credit rows count here: a game row that happens to use the same payment_ref must not block a credit order (the unique index covers credit rows only)
    const prior = await env.DB.prepare("SELECT * FROM pay_order WHERE site=? AND site_payment_ref=? AND product='moneypenny_credits'").bind(site.host, ref).first();
    if (prior) {
      if (prior.amount_minor !== amount || prior.currency !== cur || prior.plan !== plan || (prior.payer_email ?? "") !== payer) return json({ error: "this payment_ref was used for a different order" }, 409);
      if (!String(prior.rzp_order_id).startsWith("claim_")) return json({ ok: true, txn_id: prior.txn_id, keyId: env.RAZORPAY_KEY_ID, orderId: prior.rzp_order_id, amount_minor: prior.amount_minor, currency: prior.currency, repeat: true });
      // a claim with no order id. If it is older than 2 minutes its call has died: take it over. The take-over is one conditional UPDATE
      // (compare and swap on the old placeholder and its time), so two repeat calls cannot both take the same stale claim.
      if (Date.now() - Number(prior.created_ms) >= CLAIM_STALE_MS) {
        const mine = "claim_" + crypto.randomUUID().replace(/-/g, "");
        const took = await env.DB.prepare("UPDATE pay_order SET rzp_order_id=?, created_ms=?, status='claiming' WHERE rzp_order_id=? AND created_ms=? AND status='claiming'")
          .bind(mine, Date.now(), prior.rzp_order_id, prior.created_ms).run();
        if ((took?.meta?.changes ?? 0) > 0) { claim = mine; break; }
        // another call changed the row first: read it again
        if (tries >= WAIT_TRIES) return json({ error: "this payment is still being set up, try again in a moment" }, 409);
        continue;
      }
      // the first call has claimed this payment_ref but has not got its Razorpay order id yet: wait a little, then look again
      if (tries >= WAIT_TRIES) return json({ error: "this payment is still being set up, try again in a moment" }, 409);
      await new Promise((r) => setTimeout(r, WAIT_MS));
      continue;
    }
    // no row yet: claim it. The placeholder is random, so two claims never collide on the primary key.
    const placeholder = "claim_" + crypto.randomUUID().replace(/-/g, "");
    const ins = await env.DB.prepare("INSERT OR IGNORE INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_user,payer_email,payer_phone,currency,amount_minor,status,created_ms,txn_id,game_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .bind(placeholder, site.host, "sales", "moneypenny_credits", plan, ref, null, payer, null, cur, amount, "claiming", Date.now(), txn, gameId || null).run();
    if ((ins?.meta?.changes ?? 0) > 0) { claim = placeholder; break; } // we own the claim: go on to Razorpay
    // the insert was refused by the unique index: another call claimed this payment_ref a moment ago. Go round and read its row.
    if (tries >= WAIT_TRIES) return json({ error: "this payment is still being set up, try again in a moment" }, 409);
  }
  // STEP 2, Razorpay. The notes and the amount are unchanged from before this version. The call gives up after rzpTimeoutMs.
  const notes = { site: site.host, stream: "sales", product: "moneypenny_credits", plan, variation: plan, payment_ref: ref, credits: String(credits), ...(gameId ? { game_id: gameId } : {}), ...(txn ? { txn_id: txn } : {}) };
  // An AbortController with a timer makes the 8-second limit explicit in this file. The timer is cleared after rzpFetch returns (headers and body read)
  // and in the catch block, so it runs on every path.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), rzpTimeoutMs);
  let order;
  try {
    order = await rzpFetch(env, "/orders", { method: "POST", body: JSON.stringify({ amount, currency: cur, receipt: ref.slice(0, 40), notes }), signal: ctl.signal });
    // WHY this check: rzpFetch (functions/_lib.js:18) swallows an error while it reads the reply body. If the 8-second timeout fires during a
    // body stall, rzpFetch returns {} and does not throw. A reply with no order id is therefore a failure here, not a success.
    if (!order || typeof order.id !== "string" || !order.id.startsWith("order_")) throw new Error("Razorpay did not return an order id");
  }
  catch (e) {
    clearTimeout(timer);
    // Razorpay refused, did not answer in time, or sent no order id. The claim is deleted so the payer can retry. LIMIT: if Razorpay in fact created
    // the order and only the reply was lost, the retry opens a second order (the first is stray; see the header comment).
    // The DELETE matches only our own claim, so it never removes a row that a later call took over. If the DELETE itself fails, the claim stays
    // until the 2-minute takeover; that failure is logged.
    await env.DB.prepare("DELETE FROM pay_order WHERE rzp_order_id=? AND status='claiming'").bind(claim).run()
      .catch(() => console.error("credit-order: the claim could not be deleted; the 2-minute takeover will clear it"));
    return json({ error: String(e.message ?? e).slice(0, 200) }, 502);
  }
  clearTimeout(timer);
  // STEP 3, record the real order id on our claim row. Until this runs the row is a placeholder that repeats wait for.
  let recorded = 0;
  try { const up = await env.DB.prepare("UPDATE pay_order SET rzp_order_id=?, status='created' WHERE rzp_order_id=? AND status='claiming'").bind(order.id, claim).run(); recorded = up?.meta?.changes ?? 0; }
  catch (e) { recorded = 0; }
  if (recorded === 0) {
    // the order was opened at Razorpay but this call could not record it (the database failed, or a later call took the claim over).
    // The payer gets no order id, and the row stays a claim. After 2 minutes a repeat call takes the claim over and opens a NEW order: this is the stated limit,
    // so the first order must be checked at Razorpay by the owner (see docs, section 3).
    return json({ error: "the order was opened but could not be recorded, do not retry; the owner must check the stuck claim rows (see docs)" }, 502);
  }
  return json({ ok: true, txn_id: txn, keyId: env.RAZORPAY_KEY_ID, orderId: order.id, amount_minor: amount, currency: cur });
}
export const onRequest = () => new Response("Not found", { status: 404 });
