# Credit orders: one order per payment, and the dead-row signal

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED**

Covers registry items W3 (order race, audit F-045 / M10) and W4 (dead-row signal, audit F-046). Audit PAY3-B1 (FAIL on head 9e8d0e6) findings M1 and M2 are addressed here.

## 1. What changes in 0.3.3, in plain words

- **Concurrent calls share one order, while the first call is running.** `/api/pay/credit-order` claims the payment_ref in the database before it asks Razorpay. A second call that arrives during the first call waits for it and gets the same order. The wait is about 5 seconds. **If the first call is slower than about 5 seconds, the second call gets HTTP 409 "still being set up"** (it does not get an order, and it opens none). This is a stated limit, not a bug to fix silently.
- **A database rule backs this up.** Migration `0016_credit_order_claim_unique.sql` adds a unique index on (site, site_payment_ref) for credit orders only.
- **A stuck claim is taken over by a repeat call once it is 2 minutes old.** The repeat call then opens a new order. The 2 minutes is not a guarantee that the first call has ended: the database calls in this path have no time limit (see section 5).
- **Razorpay calls give up after 8 seconds** (owner may set `CREDIT_ORDER_TIMEOUT_MS`). A timeout is treated like a refusal: the claim is removed and the payer gets a 502.
- **Dead credit rows are listed for the owner.** `/api/pay/credit-outbox-run` answers with `dead_rows` (at most 20). The read-only route `GET /api/pay/credit-outbox-status` gives counts by status and the same list.

### LIMIT: a second Razorpay order is still possible

This version does **not** make a second Razorpay order impossible. A second order can be opened in these cases:

- Razorpay created the order but the reply was lost or timed out. The claim is removed (or, after 2 minutes, taken over) and the payer's retry opens a new order. The first order is stray: its id never reached the payer's checkout, so it should stay unpaid. This code cannot prove that from inside the service. Razorpay behaviour is unverified until live.
- The database failed after Razorpay created the order. The row stays a claim, and after 2 minutes a repeat takes it over and opens a new order. The first order must be checked at Razorpay by the owner (section 3).

These cases are covered by tests that name them (`test/credit-order-claim-dead-rows.test.js`, "the database fails after Razorpay opened the order" and the timeout test).

### Behaviour changes (complete list)

1. `/api/pay/credit-order`: a new order is claimed before Razorpay is called. A repeat call that arrives while the first call is still running waits up to about 5 seconds, then gets the same order (`repeat: true`). If the claim is still not finished after that, the reply is HTTP 409 `this payment is still being set up, try again in a moment`. This 409 is new.
2. `/api/pay/credit-order`: a claim older than 2 minutes is taken over by a repeat call. The take-over is one conditional database update, so only one call takes a given stale claim.
3. `/api/pay/credit-order`: a Razorpay call that does not answer within 8 seconds fails (HTTP 502). The claim is removed. Before 0.3.3 a hung call never ended.
4. `/api/pay/credit-order`: if Razorpay refuses or times out, the claim row is deleted before the 502 is returned.
5. `/api/pay/credit-order`: if the order was opened at Razorpay but the database could not record its id, the reply is HTTP 502 with a message to ask the owner to check. This 502 is new.
6. Migration 0016: a unique index on credit orders (site, site_payment_ref). A second credit row for the same payment_ref is refused by the database.
7. `/api/pay/credit-outbox-run`: the answer gains `dead_rows`, a list of up to 20 dead rows with the fields `rzp_payment_id`, `mp_order_id`, `last_error`, `attempts`, `created_ms`, `amount_minor`, `currency`. No payer e-mail is read or returned. Status codes and the other fields are unchanged.
8. New route `GET /api/pay/credit-outbox-status`. Header `x-reconcile-key` as for the run route. A wrong or missing key gets HTTP 404, the same answer the run route gives. It changes no row and sends nothing.
9. Unchanged: game orders (`/api/pay/order`, the direct game route) are not touched. Their payment_ref may still repeat, as before.

### Not a push alert

**This repository sends no push alert.** Nothing in this repository e-mails, texts or messages anyone when a credit row goes dead. The run route's HTTP 503 and its `dead_rows` list are returned to whoever calls the route. The status route returns the same list when called with the reconcile key. Whether the Moneypenny Worker that calls the run route writes its answer to a log or sends a notice is not verified from this repository.

## 2. Read-only duplicate finder (run this first on live)

Run in the Cloudflare D1 console for the live IT Services database (the name is set by the owner; not written here). It only reads.

