# Changelog

Version numbers follow MAJOR.MINOR.PATCH. The running version is in `static/version.json` (served at `/version.json`). Until 2 Dec 2026 this repository had no version number; the state before 0.1.1 is treated as 0.1.0.

## 0.3.3 - 20 Dec 2026 (CHG-ITS-20261220-W3W4: credit order claims, timeouts, kill switch, deploy order, dead-row list; NOT deployed, NOT merged)

What changed (file:line in this repository):
- The Razorpay order row for a credit payment_ref is claimed in the database before Razorpay is called (`functions/api/pay/credit-order.js:107`). With the unique index from migration 0016, a second claim is refused and that call waits for the first (the wait loop starting at `credit-order.js:81`).
- A repeat call gets the same order if the first call recorded it and the amount, currency, plan and payer match. If the first call is still running after about 5 seconds, the repeat answers HTTP 409 with no order. A repeat that finds a claim older than 2 minutes takes it over and opens a new order (`:42`, `:89-97`). See docs section 2.
- Kill switch: when the environment variable `CREDIT_ORDER_PAUSED` is `1`, `POST /api/pay/credit-order` answers HTTP 503 `{"error":"paused"}` as its first check, before the body, the database or Razorpay. It creates and deletes no row. The payer sees the credit purchase as unavailable. It exists only in 0.3.3 and has no effect on old code (docs section 4a).
- The Razorpay call is limited to 8 seconds by default, covering the reply body (`:45`, `:74`, `:123`, `:126`; `functions/_lib.js:18`). `CREDIT_ORDER_TIMEOUT_MS` overrides the limit (`:74`). A failure of any kind (refusal, timeout, reply without an order id) deletes the caller's own claim and answers 502 (`:131-138`).
- `functions/api/pay/order.js:30` refuses `product = moneypenny_credits` with HTTP 400 before any Razorpay call.
- The prior-row lookup counts only credit rows (`credit-order.js:83`).
- `/api/pay/credit-outbox-run` answers `dead_rows` (at most 20; the SELECT omits the payer e-mail, `functions/_mnp.js:30`) and `errors`. New `GET /api/pay/credit-outbox-status`: needs the reconcile key, 404 otherwise; answers `unfiled_total` as well.

