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

## Staging check (2026-12-15)

Earth signed in with a staging customer account. All 21 rejected top-ups show "ไม่สำเร็จ" in the credit column of both tabs, with no receipt. Two have real slip amounts (15,000 and 100,000 baht), and the top-up total counts none of them. The account has no held, duplicate or credited top-up, so those rows were not seen on staging.

## Not in this task

- Not fixed: the waiting screen shows a fixed "updated 12 seconds ago", and its "ให้ทีมงานตรวจสอบ" button sends no request.
