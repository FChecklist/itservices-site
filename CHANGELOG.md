# Changelog

Version numbers follow MAJOR.MINOR.PATCH. The running version is in `static/version.json` (served at `/version.json`). Until 2 Dec 2026 this repository had no version number; the state before 0.1.1 is treated as 0.1.0.

## 0.4.3 - 2 Jan 2027 (live line 0.3.1.5 and master 0.4.2 joined in one build; NOT deployed)
In plain words: what is deployed (0.3.1.5, built from the branch `live/itservices-0.3.1.2`) and master (0.4.2) had drifted apart. Deploying master as it stood would have dropped live features: the US$1 payment test, filing a notice by its order's website, the double-charge refund list, the 100 credit test pack and the webhook-seen check. This build keeps everything from both. No new feature, no price, key, setting, secret or wording change.
- Taken from live: 0.3.1.1 to 0.3.1.5 as deployed (including the refund and Terms wording and the effective date 28 December 2026).
- Taken from master: 0.3.2 to 0.4.2 and the unreleased 28 Dec changes (credit order claim table, dead-row list and status route, event ids remembered, verify re-read, console money per currency, second mail route shipped OFF).
- Joins that needed a decision (`functions/_central.js`, `functions/_mnp.js`):
  1. A webhook event id is remembered only after the notice is filed and the website answered well (master). A guessed website's final refusal (400, 404, 422) is still answered 200 (live). Both are kept.
  2. A double charge that was refunded in full is left out of the re-queue, the dead count, the dead-row list and the status route. Before, only the re-queue and the count on the run route had this rule (live); the list and the status route (master) did not.
- Tests: the old tests of both lines all run. Three expectations changed: two live tests sent several different notices under one event id (now one id each, as Razorpay does); the webhook test for a website 500 expects the label "site refused: left for Razorpay to retry" (live). The pay-frame US$ price check ignores the wording "US$1" of the payment test button. One new test: the list and the status route after a full refund.
- Deploy order: apply migration `0016_credit_order_claim.sql` to the live database FIRST, then deploy. It adds one table and changes nothing else. Then set `released` in `static/version.json`.
- Not changed: prices, keys, settings, secrets, Terms and refund wording, the pay frame list.
- Limits: pull requests 35 (wording), 36 (docs) and 37 (a new route) are not part of this build. 14, 28 and 34 are already in it in another form. `site.css` fails 5 colour checks of `tools/check-site.mjs`; the file is the same on live and master and CI does not run that check.

## Unreleased - 28 Dec 2026 (ITS-03, 05, 06, 16, 19 and the refund runbook; NOT deployed)
- A webhook event id is remembered after it is filed and passed on, so a repeat is answered once.
- `verify` reads the payment again when a capture call fails. `credit-verify` answers `paid: false` for a refunded or disputed payment, as the push path does.
- Docs and a comment: settings names, the Moneypenny lookup in `docs/REFUNDS.md`.

## 0.4.2 - 27 Dec 2026 (CHG-ITS-20261220-W3W4, brought onto 0.4.1: credit order claim table, timeouts, kill switch, dead-row list; NOT deployed)
Pull request 14 (built as 0.3.3 on 20 Dec, never merged) re-based on current master. Deploy order: apply migration `0016_credit_order_claim.sql` BEFORE this code is deployed (AUD-ITS-18). The line numbers and test counts below were written on 20 Dec for the 0.3.3 head and were not re-measured.

