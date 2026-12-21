# TASK-VS-146: SPAR-106 R5: report recorded quota units per slip and batch

Multica SPAR-106 (R5 of the 12 Dec 2026 VerifySlip review). Owner: Claude Speed. Approved only as far as opening PRs: no merge, no deploy.

## Problem

A repeat 8404 check 31 s after the first is free (SPAR-67 rule C) and the simulator records 0 units, but the batch result still sends `quota_used=true` and the merchant screen says "หัก 1 ครั้ง". This is a reporting mismatch; no over-charge is confirmed.

## Scope

- slip-api: add a recorded-units field per item and per batch total. Keep `quota_used` and every existing field for old clients. Do not change the SPAR-67 charging rules.
- slip-front-end: mapper and `VerificationSheet.vue` read the new field and fall back sensibly when it is absent (old data, old API).
- Stop and tell Earth first if this needs a schema change, a migration, or a slip-contracts change.

## Acceptance

- [x] First 8404 shows 1 unit, a free repeat after 31 s shows 0, batch total 1.
- [x] Verified inside the free 24 h window, and retry surcharge both when charged and when skipped.
- [x] API per slip, batch total, UI and quota history agree for 0, 1 and 2 units; old client and old data checked.
- [x] `TestReviewBatchRepeat` seen failing on latest `main` before the fix.
- [x] Go tests, Bun tests and typecheck results recorded.

## Status 2026-12-18

- Earth approved the `verification_queue.quota_units` column (migration 099) on 2026-12-18.
- slip-api PR #248 (branch `feat/TASK-VS-146-quota-units`, rebased on main `a068d70`) and slip-front-end PR #110. Worktrees under `.worktrees/`.
- Red seen: `TestReviewBatchRepeat` on slip-api `7edb8ea`: `8404 item b calls=2 actual delta=0 quota_used=true`. Green after the fix.
- Go build, vet and `go test ./...` pass with a local PostgreSQL 16; Bun 305 -> 312 pass; typecheck and lint pass. One shared-DB fixture flake (`merchants_code_uidx`) passed on rerun.
- Migration number 098 is used by open slip-api PR #246, so this one is 099. 098 must reach an environment before 099.
- Merge and deploy are not approved. Staging and production were not touched.

## Pending

Review by Michael De Santa. Merge and deploy are not approved.
