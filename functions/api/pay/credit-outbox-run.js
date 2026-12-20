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
// Who calls it (PAY-FIX-1, 18 Dec 2026): Moneypenny's Worker, on its 5-minute cron (moneypenny src/scheduled.js callItsCreditSweep).
// That cron exists only once moneypenny PR #20 is merged and deployed; until then nothing in this repository calls this route.
// That Worker must hold the SAME RECONCILE_KEY value as this site (a secret, set by the owner; the value is never written in code).
// An older 30-minute scheduler, if one exists, may also call it (UNVERIFIED: no scheduler is set up in this repository).
// Calling it twice is harmless: a payment that Moneypenny has accepted is not sent again (Moneypenny ignores repeats), and a second call finds nothing new to send.
// Tells Moneypenny about captured credit payments it has not been told about yet (a webhook that never came, or Moneypenny was down).
// Counts only in the answer; no e-mail leaves this route.
//   ?requeue=1  gives every dead row a fresh start (after a person fixed the key, the clock or Moneypenny).
// ALERT: when any row is dead, the answer is HTTP 503 with alert "credit_push_dead". This route sends no e-mail itself. The Moneypenny cron
// writes the answer (status, dead_total) to its Worker log and does not e-mail anyone either, so no owner notice exists yet: the owner sees a
// dead row only by reading that log or by calling this route. It stays 503 until the rows are sent or dealt with.
// NO PUSH ALERT EXISTS (0.3.3): nothing e-mails or messages the owner. The answer's dead_rows (at most 20: rzp_payment_id, mp_order_id, last_error,
// attempts, created_ms, amount_minor, currency; never a payer e-mail) is the list to read.
// The read-only status route GET /api/pay/credit-outbox-status (same key check) gives the counts and the same list without running a sweep.
export async function onRequestPost({ request, env }) {
  if (!env.RECONCILE_KEY || !same(request.headers.get("x-reconcile-key") ?? "", env.RECONCILE_KEY)) return new Response("Not found", { status: 404 });
  const out = await runCreditOutbox(env, env.DB, Date.now(), 25, { requeue: new URL(request.url).searchParams.get("requeue") === "1" });
  return json(out.dead_total > 0 ? { ok: false, alert: "credit_push_dead", ...out } : { ok: true, ...out }, out.dead_total > 0 ? 503 : 200);
}
export const onRequest = () => new Response("Not found", { status: 404 });
