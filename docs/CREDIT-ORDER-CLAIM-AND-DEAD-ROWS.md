# Credit orders: claims, repeats, limits, deploy order, and the dead-row list

Project IT_SERVICES | Version 0.3.3 | Change ID CHG-ITS-20261220-W3W4 | 20 Dec 2026 | **NOT DEPLOYED, NOT MERGED**

Line references are `file:line` in this repository and name the file they refer to. Items marked UNVERIFIED cannot be checked from this repository.

## 0. Two terms

- **Credit row**: a `pay_order` row with product `moneypenny_credits`. The claim, the prior lookup (`functions/api/pay/credit-order.js:78`), the unique index (migration 0016) and the duplicate finder (section 5) use this.
- **Filing rule** (`CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`): a `pay_order` row at the Moneypenny host with a non-empty payer e-mail, of any product. The sweep, `queueCredit`, `unfiled_total` and the section 9 finder use it. The rule for which orders qualify is the same as base (base `functions/_mnp.js:21-22`, a truthy `payer_email`). The sweep no longer stalls behind payments that cannot be filed (section 3). The e-mail is not trimmed, so a whitespace-only e-mail passes. New credit rows cannot carry one (`credit-order.js:63-64` trims and checks the e-mail). `functions/api/pay/order.js:45` stores a game order's e-mail untrimmed, so a whitespace-only game e-mail would pass; this is not checked against live data.

## 1. What the code does

| Step | Where |
|---|---|
| Prior-row lookup, credit rows only | `functions/api/pay/credit-order.js:78` |
| Claim: plain INSERT of a row with placeholder id `claim_...`, status `claiming`. The unique-index refusal ("UNIQUE constraint failed") means another call holds the claim; any other error is rethrown | `credit-order.js:99-111` |
| Unique index on (site, site_payment_ref) for credit rows | `migrations/0016_credit_order_claim_unique.sql` |
| Non-unique index on the same columns (why 0016 is needed) | `migrations/0003_orders_keys.sql:4` |
| A repeat that finds a claim waits 20 x 250 ms, then answers 409 | `credit-order.js:74`, `:90`, `:94`, `:111` |
| A repeat that finds a claim older than 2 minutes takes it over (one conditional UPDATE) | `credit-order.js:42`, `:84-92` |
| Razorpay call with an 8 s limit covering headers and reply body (`CREDIT_ORDER_TIMEOUT_MS` overrides) | `credit-order.js:45`, `:69`, `:118`, `:121` |
| `rzpFetch` swallows a body-read error and returns `{}` | `functions/_lib.js:18` |
| A reply with no order id is a failure | `credit-order.js:124` |
| On any Razorpay failure: delete own claim, answer 502 (a failed DELETE is logged) | `credit-order.js:126-133` |
| Record the order id on the claim row; a changed row (0 rows) or a database error gives 502 and no order id (the error is logged) | `credit-order.js:138-151` |
| `/api/pay/order` refuses `product = moneypenny_credits` with 400 | `functions/api/pay/order.js:30` |
| The sweep and `queueCredit` use the filing rule | `functions/_mnp.js:23`, `:54-57`, `:109` |
| Dead-row list: up to 20 rows, the SELECT names its columns and omits the payer e-mail | `functions/_mnp.js:30` |
| The push to Moneypenny sends the payer e-mail stored on the order | `functions/_mnp.js:56-58`, `:82` |
| Status route: counts, dead rows, and `unfiled_total` (paid payments the sweep has not filed, by the filing rule) | `functions/api/pay/credit-outbox-status.js`, `functions/_mnp.js:36-40` |

## 2. What a repeat call gets

| When the repeat arrives | Answer |
|---|---|
| The first call recorded its Razorpay order, and the amount, currency, plan and payer match | The same order, `repeat: true` |
| The first call is still running after about 5 s (20 x 250 ms) | HTTP 409, no order |
| The first call failed and deleted its claim | A NEW Razorpay order |
| The claim is older than 2 minutes and this repeat call takes it over | A NEW Razorpay order |
| The amount, currency, plan or payer differ from the recorded row | HTTP 409 (`credit-order.js:80`) |

## 3. Limits

