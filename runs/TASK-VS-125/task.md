# TASK-VS-125: SPAR-64: portal shows a top-up held for admin review

slip-front-end only. Multica SPAR-64. Needed before step 3 turns on `PAYMENT_RECEIVER_NAME_REVIEW`. Found in the independent review of TASK-VS-122. PR #66 is merged. On staging through PR #69. Not on production.

Branch `task/TASK-VS-125-topup-pending-review` from `origin/main` `8fed94a`. Worktree `slip-front-end-TASK-VS-125`.

## Scope

- A confirm that answers `pending` shows the waiting screen in credit top-up and branch purchase, with no second confirm button and no added credit.
- A slip check that answers `verified` still leads to the confirm screen.
- Report what the credit history shows for `pending` and `rejected` rows.

## Result

- Cause: `mapPayment` in `app/features/payments/map.ts` rewrote every non-final status with `sending_bank` and `trans_ref` to `awaiting_confirm`. `pending` is now left as is.
- `tests/topup-pending-review.test.ts`: 3 of 5 failed before the fix (ev-001). Full suite, typecheck and lint pass on the commit (ev-002 to ev-004).
- Browser check with a mock API: credit top-up reached the waiting screen, balance unchanged, one confirm request. The branch purchase controller gave the same phases. It was called directly, because nothing in the portal sets `flow` to `topup`.

## Gaps found, not fixed here

TASK-VS-128 fixes gap 1 and the missing status in gap 2. Gaps 3 and 4 stay open.

1. Credit history, "all" tab: `pending`, `rejected` and `duplicate` rows show the amount as a green `+N` and a receipt label that links nowhere. `PaymentStatusPill` exists but no page uses it.
2. Credit history, "top-up" tab: no status. A `pending` row reads like a credited one without its credit figure. `duplicate` maps to `slip_pending`, so the CSV says it is waiting.
3. A rejected row shows the admin's reason only on the "all" tab. A `pending` row shows the English text "Top up from bank slip".
4. Waiting screen: "updated 12 seconds ago" is fixed text, the screen does not refresh itself, and the "ask support to check" button only shows a message that a case was opened. No request is sent.
