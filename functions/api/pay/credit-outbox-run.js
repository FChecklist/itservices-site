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
// Nothing in this repository calls this route (no cron or trigger in wrangler.toml).
// That Worker must hold the SAME RECONCILE_KEY value as this site (a secret, set by the owner; the value is never written in code).
// An older 30-minute scheduler, if one exists, may also call it (UNVERIFIED: no scheduler is set up in this repository).
// A second call retries every pending row that is due (next_ms <= now; _mnp.js runCreditOutbox). Moneypenny's handling of a repeat is not verified here.
// Tells Moneypenny about captured credit payments it has not been told about yet (a webhook that never came, or Moneypenny was down).
// This route sends no e-mail. Its push to Moneypenny (_mnp.js deliverCredit) carries the payer e-mail stored on the order.
//   ?requeue=1  gives every dead row a fresh start (after a person fixed the key, the clock or Moneypenny).
// ALERT: when any row is dead, the answer is HTTP 503 with alert "credit_push_dead". This route sends no e-mail itself, and nothing in this
// repository e-mails or messages anyone for a dead row. The 0.3.2 CHANGELOG entry says the Moneypenny cron writes the answer to a log; that is not
// verified in this repository. The answer stays 503 until the rows are sent or dealt with.
// The answer's dead_rows (at most 20: rzp_payment_id, mp_order_id, last_error, attempts, created_ms, amount_minor, currency; never a payer e-mail)
// is the list to read.
// The read-only status route GET /api/pay/credit-outbox-status (same key check) gives the counts and the same list without running a sweep.
export async function onRequestPost({ request, env }) {
  if (!env.RECONCILE_KEY || !same(request.headers.get("x-reconcile-key") ?? "", env.RECONCILE_KEY)) return new Response("Not found", { status: 404 });
  const out = await runCreditOutbox(env, env.DB, Date.now(), 25, { requeue: new URL(request.url).searchParams.get("requeue") === "1" });
  return json(out.dead_total > 0 ? { ok: false, alert: "credit_push_dead", ...out } : { ok: true, ...out }, out.dead_total > 0 ? 503 : 200);
}
export const onRequest = () => new Response("Not found", { status: 404 });
