/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (audit PAY3-A1 item 3): this game route must not write a moneypenny_credits row, because the credit index (migration 0016) covers only
 *   credit rows (product moneypenny_credits), whichever route wrote them. The product is refused here.
 */
import { json, readJson, authSite, rzpFetch, razorpayReady, txnIdOf } from "../../_lib.js";
// POST /api/pay/order   header x-site-key: <the website's key>
// A website asks the central service to open a Razorpay order for ONE sale (money in). The central service tags it with the ledger path
// (website / stream / plan) so every rupee lands in the one Razorpay ledger. Body:
//   { site, product, plan, amount_minor, currency: "INR"|"USD", payment_ref, user?, payer_email?, payer_phone?, label? }
export async function onRequestPost({ request, env }) {
  const b = await readJson(request);
  if (!b) return json({ error: "bad request" }, 400);
  const site = await authSite(request, env, b.site);
  if (!site) return json({ error: "unknown site or wrong key" }, 401);
  if (!razorpayReady(env)) return json({ error: "payments are not configured" }, 503);
  const amount = Number(b.amount_minor), cur = String(b.currency ?? "");
  if (!Number.isInteger(amount) || amount < 100 || amount > 5_000_000_00) return json({ error: "bad amount" }, 400);
  if (cur !== "INR" && cur !== "USD") return json({ error: "bad currency" }, 400);
  const product = String(b.product ?? "").slice(0, 60), plan = String(b.plan ?? "").slice(0, 60), ref = String(b.payment_ref ?? "").slice(0, 60);
  if (!product || !plan || !ref) return json({ error: "product, plan and payment_ref are required" }, 400);
  // 0.3.3 (CHG-ITS-20261220-W3W4): credit orders must go through /api/pay/credit-order, which claims the payment_ref and is covered by the
  // unique index (migration 0016). A moneypenny_credits row written here would be inside that index, and a second insert with the same payment_ref
  // would be silently ignored (INSERT OR IGNORE) while its Razorpay order went unrecorded. So this route refuses the product instead.
  // UNCHECKED here: whether any caller (Moneypenny) still sends this product to this route. Nothing in this repository shows it.
  // trimmed and lower-cased before the check, so a padded or differently cased value is refused too (test: "order.js refuses product moneypenny_credits (also padded or in another case)")
  if (product.trim().toLowerCase() === "moneypenny_credits") return json({ error: "this product is not sold through this route" }, 400);
  const user = b.user ? String(b.user).slice(0, 80) : "";
  // extra_notes: the website may add its own details (Razorpay allows 15 notes in all) that travel with the order; the ledger keys below always win
  const extra = {};
  if (b.extra_notes && typeof b.extra_notes === "object" && !Array.isArray(b.extra_notes)) for (const [k, v] of Object.entries(b.extra_notes).slice(0, 15 - 6 - (b.user ? 1 : 0) - (b.label ? 1 : 0) - (b.game_id ? 1 : 0))) if (/^[a-z][a-z0-9_]{0,30}$/.test(k) && (typeof v === "string" || typeof v === "number")) extra[k] = String(v).slice(0, 250);
  // game_id: the game this sale is for (a game website sends it); it goes into the Razorpay notes and the ledger so game, ledger and Razorpay match by game ID
  if (b.game_id !== undefined && b.game_id !== null && b.game_id !== "" && !/^[A-Za-z0-9_-]{1,40}$/.test(String(b.game_id))) return json({ error: "bad game id" }, 400);
  const gameId = b.game_id ? String(b.game_id) : "";
  const txn = txnIdOf(site.host, ref);
  const notes = { ...extra, ...(gameId ? { game_id: gameId } : {}), site: site.host, stream: "sales", product, plan, variation: plan, payment_ref: ref, ...(txn ? { txn_id: txn } : {}), ...(user ? { user } : {}), ...(b.label ? { label: String(b.label).slice(0, 80) } : {}) };
  let order;
  try { order = await rzpFetch(env, "/orders", { method: "POST", body: JSON.stringify({ amount, currency: cur, receipt: ref.slice(0, 40), notes }) }); }
  catch (e) { return json({ error: String(e.message ?? e).slice(0, 200) }, 502); }
  const now = Date.now();
  await env.DB.prepare("INSERT OR IGNORE INTO pay_order(rzp_order_id,site,stream,product,plan,site_payment_ref,payer_user,payer_email,payer_phone,currency,amount_minor,status,created_ms,txn_id,game_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .bind(order.id, site.host, "sales", product, plan, ref, user || null, b.payer_email ? String(b.payer_email).slice(0, 200) : null, b.payer_phone ? String(b.payer_phone).slice(0, 30) : null, cur, amount, "created", now, txn, gameId || null).run();
  return json({ ok: true, txn_id: txn, keyId: env.RAZORPAY_KEY_ID, orderId: order.id, amount_minor: amount, currency: cur });
}
export const onRequest = () => new Response("Not found", { status: 404 });