- **A stuck claim is not cleared by a timer.** Nothing runs on a schedule in this repository (`wrangler.toml` has no triggers; `functions/api/pay/retention.js:3` says retention is not scheduled). A claim is removed in two cases only: the call that made it deletes it after a failed Razorpay call (`credit-order.js`, the DELETE in the catch block), or retention deletes it (see the retention bullet below). Otherwise a claim stays until a repeat call for the same payment_ref arrives after 2 minutes and takes it over (the takeover replaces the placeholder; it does not delete it). The status route does not count claims: `creditOutboxStatus` (`functions/_mnp.js:36-40`) counts `credit_outbox` rows and reads `payment` and `pay_order` for `unfiled_total`. Use the stuck-claim query in section 6 for claims.
- **Claims are left behind** when (a) the claim DELETE fails (`credit-order.js:132`, logged), (b) the database fails after Razorpay answered (`credit-order.js:145`, logged, 502 at `:151`), or (c) the Worker stops in between.
- **A second Razorpay order is possible** after an ambiguous Razorpay error (the order was created but the reply was lost or timed out; the claim is deleted and the retry opens a new order).
- **A second Razorpay order is possible** after a takeover (a repeat call after 2 minutes), after a repeat that follows a failed first call, and after retention has deleted an unpaid recorded order (see the retention bullet).
- **A first call can still run after 2 minutes.** The database calls in the claim path have no time limit (`credit-order.js:78`, `:102`, `:140`), so the takeover can run while the first call is alive. The first call then fails its step-3 update (zero rows changed) and answers 502. Test: "the first call's step-3 UPDATE changes 0 rows: it answers 502 with no order id, and the takeover's order is the one recorded".
- **Two calls can each receive an order id** when the unique index is absent (section 4, deploy window). With the index present, a second call cannot create a second row. Whether Razorpay accepts a payment on each order is UNVERIFIED.
- **Retention can delete a stuck claim, and an unpaid recorded credit order.** `functions/_retention.js:8` deletes orders with status not `paid`, created more than `RETENTION.unpaid_order_days` (30, `functions/_retention.js:6`) ago, that have no payment row. A stuck claim matches, and so does a recorded `created` credit order that was never paid. Retention runs only with `?apply=1` and `RETENTION_LIVE` set to `"1"` (`functions/api/pay/retention.js:8`), and it is off by default. Nothing in this repository runs it on a schedule. If a deleted order is repeated later, the repeat opens a new order, and the first order may still be payable (UNVERIFIED). The deleted order's id had already reached the payer on its original answer (`credit-order.js:153`).
- **This change adds no alert for dead rows.** Nothing added here e-mails or messages anyone for a dead row. The run route answers 503 `credit_push_dead` with the list; the status route returns the same list with the reconcile key. Whether the Moneypenny Worker that calls the run route notifies anyone is UNVERIFIED.
- **The `order.js` refusal is not checked against Moneypenny.** Nothing in this repository shows whether any caller still sends `moneypenny_credits` to `/api/pay/order` (UNVERIFIED).
- **Filing failures.** If filing a payment throws (for example its database calls fail), `queueCredit` logs the payment id and the error message (`functions/_mnp.js`, the catch in `queueCredit`), and the run counts it in `errors`. The sweep skips that payment for the rest of the run and takes the next oldest, so a few such payments do not hold back newer ones. A run makes at most 50 filing attempts, so if 50 or more such payments are older than a credit payment, that payment is not reached in that run. With k such payments older than a fileable one, where 25 <= k <= 49, a run files at most 50 minus k of the newer payments. The next run tries the failing payments again, oldest first. The status route's `unfiled_total` counts them too, and it cannot tell them from payments the sweep has not reached yet. `errors` can also count a payment whose row was written: if `deliverCredit` throws after the `credit_outbox` INSERT (`functions/_mnp.js:58-65`), the row exists, the attempt is counted as an error, and the payment is skipped for the run. So `errors` can be higher than the number of payments that were not filed. Test: "25 payments whose filing throws do not stop a newer credit payment from being filed, and the run answer counts the 25 errors".
- **Head-of-line blocking in base code.** The base sweep (`functions/_mnp.js:58-60`) selects up to 25 paid payments with no outbox row, in no defined order (its query has no ORDER BY), with no filing-rule check and no skip. If the same 25 or more payments that cannot be filed come back on each run, base code would file none of the payments behind them. This is UNVERIFIED: it depends on the row order, which the query does not define. The 0.3.3 sweep selects only payments that pass the rule, so it reaches later ones.
- **commission.js can pick the wrong payment.** Credit and game orders can share `(site, site_payment_ref)` at the Moneypenny host: the credit prior lookup filters to credit rows (`credit-order.js:78`), and base matched any product (base `credit-order.js:44`). `functions/api/pay/commission.js:21` looks up a paid payment by `site_payment_ref` and takes one row (`ORDER BY captured_ms DESC LIMIT 1`), so for a shared ref it can return the other payment. This PR does not change `commission.js`; it is not checked here.
- **order.js refusal.** `functions/api/pay/order.js:30` refuses `moneypenny_credits` for every caller. If Moneypenny still sends that product there, its credit sales get HTTP 400 before any Razorpay call (UNCHECKED). The product stored for other orders is the caller's string, not normalised (`functions/api/pay/order.js:23`).
- **Overlapping runs.** A run takes no lock. Two overlapping runs can both read the same pending row and both send it. `signedPost` (`functions/_mnp.js`) sets no timeout; that is base code. Whether Moneypenny treats a repeated `idempotency-key` as one credit is UNVERIFIED here.
- **Sizing.** One run can make up to 50 filing attempts (at most 25 rows filed, each sent at once) and up to 25 due sends, so up to 50 Moneypenny requests, plus the D1 calls for each row. Cloudflare subrequest limits are not analysed here (UNVERIFIED).
- Dead credit rows that exist before this version need a person to decide (requeue or leave). No automatic action was added.
- **Mutation checks cover four guards only:** A claim ownership, B stale takeover, C Razorpay timer, D reply without order id (`tools/mutation-check.sh`). The product filter, the step-3 compare, the status-route key check and the dead-row e-mail exclusion have tests but no mutation. Named tests: "a game row (another product) with the same payment_ref does not block a credit order" (product filter); "the first call's step-3 UPDATE changes 0 rows: it answers 502 with no order id, and the takeover's order is the one recorded" (step 3: its assertions are the 502, no order id, and the takeover's order kept in pay_order); "a wrong key or a missing key is refused with 404 and learns nothing (no counts, no list)" (status-route key); "the run answer lists the dead row with only the allowed fields, and the two test e-mails are not in the answer" (dead-row e-mail).

## 4. Deploy order, deploy window, and rollback

Run this order: **(1) deploy the 0.3.3 code, (2) wait at least 2 minutes (this reduces the risk; it is not a bound, see below), (3) run the duplicate finder, (4) apply migration 0016.** Run the duplicate finder again immediately before step 4. Do not apply 0016 while code before 0.3.3 is live.

**The 2-minute wait is not a bound.** The base code's Razorpay call has no time limit: `git grep -n "rzpFetch(env" a11a5ec -- functions/api/pay/credit-order.js` gives line 52, and that call has no abort signal. A request that started on the old code can still be in flight after 2 minutes. If it then reaches the base `INSERT OR IGNORE` (line 54) after 0016 exists, its order id has already reached the payer, the row is dropped, and the payment can be captured with no `pay_order` row. The 2 minutes reduces that risk; it does not remove it. Owner check (recommended; not verifiable from this repository): confirm in the Cloudflare logs that no pre-0.3.3 request is still running before applying 0016. After 0016 is applied, run the section 9 stranded-payment finder again to detect any such payment.

The live version is UNVERIFIED in this repository. `CHANGELOG.md` says 0.3.0 is live (from 6 Dec 2026) and 0.3.2 is not deployed. How the new code is rolled out across Cloudflare instances is not checked here (UNVERIFIED): for a time after the deploy, some requests may still run the code before 0.3.3. In that window both versions use the same filing rule. They differ in the sweep: the 0.3.3 sweep selects only payments that pass the rule and skips failing ones, while base code selects up to 25 payments in no defined order (base `functions/_mnp.js:58-60`), so the two can file different payments in one run (UNVERIFIED).

Why, from the code:
- **Code before 0.3.3 is unsafe with the index.** The base commit `a11a5ec` inserts the order row after Razorpay, with `INSERT OR IGNORE` and no check of the change count (`git show a11a5ec:functions/api/pay/credit-order.js`, line 54), and returns the Razorpay order id (line 56). If the index exists, a second row for one payment_ref is refused silently. That payer gets an order id that was never recorded. Razorpay captures the money, `functions/api/pay/verify.js:17` finds no `pay_order` row (404), and `functions/_mnp.js:56` finds no order for the credit push, so no credit is delivered.
- **The 0.3.3 code without the index loses no recorded order.** Its claim is a plain INSERT (`credit-order.js:102`). Without the index the INSERT does not throw, so both concurrent calls claim and both Razorpay orders are recorded. Test: "with the unique index absent and both prior lookups hidden (the race), two calls get two orders, both recorded, none left as a claim". Each payer gets an order id that is in the table, so verify and the credit push find it.
- **The cost of the window:** two concurrent calls can create two recorded Razorpay orders for one payment_ref, and the duplicate finder (section 5) then lists them. The owner decides which order stays; keep the order the payer actually paid.

**Rollback (one order; the same steps in this section, CHANGELOG.md and the migration 0016 header).**

Why this order. Old code (base `functions/api/pay/credit-order.js`) is unsafe in two states. (a) While the unique index exists, its `INSERT OR IGNORE` (base line 54, after Razorpay) drops a concurrent second row silently, and that order id reaches the payer unrecorded. (b) While a `claiming` row exists for a payment_ref, its lookup (base lines 44-47) returns the placeholder as `repeat: true` when the amount, currency, plan and payer match, so the payer gets an id that is not a Razorpay order id. So the index must be gone, and no claiming row may exist, when old code starts serving requests.

1. Stop new credit orders if you can (for example, ask Moneypenny to stop calling `/api/pay/credit-order`). Otherwise 0.3.3 can create new claiming rows until step 4.
2. Resolve every `claiming` row with section 6b (owner decision, one row at a time).
3. Drop the index: `DROP INDEX IF EXISTS pay_order_credit_ref_uq;` in the D1 console. From here until step 4, 0.3.3 runs without the index, so concurrent repeats can open two recorded orders (section 4, the cost of the window).
4. Deploy the old code.
5. Re-run the section 6 query. A claiming row found now was created by 0.3.3 before step 4; resolve it with section 6b. The old code creates no claiming rows.

Old code during the deploy window, or after a partial rollback, can answer a `claim_` placeholder as `repeat: true` (state (b) above). This is the checkout break this repository identifies for the deploy window. No money is taken from it in this repository (UNVERIFIED for Razorpay).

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

Any row blocks migration 0016 until the owner has decided which order stays.

## 6. Stuck-claim finder (read-only)

```sql
-- BEGIN stuck-claims
SELECT rzp_order_id, site, site_payment_ref, created_ms
FROM pay_order
WHERE status = 'claiming'
ORDER BY created_ms;
-- END stuck-claims
```

For each row, look up the payment_ref in Moneypenny, then search the Razorpay dashboard for an order whose receipt is that payment_ref (the code sends `receipt = payment_ref` cut to 40 characters, `credit-order.js:121`). Record the decision before changing any row.

### 6b. Resolve a claiming row (owner decision; run by the owner only)

This repository does not run these statements. Record the decision first: the payment_ref, the claim id, and what Razorpay shows for `receipt = payment_ref`.

- If Razorpay has an order for that receipt, point the row at it after checking that the amount and plan match:
  `UPDATE pay_order SET rzp_order_id = '<order id from Razorpay>', status = 'created' WHERE rzp_order_id = '<claim id>' AND status = 'claiming';`
- If Razorpay has no order for it, and the row is older than 2 minutes (so no call is still in flight), delete the claim:
  `DELETE FROM pay_order WHERE rzp_order_id = '<claim id>' AND status = 'claiming';`
- Never change or delete a row whose status is `created`: its order id reached the payer (`functions/api/pay/credit-order.js:153`).

Run one statement at a time, then re-run the section 6 query.

## 7. Owner pre-deploy steps (none have been done)

1. Deploy the 0.3.3 code (Cloudflare Pages). Section 4 says why it must come first. Then wait at least 2 minutes (this reduces the risk; section 4 says it is not a bound).
2. Run the duplicate finder (section 5). Resolve any rows as described there.
3. Run the duplicate finder again immediately before applying `migrations/0016_credit_order_claim_unique.sql`. If the migration fails with a UNIQUE error, duplicate rows still exist: resolve them (step 2), then run this step again. D1 acceptance of the partial index is untested here: check it on a D1 copy before migrating. Whether D1 leaves the database unchanged when the migration fails is UNVERIFIED.
4. Check the status route: `GET /api/pay/credit-outbox-status` with the reconcile key returns `{ok, counts, dead_total, dead_rows, unfiled_total}`; without the key it returns 404.
5. Check the repeat rule only with a test payment_ref. Each successful live `credit-order` call creates a real, unpaid Razorpay order.
6. Record the deploy in the registry and the `app_versions` table, after the owner approves the pull request.
7. Edit `static/version.json` in the deploy commit. Today it says `"released": null` and its notes say "Not deployed", and the public `/version.json` serves that file.

## 8. How the tests run

- `.github/workflows/ci.yml` runs `bun test test/` (Bun 1.3.14) on every push and pull request, job `test`.
- Manual run with `base_proof`: `tools/base-proof.sh` runs each of the 37 tests alone against the base commit a11a5ec and exits 1 unless the split is 11 pass and 26 fail and the passing titles are exactly those in `tools/base-proof-pass.txt`. The test file is new in 0.3.3, so every title is new to the base: 26 titles fail on a11a5ec (including the step-3 and the sweep titles), and the 11 that pass are the titles in that file.
- Manual run with `mutation`: `tools/mutation-check.sh` runs the four mutations in section 3 and exits 1 unless each one makes a test fail. It refuses to run on a dirty tree (tracked or untracked files).
- The workflow reads the repository and uses no secrets.
- CHANGELOG.md 0.3.3 gives the counts and run IDs for code commit 6c446dcba4792078efc21691bb38e92a23123811. The pull request description gives them for the final head.

## 9. Stranded payments and paid duplicates (finder and options)

**Stranded payment.** A payment is captured on a Razorpay order that has no pay_order row at this host with a payer e-mail (the filing rule, section 0). For example: the dropped row in section 4, or an order this service did not create, or a game order whose e-mail is empty. The webhook still stores the payment as `paid` (`functions/_central.js:95`). `queueCredit` then returns `queued: false` (`functions/_mnp.js:54` and `:57`), so no `credit_outbox` row is made and no credit is sent. The sweep does not select such a payment (its query in `functions/_mnp.js` selects only paid payments that pass the filing rule), so it is not retried. `functions/api/pay/reconcile.js:31` lists a payment as unassigned only when its site is unknown, so this payment is not listed there. Retention can also strand a late payment: retention deletes unpaid orders older than 30 days (`functions/_retention.js:8`), and it is off by default (`functions/api/pay/retention.js:8`).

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

No procedure is written here for deleting a duplicate `pay_order` row so that 0016 can pass. The owner decides, and any change is made by hand after a backup.

Options for each row. The owner decides; this code does nothing for these rows:
- Credit the payer by hand in Moneypenny. How Moneypenny does a manual credit is UNVERIFIED here (it is not in this repository).
- Refund the payment at Razorpay. The refund policy is the owner's decision.
- Leave the row and record the decision. Record the decision before changing any row.

**Two paid duplicate orders.** If two credit orders for one payment_ref are both paid (section 5 lists them, but does not show status, so check each order's status by hand; `functions/api/pay/reconcile.js:54` lists the same payment_ref as `paid_twice_for_one_site_payment` in `ledger_issues`), each payment gets its own `credit_outbox` row, keyed by payment id (`functions/_mnp.js:82` uses the idempotency key `pay:<path>:<rzp_payment_id>`). The sweep delivers both. Moneypenny then receives two deliveries with the same `mp_order_id`. **If the owner does nothing, two deliveries are sent.** Whether Moneypenny credits both is UNVERIFIED. There is no procedure in this repository that stops the second delivery; one way, untested here, is to change that payment's `credit_outbox` row by hand (for example its status). Owner options: refund one payment (the owner's refund policy), or stop one delivery by hand. Record the decision first.
