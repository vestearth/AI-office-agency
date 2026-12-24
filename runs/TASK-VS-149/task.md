# TASK-VS-149: Top-up slip image: give S3 calls a time limit so a held top-up is still recorded

slip-api only. Follow-up to TASK-VS-144 (PR 246), found in its review on 2026-12-19. With the receiver name review on, confirming a top-up that will be held waits on S3 with no time limit. When S3 does not answer, the request ends and the held row is not saved. Give the two S3 calls a short limit, so the top-up is held without a photo. Regression test seen failing first. PR into main; no merge and no deploy.

## Cause (slip-api main 4ea3f5f)

`keepSlipImage` and `heldSlipImageKey` called S3 with the request's context, which has no
deadline, and the S3 client has none of its own. While S3 hangs, neither the check nor confirm
answers. Once the client or a proxy gives up, confirm reaches `CreatePending` with a cancelled
context, so no row is saved. Top-ups whose receiver name is on the list never call S3 and are
not affected.

## Change

- Each of the two S3 calls gets 3 seconds (`slipImageTimeout`), SDK retries included. The row is
  still saved with the request's own context.
- The limit fits inside the server's 20 s write timeout next to the 15 s bank call.
- Both S3 warnings carry `request_id` and `user_id` (suggested in the review), so a held top-up
  that lost its photo can be traced.
- README: what is kept, the limit, and what the bucket and the key need.
- No migration, no API change, no new setting.

## Evidence

- ev-001: the hanging-storage test fails on main's code, for the check and for confirm.
- ev-002: the real S3 client against a server that never answers: check and confirm each return
  after 3 s and the top-up is held.
- ev-004: the log test fails before the two fields were added.
- ev-005: build, vet, race on the touched packages and the full suite on an empty PostgreSQL 16,
  no skips, on the final diff (ev-003 is the same run before the log change).

## Pull request, 2026-12-22

- https://github.com/SparqLab/slip-api/pull/266 at `2722402`, rebased on main `e49e043` without conflicts. Earth asked for the PR; no merge and no deploy.
- At that time the gap was live: PR 246 and `PAYMENT_RECEIVER_NAME_REVIEW` are both on production. No top-up has been held there yet.
- ev-006: the committed code, build, vet and the full suite on PostgreSQL 16 with no skips, and the new tests failing with main's `payment.go`.

## Merge and staging, 2026-12-22

- PR 266 was merged to main on 2026-12-22 as `21b560d`, on Earth's yes, after the review approved `2722402` with nits
  (github:comment:7945467207). The main tree equals the reviewed tree.
- Staging, on Earth's yes, 2026-12-22: PR 267, `8ec1179..8b7d187`, tree equal to main, no migrations. `slip-api-staging:267` runs
  `staging-sha-8b7d187`, clean boot, no ERROR, env and secrets unchanged from `:266` (the rollback revision) (ev-007).
  This proves the boot only: staging has had no top-up slip since 2026-12-18.

## Production, 2026-12-24

- On Earth's yes in chat ("ขึ้น prod เลย"): slip-api PR 273 (TASK-VS-163) took `2722402` to prod as a cherry-pick, without the KYC and
  tax-document work on main. The release had its own independent review.
- `slip-api-production:202` runs `production-sha-6fb9e0e`, 3 of 3, env and secrets unchanged from `:201`, the rollback revision.
  In the 12 minutes after the rollout: no 5xx and no ERROR (TASK-VS-163 ev-002, ev-004).
- This proves the boot and the normal traffic only: no top-up came in during that window, and no top-up has been held yet.

## Pending

- First held top-up on production: check that the row is saved with its photo.
- Follow-up from the review: the held row is saved with the request's context, so a customer who
  disconnects during the S3 lookup (3 seconds at most now) still loses it. `context.WithoutCancel` fixed it in the reviewer's test. Fixed in TASK-VS-158
  (PR 268), on production since 2026-12-24 in the same release.
- Also from the review: avatar and KYC uploads have no S3 time limit either. Separate task if wanted.
- Not tested against real S3. The 90-day expiry is set on both buckets (TASK-VS-148 ev-044). Whether the app may write to
  `private/topup-slips/` is not proven; if S3 refuses, the top-up is held without a photo.
