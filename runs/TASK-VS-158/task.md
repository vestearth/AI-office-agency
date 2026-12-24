# TASK-VS-158: Top-up review: save the held row when the customer disconnects during the photo lookup

slip-api only. Follow-up to TASK-VS-149 (PR 266), found in its review on 2026-12-22. Confirm saves a held top-up with the request's context, so a customer who disconnects during the S3 lookup (3 seconds at most) leaves no row for an admin to review. Save the held row regardless of the request being cancelled. Regression test seen failing first. PR into main; merge and deploy are Earth's call.

## Change

- For a top-up that will be held, `Confirm` in `internal/core/service/payment.go` looks up the photo and saves the row with
  `context.WithoutCancel`. The 3-second photo limit and the repository's 3-second query timeout still apply. README updated. No migration, no API change, no new setting.
- Side effect: a customer who disconnected and sends the slip again gets 409, and the portal says the slip was already used,
  because the first attempt is waiting for review. Before, the second attempt created the held row.

## Evidence

- ev-001: the new test fails before the fix: `context canceled`, no row saved.
- ev-002: `eef143f`, build, vet and the full suite on PostgreSQL 16, 1312 passed, no skips; the new test fails with main's `payment.go`.

- ev-003: after the first review, the test also requires the photo and fails on `eef143f`: the row has no photo.
- ev-004: `71f9576`, the same full run as ev-002, 1312 passed, no skips.

## Pull request, 2026-12-22

- https://github.com/SparqLab/slip-api/pull/268 on main `21b560d`.
- Round 1 at `eef143f`: approved (github:comment:7947208954), with a warning that a row saved after a disconnect never gets its photo.
  Fixed in `71f9576`.
- Round 2 at `71f9576`: approved (github:comment:7947318426), no errors or warnings.
- A disconnect during the bank check still records nothing. The slip is not used and can be sent again. Not in scope.

## Merge and staging, 2026-12-22

- On Earth's yes in chat ("Merge + staging"): PR 268 merged to main as `83ab291`; the main tree equals the reviewed tree.
- PR 269 took main to staging, `8b7d187..85a3f0f`, tree equal to the dry run and to main, 3 files, no migrations.
- `slip-api-staging:268` runs `staging-sha-85a3f0f`, 1/1, healthy, clean boot, no ERROR; env and secrets unchanged from `:267`,
  the rollback revision (ev-005).
- This proves the boot only: staging has had no top-up slip submission since 2026-12-18.

## Production, 2026-12-24

- On Earth's yes in chat ("ขึ้น prod เลย"): slip-api PR 273 (TASK-VS-163) took `eef143f` and `71f9576` to prod as a cherry-pick, without the KYC and
  tax-document work on main. The release had its own independent review.
- `slip-api-production:202` runs `production-sha-6fb9e0e`, 3 of 3, env and secrets unchanged from `:201`, the rollback revision.
  In the 12 minutes after the rollout: no 5xx and no ERROR (TASK-VS-163 ev-002, ev-004).
- This proves the boot and the normal traffic only: no top-up came in during that window, and no top-up has been held yet.

## Pending

- First held top-up on production: check that the row is saved with its photo. Not run against real S3, and no held top-up has been
  seen on staging or production.
- Wording: a customer who sends a held slip again is told it was already used, not that it is waiting for review. Moved to
  TASK-VS-159 (slip-api PR 270, slip-front-end PR 122), not merged yet.