What changed (file:line in this repository):
- A credit payment_ref is claimed by one plain INSERT into the new table `credit_order_claim` (migration `0016_credit_order_claim.sql`, additive: one table, no index on `pay_order`). Only the primary-key clash on that table means "held by another call"; any other database error is rethrown (`functions/api/pay/credit-order.js:87`, `:90`).
- `pay_order` gets a row only for a real Razorpay order, in one INSERT that runs only while our claim still holds (`credit-order.js:138`). A takeover during the Razorpay call writes nothing and answers 502 with no order id (`:145`).
- A repeat returns the recorded order (`repeat: true`), or waits about 5 s for it, then answers 409 `in_progress`. A claim older than 2 minutes is taken over by one conditional UPDATE (`:102-109`). See docs section 2.
- The Razorpay call is limited to 8 s by default, headers and body (`:119`, `functions/_lib.js:18`). `CREDIT_ORDER_TIMEOUT_MS` overrides it. A failure deletes the own claim and answers 502 (`:115`, `:125`).
- Kill switch: `CREDIT_ORDER_PAUSED` set to exactly `1` answers `POST /api/pay/credit-order` with 503 `{"error":"paused"}` before the body, the database or Razorpay (`:44`). An ops tool; no deploy or rollback step needs it (docs section 3).
- `functions/api/pay/order.js:30` refuses `product = moneypenny_credits` with HTTP 400 before any Razorpay call.
- `/api/pay/credit-outbox-run` answers `dead_rows` (at most 20; the SELECT omits the payer e-mail, `functions/_mnp.js:30`) and `errors`. New `GET /api/pay/credit-outbox-status` (reconcile key; 404 otherwise) answers `unfiled_total` (`functions/_mnp.js:38`).

Limits (stated):
- Base code is not changed by this design. While old code serves requests, two concurrent calls can each record an order, as before (base `functions/api/pay/credit-order.js:44-47`, `:54`). Nothing removes that race in this version.
- A first call can outlive 2 minutes: the database calls have no time limit (`credit-order.js:76`, `:87`, `:138`). A takeover then runs alongside it (docs section 2).
- A second Razorpay order is possible after an ambiguous Razorpay error (order created, reply lost), after a takeover, and after a repeat that follows a failed first call. In those cases the first order's id never reached the payer. Whether Razorpay accepts a payment on it is UNVERIFIED.
- Retention deletes unpaid recorded credit orders older than 30 days (`functions/_retention.js:8`, `:6`). It does not touch the claim table. A deleted order's id was returned on its original answer, so the payer may hold it; a later repeat opens a new order. Retention is off by default (`functions/api/pay/retention.js:8`) and nothing schedules it (`:3`).
- Two paid duplicate orders for one payment_ref give two deliveries (docs section 9). Whether Moneypenny credits both is UNVERIFIED. No alert is raised.
- The sweep selects only payments that pass the filing rule before its LIMIT (`functions/_mnp.js:109`), oldest first. A stranded payment is never selected. A payment whose filing throws is skipped within the run, and a run makes at most 50 filing attempts (`:106`). With 25 to 49 such payments older than a fileable one, a run files at most 50 minus that number of newer payments (`:101-102`).
- `unfiled_total` cannot tell a payment whose filing keeps throwing from one the sweep has not reached yet.
- The base sweep selects up to 25 paid payments in no defined order (base `functions/_mnp.js:58-60`, no ORDER BY). Whether it would file none of the later payments on each run is UNVERIFIED.
- `commission.js` can return the other payment for a shared `(site, site_payment_ref)` (`functions/api/pay/commission.js:21`). This PR does not change it; it is not checked here.
- `order.js:30` refuses `moneypenny_credits` for every caller. Whether Moneypenny still sends it is not checked here; that check is required before the deploy (docs section 4).
- Overlapping sweeps can both send one pending row. Moneypenny's idempotency handling is UNVERIFIED.
- A run can make up to 50 Moneypenny requests. Cloudflare subrequest limits are not analysed (UNVERIFIED).
- `static/version.json` says "Not deployed" and `released: null` until the deploy commit edits it. CI does not cover that edit.
- Mutation checks cover five guards (`tools/mutation-check.sh`). The kill switch and the status route have tests only.

Behaviour changes:
1. credit-order: a claim is a row in `credit_order_claim`, not a placeholder in `pay_order`. `pay_order` never holds a `claim_` id or a `claiming` status.
2. credit-order: a held claim answers 409 `in_progress` after about 5 s (new reply).
3. credit-order: a claim older than 2 minutes is taken over by a repeat, which opens a new order.
4. credit-order: the Razorpay call is limited to 8 s by default, body included; any failure releases the own claim and answers 502.
5. credit-order: HTTP 502 with no order id when the takeover happened during the Razorpay call (`:145`).
6. credit-order: a database error other than the primary-key clash is rethrown (HTTP 500, before any Razorpay call).
7. credit-order: the kill switch answers 503 `{"error":"paused"}` (new reply; `:44`).
8. order.js: refuses `product = moneypenny_credits` with HTTP 400 (new reply).
9. credit-outbox-run: the answer gains `dead_rows` and `errors`. Status codes unchanged.
10. credit-outbox-status: new route; answers `unfiled_total`.
11. Migration 0016: one new table, `credit_order_claim`.