```sql
-- BEGIN duplicate-finder
SELECT site, site_payment_ref, COUNT(*) AS n, GROUP_CONCAT(rzp_order_id) AS rzp_order_ids
FROM pay_order
WHERE product = 'moneypenny_credits' AND site_payment_ref IS NOT NULL
GROUP BY site, site_payment_ref
HAVING COUNT(*) > 1;
-- END duplicate-finder
```

- No rows: migration 0016 can be applied.
- Any row: migration 0016 will fail. The owner decides which order stays. Do not apply 0016 until this list is empty.

## 3. Read-only stuck-claim finder

A claim that never got its Razorpay order id is left behind if the Worker stopped between the two steps, or if the database failed after Razorpay opened the order. A claim older than 2 minutes is taken over automatically by the next repeat call, which opens a new Razorpay order. The owner must check the first order before or after that happens.

```sql
-- BEGIN stuck-claims
SELECT rzp_order_id, site, site_payment_ref, created_ms
FROM pay_order
WHERE status = 'claiming'
ORDER BY created_ms;
-- END stuck-claims
```

For each row: look up the payment_ref in Moneypenny. Then search the Razorpay dashboard for an order whose receipt is that payment_ref (the code sends `receipt = payment_ref`, cut to 40 characters). If Razorpay shows an order that is not recorded here, it is stray. Record the decision in the registry. Do not delete rows by hand without checking the Razorpay side first.

## 4. Owner pre-deploy checklist (none of this has been done)

1. Run the duplicate finder (section 2). It must return no rows.
2. Run the stuck-claim finder (section 3). It must return no rows, or each row has been checked.
3. Apply migration `0016_credit_order_claim_unique.sql` to the live database. If it fails with a UNIQUE error, go back to step 1.
4. Deploy the 0.3.3 code (Cloudflare Pages). Do not deploy the code before the migration: the claim relies on the index for its concurrency protection.
5. Verify: `GET /api/pay/credit-outbox-status` with the reconcile key returns `{ok: true, counts, dead_total, dead_rows}`. The same request without the key returns 404.
6. Verify the repeat rule only with a payment_ref that is a test value and never a real customer's. Each live `credit-order` call that succeeds creates a real, unpaid Razorpay order. Two calls with the same payment_ref should return the same `orderId`, the second marked `repeat: true`.
7. Record the deploy in the registry (VERSIONS.csv, version-history.csv, releases.csv) and in the database `app_versions` table, after the owner has approved the pull request.

## 4a. How the tests run

- GitHub Actions workflow `.github/workflows/ci.yml` runs the full suite (`bun test test/`, Bun 1.3.14) on every push and pull request, on a clean Ubuntu runner.
- A manual run (workflow_dispatch) can also run the base proof (`tools/base-proof.sh`: the new test file run one test at a time against master a11a5ec) and the mutation checks (`tools/mutation-check.sh`: three deliberate breaks of `credit-order.js`, each must make a test fail).
- The workflow uses no secrets and only reads the repository. It deploys nothing.

## 5. Residual limits (what this does not prove or fix)

- Not tested against live Razorpay or live Moneypenny. The tests use stand-ins (`test/credit-order-claim-dead-rows.test.js`).
- A second Razorpay order is possible after an ambiguous Razorpay error (lost or timed-out reply) and after a stale claim is taken over. See section 1, LIMIT.
- A stray order's status at Razorpay (whether it can still be paid) is unverified until live.
- Credit rows that reached 'dead' before this version still need a person to decide (requeue or leave). No new automatic action was added.
- No console screen shows the dead count. In this repository the status route is the only way to see it.
- Payments captured on an order whose id never reached `pay_order` are filed but not credited, with no alert (audit m6, unverified).
- **Retention, once switched on, would delete stuck claims.** `functions/_retention.js` deletes orders that are not `paid`, are older than 30 days, and have NO payment row (`rzp_order_id NOT IN (SELECT rzp_order_id FROM payment ...)`). A stuck claim has no payment row, so it matches. A Razorpay order that may exist for it would then have no record here. The job is NOT switched on (it is a dry run unless apply=1 and the secret `RETENTION_LIVE` is "1"). Decide how to handle stuck claims before switching it on.
- **Product value:** `/api/pay/order` refuses `product = moneypenny_credits` (HTTP 400, no Razorpay call). A credit row written there would be inside the unique index, and a second insert with the same payment_ref would be silently ignored (`INSERT OR IGNORE`), leaving its Razorpay order unrecorded. Tested in `test/credit-order-claim-dead-rows.test.js`.
- **Database calls have no time limit** in the claim path (the claim insert, the prior SELECT, the step-3 UPDATE). Only the Razorpay call is limited (8 seconds). So a first call can still be running after the 2-minute takeover age. Its Razorpay order, if created, then stays unrecorded. This is a stated limit.
