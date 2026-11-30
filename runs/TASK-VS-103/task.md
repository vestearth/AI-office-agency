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

Out of scope: review queue, admin endpoints, `Confirm` response changes, enforce flag, frontend, mobile, deploy.

## Verification

Ran on the worktree, not on a commit:

- `go test -count=1 ./internal/core/service/ ./internal/models/ ./internal/repositories/` passed
- `go test -count=1 ./migrations/ -run TestGooseSQLFiles` passed after the file count moved from 90 to 91

## Still open

The change is uncommitted. Staging deploy and staging acceptance are not started. Prod `fa66775` does not contain this behavior.
