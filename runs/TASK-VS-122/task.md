# TASK-VS-122: SPAR-64 step 2: review queue for top-ups with an unlisted receiver name

Multica SPAR-64, step 2 of 3. Earth set the order on 2026-11-30 (log-only, review queue, enforce behind a flag) and said to start step 2 on 2026-12-15. Step 1 is TASK-VS-103, on production.

## Scope

Repository: `slip-api`, branch `task/TASK-VS-122-topup-review-queue` from `origin/main` `decaade`.
Worktree: `/Users/earth/Documents/GitHub/slip-api-TASK-VS-122`.

- Migration 094: who reviewed a top-up, when, and why it was held.
- `Confirm` can hold a verified slip as `pending` when the receiver name is missing or not on the account's allowlist. The wallet is not credited.
- `POST /v1/admin/payment-transactions/{id}/approve` credits the held slip once, in one transaction.
- `POST /v1/admin/payment-transactions/{id}/reject` closes it with a reason that the customer can read.

## Decisions

- Holding is behind `PAYMENT_RECEIVER_NAME_REVIEW`, default `false`. Deploying this step changes no top-up. Turning it on is step 3.
- With the switch on, a missing name and an unlisted name both go to the queue. The 2026-11-20 decision covers the missing name only. Holding an unlisted name meets the "not credited" criterion and keeps a real customer's slip recoverable. Earth confirmed on 2026-12-15 that both go to the queue, also in production.
- Approval does not set `credit_transactions.admin_user_id`, because reports use it to tell `admin_top_up` from `credit_top_up`. The reviewer is stored on `payment_transactions`.
- A slip that an admin rejected stays used. Otherwise the customer could send it again and, with the switch off, be credited.
- Customer responses do not show the hold reason or the reviewer.

## Out of scope

- Turning the switch on, and the step 3 requirements recorded in TASK-VS-103 (seed identity, name normalization, account edits).
- The approve and reject buttons in `slip-admin`.
- Production deploy.

## Required before the switch goes on (step 3)

- `slip-front-end` (TASK-VS-125, PR #66): on staging since 2026-12-15 through PR #69, `slip-front-end-staging:182`, rollback `:181` (ev-003). Not on production. A held top-up shows the waiting screen.
- `slip-admin` (TASK-VS-124, PR #99): on staging since 2026-12-15 through PR #100, `slip-admin-staging:151`, rollback `:150` (ev-003). Not on production. Approve and reject buttons, used on two test rows (ev-005).
- The admin screen loads the slip image from the URL the customer sent as soon as the row opens. Settle this with how slip images are stored.
- Decide whether a customer is notified when a slip is rejected. Today the reason is only in the credit history.
- The portal sends no slip image with a top-up, so an admin reviews bank data only. Found in TASK-VS-124.
- The credit history showed `pending` and `rejected` rows as a green positive amount, as if credited. Fixed in TASK-VS-128, not on production.
- The step 3 requirements recorded in TASK-VS-103.

## Acceptance

- Switch off: a missing or unlisted name is credited exactly as before.
- Switch on: the same slip is `pending`, the balance does not change, and a second confirm is refused as a duplicate.
- Two approvals at the same time credit once. Approve and reject at the same time leave one result.
- An approved slip has a TOP and an INV number and counts as `credit_top_up` in reports.

## Staging switch (2026-12-15)

- Earth said "เปิดบน staging". `PAYMENT_RECEIVER_NAME_REVIEW=true` is set by hand in `slip-api-staging:250` (ev-004). Later staging deploys keep it, because `deploy.yml` copies unknown variables from the live task definition. Rollback: `slip-api-staging:249`. Production does not have the variable.
- No top-up can reach the hold on staging through the bank. Staging calls the KBank test host, which verified only sample slips from 2024, and a top-up slip must be at most 24 hours old. Staging has 32 rejected top-ups, none credited and none held.
- Earth said "ใส่ได้เลย" to test rows. Two held rows were added to the staging database for a scripted test account (101 and 102 baht, references `VS122TEST...`). They stay there.

## Acceptance results (2026-12-15, ev-005)

- On staging, in the admin screen: approve credited 101 once, with a TOP and an INV number, the reviewer and an activity log entry. The receipt email was sent without an error in the log; the address is not a real mailbox. Reject needs a reason, gave no credit and shows the reason. A second admin tab that still showed the rejected row as waiting got 409 and the message that someone reviewed it.
- Locally, with the code that is on staging, a fake bank and the switch on: in the customer portal an unlisted name was held, with no credit, and the waiting screen appeared. Through the API, the same slip again gave 409, an empty name was held, and a listed name was credited at once.
- Not seen on staging: the hold itself, because of the KBank test host. Earth accepted the result with this limit on 2026-12-15. Watch the first held slip when the switch goes on in production.

Found in the portal, needed before the switch goes on in production:

- The waiting screen said that the bank is confirming the slip. It now says "รอระบบยืนยัน" (TASK-VS-128, Earth's wording).
- The credit history showed a held row and a rejected row as a green `+2,500`, like a credited one. Fixed in TASK-VS-128.
