# TASK-VS-162: Promote slip-api main fa2799d to staging (KYC submit accepts empty profile fields, PR CI)

Earth approved staging in chat on 2026-12-24 ("ขึ้น staging เลย") for slip-api main `fa2799d`. No product code is changed in this task. Production is not approved here.

## Scope

- `16128f2` (a teammate's commit): KYC submit accepts empty profile fields. Earth confirmed it is intended: customers no longer have to pass KYC.
- slip-api #257 (TASK-VS-150): PostgreSQL tests on pull requests, workflow file only.

## Acceptance

- The test run on the staging PR passes on the merged code.
- The merged staging tree equals the dry run `eb005ba` (same as main); no migrations.
- `slip-api-staging` runs the new image: rollout COMPLETED, healthy, clean boot, env and secrets unchanged.

## Notes

- `16128f2` was pushed to main without a PR and has no recorded independent review.
- Rollback: `slip-api-staging:268`.

## Result (2026-12-24)

- PR https://github.com/SparqLab/slip-api/pull/271 merged 09:00Z, pinned to `fa2799d` (merge `3ab4b68`). The merged tree equals the dry run `eb005ba`.
- CI on the PR: 1312 passed, 0 failed, 0 skipped, on PostgreSQL 16.
- `slip-api-staging:269`, image `staging-sha-3ab4b68`, 1/1 COMPLETED, healthy, 4 boot lines with no error, 29 requests all 200, env and secrets unchanged from `:268` (ev-002).
- ev-001 failed on the check script only: the AWS profile may not list log streams. Its other checks passed.
- Not proven: nobody submitted a KYC form with empty fields on staging yet.
- Production was not part of this approval. `16128f2` is not on production; the later production release (TASK-VS-163) leaves it out.
