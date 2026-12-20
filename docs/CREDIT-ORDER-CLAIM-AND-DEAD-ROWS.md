# Credit orders: claims, repeats, limits, deploy order, and the dead-row list

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED, NOT MERGED**

Line references are `file:line` in this repository and name the file they refer to. Items marked UNVERIFIED cannot be checked from this repository. "Base" means commit a11a5ec.

## 0. Terms

- **Credit row**: a `pay_order` row with product `moneypenny_credits`. The claim, the prior lookup (`functions/api/pay/credit-order.js:83`), the unique index (migration 0016) and the duplicate finder (section 5) use this.
- **Filing rule** (`CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`): a `pay_order` row at the Moneypenny host with a non-empty payer e-mail, of any product. The sweep, `queueCredit`, `unfiled_total` and the section 9 finder use it. The rule for which orders qualify is the same as base (base `functions/_mnp.js:21-22`, a truthy `payer_email`). The e-mail is not trimmed, so a whitespace-only e-mail passes. New credit rows cannot carry one (`credit-order.js:68-69` trims and checks the e-mail). `functions/api/pay/order.js:45` stores a game order's e-mail untrimmed, so a whitespace-only game e-mail would pass; this is not checked against live data.
- **Kill switch**: the environment variable `CREDIT_ORDER_PAUSED` (name only; the value is `1` to pause). It exists only in 0.3.3. See section 4.

## 1. What the code does

| Step | Where |
|---|---|
| Kill switch: when `CREDIT_ORDER_PAUSED` is `1`, answer 503 `{"error":"paused"}` before the body, the database or Razorpay is touched | `functions/api/pay/credit-order.js`, the first check in `onRequestPost` |
| Prior-row lookup, credit rows only | `functions/api/pay/credit-order.js:83` |
| Claim: plain INSERT of a row with placeholder id `claim_...`, status `claiming`. The unique-index refusal ("UNIQUE constraint failed") means another call holds the claim; any other error is rethrown | `credit-order.js:104-116` |
| Unique index on (site, site_payment_ref) for credit rows | `migrations/0016_credit_order_claim_unique.sql` |
| Non-unique index on the same columns (why 0016 is needed) | `migrations/0003_orders_keys.sql:4` |
| A repeat that finds a claim waits 20 x 250 ms, then answers 409 | `credit-order.js:79`, `:95`, `:99`, `:116` |
| A repeat that finds a claim older than 2 minutes takes it over (one conditional UPDATE) | `credit-order.js:42`, `:89-97` |
| Razorpay call with an 8 s limit covering headers and reply body (`CREDIT_ORDER_TIMEOUT_MS` overrides) | `credit-order.js:45`, `:74`, `:123`, `:126` |
| `rzpFetch` swallows a body-read error and returns `{}` | `functions/_lib.js:18` |
| A reply with no order id is a failure | `credit-order.js:129` |
| On any Razorpay failure: delete own claim, answer 502 (a failed DELETE is logged) | `credit-order.js:131-138` |
| Record the order id on the claim row; a changed row (0 rows) or a database error gives 502 and no order id (the error is logged) | `credit-order.js:143-156` |
| `/api/pay/order` refuses `product = moneypenny_credits` with 400 | `functions/api/pay/order.js:30` |
| The sweep and `queueCredit` use the filing rule | `functions/_mnp.js:23`, `:54-57`, `:109` |
| Dead-row list: up to 20 rows, the SELECT names its columns and omits the payer e-mail | `functions/_mnp.js:30` |
| The push to Moneypenny sends the payer e-mail stored on the order | `functions/_mnp.js:55-57`, `:81` |
| Status route: counts, dead rows, and `unfiled_total` (paid payments with no outbox row whose order passes the filing rule) | `functions/api/pay/credit-outbox-status.js`, `functions/_mnp.js:35-39` |

## 2. What a repeat call gets

| When the repeat arrives | Answer |
|---|---|
| The first call recorded its Razorpay order, and the amount, currency, plan and payer match | The same order, `repeat: true` |
| The first call is still running after about 5 s (20 x 250 ms) | HTTP 409, no order |
| The first call failed and deleted its claim | A NEW Razorpay order |
| The claim is older than 2 minutes and this repeat call takes it over | A NEW Razorpay order |
| The amount, currency, plan or payer differ from the recorded row | HTTP 409 (`credit-order.js:85`) |
| The kill switch is on | HTTP 503 `{"error":"paused"}`, nothing created or deleted |

