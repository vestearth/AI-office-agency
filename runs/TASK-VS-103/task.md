# TASK-VS-103: SPAR-64 log-only receiver name allowlist

Earth confirmed the SPAR-64 order on 2026-11-30: log-only, then a review queue, then enforce behind a flag. This task is only the log-only step.

## Scope

Repository: `slip-api`, branch `task/TASK-VS-103-receiver-allowlist` from `origin/main` `9b698ab`.
Worktree: `/Users/earth/Documents/GitHub/.worktrees/vs103/slip-api`.

In scope:

- `migrations/091_payment_receiver_name_allowlist.sql`
- Load `receiver_name_allowlist` on the platform bank account
- After a successful credit, log `miss` or `empty` and still credit
- An empty allowlist stays silent and does not change credit

Out of scope: review queue, admin endpoints, `Confirm` response changes, enforce flag, frontend, mobile, production deploy. Staging deploy is in scope (gates `deploy_staging` and `staging_acceptance`).

## Verification

First pass (Cursor lane) ran on the uncommitted worktree. Claude took the run over on 2026-11-30 at Earth's request ("ทำ VS-103 ต่อให้จบ"): slip-api #199, merged to main as `a3ba2bd`, then #200 to staging. Evidence is in `dev-output.yaml`.

## Acceptance

- The log line is `payment receiver name allowlist` with `outcome` `miss` or `empty`, `enforced=false` and `payment_id`. It carries no receiver name; the name is in `payment_transactions.receiver_name`.
- A match and an account with no list are both silent. Check that the seed applied with `SELECT id, type, cardinality(receiver_name_allowlist) FROM setting_bank_accounts WHERE is_active;`.

## Deferred to steps 2 and 3 (from the #199 review)

- The seed only checks that one bank account is active. It does not check which account. Tie it to the account identity before enforcing.
- Name matching folds spaces and Latin case only. Zero-width spaces and the two Thai sara am encodings (U+0E33 versus U+0E4D U+0E32) still count as a miss. Normalize them before enforcing.
- An admin edit keeps the list, even when the account number changes. Deleting and recreating the row loses it.
- Outside this change: `TestAccountSuspensionLifecycle` in slip-api can fail under load because its window is 2 seconds. It passes when run alone.
