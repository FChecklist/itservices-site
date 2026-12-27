# Credit orders: the claim table, limits, deploy, rollback, and the dead-row list

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED** (brought onto 0.4.1 as 0.4.2 on 27 Dec 2026; line numbers below are from the 20 Dec head)

Line references are `file:line` in this repository and name the file they refer to. "Base" means commit a11a5ec. Items marked UNVERIFIED cannot be checked from this repository.

## 0. Terms

- **Recorded order**: a `pay_order` row with product `moneypenny_credits`. A row is written only for a real Razorpay order (`functions/api/pay/credit-order.js:138`).
- **Claim**: a row in `credit_order_claim`, keyed by site and payment_ref (migration `0016_credit_order_claim.sql`). A claim is not a `pay_order` row. It only lets one call create the Razorpay order.
- **Filing rule** (`CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`): a `pay_order` row at the Moneypenny host with a non-empty payer e-mail, of any product. The sweep, `queueCredit` and `unfiled_total` use it. It is the same rule as base (base `functions/_mnp.js:21-22`). The e-mail is not trimmed, so a whitespace-only e-mail passes.
- **Kill switch**: the environment variable `CREDIT_ORDER_PAUSED` (name only). See section 3.

## 1. How a credit order is created (0.3.3)

| Step | Where |
|---|---|
| Kill switch: when `CREDIT_ORDER_PAUSED` is exactly `1`, answer 503 `{"error":"paused"}` before the body, the database or Razorpay | `functions/api/pay/credit-order.js:44` |
| 1. A recorded order for the payment_ref is returned (`repeat: true`), or 409 if amount, currency, plan or payer differ | `credit-order.js:71`, `:76` |
| 2. Claim: one plain INSERT into `credit_order_claim`. Success = this call may create the Razorpay order | `credit-order.js:85`, `:87` |
| 2a. A primary-key clash on `credit_order_claim` is the only error treated as "held by another call"; any other database error is rethrown (500, before any Razorpay call) | `credit-order.js:90` |
| 2b. Held: a recorded order is returned if one appears; a claim older than 2 minutes is taken over by one conditional UPDATE; otherwise wait (20 x 250 ms, about 5 s), then 409 `in_progress` | `credit-order.js:102-109` |
| 3. Razorpay order, limited to 8 s (headers and body). Failure, or no order id: release own claim, answer 502 with no order id | `credit-order.js:115`, `:119`, `:125` |
| 4. Record: one INSERT into `pay_order` that runs only while our claim still holds our claim_id. Then release own claim. Zero rows: 502 with no order id | `credit-order.js:138`, `:145`, `:146` |

A takeover during step 3 means the takeover owner records its order. Our insert then writes nothing, and we answer 502 with no order id.

## 2. Repeats and limits

| When the repeat arrives | Answer |
|---|---|
| The order is recorded, and amount, currency, plan and payer match | The same order, `repeat: true` |
| The order is recorded, and a field differs | HTTP 409 (`credit-order.js:72`) |
| Another call holds a fresh claim (under 2 minutes) | Waits about 5 s; then 409 `in_progress` |
| The claim is older than 2 minutes | Taken over by the repeat; a new Razorpay order |
| The kill switch is on | HTTP 503 `{"error":"paused"}`, including for a repeat of a recorded order |

- **A first call can outlive 2 minutes.** The database calls have no time limit (`credit-order.js:76`, `:87`, `:138`). A takeover can then run while the first call is still in its Razorpay call. The first call's insert then writes nothing and it answers 502 with no order id (test "the first call's claim is taken over during its Razorpay call").
- **A Razorpay call that never answers** is stopped by the 8 s limit (`credit-order.js:119`). The limit covers the reply body too: `functions/_lib.js:18` swallows a body-read error, and the check at `credit-order.js:125` turns that into a failure.
- **Ambiguous Razorpay errors.** If Razorpay created the order but the reply was lost, the claim is released and a retry opens a second order. The first order's id never reached the payer. Whether Razorpay accepts a payment on it is UNVERIFIED.
- **Old code is not changed by this design.** Base code does not read `credit_order_claim`. While old code serves requests, the base race exists exactly as before: two concurrent calls can each record an order (base `functions/api/pay/credit-order.js:44-47` and `:54`). Nothing in this change removes that.
- **Two calls can each receive an order id** only in that base race. Whether Razorpay accepts a payment on each order is UNVERIFIED.