## 3. Limits

- **A stuck claim is not cleared by a timer.** Nothing runs on a schedule in this repository (`wrangler.toml` has no triggers; `functions/api/pay/retention.js:3` says retention is not scheduled). A claim is removed automatically in two cases: the call that made it deletes it after a failed Razorpay call (`credit-order.js`, the DELETE in the catch block), or retention deletes it (see the retention bullet). The owner's manual DELETE in section 6b is a third way. Otherwise a claim stays until a repeat call for the same payment_ref arrives after 2 minutes and takes it over (the takeover replaces the placeholder; it does not delete it). The status route does not count claims: `creditOutboxStatus` (`functions/_mnp.js:35-39`) counts `credit_outbox` rows and reads `payment` and `pay_order` for `unfiled_total`. Use the stuck-claim query in section 6 for claims.
- **Claims are left behind** when (a) the claim DELETE fails (`credit-order.js:137`, logged), (b) the database fails after Razorpay answered (`credit-order.js:150`, logged, 502 at `:156`), or (c) the Worker stops in between.
- **A second Razorpay order is possible** after an ambiguous Razorpay error (the order was created but the reply was lost or timed out; the claim is deleted and the retry opens a new order). In that case the first order's id never reached the payer.
- **A second Razorpay order is possible** after a takeover (a repeat call after 2 minutes) and after a repeat that follows a failed first call. In those cases the first order's id never reached the payer.
- **A first call can still run after 2 minutes.** The database calls in the claim path have no time limit (`credit-order.js:83`, `:107`, `:145`), so the takeover can run while the first call is alive. The first call then fails its step-3 update (zero rows changed) and answers 502. Test: "the first call's step-3 UPDATE changes 0 rows: it answers 502 with no order id, and the takeover's order is the one recorded".
- **Two calls can each receive an order id** when the unique index is absent (section 4, deploy window). With the index present, a second call cannot create a second row. Whether Razorpay accepts a payment on each order is UNVERIFIED.
- **Retention can delete a stuck claim, and an unpaid recorded credit order.** `functions/_retention.js:8` deletes orders with status not `paid`, created more than `RETENTION.unpaid_order_days` (30, `functions/_retention.js:6`) ago, that have no payment row. A stuck claim matches, and so does a recorded `created` credit order that was never paid. Retention runs only with `?apply=1` and `RETENTION_LIVE` set to `"1"` (`functions/api/pay/retention.js:8`), and it is off by default. Nothing in this repository runs it on a schedule. The deleted order's id was returned on its original answer (`credit-order.js:158`), so the payer may hold it. If a repeat opens a new order later, the payer may hold two orders, and whether the first is payable is UNVERIFIED.
- **This change adds no alert for dead rows.** Nothing added here e-mails or messages anyone for a dead row. The run route answers 503 `credit_push_dead` with the list; the status route returns the same list with the reconcile key. Whether the Moneypenny Worker that calls the run route notifies anyone is UNVERIFIED.
- **The `order.js` refusal applies to every caller.** `functions/api/pay/order.js:30` refuses `moneypenny_credits` for every caller. If Moneypenny still sends that product there, its credit sales get HTTP 400 before any Razorpay call. Nothing in this repository shows whether it does (UNCHECKED; section 7 step 5 is the required check). The product stored for other orders is the caller's string, not normalised (`functions/api/pay/order.js:23`).
- **Filing failures.** If filing a payment throws (for example its database calls fail), `queueCredit` logs the payment id and the error message (`functions/_mnp.js`, the catch in `queueCredit`), and the run counts it in `errors`. The sweep skips that payment for the rest of the run and takes the next oldest. A run makes at most 50 filing attempts (`functions/_mnp.js`, `maxTries = 2 * limit`). So if 50 or more such payments are older than a fileable one, that payment is not reached in that run. With k such payments older than a fileable one, where 25 <= k <= 49, a run files at most 50 minus k of the newer payments. The next run tries the failing payments again, oldest first. The status route's `unfiled_total` counts them too, and it cannot tell them from payments the sweep has not reached yet. `errors` can also count a payment whose row was written: if `deliverCredit` throws after the `credit_outbox` INSERT (`functions/_mnp.js:57-64`), the row exists, the attempt is counted as an error, and the payment is skipped for the run. So `errors` can be higher than the number of payments that were not filed. Test: "25 payments whose filing throws do not stop a newer credit payment from being filed, and the run answer counts the 25 errors".
- **The sweep no longer stalls behind stranded payments** (payments with no order that has a payer e-mail at this host, which the sweep never selects; `functions/_mnp.js:108`). A payment whose filing throws is skipped within a run, up to the limit above.
- **Head-of-line blocking in base code.** The base sweep (`functions/_mnp.js:58-60`) selects up to 25 paid payments with no outbox row, in no defined order (its query has no ORDER BY), with no filing-rule check and no skip. If the same 25 or more payments that cannot be filed come back on each run, base code would file none of the payments behind them. This is UNVERIFIED: it depends on the row order, which the query does not define.
- **commission.js can pick the wrong payment.** Credit and game orders can share `(site, site_payment_ref)` at the Moneypenny host: the credit prior lookup filters to credit rows (`credit-order.js:83`), and base matched any product (base `credit-order.js:44`). `functions/api/pay/commission.js:21` looks up a paid payment by `site_payment_ref` and takes one row (`ORDER BY captured_ms DESC LIMIT 1`), so for a shared ref it can return the other payment. This PR does not change `commission.js`; it is not checked here.
- **Overlapping runs.** A run takes no lock. Two overlapping runs can both read the same pending row and both send it. `signedPost` (`functions/_mnp.js`) sets no timeout; that is base code. Whether Moneypenny treats a repeated `idempotency-key` as one credit is UNVERIFIED here.
- **Sizing.** One run can make up to 50 filing attempts (at most 25 rows filed, each sent at once) and up to 25 due sends, so up to 50 Moneypenny requests, plus the D1 calls for each row. Cloudflare subrequest limits are not analysed here (UNVERIFIED).
- Dead credit rows that exist before this version need a person to decide (requeue or leave). No automatic action was added.
- **Mutation checks cover four guards only:** A claim ownership, B stale takeover, C Razorpay timer, D reply without order id (`tools/mutation-check.sh`). The product filter, the step-3 compare, the status-route key check, the kill switch and the dead-row e-mail exclusion have tests but no mutation.

