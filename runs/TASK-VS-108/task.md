# TASK-VS-108: slip-api: filter GET /v1/admin/kyc by from/to (SPAR-99)

Multica issue SPAR-99. Conductor: Claude (opened 2026-12-11).

## Problem

slip-admin's overview dashboard (`OverviewDashboard.vue`, `loadApprovedEntitySplit`)
sends `from`/`to` to `GET /v1/admin/kyc` for the approved individual / juristic
split. slip-api's handler and service pass `from`/`to` through, but
`KYCRepository.List` (`internal/repositories/kyc.go`) never used them, so the
split shows all-time counts whatever range is picked.

## Scope

- slip-api only. One date condition in `KYCRepository.List`; `COUNT(*)` and the
  page share the same `where`, so total and pagination both follow it.
- Parse dates the way `/v1/admin/users` does: date-only = Bangkok calendar day,
  RFC3339 = inclusive on both sides, malformed = 400 (`ErrValidation`).
- No migration, no response-shape change, no change to `/v1/admin/users`.
- api-gateway is not involved (Games Labs gateway; slip-admin calls slip-api
  directly).

## Decision (Earth, 2026-12-11): option D

`from`/`to` on `GET /v1/admin/kyc` filters on the user's signup
(`users.created_at`), the same window as the approved total beside the split
(`/v1/admin/users`: users created in range with any approved KYC row). The
split now adds up to that total, except for a user with both an approved
individual and an approved juristic row (counted once in the total, once in
each split). Option A (`kyc_users.submitted_at`, commit `d30654f`) was
superseded.

## Current state (2026-12-11)

- PR SparqLab/slip-api#212 (`fix/admin-kyc-date-filter` -> `main`), one
  commit `735e0e9`. Not merged. Net diff vs `main` `5dc9482`: `kyc.go` +10
  (subquery `user_id IN (SELECT id FROM users WHERE <appendCreatedAtFilter>)`),
  new `kyc_signup_date_filter_test.go`, one README line. `user.go` unchanged.
- History: `d30654f` option A (Tommy/Codex under SPAR-99; Michael APPROVE on
  A), then `cc1ca84` option D (conductor). Squashed before push into
  `735e0e9`, tree identical to `cc1ca84` (ev-005). Option A kept locally as
  branch `backup/admin-kyc-date-filter-option-a`.
- Independent review of `cc1ca84` (reviewer subagent): APPROVE WITH NITS, no
  blocker or major. It re-ran the test and three negative controls (no filter,
  `submitted_at`, `kyc_users.created_at`), all failing as expected, and checked
  malformed from/to reaches HTTP 400 through the real handler.
- RED first: the new test failed 5 sub-cases on the option-A code.
- Evidence on `735e0e9` (clean tree), `runs/TASK-VS-108/evidence/`
  (ev-001..004 are the same checks on `cc1ca84`):
  - ev-005 tree identical to reviewed `cc1ca84`.
  - ev-006 `go build ./... && go vet ./...` pass.
  - ev-007 `go test ./...` without DSN (as CI) pass; the new test skips there.
  - ev-008 integration with local `slip_repository_test`:
    `TestKYCListSignupDateFilter` (8 sub-tests incl. split = approved users
    total minus dual-entity users), `TestUserListCreatedAtFilter` (7),
    `TestAppendCreatedAtFilter` pass.
  - ev-009 negative control: filter removed in a temp worktree ->
    `TestKYCListSignupDateFilter` fails 5 sub-tests (as expected).
- Gate `implementation_verification`: pass (2026-12-11).
- Merged to `main`: PR #212 -> `b88e84f`. Staging: PR #213 -> `4941997`
  (tree = dry-run T1 `18e951f`, no migration, no other commits),
  `slip-api-staging:244` image `staging-sha-4941997` COMPLETED 04:43:40Z.
  Rollback revision `slip-api-staging:243`. Earth's approval: "Merge และขึ้น
  staging" (authz-001, staging only).
- Deploy STAGING run 48713188133 is red only because `aws ecs wait
  services-stable` gave up after 10 min: the first new task hit
  `SQLSTATE 53300` (staging Postgres connection slots full) and ECS replaced
  it; the second task booted cleanly (ev-010). Gate `deploy_staging`: pass.
