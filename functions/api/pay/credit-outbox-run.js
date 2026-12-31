/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (W4): the answer now also lists up to 20 dead credit rows (dead_rows), so the owner's caller sees which payments need a person.
 *   No e-mail is sent by this route. The status route GET /api/pay/credit-outbox-status is the read-only signal for the owner.
 */
import { json, same } from "../../_lib.js";
import { runCreditOutbox } from "../../_mnp.js";
// POST /api/pay/credit-outbox-run   header x-reconcile-key: <RECONCILE_KEY>
// Who calls it: the 0.3.2 notes (CHANGELOG 0.3.2) say Moneypenny's Worker calls it on a 5-minute cron. NOT VERIFIED in this repository.
// No code or schedule in this repository calls this route (no cron or trigger in wrangler.toml). docs/REFUNDS.md:20 is a manual instruction to POST to it.
// That Worker must hold the SAME RECONCILE_KEY value as this site (a secret, set by the owner; the value is never written in code).
// An older 30-minute scheduler, if one exists, may also call it (UNVERIFIED: no scheduler is set up in this repository).
// Each call files at most 25 missing payments and sends at most 25 due pending rows (next_ms <= now). Each filed row is sent at once, so one call can make up to
// 50 Moneypenny requests (_mnp.js runCreditOutbox). A payment whose filing throws is skipped for the rest of that run; a call makes at most 50 filing attempts.
// The answer's errors field counts the filing attempts that threw in that run (each one is logged with its payment id). Rows beyond the limits wait for a later call.
// Moneypenny's handling of a repeat is not verified here.
// Tells Moneypenny about captured credit payments it has not been told about yet (a webhook that never came, or Moneypenny was down).
// This route sends no e-mail. Its push to Moneypenny (_mnp.js deliverCredit) carries the payer e-mail stored on the order.
//   ?requeue=1  gives every dead row a fresh start (after a person fixed the key, the clock or Moneypenny). Refunded or disputed rows are left dead.
//   ?close=<rzp_payment_id>  (ITS-13) marks one dead row as dealt with: it is never sent and no longer raises the alert.
// ALERT: when any row is dead, the answer is HTTP 503 with alert "credit_push_dead". This route sends no e-mail itself, and nothing in this
// repository e-mails or messages anyone for a dead row. Whether the caller logs or notifies anyone is UNVERIFIED here.
// The answer is 503 for as long as any row is dead.
// The answer's dead_rows (at most 20: rzp_payment_id, mp_order_id, last_error, attempts, created_ms, amount_minor, currency; the SELECT does
// not name the payer e-mail column, _mnp.js deadRowsOf) is the list to read.
// The read-only status route GET /api/pay/credit-outbox-status (same key check) gives the counts and the same list without running a sweep.
export async function onRequestPost({ request, env }) {
  if (!env.RECONCILE_KEY || !same(request.headers.get("x-reconcile-key") ?? "", env.RECONCILE_KEY)) return new Response("Not found", { status: 404 });
  const q = new URL(request.url).searchParams;
  const out = await runCreditOutbox(env, env.DB, Date.now(), 25, { requeue: q.get("requeue") === "1", close: q.get("close") });
  return json(out.dead_total > 0 ? { ok: false, alert: "credit_push_dead", ...out } : { ok: true, ...out }, out.dead_total > 0 ? 503 : 200);
}
export const onRequest = () => new Response("Not found", { status: 404 });
