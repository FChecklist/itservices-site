# Changelog

Version numbers follow MAJOR.MINOR.PATCH. The running version is in `static/version.json` (served at `/version.json`). Until 2 Dec 2026 this repository had no version number; the state before this change is treated as 0.1.0.

## 0.1.1 - 2 Dec 2026

Built (not yet deployed; deploy needs the owner's go-ahead).

- Test fix, no change to the live site's pages or payment behaviour: `test/privacy.test.js` fixed its clock at 14 Oct 2026 while the retention route reads the real clock, so the route test started failing once the real date passed 30 days beyond that. The test's clock is now the real clock, so the seeded orders and the route always agree.
- Test strengthened (nothing loosened): a new check moves the clock given to the retention job to four moments and expects 0, 1, 1 and 2 unpaid orders past their 30 days; the route test now also seeds a 40-day-old unpaid order and expects it gone, so a job or route that ignores the real clock fails.
- Adds `static/version.json` and this file (the repository had neither).
- Reviewed, not changed: the pay frame's `ALLOWED` list in `payframe/pay.js` and the `frame-ancestors` header for `/payframe/*` list different origins (see the pull request description).
