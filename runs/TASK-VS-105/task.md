# TASK-VS-105: Recover QR decoding for Krungthai themed slips

## Scope

Update the existing image QR decoder in `slip-api` to recover intact QR codes
on Krungthai themed slips when the existing scans fail. Start from `origin/main`.

## Acceptance criteria

- A synthetic landscape slip with artwork abutting a small upper-right QR code
  fails before the fix and decodes the expected payload after the fix.
- Verify the original example locally without storing customer data in the
  repository, task evidence, or test fixture.
- Run the Go build and test suite. The fallback must use the existing decoders
  and preserve the normal scan order.

The implementation PR targets `main`. Staging and production promotions are separate.

## Verification

- `ev-001` demonstrates the new regression fails on the original decoder with
  `no QR code found in image`. The same regression passes with the fix in `ev-002`.
- `ev-003` Go vet, `ev-004` Go build, and `ev-005` full Go tests passed.
- A temporary local HTTP handler test returned 200 for both supplied files and
  the resized case. The returned payload matched the isolated QR in all three
  cases. The test did not retain customer files or payloads.
- The implementation is in worktree `.worktrees/slip-api-TASK-VS-105`, branch
  `task/TASK-VS-105`, based on `8be9a04`. No production request was made.

## Pull request

- [SparqLab/slip-api#204](https://github.com/SparqLab/slip-api/pull/204) is
  merged into `main` from `task/TASK-VS-105` at `679a99c`.
- The PR describes the failing-before and passing-after regression and the
  local HTTP 400 to HTTP 200 comparison for the real slip.
- Local checks on the published commit passed in `ev-006` (vet), `ev-007`
  (build), and `ev-008` (full uncached tests).

## Review and merge

- No blocking findings. The new pass runs after the existing decoders and
  processes a bounded crop. The real themed image and isolated QR returned
  HTTP 200 with matching payloads. A blank image returned the expected HTTP 400.
- Rechecked the reviewed head in `ev-009` (vet), `ev-010` (build), and
  `ev-011` (full uncached tests).
- GitHub recorded merge commit `70de04e` on `main`. Its source tree matches
  the reviewed head. The reviewed head was absent from `staging` and `prod`
  at verification.

## Staging promotion and acceptance

- Earth authorized promotion of TASK-VS-105 from main to staging and testing
  with the customer sample on 2026-12-02 ICT. The range
  `a711242..70de04e` contained #204 only. The dry-run tree
  `9cde68fc260d93cad9c8cba21ce3c12a5b51b32f` matched the staging merge
  exactly. The diff contained the QR scanner and regression test, with no
  migrations.
- [Staging PR #205](https://github.com/SparqLab/slip-api/pull/205) merged as
  `c2c28d2`. GitHub did not create a push run in the initial wait, so
  [Deploy STAGING run 46926366862](https://github.com/SparqLab/slip-api/actions/runs/46926366862)
  was dispatched on that commit and succeeded.
- ECS went from `slip-api-staging:238` to `:239`. Revision `:238` is the
  rollback reference. The PRIMARY task ran `staging-sha-c2c28d2`, 1/1,
  `COMPLETED` at 23:44:10 ICT (ev-013). `/health` returned HTTP 200.
- The new task's startup logs showed the HTTP listener starting and zero
  ERROR/fatal/panic events from 23:35:18 to 23:40:00 ICT (ev-012).
- Real-slip staging acceptance remains pending. The running staging portal
  image `staging-sha-9e0faf0` excludes Decode from the Developers tab list,
  including direct query navigation. The authenticated route requires a
  staging test branch key, and none is configured in the named local Keychain
  entry. The unauthenticated route returned HTTP 401 without sending the image.
- The prod branch remained at `e883068`.

## Production promotion and health

- Earth approved production promotion on 2026-12-02 ICT after the local
  customer-sample checks on the main implementation. The customer's own retry
  is the acceptance step for the original slip. No live customer sample was
  uploaded during the rollout.
- The approved `e883068..c2c28d2` range contained only TASK-VS-105. The merge
  preserved the production tree and changed only the QR decoder and regression
  test, with no migrations. Both dry-run and verified production tree are
  `9cde68fc260d93cad9c8cba21ce3c12a5b51b32f`.
- [Production PR #206](https://github.com/SparqLab/slip-api/pull/206) merged as
  `7ae7dcd`. [Deploy PRODUCTION run 46928775241](https://github.com/SparqLab/slip-api/actions/runs/46928775241)
  succeeded. The ECR digest matched the staging image.
- ECS went from `slip-api-production:182` to `:183`, image
  `production-sha-7ae7dcd`, 3/3 `COMPLETED` at 23:57:36 ICT (ev-016).
  The previous revision `:182` is the rollback reference. The load balancer
  reported all three targets healthy and `/health` returned HTTP 200.
- The 26 environment values and one secret reference matched the previous
  revision by hash (ev-015).
- CloudWatch baseline covered 4,255 requests with zero HTTP 5xx or ERROR
  entries from 23:35:43 to 23:47:42 ICT (ev-014). Across only the three
  new tasks, the first 12 minutes from rollout start covered 3,078 requests,
  three HTTP listener starts, and zero HTTP 5xx or ERROR entries (ev-018).
  The post-completion subset covered 780 requests, also with zero HTTP 5xx
  or ERROR entries (ev-017). This measures service health.

## Customer acceptance on production

On 2026-12-03 ICT, Earth relayed that the customer retried the same Krungthai
Christmas-themed slip on production and received a QR payload with
`status: ok`. The customer's retry confirms acceptance for the reported
sample. The original QR payload is excluded from this record.

## VerifySlip knowledge base

- [Themed Slip QR Decode — Troubleshooting](https://github.com/vestearth/knowledge-base/blob/42cc43e14df739408874334701cb7706a35da1a8/Knowledge%20Base/10%20Projects/VerifySlip/Themed%20Slip%20QR%20Decode%20%E2%80%94%20Troubleshooting.md)
  documents the client diagnosis, backend fallback, and synthetic regression.
- [Vault check run 46960332625](https://github.com/vestearth/knowledge-base/actions/runs/46960332625)
  passed after commit [`42cc43e`](https://github.com/vestearth/knowledge-base/commit/42cc43e14df739408874334701cb7706a35da1a8)
  set `verified_at` to `2026-12-02` UTC on `main`.