Notes on the 0.3.2 entry above (its text is not changed in this PR):
- The 0.3.2 entry says a captured payment is credited when this route is called. The webhook also files and tries delivery itself (`functions/_central.js:95`).

Tests: `test/credit-order-claim-dead-rows.test.js` (33 tests). CI runs `bun test test/` on push and pull request.
Checked on code commit edee575660009815b761c1fa8f5f641db2aaff3b: push run 50662949219 and pull request run 50662954378 succeeded. Manual run 50662959371 (base_proof and mutation): test job success (171 pass, 0 fail, 11 files, 849 expect() calls); mutation job success (A 1, B 3, C 2, D 1, E 6; all detected); base-proof job failed only because ci.yml still expected 12 pass and 27 fail and an older title list; its log shows 9 pass and 24 fail.

Not deployed. Pre-deploy steps: `docs/CREDIT-ORDER-CLAIM-AND-DEAD-ROWS.md`, section 4.

## 0.4.1 - 25 Dec 2026 (pay frame: the DPDP app's two addresses added; NOT deployed)
In plain words: the DPDP app's Billing page uses this site's payment window. Its two addresses are now on the pay frame's list of sites that may use it.
- Changed (`build.py`): `https://dpdp.veridian-aios.com` and `https://app.veridian-aios.com` added to `ALLOWED` in `payframe/pay.js` and to `frame-ancestors` of `/payframe/*`.
- Not changed: any other origin, page, price, payment flow, setting or secret.
- Tests: `test/payframe-allowlist.test.js` (one DPDP check added).

## 0.4.0 - 24 Dec 2026 (second mail route through Cloudflare Email, shipped OFF; NOT deployed)
In plain words: all mail here goes through Resend, whose monthly quota ran out once (20 Nov 2026). A second route through Cloudflare Email is now in the code. It is off. Only the owner can switch it on.
- Switch: the flag `MAIL_ROUTE_CF` must be exactly `1`, and the Pages secrets `CF_EMAIL_TOKEN` and `CF_ACCOUNT_ID` must be set. Secrets alone do not switch it on.
- New `functions/_mail.js` is the one place that sends mail. The payment-test receipt and the owner's ledger report both use it.
- With the route off, each mail is the same single Resend call as before. One difference: the report's `email_status` now keeps the refusal's status and error name, not Resend's own sentence (it can hold an address).
- Ported from pull request 3 (built on an older branch, never merged). New here: the flag, and a permanent bounce from Cloudflare counts as not sent.
- Not verified: no live call to Cloudflare or Resend was made. The privacy page still lists Cloudflare as host only (owner wording needed before switching on).
- Not changed: any setting, secret, price, payment flow or page.
- Tests: `test/mail-fallback.test.js` (new). Plan, settings and limits: `docs/MAIL-FALLBACK-2026-12-24.md`.

## Tests only - 23 Dec 2026 (no version change)

- PR #15 (71c5b740): payment safeguard tests for the central webhook and reconcile (`test/webhook-safeguards.test.js`, `test/reconcile-fill-in.test.js`). Added to these notes on 24 Dec 2026.

