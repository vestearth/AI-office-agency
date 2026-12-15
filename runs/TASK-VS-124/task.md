# TASK-VS-124: SPAR-64: slip-admin approve and reject for top-ups held for review

Multica SPAR-64. Needed before step 3 turns on `PAYMENT_RECEIVER_NAME_REVIEW`. Builds on the API in TASK-VS-122 (slip-api PR 230).

## Scope

Repository: `slip-admin`, branch `feat/TASK-VS-124-topup-review` from `origin/main`, PR https://github.com/SparqLab/slip-admin/pull/99, merged. On staging through PR 100 as `slip-admin-staging:151`, rollback `:150`. Not on production.
Worktree: `/Users/earth/Documents/GitHub/slip-admin-TASK-VS-124`.

- The payments tab opens a `pending` row with the hold reason, customer, receiver name and account, and slip image.
- Approve and reject, with a confirm dialog, a required reason (500 characters at most), and messages for 409 and other errors.
- API map entries for the detail, approve and reject endpoints.

## Acceptance

- A double click sends one request and does not skip the confirm dialog.
- A 409 refreshes the row and says that someone already reviewed it.
- Tests and type check pass. Earth approves the screenshots before merge.

## Known gap

`slip-front-end` does not send `slip_image_url` for top-ups, so held slips show "no slip image". Decide before step 3 whether slip-api stores the uploaded image.

## Out of scope

Production deploy, and turning the switch on.