## 3. Kill switch (ops tool; no deploy or rollback step needs it)

- `CREDIT_ORDER_PAUSED` must be exactly `1`. Any other value, including `true`, does not pause (test "only the exact value 1 pauses").
- While it is `1`, `POST /api/pay/credit-order` answers 503 `{"error":"paused"}` as its first check (`credit-order.js:44`), before the body, the database or Razorpay. It writes no row, and a repeat for a recorded order is also answered 503.
- What the payer sees: the credit purchase is unavailable (503). A payer who reloads during a pause sees the same.
- It exists only in 0.3.3. Old code has no such check.
- How a variable change reaches a running deployment is UNVERIFIED in this repository.

## 4. Deploy and rollback

**Deploy.** Migration `0016_credit_order_claim.sql` is additive: it creates the table `credit_order_claim` and nothing else (no index on `pay_order`, no change to `pay_order`). Apply it BEFORE the code (0.4.2) is deployed: the new code needs the table for every credit order. Old code ignores the table. `static/version.json` says "Not deployed" and `released: null` today (`static/version.json:1`); the deploy commit edits it. CI does not cover that edit.

**Rollback.** Deploy the old code. The table is then unused and harmless. `DROP TABLE IF EXISTS credit_order_claim;` is optional. No index is dropped, so no step depends on the kill switch reaching a running instance.

**Required human check before the deploy.** Moneypenny no longer sends `moneypenny_credits` to `/api/pay/order`. Nothing in this repository shows whether it does. If it does, its credit sales get HTTP 400 (`functions/api/pay/order.js:30`). Record the check.

The live version is UNVERIFIED in this repository: `CHANGELOG.md` says 0.3.0 is live and 0.3.2 is not deployed.

## 5. Duplicate orders (diagnostic only)

Old code can record two orders for one payment_ref (section 2). The finder below lists them. It is a diagnostic, not a prerequisite for any step. It only reads.

```sql
-- BEGIN duplicate-finder
SELECT site, site_payment_ref, COUNT(*) AS n, GROUP_CONCAT(rzp_order_id) AS rzp_order_ids
FROM pay_order
WHERE product = 'moneypenny_credits' AND site_payment_ref IS NOT NULL
GROUP BY site, site_payment_ref
HAVING COUNT(*) > 1;
-- END duplicate-finder
```

It does not show payment status. If a duplicate pair is paid, the owner decides the credit or the refund (section 9). This PR does not change or delete any `pay_order` row.

## 6. Stuck claims (diagnostic only)

A claim is one row in `credit_order_claim`. Its own call releases it after a failed Razorpay call or a failed insert (`credit-order.js:115`). A claim older than 2 minutes is taken over by the next repeat. The owner does not need to act on claims.

```sql
-- BEGIN stuck-claims
SELECT site, site_payment_ref, claim_id, created_ms
FROM credit_order_claim
ORDER BY created_ms;
-- END stuck-claims
```

## 7. Retention

Retention reads and deletes `pay_order` rows only (`functions/_retention.js:8`). It does not touch `credit_order_claim`, and no rule was added for it. It can still delete an unpaid recorded credit order older than 30 days (`functions/_retention.js:6`). Its id was returned on the original answer, so the payer may hold it; a later repeat then opens a new order. Retention runs only with `apply=1` and `RETENTION_LIVE` set to `"1"` (`functions/api/pay/retention.js:8`), is off by default, and nothing schedules it (`functions/api/pay/retention.js:3`).

## 8. Dead rows and the sweep