## 4. Deploy order, deploy window, kill switch, and rollback

### 4a. What the kill switch does, and what it does not

- Set `CREDIT_ORDER_PAUSED` to `1` on a 0.3.3 deployment. Then `POST /api/pay/credit-order` answers HTTP 503 with the body `{"error":"paused"}` before it reads the body, the database or Razorpay. It creates no claim and deletes no row.
- **What the payer sees while it is on:** the credit purchase is unavailable. The payer gets an HTTP 503 and the message `paused`.
- **It has no effect on old code.** Base code has no such check. It is in 0.3.3 only.
- **It does not stop 0.3.3 requests that are already in flight.** A request that passed the check before the switch was set still runs to its end (it may still create a claim or an order). The recorded in-flight check in steps 2 and 4 of the runbook covers that.
- How the variable reaches a running deployment (a Cloudflare Pages environment change may need a redeploy) is UNVERIFIED in this repository.

### 4b. The base code's risks (why the order matters)

- The base commit `a11a5ec` inserts the order row after Razorpay, with `INSERT OR IGNORE` and no check of the change count (`git show a11a5ec:functions/api/pay/credit-order.js`, line 54), and returns the Razorpay order id after that insert (line 56). The base Razorpay call (line 52) has no time limit, so a request that started on the old code can still be in flight after any wait. If the unique index exists when that insert runs, a second row for one payment_ref is dropped silently. The order id is returned to the payer after the dropped insert (line 56), and the row is missing. Razorpay can then capture the money, `functions/api/pay/verify.js:17` finds no `pay_order` row (404), and `functions/_mnp.js:55` finds no order for the credit push, so no credit is delivered (UNVERIFIED for Razorpay).
- Base code (lines 44-47) returns any row for the payment_ref as `repeat: true` when the amount, currency, plan and payer match, including a `claim_` placeholder. The payer then gets an id that is not a Razorpay order id.
- The 0.3.3 code without the index loses no recorded order. Its claim is a plain INSERT (`credit-order.js:107`). Without the index the INSERT does not throw, so both concurrent calls claim and both Razorpay orders are recorded. Test: "with the unique index absent and both prior lookups hidden (the race), two calls get two orders, both recorded, none left as a claim". The cost of that window: two concurrent calls can create two recorded Razorpay orders for one payment_ref, and the duplicate finder (section 5) then lists them.

