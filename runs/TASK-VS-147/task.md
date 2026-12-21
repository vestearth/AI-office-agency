# TASK-VS-147: Queue: say why a job ended without checking the slip

slip-api only. Follow-up to TASK-VS-140. Some single-slip queue jobs end FAILED with outcome=not_verified and no failure_reason although nothing rejected the slip. Confirm each case with a test, let Earth decide the public contract, then change it. PR into main; no merge and no deploy.

## Confirmed before the change (2026-12-18, slip-api a068d70)

Probe on PostgreSQL 16 through the real queue repository and, for quota and package, the real `VerifyBank`. Every case below gave the same `GET /v1/slips/queue/{id}` body as a slip the bank rejected: `state=FAILED`, `outcome=not_verified`, `data.status_code=422`, `data.status_message=rejected`, no `failure_reason`. No verification row and no quota row was written.

- Branch lookup error, branch not found, default receiver lookup error (bank not called).
- Quota used up, or no active package: before the bank call, and after the bank answered 0000 (one bank call).
- `ErrInsufficientBalance`, `ErrIdempotencyConflict` (injected).
- Bank gRPC `Unauthenticated`, `PermissionDenied`, `Internal`, `InvalidArgument` (injected).

## Decisions (Earth, 2026-12-18)

1. Quota and package: `FAILED`, no `outcome`, no `status_code` / `status_message`, `failure_reason` = `quota_exceeded` or `no_active_package` (insufficient balance included), the words the batch path uses. `quota_exceeded` does not say whether the bank was called. An idempotency conflict gets `idempotency_conflict`.
2. Branch or receiver lookup error before the bank call: leave the job so the next worker runs it again after the 3-minute lease. At most 5 runs, see decision 4 (this replaces "no limit on the number of runs"). A branch that no longer exists ends the job with `branch_not_found`. Earth agreed to change `TestQueueJobReceiverLookupErrorFailsBeforeBank`.
3. Bank gRPC errors that say nothing about the slip (`Unauthenticated`, `PermissionDenied`, `Internal` and other unlisted codes): `failure_reason=bank_error`, no `outcome`. `InvalidArgument` stays `not_verified`. Earth agreed to change `TestQueueJobOtherBankErrorKeepsNotVerified` (TASK-VS-123).

4. Run limit. Earth asked for it in the session that started this task ("จำกัดจำนวนรอบไว้ด้วยได้ไหม"), relayed here by that session. Picked by Claude, not by Earth, and open to change: 5 runs (about 15 minutes with the 3-minute lease), `failure_reason=internal_error`, and counting only reclaims at stage `claimed`. A batch item at the limit ends `failed` / `verification_failed`. Busy requeues are not counted; a saved result has no limit.

Batch items are otherwise out of scope: they already end `failed` or `skipped`, not rejected.

## Result (2026-12-18)

PR into main: https://github.com/SparqLab/slip-api/pull/251 (commit 875ca8a). Not merged, not deployed; neither is approved.

- ev-001: the new tests on main's `queue.go` files (7632618) give 7 failing tests, as expected.
- ev-002: build, vet and the full suite on PostgreSQL 16 at 875ca8a, 0 failed and 0 skipped.
- slip-api 248 (TASK-VS-146) merges with this branch without conflicts; build, vet and the service, models, http and repositories tests pass on the combined tree.
- Not run: staging, production, a real bank call.

## Run limit added (2026-12-18)

Same PR, commit 7c5e9d9. Migration 100 adds `verification_queue.claim_retries`; `ClaimNext` counts and ends the job. Not merged, not deployed; neither is approved.

- ev-007: the run-limit tests on 875ca8a give 3 failing tests, as expected.
- ev-009: build, vet and the full suite at 7c5e9d9 on fresh PostgreSQL 16 databases, 0 failed and 0 skipped. ev-008 is the same run on the reused database.
- ev-003 and ev-004 are for an earlier version of the commit. ev-005 and ev-006 failed because the new tests left unfinished jobs in the shared test database, which later tests then claimed. The test harness now deletes its queue rows.
- Merge order: 098 (slip-api 246) and 099 (slip-api 248) must reach an environment before or together with 100. Goose refuses a lower number that arrives later.
- slip-api 248 merges without conflicts; the migration file count in `run_test.go` then needs raising by hand. The combined tree passes with that corrected.

## Review fixes (2026-12-18)

Same PR, commit ce4d99b (new head). The review of 7c5e9d9 found nothing critical; Earth chose to fix four small points before the merge ("แก้ก่อน", relayed by the session that started this task). No new job behaviour; migration 100 keeps its number. Not merged, not deployed; staging and prod are not approved.

- README: a batch item ends at once when its branch lookup fails; `no_active_package` also covers a suspended or missing account owner.
- `ClaimNext` logs `queue job ended at the run limit` with the queue id and branch id after the claim transaction has committed. No slip data.
- Tests: the `run_limit` metric and the log line are asserted; `ErrUserNotFound` has its own row.
- ev-010: build, vet and the full suite at ce4d99b on fresh PostgreSQL 16 databases, 1169 passed, 0 failed, 0 skipped.
- ev-011: with the metric line, the log line or the missing-owner mapping removed, the tests fail (3, 3 and 1 failing tests).

## Merged into main (2026-12-18)

slip-api 251 merged into `main` as baeecd6 (head ce4d99b, parent 7632618) at 13:55:57 UTC. This replaces "Not merged" in the sections above. Read from GitHub and git: the merged tree is e8d56b0a, and neither `staging` nor `prod` contains the commit.

The session that started this task did the merge and reported:

- Earth chose "แก้ก่อน" after being told that the fixed commit would be re-checked and then merged into main.
- Before the merge it read the whole 7c5e9d9..ce4d99b diff and ran build, vet and the full suite on the merge result with main 7632618: 1169 passed, 0 failed, 0 skipped, on tree e8d56b0a.
- An independent review of 7c5e9d9 found nothing critical. That session checked the ce4d99b changes itself; the independent reviewer did not.

Open condition for the promote: migrations 098 (slip-api 246) and 099 (slip-api 248) must reach staging and prod before migration 100 or together with it. Both PRs were still open when this was written, and `main` has 100 without them.

Not approved: staging, prod, closing this run, deleting the branch or the worktree.