## 0.3.5 - 23 Dec 2026 (WO-20, owner answers D-02 A and D-11 A: console money per currency, the credit-order busy answer; NOT deployed)
In plain words: the owner's console added rupees and US dollar cents together and showed the total with the rupee sign. It now shows each currency on its own (₹ and US$). The credit-order route now says, in its header, exactly which answer Moneypenny 0.5.9 treats as "busy, try again" (409 with the body {"error":"in_progress"}), and tests pin that a refusal never uses it.
- Point ids: AUD-ITS-02 (fixed), AUD-XCH-01 (IT Services side: contract stated and pinned; this base has no busy state, see below), REG-S1002 (IT Services part already true; pinned by tests).
- Changed: `functions/api/console/data.js` answers `revenue: { INR, USD }` per site (one SQL total per site and currency) in place of the single `revenueMinor`; `static/console.js` adds each currency only to itself and shows "₹2,399 · US$ 34". `functions/api/pay/credit-order.js`: header comment only (route behaviour unchanged).
- AUD-XCH-01: the claim-wait branch that gives 409 {"error":"in_progress"} is in the open pull request 14 (its line 116), not on master. `test/credit-order-busy.test.js` checks that any such answer is exactly that body and status and only in the claim-wait branch, so it also guards pull request 14 once that lands on top of this version. Moneypenny pull request 23 (0.5.9) is the other side and should land together with this one.
- REG-S1002: the pay frame already lets startup.rajatsir.com in (build.py ALLOWED and frame-ancestors); the startup coach's price rows are rupees only and no page names Bangladesh or a US$ coaching price. The Rajat Sir page itself (direct Razorpay fallback, its own prices) is in the rajatsir-site repository.
- Not changed: prices, payment flow, webhooks, PAY_VIA_CONSOLE, CLAIM_HOLD, TEST_MODE and every other switch, secrets, the refund wording and the Terms page.
- Tests: `test/console-currency.test.js` (new), `test/credit-order-busy.test.js` (new), `test/payframe-allowlist.test.js` (two REG-S1002 checks added), `test/console.test.js` (reads the new field). Five fail before the change, all pass after (local bun 1.3.14).

## 0.3.4 - 23 Dec 2026 (WO-04b, owner answer A: the Terms page gives the same refund sentence; NOT deployed)
In plain words: after 0.3.3 the refund page and the Terms page disagreed. The Terms page section 5 said "there is no refund after payment". It now gives the same one sentence as the refund page: "A cancelled or unused amount stays with your account as credit for 365 days; a wrong or double charge is refunded in full."
- Point ids: P1-REFUND-ONE (Terms page part), REG-S0611 (refund page version line).
- Changed (`build.py`): Terms section 5, the words ": there is no refund after payment" and "A wrong or double charge is refunded." are replaced by the sentence; the rest of section 5 and every other line of the Terms page are unchanged (its own version line "Version 1.1 · Effective 29 October 2026" too). The refund page version line reads "Version 3.1" (was 3.0).
- Not changed: the refund page effective date still reads "29 October 2026". It should be the deploy date, which is not known, and this build has no step that fills a date at build or deploy time. It must be set by hand at deploy (owner words needed). Section 3 (Custom software) of the refund page is unchanged (owner answer A: keep). Other "not refunded" wording (refund section 2.6, the ₹1 payment test page and its e-mail) is unchanged and raised as owner questions in the pull request.
- Tests: `test/refund-page.test.js` adds five checks (the sentence in Terms section 5, "no refund after payment" on no built page, the same sentence on both pages and no "with the game", Version 3.1, the Devanagari mark first on the Terms page). Four fail before the change, all pass after. Full suite: 190 pass, 0 fail (local bun 1.3.14).