### 4c. Forward order (first deploy of 0.3.3)

Each step is required. The recorded checks (steps 2 and 4) are not optional: the owner writes the time and what was checked into the change log before going on.

1. **Deploy 0.3.3 with `CREDIT_ORDER_PAUSED` set to `1`.** Also edit `static/version.json` in the same commit: it says `"released": null` and its notes say "Not deployed" today, and the public `/version.json` serves that file. Confirm one test call to `POST /api/pay/credit-order` returns 503 `paused`.
2. **Recorded gate: no pre-0.3.3 credit-order request in flight.** In the Cloudflare logs, confirm that no credit-order request handled by the previous (pre-0.3.3) deployment is still running. Record the time and the query used. Until this is recorded, go no further.
3. Run the duplicate finder (section 5). Resolve each duplicate with section 5b, one at a time.
4. **Recorded gate: no 0.3.3 credit-order request in flight.** With the switch on, confirm in the logs that no 0.3.3 credit-order request is still running. Record the time. Then run the duplicate finder again immediately before step 5.
5. Apply migration 0016 (`migrations/0016_credit_order_claim_unique.sql`). If it fails with a UNIQUE error, duplicate rows still exist: go back to step 3.
6. Run the duplicate finder and the stranded-payment finder (section 9) again.
7. Set `CREDIT_ORDER_PAUSED` to `0` (or remove it) and confirm a test call (section 7 step 6) gets through. Only then are credit orders open again.

Do not apply 0016 while code before 0.3.3 is live: step 2 is the check that the pre-0.3.3 code is gone. The live version is UNVERIFIED in this repository: `CHANGELOG.md` says 0.3.0 is live (from 6 Dec 2026) and 0.3.2 is not deployed. How the new code is rolled out across Cloudflare instances is not checked here (UNVERIFIED).

If a payment is captured with no `pay_order` row after 0016 (the state in section 4b), the stranded-payment finder (section 9) is the detector. It finds that payment only if the webhook recorded it in the `payment` table.

### 4d. Rollback order

Five steps, each required, identical in this section, CHANGELOG.md and the migration 0016 header.

Why this order: old code is unsafe while the unique index exists (section 4b, the dropped insert) and while a `claiming` row exists (its placeholder is returned as `repeat: true`, section 4b). The kill switch stops new claims from being created, but not requests already in flight, so the order below waits for them.

1. **Turn the kill switch on** (`CREDIT_ORDER_PAUSED` = `1`) on the current 0.3.3 deployment. Confirm a test call returns 503 `paused`.
2. **Recorded gate: no 0.3.3 credit-order request in flight.** In the Cloudflare logs, confirm that no 0.3.3 credit-order request is still running. Record the time and the query used.
3. **Resolve every claiming row** with section 6 and section 6b (owner decision, one row at a time). Then run section 6 again and confirm no row is left.
4. **Drop the index:** `DROP INDEX IF EXISTS pay_order_credit_ref_uq;` in the D1 console. With the switch on, no 0.3.3 request creates a new claim, so nothing new can appear while the index is absent.
5. **Deploy the old code.** Then **recorded gate: no 0.3.3 request in flight after the last 0.3.3 instance has stopped** (the logs show none). Record the time. Re-run section 6 and resolve any claiming row with section 6b. Old code creates no claiming rows, so a row found here was created before step 1 by a request that step 2 did not see; treat it the same way.

Old code during the deploy window, or after a partial rollback, can answer a `claim_` placeholder as `repeat: true` (section 4b). This is a checkout break for that payment_ref. Razorpay's handling of the returned id is UNVERIFIED, so whether money is taken from it is not known from this repository.

## 5. Duplicate finder (read-only)