Limits (stated):
- A stuck claim is not cleared by any timer. Nothing runs on a schedule here (`functions/api/pay/retention.js:3`). A claim is removed automatically in two cases only: its own call deletes it after a failed Razorpay call, or retention deletes it (below). The owner's manual DELETE (docs section 6b) is a third way. Otherwise it stays until a repeat call for the same payment_ref arrives after 2 minutes and takes it over.
- A claim is left behind when its DELETE fails (`credit-order.js:137`, logged), when the database fails after Razorpay answered (`:150`, logged; 502 at `:156`), or when the Worker stops in between.
- A second Razorpay order is possible after an ambiguous Razorpay error (order created, reply lost or timed out), after a takeover, and after a repeat that follows a failed first call. In those cases the first order's id never reached the payer. Whether Razorpay accepts a payment on it is UNVERIFIED.
- Retention can delete an unpaid recorded credit order (`functions/_retention.js:8`); a later repeat then opens a new order. That order's id was returned on its original answer (`functions/api/pay/credit-order.js:158`), so the payer may hold two orders. Whether the first is payable is UNVERIFIED. Retention also deletes stuck claims. It runs only with `apply=1` and `RETENTION_LIVE` set to `"1"` (`functions/api/pay/retention.js:8`); nothing schedules it here.
- The database calls in the claim path have no time limit (`credit-order.js:83`, `:107`, `:145`).
- A captured payment with no order that has a payer e-mail at this host is stored as paid and is not credited by this code. The sweep does not select it, and `unfiled_total` does not count it. Docs section 9 has the finder and the options.
- Two paid duplicate orders for one payment_ref give two deliveries (docs section 9). If the owner does nothing, two deliveries are sent. Whether Moneypenny credits both is UNVERIFIED. No alert is raised for this.
- The sweep selects only payments that pass the filing rule (an order at this host with a payer e-mail, `CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`) before its LIMIT (`functions/_mnp.js:108`), oldest first. Test: "26 missing credit payments are all filed across two sweeps, and 25 older stranded payments are never filed" (asserts 25 rows after the first sweep, 26 after the second, and no `pay_S` row).
- Known limit: a payment whose filing throws is logged, counted in `errors` in the run answer, and skipped within that run. A run makes at most 50 filing attempts (`maxTries = 2 * limit`), so 50 or more such payments older than a fileable one still hold it back. With k such payments (25 <= k <= 49) older than a fileable one, a run files at most 50 minus k of the newer payments. A payment whose row was written and whose first delivery then threw is also counted as an error and skipped, so `errors` can be higher than the number of payments not filed. Test: "25 payments whose filing throws do not stop a newer credit payment from being filed, and the run answer counts the 25 errors".
- `unfiled_total` (the status route) counts paid payments with no outbox row whose order passes the filing rule. It cannot tell a payment whose filing keeps throwing from one the sweep has not reached yet.
- Rolling back to base code restores the base sweep, which selects up to 25 paid payments with no outbox row, in no defined order (base `functions/_mnp.js:58-60`; no ORDER BY), and has no skip. If the same 25 or more payments that cannot be filed come back on each run, base code would file none of the payments behind them (UNVERIFIED: the row order is not defined).
- `commission.js` can pick the wrong payment: credit and game orders can share `(site, site_payment_ref)` at the Moneypenny host, and `functions/api/pay/commission.js:21` takes one paid payment by that ref (`ORDER BY captured_ms DESC LIMIT 1`). This PR does not change it; it is not checked here.
- `order.js` refusal: `functions/api/pay/order.js:30` refuses `moneypenny_credits` for every caller. If Moneypenny still sends that product there, its credit sales get HTTP 400 before any Razorpay call (UNCHECKED; docs section 7 step 5 is a required check). The product stored for other orders is the caller's string, not normalised (`functions/api/pay/order.js:23`).
- Overlapping runs take no lock, so two runs can both send one pending row. `signedPost` sets no timeout (base code). Whether Moneypenny treats a repeated idempotency key as one credit is UNVERIFIED.
- A run can make up to 50 Moneypenny requests (at most 25 filed rows, plus up to 25 due sends), and D1 calls for each row. Cloudflare subrequest limits are not analysed (UNVERIFIED).
- D1 acceptance of the partial unique index (migration 0016) is untested here: check it on a D1 copy before migrating.
- The 2-minute wait before migration 0016 is not a bound. The base credit-order.js Razorpay call has no time limit (line 52), so an old-code request can still be in flight after 2 minutes. The forward order therefore has a recorded in-flight gate (docs section 4c).
- This change adds no alert for dead rows. Whether the Moneypenny Worker that calls the run route notifies anyone is UNVERIFIED.
- Whether any Moneypenny caller still sends `moneypenny_credits` to `/api/pay/order` is UNVERIFIED.
- Mutation checks cover four guards only (`tools/mutation-check.sh`). Other guards, including the kill switch, have tests but no mutation.
- `static/version.json` says "Not deployed" and `released: null` until the deploy commit edits it (docs section 4c step 1).

Deploy order and rollback (docs section 4; the same steps in the docs, this entry and migration 0016).
Forward: (1) deploy 0.3.3 with `CREDIT_ORDER_PAUSED` set to `1`; (2) recorded gate: no pre-0.3.3 credit-order request in flight; (3) duplicate finder and section 5b; (4) recorded gate: no 0.3.3 credit-order request in flight, then the finder again; (5) apply migration 0016, and go back to step 3 on a UNIQUE error; (6) run both finders; (7) set the switch to `0`. Do not apply 0016 while code before 0.3.3 is live: the base commit a11a5ec inserts with `INSERT OR IGNORE` after Razorpay (`git show a11a5ec:functions/api/pay/credit-order.js`, line 54) and returns the order id after that insert (line 56), so a refused second row is dropped and its order id reaches the payer unrecorded. The live version is UNVERIFIED here (this file says 0.3.0 is live). How the new code is rolled out across instances is not checked here (UNVERIFIED).
Rollback: (1) turn the switch on; (2) recorded gate: no 0.3.3 credit-order request in flight; (3) resolve every claiming row (docs section 6 and 6b); (4) drop the index (`DROP INDEX IF EXISTS pay_order_credit_ref_uq;`); (5) deploy the old code, then the recorded gate after the last 0.3.3 instance is gone, and re-run section 6. Reason: old code is unsafe while the unique index exists (its `INSERT OR IGNORE` at base line 54 drops a concurrent second row silently) and while a claiming row exists (its lookup at base lines 44-47 returns the placeholder as `repeat: true` when the amount, currency, plan and payer match).

