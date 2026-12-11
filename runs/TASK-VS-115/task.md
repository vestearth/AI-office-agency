# TASK-VS-115: slip-api admin hourly slip aggregate for Overview Peak hours and verified amount

Follow-up to TASK-VS-114. Earth asked in Claude chat on 2026-12-11 for slip-api
to compute the Overview's hourly data, so Peak hours works at production
volume. The TASK-VS-114 production promotion stays with its own session.

## Problem

- slip-admin `OverviewDashboard.vue` `loadSlipUsage` built Peak hours and the
  period verified amount by paging `GET /v1/admin/verifications` 100 rows at a
  time, up to 4,000 rows.
- Production writes far more than 4,000 slips a day (365,349 on 2026-12-11),
  so the scan never finished. Since TASK-VS-114 (slip-admin PR #86) the scan is
  skipped above 4,000. On production Peak hours always says "not available" and
  the verified amount is empty.

## Scope

- slip-api: `GET /v1/admin/verifications/hourly?from=YYYY-MM-DD&to=YYYY-MM-DD`
  (admin only). The range rules are the same as `verifications/summary`:
  Bangkok days, inclusive, a future end clamped to today, at most 93 days.
  - Response: `{from, to, total, verified_amount, hours}`.
  - `hours` has 24 counts, one per Bangkok hour of day, summed over every day.
  - `verified_amount` is the sum of verified amounts, 2 decimals, as a string.
- It reads `verification_usage_hourly` (migration 065) the same way
  `AdminStatusCountsByDay` does. Covered hours come from the rollup and the
  edges come from raw `verifications`.
- slip-admin: one call replaces the row scan and the 4,000 cap. The 3-hour
  window and share are still computed in the browser, with the same rules: the
  window wraps midnight, the earliest wins a tie, and share = window / total.
- Not in scope: the per-day status-count requests behind the daily chart.

## Decision: no closed-day cache

The proposed design cached closed days in `admin_day_aggregates` (kind
`hourly.v1`). Measurements show the cache would add code but no speed, so it was
dropped. Details are in `evidence/db-probes.md`.

- Production, read-only, 2026-12-11:
  - The first verification is at 2026-09-25 03:58Z. `covered_from` is
    2026-09-25 03:00Z, and no raw row lies below it, so every production hour
    is read from the rollup.
  - The whole rollup holds 5,644 rows, about 3.2 rows an hour (494,112 slips in
    the last 24 hours).
  - Reading 93 days takes 8.5 ms (151 shared buffers). One day takes 0.5 ms.
- Staging: 1,406 slips, 3 to 4 rollup rows an hour. 31 days take 5.4 ms.
- Revisit this if rollup rows per hour grow by about 100 times. That would need
  many more active branch, channel and status combinations.

No schema change, so no migration.

## Amount format

- The rollup sums an amount only when it matches `^[0-9]+(\.[0-9]+)?$`. The old
  browser scan stripped commas and used `Number()`.
- Production, last 6 hours: 136,361 verified rows. 0 fail the rollup pattern and
  0 contain a comma. For the same 6 whole hours, the rollup's verified amount
  equals the raw sum exactly.
- Staging, all rows: every verified amount matches the pattern. Rejected rows
  have an empty amount.
- So the stored formats agree in practice. The endpoint documents the rollup
  rule: a verified amount that is not a plain number counts toward slips, not
  toward the amount.

## Acceptance

- Repository tests compare against raw SQL for every coverage position and
  range edge, and show that covered hours come from the rollup.
- Service, router (admin only, response shape) and middleware label tests pass.
- `GOWORK=off go test ./...` and `go build -mod=readonly ./...` pass.
  `slip-contracts` `replace` is kept.
- The slip-admin test fails on the old code and passes on the new: one hourly
  request, no list scan, peak window and verified amount from the endpoint.
- `bun test`, `nuxt typecheck` and `nuxt build` pass.
- slip-api, then slip-admin, merged to `main` and promoted to staging.
- On staging Overview, Peak hours and the verified amount come from
  `/v1/admin/verifications/hourly`, with no `/v1/admin/verifications` list
  requests.
- Stop before production. Every prod merge needs Earth's fresh yes.

## Follow-up (not in this task)

- slip-api `internal/repositories` tests share one local test database with
  other packages. `TestClaimDueAlertsQuotaStoppedAtIsLastDeductionOfThePeriod`
  claims `ORDER BY d.created_at LIMIT 1000`, and about 1,325 pending alert
  deliveries have built up in `slip_repository_test`, so its own fixture can
  fall outside the first 1,000. `TestUserSignupWindowAndActivePackages` counts
  active accounts across the whole database while
  `internal/core/service/verification_bank_retry_test.go` writes to the same
  DSN at the same time. Both pass alone (3 of 3) and fail on some full runs,
  on `origin/main` too. This task's fixtures use full quota, so they are not
  alert-eligible. ev-003 is one of those failed runs; the earlier `-p 1` run in
  `evidence/slip-api-gate.log` passed.

## Status (2026-12-11)

- On production with Earth's approval (authz-002):
  - slip-api: `slip-api-production:189` (`production-sha-763b865`, PR #221).
  - slip-admin: `slip-admin-production:127` (`production-sha-d545078`, PR #91),
    then `:128` (`production-sha-39af900`, PR #94) for the test-only `node --test`
    fix (#92, authz-003).
- Prod Overview now shows Peak hours (1–11 Dec: 19:00–22:00, 17%) and the
  verified amount, from one `/hourly` request and no list scan.
- Rollback: `slip-api-production:188`, and `slip-admin-production:126` (feature)
  or `:127` (test fix only).