- Staging acceptance (in-app browser, Earth signed in, 04:55-05:02Z),
  overview > Users > e-KYC Passed:

  | Range | Individual | Juristic | Approved users |
  |---|---:|---:|---:|
  | This month (1-11 Dec) | 1 | 0 | 1 |
  | 7 days (5-11 Dec) | 0 | 0 | 0 |
  | 2025-01-01 .. 2026-12-11 | 8 | 2 | 9 |

  The split follows the range; 8 + 2 = 9 + 1 fits one user approved for
  both types. `/v1/admin/kyc` 26 x 200, 0 5xx, 0 ERROR (ev-011). Gate
  `staging_acceptance`: pass.
- Seen in passing, outside this change: `/v1/admin/verifications/summary`
  returned 400 four times for the 2-year custom range.
- Competing PR #214 (another dev, 80ed463, opened 04:53Z on top of
  `b88e84f`) switched the filter back to `COALESCE(submitted_at,
  created_at)` of `kyc_users`. That reverts decision D: the overview card is
  "Signups in period" and its approved total filters `users.created_at`,
  and the overview is the only caller sending `from`/`to`. On that head
  `TestKYCListSignupDateFilter` fails 5 of 8 subtests (ev-012); the PR adds
  no test, and its description says the opposite of its code. Earth said
  to close it if ours is more solid; closed 2026-12-11 05:06Z with the
  reasons in a comment. Its branch was left in place.
- Production (Earth: "ขึ้น prod", authz-002): release PR #215 ->
  prod `aa0a683` (tree = T2 `18e951f`), `slip-api-production:187` image
  `production-sha-aa0a683` COMPLETED 3/3 at 05:20:41Z; env and secrets
  unchanged from `:186`. Post-deploy 05:10:47-05:32:45Z: 10684 requests,
  0 5xx, 0 ERROR (ev-013). Rollback revision `slip-api-production:186`.
- Production acceptance (admin.up-slip.com, in-app browser, Earth signed in):

  | Range | Individual | Juristic | Approved users |
  |---|---:|---:|---:|
  | Today (11 Dec) | 2 | 0 | 2 |
  | 7 days (5-11 Dec) | 29 | 0 | 29 |
  | This month (1-11 Dec) | 43 | 0 | 43 |
  | 2026-11-01 .. 2026-12-11 | 51 | 0 | 51 |

- Knowledge closeout: skip (the decision is in the slip-api README and here).
- All 6 gates pass. Earth closed the run ("ปิด run เลย", decision.yaml).
- Earth said "โพสต์และปิด": summary posted on SPAR-99 and the issue set to
  `done` (2026-12-11 06:04Z, `--no-start`); the comment started a squad
  leader run.
- Pre-existing, out of scope: `TestBankFlowFirstPageCanUseNativeUUIDIndexOrder`
  fails against the local test DB on `origin/main` too.
- Callers passing `from`/`to` to `/v1/admin/kyc`: only slip-admin
  `OverviewDashboard.vue` `loadApprovedEntitySplit` (checked on slip-admin
  `origin/main`, `origin/staging`, `origin/prod`); no other `slip-*` repo calls
  `/v1/admin/kyc`.

## Acceptance

1. `GET /v1/admin/kyc?status=approved&entity_type=...&from=...&to=...` counts
   only KYC rows of users whose signup (`users.created_at`) is inside the
   range; no range = unchanged.
2. Malformed `from`/`to` returns 400.
3. `/v1/admin/users` results unchanged.
4. On staging, the overview split changes with the picked range.

## Follow-ups

- slip-admin `OverviewDashboard.vue` comments (lines ~92 and ~190) still say
  "KYC submit window"; after this change the split uses the signup window.
- slip-api CI runs plain `go test ./...`, so repository integration tests
  (this one included) skip in CI; they protect local runs only.

## Not in scope (from the SPAR-99 brief)

- KBank bill-payment status API (not in slip-api).
- Splitting the "suspended" row by entity type (`/v1/admin/users` has no
  `entity_type` filter); separate task if wanted.
- Index on `submitted_at`; consider `(status, entity_type, submitted_at)` only if
  the overview load shows it is needed.
