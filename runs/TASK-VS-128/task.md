# TASK-VS-128: SPAR-64: portal history shows uncredited top-ups as received credit

slip-front-end only. Multica SPAR-64, follows TASK-VS-122 and TASK-VS-125. Needed before `PAYMENT_RECEIVER_NAME_REVIEW` goes on in production.

Branch `task/TASK-VS-128-topup-held-display`, worktree `slip-front-end-vs-topup-history`. [PR #70](https://github.com/SparqLab/slip-front-end/pull/70) is merged (`37eafc4`). On staging since 2026-12-15 through [PR #71](https://github.com/SparqLab/slip-front-end/pull/71) as `slip-front-end-staging:183`, rollback `:182`. Not on production.

## Done

- Credit history, "all" and "top-up" tabs: held, rejected and duplicate top-ups show their status in the credit column instead of a green `+N`. They offer no receipt, and the CSV export gives 0 credit. The "top-up" tab still shows the transferred amount.
- Duplicate slips are marked failed. They were marked as waiting.
- Waiting screen: the active step says "รอระบบยืนยัน". Earth chose this wording on 2026-12-15 over one that mentions staff review.

## Checks

- `tests/topup-held-ledger.test.ts`: 14 of 18 tests failed before the fix.
- Full suite, lint and typecheck pass on the commit (ev-001). The build passed.
- Reviewed in a second session on 2026-12-15: approved, no blocking finding. Tests, lint and typecheck ran again (ev-002).
- Browser check with a local slip-api (staging code, fake bank): held, rejected and credited rows on both tabs, and the waiting screen.

## Pending

- `staging_acceptance`: the served files match the reviewed build (ev-003), but nobody has seen the credit history on staging signed in. It needs a customer account with a rejected or duplicate top-up, and Earth to sign in.
- Not fixed: the waiting screen shows a fixed "updated 12 seconds ago", and its "ให้ทีมงานตรวจสอบ" button sends no request.
