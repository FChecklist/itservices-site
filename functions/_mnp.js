/*
 * Project: IT_SERVICES
 * Version: 0.3.3
 * Change ID: CHG-ITS-20261220-W3W4
 * Date: 2026-12-20
 * Purpose (W4, audit F-046): a dead credit row (Moneypenny refused it, retries ran out, or it was refunded or disputed) is now listed
 *   for the owner: the run answer carries up to 20 dead rows, and GET /api/pay/credit-outbox-status returns the counts and the same list.
 *   This file sends no e-mail and no owner alert. Its push to Moneypenny (deliverCredit, via signedPost) carries the payer e-mail
 *   from credit_outbox.payer_email in the signed request. The dead-row list (deadRowsOf) does not select that column.
 */
// The push to Moneypenny (backup path for a closed browser tab): a captured payment for a Moneypenny credit order is told to Moneypenny,
// signed with the PURCHASE key that only this service holds, once per Razorpay payment id. Moneypenny credits the lot and pays the game in one step.
//   env.MNP_BASE_URL, env.MNP_KEY_ID, env.MNP_KEY_SECRET   (secrets; unset = nothing is sent, rows wait)
import { hmacHex, sha256, MNP_HOST } from "./_lib.js";
import { DOUBLE_CHARGE_ERRORS } from "./_refunds.js";
const MIN = 60_000, MAX_ATTEMPTS = 10;
const PATH = "/v1/game_pay/payment_confirmed";
// the owner sees at most this many dead rows at once (keeps the answer short; the count is always exact)
const DEAD_LIST_MAX = 20;
const mnpReady = (env) => !!(env.MNP_BASE_URL && env.MNP_KEY_ID && env.MNP_KEY_SECRET);
// THE one filing rule, used by the sweep query, queueCredit, unfiled_total and the section 9 finder in the docs. Use it with the alias o (pay_order).
// It is the base rule: an order at this Moneypenny host with a payer e-mail, of any product. The e-mail is not trimmed, so a whitespace-only one passes.
// It is not the same as a credit row (product moneypenny_credits), which the claim, the unique index and the duplicate finder use.
const CREDIT_ORDER_WHERE = `o.site = '${MNP_HOST}' AND o.payer_email IS NOT NULL AND o.payer_email <> ''`;

/** The dead rows for the owner. Only the columns named here are read. The payer's e-mail column is not selected, so it is not in the answer.
 *  last_error is selected and is not checked. It is set in deliverCredit: 'refunded_or_disputed' (a refund or dispute was found), 'unreachable'
 *  (a network error), or Moneypenny's error code (at most 80 characters), or the HTTP status when the reply has no code. It is null after a 2xx,
 *  and also after a reply that is neither 2xx nor 4xx/5xx (for example a 3xx, which sets no error text). */
export async function deadRowsOf(db) {
  return (await db.prepare(`SELECT rzp_payment_id, mp_order_id, last_error, attempts, created_ms, amount_minor, currency FROM credit_outbox WHERE status='dead' AND NOT (${REFUNDED_DOUBLE}) ORDER BY created_ms LIMIT ?`).bind(DEAD_LIST_MAX).all()).results ?? [];
}

/** Read-only status for the owner: counts by state, the dead rows, and unfiled_total. It changes nothing and sends nothing.
 *  unfiled_total = paid payments with no credit_outbox row whose order passes CREDIT_ORDER_WHERE (any product): the sweep's own selection. Per-run errors are only in the run answer. */
export async function creditOutboxStatus(db) {
  const counts = { pending: 0, sent: 0, dead: 0 };
  for (const r of (await db.prepare("SELECT status, COUNT(*) AS n FROM credit_outbox GROUP BY status").all()).results ?? []) counts[r.status] = r.n;
  const unfiled = (await db.prepare(`SELECT COUNT(*) AS n FROM payment p WHERE p.site=? AND p.status='paid' AND NOT EXISTS (SELECT 1 FROM credit_outbox c WHERE c.rzp_payment_id=p.rzp_payment_id) AND EXISTS (SELECT 1 FROM pay_order o WHERE o.rzp_order_id=p.rzp_order_id AND o.site=p.site AND ${CREDIT_ORDER_WHERE})`).bind(MNP_HOST).first())?.n ?? 0;
  // a double charge that was refunded in full is finished and is not counted or listed (same rule as the run route)
  const open = (await db.prepare(`SELECT COUNT(*) n FROM credit_outbox WHERE status='dead' AND NOT (${REFUNDED_DOUBLE})`).first())?.n ?? 0;
  return { counts, dead_total: open, dead_rows: await deadRowsOf(db), unfiled_total: unfiled };
}

