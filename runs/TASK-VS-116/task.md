# TASK-VS-116: slip-api: make two flaky DSN repository tests deterministic

Follow-up to TASK-VS-115. While gating TASK-VS-115, the slip-api DSN test run
(`SLIP_API_REPOSITORY_TEST_DSN` pointing at the local `slip_repository_test`
database) failed at random. Example: `runs/TASK-VS-115/evidence/ev-003.log`.
The failures also happen on `origin/main`, so the cause is not the TASK-VS-115
diff. The conductor session asked for this fix on 2026-12-11.

## Problem

All DSN tests share one long-lived local database. Tests from several packages
write to it, and `go test ./...` runs those packages at the same time.

1. `TestClaimDueAlertsQuotaStoppedAtIsLastDeductionOfThePeriod`
   (`internal/repositories/email_alert_test.go`) fails with "delivery … was not
   claimed".
   - The claim takes the oldest due deliveries first: `ORDER BY d.created_at LIMIT 1000`.
   - Fixture packages left behind by earlier runs keep getting new pending
     deliveries. About 1,325 of them have built up locally.
   - A claim reserves a delivery for 5 minutes. When more than 1,000 old
     deliveries are due, the test's own delivery falls outside the batch.
2. `TestUserSignupWindowAndActivePackages`
   (`internal/repositories/admin_overview_test.go`) checks a delta of a count
   that covers the whole database (`ActivePackageAccounts`).
   `internal/core/service/verification_bank_retry_test.go` writes active
   packages to the same database at the same time, which can shift that count.

## Scope

- Fix the tests' isolation only. The production claim query and the global
  count are correct as designed: an admin overview counts every account, and an
  alert worker drains the oldest work first.
- Never skip, delete or weaken an assertion.
- Not in scope: staging or production promotion. Test-only change, no schema
  change, no migration.

## Acceptance

- A regression run shows each failure before the fix: more than 1,000 older due
  deliveries for test 1, and a concurrent writer for test 2.
- After the fix, the full `internal/repositories` package passes with the DSN
  5 times in a row.
- `GOWORK=off go test ./...` and `go build -mod=readonly ./...` pass.
- PR into slip-api `main`. PRs into main run no CI, so the local runs are the gate.

## Result (2026-12-11)

- PR: SparqLab/slip-api#222 (`task/TASK-VS-116-test-db-flake`, commit `698fbf8`), into `main`. Not merged yet.
- New test helper `isolatedRepositoryTestPool(t)`: `repositoryTestPool` on a fresh database, fully migrated and dropped when the test ends. It is built on `freshRepositoryTestDatabase(t)`, moved out of the migration 091 helper so that helper reuses it.
- 5 tests use it:
  - The 3 claim tests that look for their own delivery in the batch: `QuotaStoppedAt…`, `ReservesDueDelivery`, `StillClaimsWhenTheStoppedAtLookupIsBlocked`. Isolating only the named test would move the failure to the next claim test (ev-001 shows two failing in one run).
  - The 2 overview tests that assert a delta of a count over the whole database: `TestUserSignupWindowAndActivePackages`, `TestBusinessTypeSummaryMatchesListFilter`.
- No assertion changed. Cost: about 0.2–0.3 s per isolated test.
- The production claim query and the global counts are unchanged. No real product bug was found.

## Evidence

Repro scripts are in `evidence/repro/`. The DSN came from the environment and is not recorded.

| ev | tree | what | result |
|---|---|---|---|
| ev-001 | origin/main 433252a | 1,001 older due deliveries seeded, `^TestClaimDueAlerts` | FAIL: `QuotaStoppedAt` and `ReservesDueDelivery` "was not claimed" |
| ev-002, ev-003 | origin/main | repro seed errors (merchant code collision, then format check) before any test ran | exit 2, not a test result |
| ev-004 | origin/main | same seed, `StillClaims…` alone | FAIL "was not claimed (1000 alerts claimed …)" |
| ev-005 | origin/main | concurrent writer, both overview tests ×3 | FAIL 6/6 |
| ev-006 | fix | same seed, `^TestClaimDueAlerts` | PASS |
| ev-007 | fix | concurrent writer, both overview tests ×3 | PASS 6/6 |
| ev-008 | fix | `internal/repositories` with DSN, 5 runs in a row (more than 1,300 due deliveries each run) | PASS 5/5 |
| ev-009 | fix | `GOWORK=off go test ./... -count=1` with DSN | PASS |
| ev-010 | fix | the same without DSN | PASS |
| ev-011 | fix | `GOWORK=off go build -mod=readonly ./...` | PASS |

Note: package run time grew from 57 s to 100 s across the 5 runs of ev-008, while the shared database kept growing. That growth is not explained here and is not part of this task.
