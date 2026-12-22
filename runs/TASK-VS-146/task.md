# TASK-VS-146: SPAR-106 R5: report recorded quota units per slip and batch

Multica SPAR-106 (R5 of the 12 Dec 2026 VerifySlip review). Owner: Claude Speed. First approved only as far as opening PRs; merge and deploy were approved later (see Status 2026-12-22).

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

## Status 2026-12-22: portal on staging

- Michael De Santa approved both PRs (2026-12-18). Earth merged slip-api PR #248 after #246 (098 before 099); slip-api reached prod in PR #256 (2026-12-21). Earth merged slip-front-end PR #110 (`cd87612`) on 2026-12-22 03:39Z.
- Earth, 2026-12-22 03:42Z: "Promote ขึ้น staging และ prod ตามลำดับต่อได้เลยครับ".
- Staging: `origin/staging..cd87612` = `cfc8277` and the merge `cd87612` only. Dry-run tree `c1986e5` equals `main`, 7 files. PR #118 merged pinned to `cd87612` (merge `bf79894`, tree `c1986e5`). `slip-front-end-staging:205`, image `staging-sha-bf79894`, 1/1 COMPLETED, Deploy STAGING success; env and secrets hash equal to `:204`. Boot log: one `Listening` line, no error. The served chunk holds the `quota_units` mapper; `quotaChargedOnce` is gone. Rollback: `:204` (`staging-sha-616bfe6`).
- Not done: the screen check of a 0/1/2-unit batch. The Claude app's built-in browser is not available in this session, and Chrome needs Earth's yes.
- Prod plan, not started: `origin/prod..origin/staging` also holds Thanwa's `523c383` and `b0f9521`, held back from prod in TASK-VS-148. A release branch from `origin/prod` with `cfc8277` cherry-picked (dry-run tree `2700756`) changes the same 7 files only. Prod rollback: `slip-front-end-production:139` (`production-sha-8848ecf`).

## Status 2026-12-22: portal on prod

- Earth's card answer (04:31Z): Chrome allowed for the staging check, prod scope "เฉพาะ #110". Earth then (04:40Z): "ไม่มีสลิปทดสอบเหมือนกันครับ ให้ผ่านเลยก็ได้ครับ". A Chrome window (temporary profile, playwright-core) was opened on the staging login page, then closed; the profile was removed. The batch screen was not checked on staging or prod.
- Release branch `release/TASK-VS-146-production` from `origin/prod` `8848ecf` with `cfc8277` cherry-picked (`-x`) as `b8cfc4f`. Tree `2700756` equals the dry run, 7 files. On it: `bun test` 341 pass 0 fail, typecheck and ESLint pass. `523c383` and `b0f9521` are not ancestors of prod.
- PR #119 merged pinned to `b8cfc4f` (merge `295200b`, tree `2700756`), PR CI passed. `slip-front-end-production:140`, image `production-sha-295200b`, 1/1 COMPLETED, Deploy PRODUCTION success. Of env, secrets, log config, ports, cpu and memory, nothing differs from `:139`. Rollback: `slip-front-end-production:139` (`production-sha-8848ecf`).
- After the deploy: one `Listening` log line, no error; `/login` and `/register` answer 200; 80 requests and no 4xx or 5xx at the target group 04:55Z-04:59Z. The served chunk holds the `quota_units` mapper, and Thanwa's `welcome-banner.png` is not served on prod (staging serves it).
- Prod data, read-only through ECS Exec (TASK-VS-099 runner): `verification_queue` has no batch row at all (retention is one year) and no row in the last 24 hours, while `verifications` got 5789 rows in the last hour; goose version 100. So no real batch has reached prod yet, and `quota_units` against `quota_history` on prod is not confirmed.

## Pending

- A prod batch whose `quota_units` match `quota_history`, once batch uploads start on prod.
- The `knowledge_closeout` gate.

## Cleanup 2026-12-22

- Earth closed SPAR-106 as done and approved removing the release worktree and branch. `b8cfc4f` is in `origin/prod`; the release worktree, the local branch and `origin/release/TASK-VS-146-production` were deleted. To restore: `git branch release/TASK-VS-146-production b8cfc4f`.
