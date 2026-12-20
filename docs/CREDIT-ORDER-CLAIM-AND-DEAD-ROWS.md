# Credit orders: concurrency, timeouts and the dead-row list

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED**

Covers registry items W3 (order race, audit F-045 / M10) and W4 (dead-row signal, audit F-046). Every statement below is a fact about the code at the cited file:line, or it is marked UNVERIFIED.

## 1. What the code does

| Step | Where |
|---|---|
| The claim is an `INSERT OR IGNORE` of a row with a placeholder id `claim_...`, status `claiming` | `functions/api/pay/credit-order.js:101` |
| A refused insert is detected from the change count | `credit-order.js:103` |
| Unique index on (site, site_payment_ref) for `product = 'moneypenny_credits'` only | `migrations/0016_credit_order_claim_unique.sql` |
| Migration 0003 has a NON-unique index on the same columns, so without 0016 both rows would be inserted | `migrations/0003_orders_keys.sql:4` |
| Prior-row lookup, filtered to credit rows | `credit-order.js:79` |
| A repeat waits up to 20 x 250 ms (about 5 s), then answers 409 | `credit-order.js:74-96`, constants at `:74` |
| A claim older than 2 minutes (`CLAIM_STALE_MS`) is taken over by one conditional UPDATE | `credit-order.js:40`, `:85-89` |
| Razorpay call: 8 s limit (`DEFAULT_RZP_TIMEOUT_MS`, override `CREDIT_ORDER_TIMEOUT_MS`), AbortController | `credit-order.js:43`, `:112`, `:115` |
| The 8 s limit covers the reply body: `rzpFetch` returns `{}` when reading the body fails, so the route rejects a reply without an order id | `functions/_lib.js:18` (swallow), `credit-order.js:118` (check) |
| On any Razorpay failure the route deletes its own claim and answers 502 | `credit-order.js:120-127` |
| If that DELETE itself fails, the error is logged and the claim stays until the takeover | `credit-order.js:126-127` |
| Recording the order id (step 3) matches the claim by id and status; a changed row gives 502 with no overwrite | `credit-order.js:133-139` |
| `/api/pay/order` refuses `product = moneypenny_credits` with HTTP 400 before any Razorpay call | `functions/api/pay/order.js:28` |
| Dead-row list: up to 20 rows, the SELECT names its columns and omits the payer e-mail | `functions/_mnp.js:23` |
| The push to Moneypenny sends the payer e-mail in a signed request | `functions/_mnp.js` `deliverCredit` (signedPost) |

## 2. What a repeat call gets

| Situation when the repeat arrives | Answer |
|---|---|
| The first call recorded its Razorpay order | The same order, `repeat: true` |
| The first call is still running after about 5 s | HTTP 409, no order |
| The first call failed (its claim was deleted) | A NEW Razorpay order |
| The first call's claim is older than 2 minutes | The claim is taken over, a NEW Razorpay order |

## 3. Limits

- **A second Razorpay order is possible** after an ambiguous Razorpay error: Razorpay created the order, but the reply was lost or timed out. The claim is deleted, and the retry opens a new order. The first order's id never reached the payer.
- **A second Razorpay order is possible** after a stale claim is taken over (section 2).
- **A claim can stay up to 2 minutes** if its DELETE fails (`credit-order.js:126-127`) or if the database fails after Razorpay answered (`credit-order.js:133-139`, which returns 502).
- **The 2-minute age is not a guarantee that the first call has ended.** The database calls in the claim path (the INSERT, the prior SELECT, the UPDATE at `:85-89` and `:133`) have no time limit in the code. Only the Razorpay call has one.
- **Whether Razorpay accepts a payment on a stray order is UNVERIFIED** (no live test).
- **Retention, once it runs, would delete stuck claims.** `functions/_retention.js:8` deletes unpaid orders older than 30 days that have no payment row. A stuck claim has no payment row, so it matches. The route is not scheduled in this repository (`functions/api/pay/retention.js:3`), and it deletes only when `apply=1` and `RETENTION_LIVE` is `"1"` (`retention.js:8`).
- **No push alert exists in this repository.** Nothing here e-mails or messages anyone when a credit row goes dead. The run route answers 503 with `credit_push_dead` and the list, and the status route returns the same list when called with the reconcile key. Whether the Moneypenny Worker that calls the run route writes it to a log or sends a notice is UNVERIFIED here.
- Credit rows that are already dead before this version need a person to decide (requeue or leave). No automatic action was added.
- No console screen shows the dead count.

## 4. Pre-deploy steps for the owner (none have been done)

1. Run the duplicate finder (section 5). It must return no rows.
2. Run the stuck-claim finder (section 6). Each row must be checked at Razorpay and in Moneypenny before anything else is done to it.
3. Apply `migrations/0016_credit_order_claim_unique.sql`. If it fails with a UNIQUE error, return to step 1.
4. Deploy the 0.3.3 code. The concurrency protection needs the index, so do not deploy before step 3.
5. Check the status route: `GET /api/pay/credit-outbox-status` with the reconcile key returns `{ok, counts, dead_total, dead_rows}`. Without the key it returns 404.
6. Check the repeat rule only with a test payment_ref. Each successful live `credit-order` call creates a real, unpaid Razorpay order.
7. Record the deploy in the registry and in the `app_versions` table, after the owner approves the pull request.

## 5. Duplicate finder (read-only; run on the live database before migration 0016)

Run it in the D1 console for the live IT Services database. It only reads.

```sql
-- BEGIN duplicate-finder
SELECT site, site_payment_ref, COUNT(*) AS n, GROUP_CONCAT(rzp_order_id) AS rzp_order_ids
FROM pay_order
WHERE product = 'moneypenny_credits' AND site_payment_ref IS NOT NULL
GROUP BY site, site_payment_ref
HAVING COUNT(*) > 1;
-- END duplicate-finder
```

Any row means migration 0016 will fail. The owner decides which order stays first.

## 6. Stuck-claim finder (read-only)

```sql
-- BEGIN stuck-claims
SELECT rzp_order_id, site, site_payment_ref, created_ms
FROM pay_order
WHERE status = 'claiming'
ORDER BY created_ms;
-- END stuck-claims
```

For each row, look up the payment_ref in Moneypenny. Then search the Razorpay dashboard for an order whose receipt is that payment_ref (the code sends `receipt = payment_ref` cut to 40 characters, `credit-order.js:115`). Do not delete a row until that check is recorded.

## 7. How the tests run

- `.github/workflows/ci.yml` runs `bun test test/` (Bun 1.3.14) on every push and pull request. The job name is `test`.
- A manual run (`workflow_dispatch`) with `base_proof` runs `tools/base-proof.sh` against master a11a5ec. It fails unless the split is exactly 8 pass and 22 fail (30 tests on master a11a5ec).
- A manual run with `mutation` runs `tools/mutation-check.sh`. It breaks four guards in `credit-order.js` in turn and fails unless a test fails for each.
- The workflow reads the repository and uses no secrets.
- The counts for a given head are in the pull request description, with the run IDs.