/** Moneypenny's signing rule: HMAC-SHA256(secret, [timestamp, nonce, METHOD, pathWithQuery, sha256hex(body), idempotencyKey].join("\n")). */
export async function signedPost(env, path, bodyObj, idem, now = Date.now()) {
  const body = JSON.stringify(bodyObj), nonce = crypto.randomUUID();
  const sig = await hmacHex(env.MNP_KEY_SECRET, [String(now), nonce, "POST", path, await sha256(body), idem].join("\n"));
  return fetch(env.MNP_BASE_URL.replace(/\/$/, "") + path, { method: "POST", headers: { "content-type": "application/json", "x-mnp-key": env.MNP_KEY_ID, "x-mnp-timestamp": String(now), "x-mnp-nonce": nonce, "x-mnp-signature": sig, "idempotency-key": idem }, body });
}

/** Files the captured payment for delivery (once per payment id) and tries to deliver it now. Never throws: a failure only means "later". */
export async function queueCredit(env, db, paymentId, now = Date.now()) {
  try {
    const p = await db.prepare("SELECT rzp_payment_id, rzp_order_id, amount_minor, currency, status, site FROM payment WHERE rzp_payment_id=?").bind(paymentId).first();
    if (!p || p.site !== MNP_HOST || p.status !== "paid") return { queued: false };
    // the same filing rule as the sweep (CREDIT_ORDER_WHERE): an order at this host with a payer e-mail. An order with an empty or missing e-mail is not filed.
    const o = await db.prepare(`SELECT o.site_payment_ref, o.payer_email FROM pay_order o WHERE o.rzp_order_id=? AND o.site=? AND ${CREDIT_ORDER_WHERE}`).bind(p.rzp_order_id, MNP_HOST).first();
    if (!o) return { queued: false };
    await db.prepare("INSERT OR IGNORE INTO credit_outbox(rzp_payment_id,rzp_order_id,mp_order_id,payer_email,amount_minor,currency,status,attempts,next_ms,created_ms) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .bind(p.rzp_payment_id, p.rzp_order_id, o.site_payment_ref, o.payer_email, p.amount_minor, p.currency, "pending", 0, now, now).run();
    const d = await deliverCredit(env, db, paymentId, now);
    return { queued: true, sent: !!d.sent, dead: !!d.dead };
  } catch (e) {
    // logged, so a payment that keeps failing is visible in the logs as well as in the run answer (field errors). Only the payment id and the message are logged.
    console.error("credit: could not file payment", String(paymentId).slice(0, 60), String(e?.message ?? e).slice(0, 120));
    return { queued: false, error: true };
  }
}

/** One delivery attempt. 2xx = sent. A 4xx other than 408, 429, 401 and 403 = dead (a person must look: wrong payer, amount mismatch).
 *  A network error, a 5xx, or one of those four 4xx = tried again later with back-off, until MAX_ATTEMPTS. */
export async function deliverCredit(env, db, paymentId, now = Date.now()) {
  const r = await db.prepare("SELECT * FROM credit_outbox WHERE rzp_payment_id=? AND status='pending'").bind(paymentId).first();
  if (!r || !mnpReady(env)) return { sent: false };
  // A payment that was refunded or disputed since it was captured must never mint credits: a person decides (see docs/REFUNDS.md).
  const bad = await db.prepare("SELECT (SELECT refunded_minor FROM payment WHERE rzp_payment_id=?) rf, (SELECT COUNT(*) FROM dispute WHERE rzp_payment_id=?) dp").bind(paymentId, paymentId).first();
  if ((bad?.rf ?? 0) > 0 || (bad?.dp ?? 0) > 0) {
    await db.prepare("UPDATE credit_outbox SET status='dead', last_error='refunded_or_disputed' WHERE rzp_payment_id=?").bind(paymentId).run();
    return { sent: false, dead: true };
  }
  let status = 0, err = null, doubled = false;
  try {
    const res = await signedPost(env, PATH, { order_id: r.mp_order_id, payment_ref: r.rzp_payment_id, paid_minor: r.amount_minor, currency: r.currency, payer_email: r.payer_email }, `pay:${PATH}:${r.rzp_payment_id}`, now);
    status = res.status;
    if (status >= 200 && status < 300) { const t = await res.json().catch(() => null); doubled = !!(t?.payment?.refund_due_minor ?? t?.refund_due_minor); }
    if (status >= 400) { const t = await res.json().catch(() => ({})); err = String(t?.error?.code ?? status).slice(0, 80); }
  } catch { err = "unreachable"; }
  // 0.3.1.5: Moneypenny accepted the notice but gave no credits because the game was already paid. The row stays "dead" so the
  // scheduled run keeps alerting the owner until the money has been refunded (see functions/_refunds.js). No money moves here.
  if (doubled) { await db.prepare("UPDATE credit_outbox SET status='dead', attempts=attempts+1, last_error='double_charge' WHERE rzp_payment_id=?").bind(paymentId).run(); return { sent: false, dead: true }; }
  if (status >= 200 && status < 300) { await db.prepare("UPDATE credit_outbox SET status='sent', attempts=attempts+1, sent_ms=?, last_error=NULL WHERE rzp_payment_id=?").bind(now, paymentId).run(); return { sent: true }; }
  const attempts = r.attempts + 1;
  const retryable4xx = status === 408 || status === 429 || status === 401 || status === 403; // 401/403: clock skew or a key not yet set right; a person fixes it, the row waits
  const dead = (status >= 400 && status < 500 && !retryable4xx) || attempts >= MAX_ATTEMPTS;
  await db.prepare("UPDATE credit_outbox SET status=?, attempts=?, next_ms=?, last_error=? WHERE rzp_payment_id=?").bind(dead ? "dead" : "pending", attempts, now + Math.min(2 ** attempts, 60) * MIN, err, paymentId).run();
  return { sent: false, dead };
}

// A double charge that has been refunded in full is finished: it no longer alerts and is never sent again.
const REFUNDED_DOUBLE = `last_error IN (${DOUBLE_CHARGE_ERRORS}) AND EXISTS (SELECT 1 FROM payment p WHERE p.rzp_payment_id=credit_outbox.rzp_payment_id AND p.refunded_minor >= p.amount_minor)`;

/** The scheduled run: files any captured Moneypenny payment that never reached the outbox (a missed webhook), then delivers what is due. */
export async function runCreditOutbox(env, db, now = Date.now(), limit = 25, { requeue = false } = {}) {
  // A person has fixed the cause (key, clock, Moneypenny): give every dead row a fresh start. A refunded or disputed payment goes dead again at once.
  if (requeue) await db.prepare(`UPDATE credit_outbox SET status='pending', attempts=0, next_ms=?, last_error=NULL WHERE status='dead' AND NOT (${REFUNDED_DOUBLE})`).bind(now).run();
  // The sweep files a paid payment that the webhook never reached (queueCredit is called only by the webhook handler and by this sweep).
  // It selects only payments that queueCredit CAN file: the same filing rule (CREDIT_ORDER_WHERE). A stranded payment (no order at this host with a
  // payer e-mail, docs section 9) is never selected, so it cannot use up the limit. Oldest first, so a backlog drains in order.
  // A payment whose queueCredit throws is logged, counted in errors, and skipped for the rest of this run; the run then takes the next oldest.
  // So a payment that keeps failing does not hold back newer ones, unless 50 or more failing payments are older than it. With k such payments
  // (25 <= k <= 49) older than a fileable one, a run files at most 50 - k newer payments (docs section 3).
  // The run makes at most 2 x limit filing attempts and files at most limit rows. Each filed row is sent at once, one request each.
  const skip = [];
  let queued = 0, sent = 0, dead = 0, errors = 0, tried = 0;
  const maxTries = 2 * limit;
  while (queued < limit && tried < maxTries) {
    const notIn = skip.length ? ` AND p.rzp_payment_id NOT IN (${skip.map(() => "?").join(",")})` : "";
    const batch = (await db.prepare(`SELECT p.rzp_payment_id id FROM payment p WHERE p.site=? AND p.status='paid' AND NOT EXISTS (SELECT 1 FROM credit_outbox c WHERE c.rzp_payment_id=p.rzp_payment_id) AND EXISTS (SELECT 1 FROM pay_order o WHERE o.rzp_order_id=p.rzp_order_id AND o.site=p.site AND ${CREDIT_ORDER_WHERE})${notIn} ORDER BY p.created_ms, p.rzp_payment_id LIMIT ?`)
      .bind(MNP_HOST, ...skip, Math.min(limit, maxTries - tried)).all()).results ?? [];
    if (batch.length === 0) break;
    for (const m of batch) {
      if (queued >= limit || tried >= maxTries) break;
      tried++;
      const q = await queueCredit(env, db, m.id, now);
      if (q.error) errors++;
      if (q.queued) queued++; else skip.push(m.id); // a row that was not filed is skipped for the rest of this run, so the loop always ends
      if (q.sent) sent++;
      if (q.dead) dead++;
    }
  }
  const due = (await db.prepare("SELECT rzp_payment_id id FROM credit_outbox WHERE status='pending' AND next_ms<=? ORDER BY next_ms LIMIT ?").bind(now, limit).all()).results ?? [];
  for (const d of due) { const r = await deliverCredit(env, db, d.id, now); if (r.sent) sent++; if (r.dead) dead++; }
  const stuck = (await db.prepare(`SELECT COUNT(*) n FROM credit_outbox WHERE status='dead' AND NOT (${REFUNDED_DOUBLE})`).first())?.n ?? 0;
  // the list of dead rows is returned with the count, so the caller can see which payments need a person (the list does not select the payer e-mail column)
  return { queued, due: due.length, sent, dead, errors, dead_total: stuck, dead_rows: await deadRowsOf(db) };
}