Behaviour changes:
1. credit-order: HTTP 409 "still being set up" when the first call runs longer than about 5 seconds (new reply).
2. credit-order: a claim older than 2 minutes is taken over by a repeat call, which opens a new order (new behaviour).
3. credit-order: the Razorpay call is limited to 8 seconds by default, reply body included; any failure deletes the caller's claim and answers 502 (new).
4. credit-order: HTTP 502 with no order id when the database could not record the Razorpay order id (`:150`, the claim stays), and when the step-3 UPDATE changes 0 rows because a takeover replaced the claim (`:153-156`; new reply).
5. credit-order: before 0.3.3 the prior lookup matched any row with the same site and payment_ref. Now only credit rows match.
6. order.js: refuses `product = moneypenny_credits` with HTTP 400 (new reply); the check trims and lower-cases the product first.
7. Migration 0016: unique index on credit rows only.
8. credit-outbox-run: the answer gains `dead_rows`. Status codes unchanged.
9. credit-outbox-status: new route.
10. credit-order: new environment variable `CREDIT_ORDER_TIMEOUT_MS` overrides the 8 s limit (name only; unset = 8 s).
11. credit-order: a new `pay_order` status `claiming` marks the placeholder row of an unfinished claim.
12. credit-outbox-run: the sweep files paid payments oldest first and skips a payment whose filing throws for the rest of that run (see Limits).
13. credit-order: the claim is a plain INSERT (`functions/api/pay/credit-order.js:107`). A database error other than the unique-index refusal is rethrown (`:112`) and answers HTTP 500 before any Razorpay call. The base code ran `INSERT OR IGNORE` after Razorpay.
14. The rule for which orders qualify is the same as base: an order at the Moneypenny host with a payer e-mail, any product (`CREDIT_ORDER_WHERE`, `functions/_mnp.js:23`; base `functions/_mnp.js:21-22`). The sweep and `queueCredit` (which the webhook calls, `functions/_central.js:95`) use it. Payments that fail the rule no longer stall the sweep: it selects only payments that pass the rule before its LIMIT, and it skips a payment whose filing throws (items 12 and 15). The sweep can still be held back by 50 or more such payments older than a fileable one (see Limits). The webhook does not skip.
15. credit-outbox-run: the answer gains `errors`, the number of filing attempts that threw in that run. Status codes unchanged.
16. credit-outbox-status: the answer gains `unfiled_total`.
17. credit-order: the kill switch (`CREDIT_ORDER_PAUSED`, first check in the handler): HTTP 503 `{"error":"paused"}` while it is `1` (new reply; docs section 4a).

Notes on the 0.3.2 entry above (its text is not changed in this PR):
- The 0.3.2 entry says a captured payment is credited when this route is called. The webhook also files and tries delivery itself (`functions/_central.js:95`).
- The 0.3.2 entry names Moneypenny's Worker as the caller. Whether that Worker exists and calls this route is UNVERIFIED here (see 0.3.3 Limits).

Unchanged: the rule for which payments the webhook's filing qualifies (item 14), the credit-verify answer, the refund and dispute rule (`functions/_mnp.js` `deliverCredit`), the 503 `credit_push_dead` status and alert (the body gains `dead_rows`, item 8).

Tests: `test/credit-order-claim-dead-rows.test.js` (39 tests). CI runs `bun test test/` on push and pull request.
Checked on code commit c0bedbcf60c1870ffcef1206b9db904a438ada12: push run 50656061711 and pull request run 50656068999 succeeded. Manual run 50656094029 (base_proof and mutation): test job success (177 pass, 0 fail, 11 files, 882 expect() calls); mutation job success (A 2 failing, B 5, C 2, D 1; all detected); base-proof job failed only because ci.yml still expected 11 pass and 26 fail and the title list lacked the new test 'unpaused (switch not set to 1) opens the order as before'; its log shows 12 pass and 27 fail.

Not deployed. Pre-deploy steps: `docs/CREDIT-ORDER-CLAIM-AND-DEAD-ROWS.md`, section 7.

## 0.3.2 - 18 Dec 2026 (PAY-FIX-1, finding C2: who calls the credit outbox run; comment and docs only, NOT deployed; second audit fix: comment corrected)
In plain words: a captured payment is credited only when this route is called. The route had no caller in this repository. This version does not change the route. It says who calls it now.
- Changed: `functions/api/pay/credit-outbox-run.js` header comment. It names Moneypenny's Worker (5-minute cron, `src/scheduled.js` `callItsCreditSweep`) as the caller, and says the Worker must hold the same `RECONCILE_KEY` value (secret name only).
- Corrected in this version: the comment said a dead row reaches the owner through the scheduler. It does not: the Moneypenny cron only writes a log line, and no owner e-mail or alert exists. The comment and this entry now say so. The cron exists only once Moneypenny PR #20 is deployed.
- Not changed: the route's code, its key check, its answers and its 503 "credit_push_dead" alert.
- Owner action needed: set `RECONCILE_KEY` on the Worker `moneypenny` to the same value as on this site. UNVERIFIED: whether it is set, and whether any older 30-minute scheduler calls this route.
- Tests: none added (no behaviour change). The existing test suite was run.
- Not covered: the cron itself (Moneypenny 0.5.6, see its CHANGELOG); no deploy; no live call.