Run it in the D1 console for the live IT Services database (the database name is not written here). It only reads.

```sql
-- BEGIN duplicate-finder
SELECT site, site_payment_ref, COUNT(*) AS n, GROUP_CONCAT(rzp_order_id) AS rzp_order_ids
FROM pay_order
WHERE product = 'moneypenny_credits' AND site_payment_ref IS NOT NULL
GROUP BY site, site_payment_ref
HAVING COUNT(*) > 1;
-- END duplicate-finder
```

Any row blocks migration 0016 until the owner has decided which order stays. The finder does not show payment status: check each order in Razorpay.

### 5b. Removing a duplicate order row (owner decision; run by the owner only)

This repository does not run these statements. For each duplicate pair, one row at a time:

1. Record the decision first: the site_payment_ref, the rzp_order_id of each row, and which one stays.
2. Check the payments. If any row in `payment` with one of these `rzp_order_id` values has status `paid`, stop: the owner decides the credit or the refund for that payment first (section 9 options). Do not delete a row a paid payment references.
3. Check Razorpay for each order (status and whether it was paid).
4. Back up the row: `SELECT * FROM pay_order WHERE rzp_order_id = '<order id>';` and keep the output with the decision.
5. Delete only the unpaid duplicate: `DELETE FROM pay_order WHERE rzp_order_id = '<order id>' AND product = 'moneypenny_credits';`
6. Re-run section 5. Repeat for the next pair.

## 6. Stuck-claim finder (read-only)

```sql
-- BEGIN stuck-claims
SELECT rzp_order_id, site, site_payment_ref, created_ms
FROM pay_order
WHERE status = 'claiming'
ORDER BY created_ms;
-- END stuck-claims
```

For each row, look up the payment_ref in Moneypenny, then search the Razorpay dashboard for orders whose receipt is that payment_ref (the code sends `receipt = payment_ref` cut to 40 characters, `credit-order.js:126`). Record the decision before changing any row.

### 6b. Resolve a claiming row (owner decision; run by the owner only)

This repository does not run these statements. Run section 5 first. Record the decision first: the payment_ref, the claim id, and what Razorpay shows for `receipt = payment_ref`. Razorpay can hold more than one order for one receipt (an ambiguous error or a takeover can leave several), so choose exactly one and record why.

- If Razorpay has an order for that receipt, point the row at it after checking that the amount and plan match:
  `UPDATE pay_order SET rzp_order_id = '<chosen order id from Razorpay>', status = 'created' WHERE rzp_order_id = '<claim id>' AND status = 'claiming';`
  This makes the row a recorded order before any payer may have seen that id. Do this only in the window the section 4d gates allow.
- If Razorpay has no order for it, delete the claim:
  `DELETE FROM pay_order WHERE rzp_order_id = '<claim id>' AND status = 'claiming';`
  Do this only after the section 4d gate (no 0.3.3 request in flight), not on the age of the row alone.
- Never change or delete a row whose status is `created`: its order id was returned on the original answer (`functions/api/pay/credit-order.js:158`).

Run one statement at a time, then re-run the section 6 query.

## 7. Owner pre-deploy steps (none have been done)

Required, in this order. The forward order in section 4c is the full procedure; this list adds the checks it depends on.

1. The deploy is section 4c step 1 (0.3.3 with the kill switch on, and `static/version.json` edited in the same commit).
2. Section 4c step 2 (recorded gate: no pre-0.3.3 request in flight).
3. Section 5 and section 5b (duplicates).
4. Section 4c step 4 (recorded gate), then apply migration 0016 (section 4c step 5). If the migration fails with a UNIQUE error, duplicate rows still exist: go back to step 3. D1 acceptance of the partial index is untested here: check it on a D1 copy before migrating. Whether D1 leaves the database unchanged when the migration fails is UNVERIFIED.
5. **Required check, recorded: Moneypenny no longer sends `moneypenny_credits` to `/api/pay/order`.** Nothing in this repository shows whether it does. If it does, its credit sales get HTTP 400 (`functions/api/pay/order.js:30`). Do not finish the deploy until this is recorded as checked.
6. Check the credit-order route with one test payment_ref only. Each successful live `credit-order` call creates a real, unpaid Razorpay order.
7. Check the status route: `GET /api/pay/credit-outbox-status` with the reconcile key returns `{ok, counts, dead_total, dead_rows, unfiled_total}`; without the key it returns 404.
8. Turn the kill switch off (section 4c step 7).
9. Record the deploy in the registry and the `app_versions` table, after the owner approves the pull request.

