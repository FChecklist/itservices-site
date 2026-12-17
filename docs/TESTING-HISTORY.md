# Testing history: itservices-site

Last updated 17 Dec 2026

Product code: P04 (Moneypenny credits, IT Services and the Razorpay payment chain). Repo: FChecklist/itservices-site, default branch `master`.

## 1. Scope and sources

- **Window:** 18 Oct 2026 to 17 Dec 2026. GitHub run times are UTC dates.
- **Master note (all products, same window):** https://github.com/FChecklist/ops-register/blob/docs/testing-60-days-2026-12-17/portfolio/TESTING-COMMON-2026-12-17.md (this repo is covered in its section 5).
- **Sources used:**
  - Registry row 29 and the Moneypenny rows 27 and 28 in `tests.csv` (ops-register).
  - GitHub Actions run list for this repo: 2 runs in window (read 17 Dec 2026).
  - The repo itself: default branch `master`, latest commit `ab1cce66e` (8 Dec 2026).
- **Repo's own test commands:** section 6. No test was run to write this page.
- **Payment identifiers:** the registry row holds a payment reference. It is not copied here.

## 2. Dated test and check runs

| Date | Layer | What | Count or result | Commit | Source |
|---|---|---|---|---|---|
| 25 Nov 2026 | CI (temporary Linux check) | Branch `tmp/pt27-linux-check-2026-11-25`, deleted after use | 2 runs, SUCCESS 2 of 2 | 5b4a9abfe (branch deleted; not in the clone) | GitHub run 45558995678 (run list); master note section 5 |
| 5 Dec 2026 | live (owner real-money test, Rs 1, Moneypenny and IT Services chain) | Payment captured, game payment marked paid, one invoice created, credit outbox sent | PASS after 2 fixes (per registry). Faults found are listed in section 5. | a3c1464 (IT Services); Moneypenny Worker at ead9d52 | `tests.csv` row 29; NOW.md 10:00 entry (registry) |
| 5 Dec 2026 | live (Moneypenny checks that include an IT Services ping) | Two live checks after the dark deploy and the go-live steps | PASS; IT Services ping ok in both checks | unverified | `tests.csv` rows 27 and 28 |

Only one real-money test is recorded in the window (master note section 5 and section 20).

## 3. CI run counts in window

| Workflow | Runs in window | Success | Failure | Cancelled or skipped | Date range (UTC) |
|---|---|---|---|---|---|
| pt27 linux check (temporary, deleted after use) | 2 | 2 | 0 | 0 | 25 Nov 2026 only |

No workflow file is on the default branch (`master`). The runs were on a temporary branch.

## 4. Latest run per workflow

| Workflow | Date (UTC) | Branch | Result | Commit | Run URL |
|---|---|---|---|---|---|
| pt27 linux check (temporary) | 25 Nov 2026 06:13 | tmp/pt27-linux-check-2026-11-25 | success | 5b4a9abfe (branch deleted) | https://github.com/FChecklist/itservices-site/actions/runs/45558995678 |

## 5. Known failures and flaky results

Faults found in the 5 Dec 2026 owner live test (registry row 29):

- **Razorpay webhook signature check failing on this site since about 21 Nov 2026.** The registry counts 108 bad signatures and 2 good ones ever. The Rs 1 payment was filed by the reconcile step instead. Fix status: `unverified`.
- **A Cloudflare zone rule blocked calls from this site to the Moneypenny host** (bare 403; the request never reached the Worker). The site was switched to the Worker's workers.dev host. Whether the zone rule was fixed: `unverified`.
- **Invoice payment reference stored in lower case** (minor, row 29). Fix status: `unverified`.

Other:

- **Flaky results:** none recorded in the registry for this repo.
- **Owner-named failures (master note section 15):** none for this repo.

## 6. How to run each suite

There is no `package.json` in this repo. The commands below are inferred from the repo files and were not run for this page.

| Suite | Command | Notes |
|---|---|---|
| Unit and integration tests | `bun test` | Inferred: `bunfig.toml` has a `[test]` section with a 120 second timeout. Test files in `test/`: console, credit-order, currency, d1-sqlite helper, game-id, no-agree, payframe-allowlist, paytest, privacy, site-rules and visitors. No README command was found. |
| Site build | `python3 build.py` | Build step, not a test. Not run here. |
| Central setup SQL | `node scripts/setup-central.mjs <out.sql>` | Writes an SQL file; not a test. Not run here. |

## 7. Gaps and open owner steps

- **No test run recorded in window** for the 11 test files in `test/` (no registry row, no CI run). The registry names only the one live test above.
- **Real money:** one live test (5 Dec 2026). No repeat test is recorded (master note sections 5 and 20).
- **Owner test step M1 (master note section 19), still open:** real-money tests for the paid credit line (Rs 2,399 pack and US$34, cancel-to-credit, credit reuse). The note does not name this repo against M1; its link to this site is inferred.
- **Owner test steps M2 to M7 (section 19), still open:** legal wording, payee sentence, retention periods, per-product pricing, payee rule and per-product go-live. The note does not tie these to a repo.
- **Not recorded in window:** security, performance and browser/UI tests.

## 8. Master note

https://github.com/FChecklist/ops-register/blob/docs/testing-60-days-2026-12-17/portfolio/TESTING-COMMON-2026-12-17.md
