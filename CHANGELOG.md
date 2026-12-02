# Changelog

Version numbers follow MAJOR.MINOR.PATCH. The running version is in `static/version.json` (served at `/version.json`). Until 2 Dec 2026 this repository had no version number; the state before 0.1.1 is treated as 0.1.0.

## 0.2.0 - 2 Dec 2026

Built (not yet deployed; deploy needs the owner's go-ahead). Two owner rulings of 2 Dec 2026.

- IT-ADDR: no seller address is published. Every public page, the footer text (`tools/ufooter.py`), the terms, privacy policy, contact and about pages and the structured data now name only the country, "India". The street, city, postcode and state are gone from the repository, including a compiled Python file that had been committed by mistake (`__pycache__` is now ignored). The `ADDR` build option that could publish a street address is removed. Terms section 9: the arbitration seat and the court jurisdiction now read "in India" instead of a named city (owner to confirm that wording is acceptable).
- 139 mark: the mark is the three Devanagari digits only, first element of the body of every page (`<div class="mark139 notranslate" lang="hi" translate="no" aria-hidden="true">`), 6px bold, dark blue, thin dark red line, fixed at top centre (`.mark139` in `site.css`; the console page carries its own copy of the same rule). The payment frame `/payframe/` is the invisible carrier inside another site's page and is left out. It is also the first thing in both e-mails this site sends (the payment-test receipt and the owner's ledger report), in the html (inline styles, centred) and in the plain text.
- New test `test/site-rules.test.js` (14 tests): fails on any old address word in any file, fails when a page or e-mail lacks the mark, fails on Latin or any non-Devanagari digits, and fails if the mark appears in any language or translation file. Each rule was proven by a planted break and restored.
- Not changed: payment amounts, the pay-frame lists, any payment or ledger logic.
- Not done: `og.png` is a picture and may show the old text if it ever did; there is no `og-image.svg` or `llms.txt` in this repository.

## 0.1.1 - 2 Dec 2026

Built (not yet deployed; deploy needs the owner's go-ahead).

- Test fix, no change to the live site's pages or payment behaviour: `test/privacy.test.js` fixed its clock at 14 Oct 2026 while the retention route reads the real clock, so the route test started failing once the real date passed 30 days beyond that. The test's clock is now the real clock, so the seeded orders and the route always agree.
- Test strengthened (nothing loosened): a new check moves the clock given to the retention job to four moments and expects 0, 1, 1 and 2 unpaid orders past their 30 days; the route test now also seeds a 40-day-old unpaid order and expects it gone, so a job or route that ignores the real clock fails.
- Adds `static/version.json` and this file (the repository had neither).
- Reviewed, not changed: the pay frame's `ALLOWED` list in `payframe/pay.js` and the `frame-ancestors` header for `/payframe/*` list different origins (see the pull request description).
