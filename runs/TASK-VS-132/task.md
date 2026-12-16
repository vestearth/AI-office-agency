# TASK-VS-132: SPAR-64: portal waiting screen and rejection reasons

Multica SPAR-64. Earth chose to fix the customer side first, before the receiver name review goes to production (2026-12-16, "แก้หน้าลูกค้าก่อน").

## Problem

A top-up can stay `pending` until an admin decides. In the customer portal:

- the waiting screen showed a fixed "updated 12 seconds ago" and never asked slip-api again;
- the support button only showed a message that a case was opened;
- a top-up rejected during the wait was shown as "the bank could not find the transfer" and "the money did not reach our account", although the bank had confirmed the slip;
- the history showed the English reasons from slip-api on the Thai page.

## Scope

Repository: `slip-front-end`, branch `task/TASK-VS-132-topup-waiting-screen` from `origin/main` `bb10236`.
Worktree: `/Users/earth/Documents/GitHub/slip-front-end-vs-waiting-screen`.

The waiting step still says only "รอระบบยืนยัน" (Earth's decision). It does not mention a staff review.

## Result (2026-12-16)

Pull request: https://github.com/SparqLab/slip-front-end/pull/76 (`f153c78`), merged to `main` as `059361a`. On staging, see below. Not on production.

- On the code before the fix, 24 of the 28 new tests fail (ev-001).
- On the PR commit, 213 tests, lint, type check and build pass (ev-002).
- Run in the built-in browser against a local slip-api with a fake bank and the switch on. The screen moved on by itself after a reject and after an approve through the admin API. The approve gave credit once. The rejected slip sent again got 409. The browser run has no recorded evidence. The local database was removed after it.
- The browser run found three more problems, fixed in the same commit: the false note about the money, the "check again" button cut off at phone width, and part of a fourth line under a long reason.

Not checked: the support button was not clicked in the browser, and the English page was checked by tests only.

## Staging (2026-12-16)

Earth said "ขึ้น staging เลย".

- Five UI commits by a teammate reached `main`, staging and production while PR #76 was open. They share no file with it. PR #76 merged with them passes 211 tests, lint, type check and build (ev-003). The teammate removed two tests with the feature they covered, so the count went from 213 to 211.
- PR https://github.com/SparqLab/slip-front-end/pull/77 promoted `main` to staging. It held only PR #76. The staging tree equals the tested tree `cdc6b04`.
- `slip-front-end-staging:188` runs `staging-sha-9670d42`, 1/1, with a clean start log. Only the image changed from `:187` (ev-005). ev-004 is the same check and stopped at a log call that the AWS user may not use.
- The portal serves the new code and texts in both languages, and the fixed "12 seconds ago" is gone (ev-007). ev-006 is the same check without the language files, so two lines in it say BAD.
- Rollback: `slip-front-end-staging:187`.

Not seen on staging: any screen behind the sign-in, because no customer session was open. The waiting screen cannot be reached there with a real slip, because staging calls the KBank test host (TASK-VS-122).

## Next

- Sign in to the staging portal as a customer with a rejected top-up and look at the credit history in Thai and English (gate `staging_acceptance`).
- Production: not approved yet. Teammates promote `main` to production, so PR #76 can go there with their next promotion.
- Not in this task: slip-api sends no email when an admin rejects a top-up.