## 8. How the tests run

- `.github/workflows/ci.yml` runs `bun test test/` (Bun 1.3.14) on every push and pull request, job `test`.
- Manual run with `base_proof`: `tools/base-proof.sh` runs each of the {{N_TESTS}} tests alone against the base commit a11a5ec and exits 1 unless the split is {{N_PASS}} pass and {{N_FAIL}} fail and the passing titles are exactly those in `tools/base-proof-pass.txt`. The test file is new in 0.3.3, so every title is new to the base: {{N_FAIL}} titles fail on a11a5ec (including the step-3 and the sweep titles), and the {{N_PASS}} that pass are the titles in that file.
- Manual run with `mutation`: `tools/mutation-check.sh` runs the four mutations in section 3 and exits 1 unless each one makes a test fail. It refuses to run on a dirty tree (tracked or untracked files).
- The workflow reads the repository and uses no secrets.
- CHANGELOG.md 0.3.3 gives the counts and run IDs for code commit {{C1}}. The pull request description gives them for the final head.

## 9. Stranded payments and paid duplicates (finder and options)

**Stranded payment.** A captured payment is stored as `paid` but has no order at this host with a payer e-mail (the filing rule, section 0). For example: a payment whose order row was dropped (section 4b), an order this service did not create, or a game order whose e-mail is empty. The webhook still stores the payment as `paid` (`functions/_central.js:95`). `queueCredit` then returns `queued: false` (`functions/_mnp.js:53` and `:56`), so no `credit_outbox` row is made and no credit is sent. The sweep does not select such a payment (its query in `functions/_mnp.js` selects only paid payments that pass the filing rule), so it is not retried. `functions/api/pay/reconcile.js:31` lists a payment as unassigned only when its site is unknown, so this payment is not listed there. Retention can also strand a late payment: retention deletes unpaid orders older than 30 days (`functions/_retention.js:8`), and it is off by default (`functions/api/pay/retention.js:8`).

Read-only finder (run it in the D1 console). It uses the same filing rule as the sweep (`CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`), with the site match:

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

The host literal in this query equals `MNP_HOST` at `functions/_lib.js:35` today; if that constant changes, change the literal too.

What the finder can and cannot see: it reads the `payment` table for its candidates, and its two NOT EXISTS subqueries read `pay_order` and `credit_outbox`. A captured payment that neither the webhook (`functions/_central.js:95`) nor reconcile (`functions/api/pay/reconcile.js:35`) recorded is not in `payment`, and this finder cannot see it; find it in the Razorpay dashboard. `site_payment_ref` is the payment's Moneypenny `payment_ref` (set from the Razorpay notes, `functions/_central.js:43`), and `notes` is the stored Razorpay notes (`functions/_central.js:44`). The notes format is not checked here.

Options for each row. The owner decides; this code does nothing for these rows:
- Credit the payer by hand in Moneypenny. How Moneypenny does a manual credit is UNVERIFIED here (it is not in this repository).
- Refund the payment at Razorpay. The refund policy is the owner's decision.
- Leave the row and record the decision. Record the decision before changing any row.

**Two paid duplicate orders.** If two credit orders for one payment_ref are both paid (section 5 lists them, but does not show status, so check each order's status by hand; `functions/api/pay/reconcile.js:54` lists the same payment_ref as `paid_twice_for_one_site_payment` in `ledger_issues`), each payment gets its own `credit_outbox` row, keyed by payment id (`functions/_mnp.js:81` uses the idempotency key `pay:<path>:<rzp_payment_id>`). The sweep delivers both. Moneypenny then receives two deliveries with the same `mp_order_id`. Whether Moneypenny credits both is UNVERIFIED here. **If the owner does nothing, two deliveries are sent.** No alert is raised for this case. There is no procedure in this repository that stops the second delivery; the only route is to change that payment's `credit_outbox` row by hand (for example its status), which is untested here. Owner options: refund one payment (the owner's refund policy), or stop one delivery by hand. Record the decision first.
