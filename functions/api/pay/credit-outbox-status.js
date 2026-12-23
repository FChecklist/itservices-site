/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (W4, audit F-046): the owner's read-only signal for dead credit rows. It returns the counts by status and the dead rows (at most 20;
 *   the payer e-mail column is not selected, _mnp.js deadRowsOf). It changes no row and sends no e-mail or message. This change adds no alert: someone must call this route to see the dead rows.
 */
import { json, same } from "../../_lib.js";
import { creditOutboxStatus } from "../../_mnp.js";
// GET /api/pay/credit-outbox-status   header x-reconcile-key: <RECONCILE_KEY>
// Guarded exactly like POST /api/pay/credit-outbox-run: the same key check (same(), functions/_lib.js:10), and the same 404 for a wrong or missing key
// (the 404 hides that the route exists). Answer: { counts: {pending, sent, dead}, dead_total, dead_rows: [...], unfiled_total }.
// unfiled_total: paid payments with no credit_outbox row yet that pass the sweep's filing rule (CREDIT_ORDER_WHERE, _mnp.js). A value above 0 for long means a backlog. It cannot tell a payment that the sweep has not reached from one whose filing keeps throwing (errors are only in the run answer).
export async function onRequestGet({ request, env }) {
  // WHY the same check as the run route: a wrong or missing key must learn nothing, not even the counts.
  if (!env.RECONCILE_KEY || !same(request.headers.get("x-reconcile-key") ?? "", env.RECONCILE_KEY)) return new Response("Not found", { status: 404 });
  return json({ ok: true, ...(await creditOutboxStatus(env.DB)) });
}
export const onRequest = () => new Response("Not found", { status: 404 });
