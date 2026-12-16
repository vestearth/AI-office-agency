# TASK-VS-129: SPAR-64 step 3 prep: receiver name matching and account name lists

Multica SPAR-64. Closes the three step 3 requirements recorded in TASK-VS-103. Earth said "เริ่มเลย" on 2026-12-15, up to an open pull request.

## Scope

Repository: `slip-api`, branch `task/TASK-VS-129-receiver-name-list` from `origin/main` `aa05c40`.
Worktree: `/Users/earth/Documents/GitHub/slip-api-TASK-VS-129`.

- Name matching ignores zero-width characters and the two ways to encode sara am. Latin case and spaces were ignored already. Any other difference is still a different name.
- `/v1/admin/setting-bank-accounts` shows and sets `receiver_name_allowlist`. The customer account list does not show it.
- Rules for account edits, below. No migration.

## Decisions

- The seed in migration 091 is not tied to an account number, and an applied migration is not edited. Instead an admin can now see the names next to the account number and confirm them before the switch goes on.
- `PUT` without the field keeps the stored names, so the current admin screen works as before. `[]` clears them.
- With `PAYMENT_RECEIVER_NAME_REVIEW` on, the API refuses to save an active account without names, and refuses a new account number unless the names are sent again. With it off, edits that leave the field out do what they did before.
- When two admins edit the same account at the same time, the second write gets 409, with the switch on or off. Without this, an active account could end up without names.
- An active account that never had names can still be edited, and its slips are still credited without a name check.

## Not in this task

- The name field in `slip-admin`: done in TASK-VS-130.
- Production. The staging promotion also shipped `aa05c40` (verification retention purge, migration 095). It deletes nothing before late September 2027, when the oldest rows turn one year old.

## Result (2026-12-15)

Pull request: https://github.com/SparqLab/slip-api/pull/232 (`c3d3dab`), merged to `main` as `c4e9105` on 2026-12-16 at Earth's request. The merged tree equals the tested tree. On staging since 2026-12-16 (PR 233, `slip-api-staging:251`), not on production. The result on staging is in TASK-VS-130. Build, vet and the full race test suite pass on PostgreSQL 18.3 (ev-002). An independent review approved the first commit (`8f32997`). The second commit fixes three of its notes and has not had a second review.

## Before the switch goes on in production

- Every active row in `setting_bank_accounts` needs names, PromptPay rows included: `SELECT id, type, cardinality(receiver_name_allowlist) FROM setting_bank_accounts WHERE is_active;`. A slip that carries a PromptPay number is checked against the PromptPay row. Slips to an account without names are credited and nothing is logged.
- Checked read-only on 2026-12-16 at Earth's request. Staging and production each have one active receiving account, a bank account with two names, and no PromptPay row. No active account is without names. Every credited top-up on production so far matches the list under the new rules, so none of them would have been held. Run the check again right before the switch goes on.