## 0.3.1 - 8 Dec 2026

Built (not yet deployed). Audit defect D2 (owner rule: no agree tick boxes or Accept buttons anywhere).

- `/paytest/`: the agree tick box is removed and the Pay button is ready at once. Under the button: "This ₹1 test buys nothing and is not refunded. Read the Terms and Conditions and the Refund Policy."
- Server unchanged: the page still sends `consent: true` when Pay is pressed. The page script is loaded as `/paytest.js?v=0.3.1` so a browser holding the old cached script gets the new one.
- Amounts, payee and the Terms and Refund pages are unchanged.
- Tests: `test/no-agree.test.js`.

## 0.3.0 - 6 Dec 2026

**Live status (corrected 7 Dec 2026, docs only; the "Built (not yet deployed)" words below were written before the deploy):** LIVE since 6 Dec 2026 00:59 IST (19:29:11 UTC on 5 Dec). Cloudflare Pages deploy `5e492f47`, rollback `78019549` (0.2.2). Live `/version.json` reads 0.3.0 (released 2026-12-06); it carries no commit field. Code commit `6aae551` (PR #9, merge `0cdbe05`). Two independent PASS audits. The US$ path is live but not proven until the first real US$ payment.

Built (not yet deployed). Owner decisions 6 Dec 2026: Bingo, Housie and Lucky Draw are priced in INR (India) and US$ (rest of world); Razorpay international payments are on; no GST on US$ payments. Payee, gateway and signature checks are unchanged.

- `/api/pay/credit-order` accepts `USD` as well as `INR` (anything else: 400, nothing sent to Razorpay). A US$ order is checked against its own list `DEFAULT_PACKS_USD` (credits -> cents, the one table: 3,400 credits = US$34 ... 42,100 = US$421; override `CREDIT_PACKS_USD`); an INR order against the INR list as before. The amount goes to Razorpay in the smallest unit (paise or cents) with the currency; the order row keeps the currency.
- The webhook already files and forwards the payment's own currency (payment.currency, credit_outbox.currency); unchanged.
- Receipt (`receiptOf`): a US$ payment shows `US$34` (owner wording; the wording guard now allows the exact token `US$` and still refuses a whole-word "us", BOSS ruling 6 Dec 2026) and no GST line; the INR receipt text is unchanged.
- Tests: `test/currency.test.js`.

## 0.2.2 - 4 Dec 2026

**Live status (corrected 7 Dec 2026, docs only):** LIVE from 4 Dec 2026 23:27:34 IST (deploy `681d0fae`, rollback `9b738fe0`, commit `a3c1464`, PR #8; the same commit was re-uploaded on 5 Dec); superseded live by 0.3.0.

Built (not yet deployed). The credit-order work of 20 Nov 2026 (branch `deploy/mnp-credit-orders-2026-11-20`) was live before 0.2.1, and 0.2.1 was deployed from master without it. This release merges it back so Moneypenny can buy credits through this site again.

- Back: `/api/pay/credit-order`, `/api/pay/credit-verify`, `/api/pay/credit-outbox-run`, `functions/_mnp.js`, migrations 0014 (game id) and 0015 (credit orders), the owner visitor page at `/console/visitors/`.
- Kept from 0.2.1: the 139 mark (now also on the visitor page, added at build time), the Terms wording, the rupee sign.
- Pay frame parents: union of both lists, with `luckydraw.corporatetambola.com` added; the bare and `www` rajatsir.com origins stay out (only `startup.rajatsir.com`), as the 0.2.1 test requires.
- The branch's own address test was removed; the site-rules guard of 0.2.1 covers the same words without writing them down. A test city name was made neutral.
- Payment amounts are unchanged.
- Audit fixes: `/api/pay/credit-order` now checks the order against a server price list (`CREDIT_PACKS`, default = Moneypenny's eight live INR packs) and refuses with 400 any credits not on the list or any amount or currency that does not match; the four `veridian-aios.com` origins are removed from the pay frame script's ALLOWED list (they were never in the frame-ancestors, so dead; live behaviour unchanged) and a test now checks the two lists are equal; test timeout raised to 120 s by `setDefaultTimeout(120000)` inside `test/site-rules.test.js` (the `bunfig.toml` setting is not honoured by bun 1.4.4, found by audit B; plain `bun test` now passes); `test/credit-order.test.js` builds `dist/` itself before reading it, so a fresh clone passes too (audits its3 A+B).

## 0.2.1 - 3 Dec 2026

**Live status (corrected 7 Dec 2026, docs only):** LIVE from 3 Dec 2026 (deploy `9b738fe0`, rollback `ab4db358` = 0.2.0; PR #7 merge `c54f910`); superseded live by 0.2.2.

Built (not yet deployed; deploy needs the owner's go-ahead). Four owner rulings of 3 Dec 2026. Payment amounts, the pay-frame allowed list and its frame-ancestors are unchanged.

- 139 mark on `/payframe/` too: first element of its body, drawn with the two `.mark139` rules of `site.css` copied verbatim into the frame's own style block. The site-rules test no longer exempts the pay frame. The e-mail mark now carries the home-site declarations verbatim (position, top, left, right, margin, padding, z-index and the rest; it had a different margin and lacked several), and a test pins them.
- Terms section 9: the arbitration seat and the courts are named as one city in India, as the owner ruled. The address-word guard allows exactly that one sentence, once in `build.py` and once in the terms page, and still fails on any city word anywhere else.
- Wording: no we / our / us, no "erase", no "free" or "free of charge", no "Rs" (the rupee sign is used) in the pages, `build.py`, the footer, the page scripts and both e-mails; gentle, favour-the-user wording instead. The site-rules test now fails on any of these (new test group, plus a self-check).
- CI: the site-rules test calls `python3` instead of `python`.

## 0.2.0 - 2 Dec 2026

**Live status (corrected 7 Dec 2026, docs only):** LIVE from 2 Dec 2026 (deploy `ab4db358`, rollback `51fa2067`; PR #6 squash-merge `48434c1`); superseded live by 0.2.1.

Built (not yet deployed; deploy needs the owner's go-ahead). Two owner rulings of 2 Dec 2026.

- IT-ADDR: no seller address is published. Every public page, the footer text (`tools/ufooter.py`), the terms, privacy policy, contact and about pages and the structured data now name only the country, "India". The street, city, postcode and state are gone from the repository, including a compiled Python file that had been committed by mistake (`__pycache__` is now ignored). The `ADDR` build option that could publish a street address is removed. Terms section 9: the arbitration seat and the court jurisdiction now read "in India" instead of a named city (owner to confirm that wording is acceptable).
- 139 mark: the mark is the three Devanagari digits only, first element of the body of every page (`<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true">`), drawn exactly as on the home site (`.mark139` in `site.css`, copied verbatim: absolute, top centre, 6px, bold 700, colour #0B2A6B, line .5px #7A1010; the console page and the e-mails carry the same values inline). A test pins those values. The payment frame `/payframe/` is the invisible carrier inside another site's page and is left out. It is also the first thing in both e-mails this site sends (the payment-test receipt and the owner's ledger report), in the html (inline styles, centred) and in the plain text.
- New test `test/site-rules.test.js` (14 tests): fails on any old address word in any file, fails when a page or e-mail lacks the mark, fails on Latin or any non-Devanagari digits, and fails if the mark appears in any language or translation file. Each rule was proven by a planted break and restored.
- Test guards widened: the mark (or a Latin 139 used as the mark) is searched for in every tracked source or data file on any path, not just language-named ones, and eight common Indian city names are refused in any file as whole words (none appeared anywhere before).
- Not changed: payment amounts, the pay-frame lists, any payment or ledger logic.
- Not done: `og.png` is a picture and may show the old text if it ever did; there is no `og-image.svg` or `llms.txt` in this repository.

## 0.1.1 - 2 Dec 2026

Built (not yet deployed; deploy needs the owner's go-ahead).

- Test fix, no change to the live site's pages or payment behaviour: `test/privacy.test.js` fixed its clock at 14 Oct 2026 while the retention route reads the real clock, so the route test started failing once the real date passed 30 days beyond that. The test's clock is now the real clock, so the seeded orders and the route always agree.
- Test strengthened (nothing loosened): a new check moves the clock given to the retention job to four moments and expects 0, 1, 1 and 2 unpaid orders past their 30 days; the route test now also seeds a 40-day-old unpaid order and expects it gone, so a job or route that ignores the real clock fails.
- Adds `static/version.json` and this file (the repository had neither).
- Reviewed, not changed: the pay frame's `ALLOWED` list in `payframe/pay.js` and the `frame-ancestors` header for `/payframe/*` list different origins (see the pull request description).