## 0.3.3 - 23 Dec 2026 (WO-04, owner answer D-06 A: one refund sentence; refund page wording only, NOT deployed)
In plain words: the refund page said "no refund is given". It now gives the owner's one refund sentence, in the form for services that are not games: "A cancelled or unused amount stays with your account as credit for 365 days; a wrong or double charge is refunded in full."
- Point ids: REG-S0611, P1-REFUND-ONE (this repository's refund page), REG-S1740 (IT Services part).
- Changed (`build.py`, `/refund/` only): the opening lines no longer say "there is no refund after payment" and carry the sentence; the at-a-glance table cell "No refund" is the sentence; section 2.3 is headed "After payment" (": no refund" removed) and its text is the sentence in place of "Once the payment is made, no refund is given, and a paid order cannot be cancelled for money back."
- Not changed: every other line of the refund page (sections 1, 2.1, 2.2, 2.4 to 2.8, 3 and 4, and the version line "Version 3.0 · Effective 29 October 2026"), the Terms page (its section 5 still says "there is no refund after payment": owner question in the pull request), all other pages, payment code, prices and switches.
- Owner wording still needed: section 3 (Custom software) does not fit either sentence; it is unchanged and a DRAFT is in the pull request.
- Tests: `test/refund-page.test.js` (the exact sentence three times, no "no refund" in any case, no "with the game", the Devanagari mark first in the body). Fails before the change, passes after. Full suite: 185 pass, 0 fail (local bun 1.3.14).

## 0.3.2 - 18 Dec 2026 (PAY-FIX-1, finding C2: who calls the credit outbox run; comment and docs only, NOT deployed; second audit fix: comment corrected)
In plain words: a captured payment is credited only when this route is called. The route had no caller in this repository. This version does not change the route. It says who calls it now.
- Changed: `functions/api/pay/credit-outbox-run.js` header comment. It names Moneypenny's Worker (5-minute cron, `src/scheduled.js` `callItsCreditSweep`) as the caller, and says the Worker must hold the same `RECONCILE_KEY` value (secret name only).
- Corrected in this version: the comment said a dead row reaches the owner through the scheduler. It does not: the Moneypenny cron only writes a log line, and no owner e-mail or alert exists. The comment and this entry now say so. The cron exists only once Moneypenny PR #20 is deployed.
- Not changed: the route's code, its key check, its answers and its 503 "credit_push_dead" alert.
- Owner action needed: set `RECONCILE_KEY` on the Worker `moneypenny` to the same value as on this site. UNVERIFIED: whether it is set, and whether any older 30-minute scheduler calls this route.
- Tests: none added (no behaviour change). The existing test suite was run.
- Not covered: the cron itself (Moneypenny 0.5.6, see its CHANGELOG); no deploy; no live call.

## 0.3.1.5 - 29 Dec 2026

Built (not yet deployed). Change CHG-ITS-20261229-001. No migration. Owner decision: a customer charged twice is refunded in full.

- No money is moved automatically. The owner's ledger report (the e-mail that is already sent) now starts with "REFUND DUE" listing each payment to refund in the Razorpay dashboard, with the steps; the subject says how many.
- A second payment that Moneypenny refuses or answers as a double charge stays `dead` in `credit_outbox` (no credits), so the existing scheduled-run failure notice fires until it is refunded in full, then stops.
- Deploy this before Moneypenny 0.5.19.
- Rollback: redeploy 0.3.1.4. No database change.

## 0.3.1.4 - 28 Dec 2026

Built (not yet deployed). Change CHG-ITS-20261228-003. No migration.

- `wrangler.toml` now lists `CREDIT_PACKS_ON`, `CREDIT_PACKS` and `CREDIT_PACKS_USD` as plain variables. The normal packs are unchanged (a test compares them with the built-in prices). The one addition is a 100 credit pack (Rs 1 / US$1) for the owner's payment tests.
- Before the first deploy of this version: if any of these three names was saved on the Cloudflare project as a secret, delete it there, or the deploy refuses the duplicate name.
- The pay window also opens for `console.townhall-records.com`.

## 0.3.1.3 - 28 Dec 2026

Built (not yet deployed). Change CHG-ITS-20261228-002. No migration.

- `CREDIT_PACKS` and `CREDIT_PACKS_USD` are read only when `CREDIT_PACKS_ON` is exactly `1`. Without it the built-in prices apply, as live today. Set the flag only when a price override is wanted.
- A webhook notice whose payment has empty tags is filed and passed on by its order's tags, else by our own order record. Before, it went to the default website.
- An existing row moves to another website only when our own order record names that website; its empty order details are filled in at the same time.
- A website that was only guessed (nothing named it) and refuses a notice with 400, 404 or 422 is logged and Razorpay is answered 200. Named websites and server errors are retried as before.
- Owner ledger report: new table of notices a website did not accept.
- The 30-minute comparison with Razorpay also looks at our own order record for a payment without a website tag.

## 0.3.1.2 - 27 Dec 2026

Built (not yet deployed). Change CHG-ITS-20261227-001. No migration.

- `/paytest/` has a second button, Pay US$1 (test). `POST /api/pay/paytest` takes `currency` `"INR"` (also when left out) or `"USD"`; the amount is fixed by the server at 100 minor units. Any other value is refused.
- Owner ledger report: the payment tests table has one row per currency, and US$ amounts are printed as US$ everywhere in the report.
- Only the payment test takes US$ this way. No other product, price, key, mode or payment setting changed.

## 0.3.1.1 - 25 Dec 2026

Live. The pay frame also allows the two DPDP app addresses (PR 23). Recorded in this branch on 27 Dec 2026.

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
