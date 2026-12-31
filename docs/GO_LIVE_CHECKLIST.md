# IT Services site GO-LIVE CHECKLIST (REG-S1381 evidence pass, 31 Dec 2026)

Rule: a row is ticked only with evidence named here. Nothing in this file is a pass that was not seen.
Legend: `[x]` proven by the named check on the exact head stated; `[~]` partly proven (scope stated); `[ ]` NOT CHECKED or NOT DONE (reason given); `[-]` not applicable (reason given).

## Status on 31 Dec 2026 (read this first)
- Checked: git HEAD 850f156 on master (the default branch); CI runs 52164682426 (ci.yml) and 52164682362 (test.yml) succeeded on that head; the live Pages address was read over HTTP on 31 Dec 2026.
- Not checked: walkthroughs on the live site, payment flows, the register.
- This repo has no README.md; its docs are in docs/. Noted, not added here (docs-only scope for this pass).
- Rows A-N follow the games' master go-live checklist (corporate-bingo/docs/GO_LIVE_CHECKLIST.md). Rows are kept here even when they do not apply, so each has a reason.

## A. Identity and lists
- [-] A1 Employee ID cleaner: NFKC, uppercase, A-Z 0-9 only, 30-character cap, empty refused in plain words
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A2 ID cleaner used on every path that takes an ID
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A3 Email cleaner: NFKC, trim, inner spaces removed, lowercase; ID cleaner never applied to an email
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A4 Duplicates that appear only after cleaning are flagged, never silently dropped
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A5 Hint text on screen: 'The system will read this as ...'
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A6 Games created before the deploy instant keep their old behaviour
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A7 Criterion choice: Employee ID or Email ID (one criterion per game)
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)
- [-] A8 Test addresses only demoN@demo-test.invalid; test games tagged TEST-RUN
  - not applicable: no employee-ID or list screen is described in its docs (docs/ covers credit orders, refunds, mail fallback)

## B. Organizer
- [-] B1 Step 1: date and time, occasion, time zone, how the game starts, who calls the numbers
  - not applicable: no organizer screens on this site
- [-] B2 Step 2: audience, validation, criterion, list upload or paste, optional list check
  - not applicable: no organizer screens on this site
- [-] B3 Step 3: tickets, prizes, win counts and per-game prize rules
  - not applicable: no organizer screens on this site
- [-] B4 Step 4: brand and breaks (logo, breaks, public link)
  - not applicable: no organizer screens on this site
- [-] B5 Step 5: check and publish with warning and read-back; role emails; payment; rehearsals
  - not applicable: no organizer screens on this site
- [-] B6 Game dashboard: Game ID, status pills with plain banners, share card, ready check, payment, prizes
  - not applicable: no organizer screens on this site
- [-] B7 Links back to previous screens, remembered per browser
  - not applicable: no organizer screens on this site
- [-] B8 Games opened in the new console behave (drafts resume, live games keep the old console)
  - not applicable: no organizer screens on this site

## C. Roles
- [-] C1 Host: sign-in, same game link, limit, can change like the organizer
  - not applicable: no role screens on this site
- [-] C2 Co-host: sign-in, limit set by organizer or Host, invites, admits only own people, no payment
  - not applicable: no role screens on this site
- [-] C3 Family Passes: host card, member needs no ID or passcode, approval, 15-minute cutoff
  - not applicable: no role screens on this site
- [-] C4 Every role screen says who approves whom; role chips
  - not applicable: no role screens on this site
- [-] C5 Authorization: nobody approves themselves; approver cannot act on another game; negative tests
  - not applicable: no role screens on this site

## D. Join and approvals
- [-] D1 Listed ID or email join: no extra information asked
  - not applicable: no join or approval screens on this site
- [-] D2 Open join: name, mobile, email, referral ID, cap; a duplicate returns the same ticket
  - not applicable: no join or approval screens on this site
- [-] D3 Not on list: approval by role; first decision wins; 30-minute limit; polite decline; re-ask
  - not applicable: no join or approval screens on this site
- [-] D4 Consent (version safe, stale page asks to reload), check-in, rehearsal join
  - not applicable: no join or approval screens on this site

## E. Before the game (participant)
- [-] E1 Landing, not-listed, waiting, ticket before start, family waiting, rehearsal, reconnect
  - not applicable: no participant screens on this site

## F. During the game
- [-] F1 Timer cadence, no repeats, same numbers on every device, last numbers, 'X of 90 called'
  - not applicable: no live game play on this site
- [-] F2 Crossing numbers, Ticket A/B switch, Retro and Modern look, phone, tablet and laptop
  - not applicable: no live game play on this site
- [-] F3 Claims: claim, bogey question, checking, correct, wrong, late, simultaneous claims, auto pause and resume
  - not applicable: no live game play on this site
