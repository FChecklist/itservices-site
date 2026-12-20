# Credit orders: one order per payment, and the dead-row signal

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED**

Covers registry items W3 (order race, audit F-045 / M10) and W4 (dead-row signal, audit F-046).

## 1. What changes in 0.3.3, in plain words

- **One Razorpay order per credit payment.** `/api/pay/credit-order` now first claims the payment_ref in the database, then asks Razorpay, then records the order id. Two calls at the same moment give one Razorpay order, and both callers receive it.
- **A database rule backs this up.** Migration `0016_credit_order_claim_unique.sql` adds a unique index on (site, site_payment_ref) for credit orders only.
- **A failed Razorpay call leaves nothing behind.** The claim is removed, so the payer can try again.
- **Dead credit rows are listed for the owner.** `/api/pay/credit-outbox-run` answers with `dead_rows` (at most 20). The new read-only route `GET /api/pay/credit-outbox-status` gives counts by status and the same list.

### Behaviour changes (complete list)

1. `/api/pay/credit-order`: a new order is claimed before Razorpay is called. A repeat call that arrives while the first call is still opening its order waits up to about 5 seconds, then gets the same order (`repeat: true`). If the first call is still not finished after that, the reply is HTTP 409 `this payment is still being set up, try again in a moment`. This 409 is new.
2. `/api/pay/credit-order`: if Razorpay refuses, the claim row is deleted before the 502 is returned. Before 0.3.3 nothing was written in that case, so the outcome is the same for the payer.
3. `/api/pay/credit-order`: if the order was opened at Razorpay but the database could not record its id, the reply is HTTP 502 with a message to ask the owner to check. This 502 is new.
4. Migration 0016: a unique index on credit orders (site, site_payment_ref). A second credit row for the same payment_ref is refused by the database.
5. `/api/pay/credit-outbox-run`: the answer gains `dead_rows`, a list of up to 20 dead rows with the fields `rzp_payment_id`, `mp_order_id`, `last_error`, `attempts`, `created_ms`, `amount_minor`, `currency`. No payer e-mail is read or returned. Status codes and the other fields are unchanged.
6. New route `GET /api/pay/credit-outbox-status`. Header `x-reconcile-key` as for the run route. A wrong or missing key gets HTTP 404, the same answer the run route gives. It changes no row and sends nothing.
7. Unchanged: game orders (`/api/pay/order`, the direct game route) are not touched. Their payment_ref may still repeat, as before.

### Not a push alert

**No push alert exists.** Nothing e-mails, texts or messages the owner when a credit row goes dead. The run route's HTTP 503 and the `dead_rows` list are read only by whoever calls them or reads their log. The owner sees a dead row only by reading the Moneypenny Worker log or by calling the status route.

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

A claim that never got its Razorpay order id is left behind only if the Worker stopped between the two steps. It needs a person to look at it.

```sql
-- BEGIN stuck-claims
SELECT rzp_order_id, site, site_payment_ref, created_ms
FROM pay_order
WHERE status = 'claiming'
ORDER BY created_ms;
-- END stuck-claims
```

A stuck claim means a payer may be told "still being set up" for that payment_ref. Look up the payment_ref in Razorpay and in Moneypenny before deleting the row. Do not delete it without checking.

## 4. Owner pre-deploy checklist (none of this has been done)

1. Run the duplicate finder (section 2). It must return no rows.
2. Run the stuck-claim finder (section 3). It must return no rows, or each row has been checked.
3. Apply migration `0016_credit_order_claim_unique.sql` to the live database. If it fails with a UNIQUE error, go back to step 1.
4. Deploy the 0.3.3 code (Cloudflare Pages). Do not deploy the code before the migration: the new claim insert relies on the index for its race protection.
5. Verify: `GET /api/pay/credit-outbox-status` with the reconcile key returns `{ok: true, counts, dead_total, dead_rows}`. The same request without the key returns 404.
6. Verify: call `/api/pay/credit-order` twice with the same payment_ref from Moneypenny's test key. Both answers carry the same `orderId`, and the second is marked `repeat: true`.
7. Record the deploy in the registry (VERSIONS.csv, version-history.csv, releases.csv) and in the database `app_versions` table, after the owner has approved the pull request.

## 5. Residual limits (what this does not prove or fix)

- Not tested against live Razorpay or live Moneypenny. The tests use stand-ins (`test/credit-order-claim-dead-rows.test.js`).
- If the database fails after Razorpay has created the order (step 3 above), the payer gets a 502 and the claim row stays. Section 3 finds it. The Razorpay order exists but is unpaid and unrecorded until a person checks.
- If Razorpay creates an order but the reply is lost (timeout), the claim is removed and the payer's retry opens a second Razorpay order. The first one should stay unpaid, because its order id never reached the payer's checkout. This is a stray unpaid order, not a double charge. (Unverified until live: whether Razorpay can still take a payment on it.)
- Credit rows that reached 'dead' before this version still need a person to decide (requeue or leave). No new automatic action was added.
- No console screen shows the dead count. The status route is the only signal.