- **Filing rule.** The sweep (`functions/_mnp.js:109`) selects only payments that pass the filing rule, before its LIMIT. A stranded payment (no order with a payer e-mail at this host) is never selected, so it takes no slot. The sweep no longer stalls behind stranded payments.
- **Failures.** A payment whose filing throws is logged, counted in `errors` (`functions/_mnp.js:116`), and skipped within that run. A run makes at most 50 filing attempts (`functions/_mnp.js:106`). So a payment that keeps failing does not hold back newer ones, unless 50 or more failing payments are older than it. With k such payments (25 <= k <= 49) older than a fileable one, a run files at most 50 - k newer payments. The next run tries the failing payments again, oldest first. `unfiled_total` counts them too, and cannot tell them from payments the sweep has not reached yet.
- **Base code.** The base sweep selects up to 25 paid payments with no outbox row, in no defined order (base `functions/_mnp.js:58-60`, no ORDER BY). Whether base code would file none of the later payments on each run depends on the same rows coming back, which is UNVERIFIED.
- **Dead rows.** Up to 20 are listed, and the SELECT does not name the payer e-mail (`functions/_mnp.js:30`). The run route answers 503 `credit_push_dead` when any row is dead (`functions/api/pay/credit-outbox-run.js`).
- **Status route.** `GET /api/pay/credit-outbox-status` with the reconcile key answers `{ok, counts, dead_total, dead_rows, unfiled_total}`. `unfiled_total` is paid payments with no outbox row whose order passes the filing rule (`functions/_mnp.js:38`), of any product. Without the key it returns 404.
- **Sizing.** A run can make up to 50 Moneypenny requests plus D1 calls for each row. Cloudflare subrequest limits are not analysed (UNVERIFIED).
- **Overlapping runs** take no lock, so two runs can both send one pending row. `signedPost` sets no timeout (base code). Whether Moneypenny treats a repeated idempotency key as one credit is UNVERIFIED.

## 9. Stranded payments and paid duplicates

**Stranded payment.** A payment is stored as `paid` but has no order at this host with a payer e-mail. The webhook still stores it (`functions/_central.js:95`), and `queueCredit` returns `queued: false` (`functions/_mnp.js:56`), so no credit is sent. Finder (read-only; it reads `payment` for its candidates, and its NOT EXISTS checks read `pay_order` and `credit_outbox`):

```sql
-- BEGIN stranded-payments
SELECT p.rzp_payment_id, p.rzp_order_id, p.amount_minor, p.currency, p.created_ms, p.site_payment_ref, p.notes
FROM payment p
WHERE p.site = 'moneypenny.corporatetambola.com'
  AND p.status = 'paid'
  AND NOT EXISTS (SELECT 1 FROM pay_order o WHERE o.rzp_order_id = p.rzp_order_id AND o.site = p.site AND o.payer_email IS NOT NULL AND o.payer_email <> '')
  AND NOT EXISTS (SELECT 1 FROM credit_outbox c WHERE c.rzp_payment_id = p.rzp_payment_id)
ORDER BY p.created_ms;
-- END stranded-payments
```

The host literal equals `MNP_HOST` at `functions/_lib.js:35` today; if that constant changes, change the literal too. The finder cannot see a captured payment that neither the webhook nor reconcile (`functions/api/pay/reconcile.js:35`) recorded; find it in the Razorpay dashboard.

**Two paid duplicate orders.** Each payment gets its own `credit_outbox` row, keyed by payment id (`functions/_mnp.js:81`, idempotency key `pay:<path>:<rzp_payment_id>`). The sweep delivers both, so two deliveries are sent. Whether Moneypenny credits both is UNVERIFIED. No alert is raised, and no procedure in this repository stops the second delivery. Owner options: refund one payment, or stop one delivery by hand. Record the decision first.

**commission.js** can return the other payment for a shared `(site, site_payment_ref)`: `functions/api/pay/commission.js:21` takes one paid payment by that ref. This PR does not change it; it is not checked here.

## 10. Tests

- `test/credit-order-claim-dead-rows.test.js` covers the claim table, the kill switch, the sweep, dead rows and the status route. The base-proof and mutation expectations are in `.github/workflows/ci.yml` and `tools/`.
- Migration 0016 is checked to add a table and no index on `pay_order`.