- [-] F4 Super Bumper and Super Ticket; game ends when all prizes are claimed
  - not applicable: no live game play on this site

## G. After the game
- [-] G1 Thank-you page (share), you won, game completed, 30-minute message, completed report email, delete
  - not applicable: no after-game pages on this site

## H. Messages and language
- [ ] H1 Plain English; 'the system' not 'we'; 'close group' never 'private'; guide entry for every refusal; no raw error codes
  - NOT CHECKED: Pages were not read; plain-English and wording review not done.

## I. Look and feel
- [ ] I1 Same look as the approved mock; brand header and footer; version and release date/time (IST) on every page
  - NOT CHECKED: Look and version stamp not checked. Live /version.json shows 0.3.1.5; repo static/version.json shows 0.4.2 (see K12).
- [ ] I2 Side-by-side comparison against the mock for every screen; gap report
  - NOT CHECKED: Not checked.

## J. Payment and data
- [ ] J1 Payee and payment rules; TEST games take no live payment; pay-later link works
  - NOT CHECKED: Payee rules, TEST-game rules and payment code not checked. No secret value was read.
- [ ] J2 Personal data erased within 24 h; game log kept 365 days; consent, privacy, terms and DPA pages truthful
  - NOT CHECKED: docs/REFUNDS.md and docs/CREDIT-ORDER-CLAIM-AND-DEAD-ROWS.md exist; erasure timing not checked.

## K. Tests (every release)
- [x] K1 Unit, logic, wire and smoke tests
  - evidence: CI job 'test' (ci.yml, run 52164682426) and job 'suite' (test.yml, run 52164682362) succeeded on the head 850f156.
- [~] K2 Regression of all earlier features
  - evidence (partly): The same suites ran on 850f156. Regression of earlier features was not reviewed separately.
- [-] K3 Streamed scenario matrix of at least 1,000,000 distinct scenarios
  - not applicable: the matrix is a game-play row; this site handles credit orders and payment pages, not game play
- [ ] K4 One deliberate break per new rule (red, then green)
  - NOT CHECKED: The mutation and base-proof jobs were skipped on run 52164682426, so the break check is not proven for this head.
- [ ] K5 Full suites on the cloud (results branch read)
  - NOT CHECKED: No cloud suite run is recorded for this head.
- [ ] K6 Typecheck: 0 errors
  - NOT CHECKED: The passing jobs have no typecheck step. Not run here.
- [ ] K7 One-browser check at 360, 768 and 1280 px, light and dark
  - NOT CHECKED: Browser check at 360/768/1280 not checked.
- [ ] K8 Skeptic audit with no open confirmed problem
  - NOT CHECKED: Skeptic audit not run in this check.
- [-] K9 Live-game gate: 0 live games and no campaign window
  - not applicable: no live game runs from this repo
- [ ] K10 Deploy with rollback id noted
  - NOT CHECKED: CHANGELOG 'Unreleased - 28 Dec 2026' says NOT deployed. No deploy or rollback id is recorded in the repo.
- [~] K11 Live smoke test on the real site
  - evidence (partly): HTTP check on 31 Dec 2026: the Pages address set as ITS_BASE_URL in moneypenny/wrangler.toml returned 200. Content not read.
- [ ] K12 version.json equals the deployed commit
  - NOT DONE: Live /version.json shows 0.3.1.5; repo static/version.json shows 0.4.2 at 850f156. They differ, so the live copy is behind the repo.
- [ ] K13 Register row and checklist updated
  - NOT CHECKED: Register rows were not checked from this repo.

## L. Master console
- [-] L1 Same look as the games; games bar; per-game rows from the game configuration
  - not applicable: master console rows belong to corporate-console
- [-] L2 Sign-in: code valid 30 minutes; stays signed in until sign-out; case-insensitive email
  - not applicable: master console rows belong to corporate-console
- [-] L3 'Data deletion' claim true per game, or softened; Lucky Draw 'coming soon' until built
  - not applicable: master console rows belong to corporate-console
- [-] L4 Billing per game; bridge to games only after keys are set (owner step)
  - not applicable: master console rows belong to corporate-console

## M. Campaign (Tambola, then each game)
- [-] M1 Layer A: 1,000 games x 10 players
  - not applicable: campaign runs belong to the game repos
- [-] M2 Layer B: 100 use cases in local Chromium
  - not applicable: campaign runs belong to the game repos
- [-] M3 Layer C: 25 cases on the real site, then cleanup of TEST-RUN games
  - not applicable: campaign runs belong to the game repos

## N. Lucky Draw
- [-] N1 Lucky Draw: own site, rules, lifecycle, payment, roles, claims, prizes, console row, and all of A-K
  - not applicable: Lucky Draw rows belong to corporate-luckydraw

