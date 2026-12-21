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

## Pending

- Commit, PR into main, merge and deploy: Earth's call. The gates are closed once the diff is committed.
- Not tested against real S3. The bucket settings listed in TASK-VS-144 are still needed before production.
