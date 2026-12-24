# TASK-VS-163: slip-api production release: held top-ups, queued plan on close, admin filters (VS-149, 154-158)

Earth asked on 2026-12-24 to prepare the PR for the ready group ("เตรียม PR กลุ่มพร้อม"). Earth approved the production merge the same day ("ขึ้น prod เลย").

## Scope

- PR https://github.com/SparqLab/slip-api/pull/273, `release/TASK-VS-163-production` at `64f37d1`, base `prod` `80cd795`.
- Seven commits cherry-picked with `-x`: `bdd730a` (VS-155), `1a5dbe7` (VS-154), `fad2068` (VS-156), `b3bba8e` (VS-157), `2722402` (VS-149), `eef143f` and `71f9576` (VS-158).
- Left out: slip-api PR 234, `62c9ef6` and `16128f2` (no KYC gate, top-up documents by KYC) until the tax documents are decided and the portal can ship with them. `63fb05c` (CI workflow) is left out too.

## Checks before the merge

- Tree `b9b4b8d` equals the dry run. 19 files, no migration, no deploy file. A later full staging merge has no conflict and gives the staging tree.
- Build, vet and the full suite on empty PostgreSQL 16 databases: 1308 passed, 0 failed, 0 skipped (ev-001).
- Production before the release: `slip-api-production:201`, `production-sha-80cd795`, 3 of 3. This is the rollback revision.

## Follow-up

- Done the same day: slip-front-end `97f9dec` (TASK-VS-164, slip-front-end PR 124). Without it, the portal saved auto renew first on a closed branch and only then got the refusal to queue a plan.
- First held top-up on production: check that its photo is stored. No held top-up came in during the check window.

## Independent review (2026-12-24)

- Approve with nits at `64f37d1`, posted by the reviewer: https://github.com/SparqLab/slip-api/pull/273#issuecomment-8028254906
- The reviewer ran the full suite again (1308 passed), saw the new tests fail on the old code, and matched all seven cherry-picks by patch id.
- One warning, not blocking: the portal order above. Not verified: production data, real S3, a rollout with old and new tasks together, a browser.

## Result on production (2026-12-24)

- PR 273 merged 10:02Z pinned to `64f37d1` (merge `6fb9e0e`); the tree equals the reviewed tree.
- `slip-api-production:202`, `production-sha-6fb9e0e`, 3 of 3, no failed task. Old tasks were gone at 10:07Z. Env and secrets unchanged, 28 names (ev-002). Rollback: `slip-api-production:201`.
- Queued plans on closed shops or branches after the rollout: 0 (ev-003). Nothing to clean up.
- 10:07:30Z to 10:19:30Z: 633 requests, no 5xx, no ERROR line, no SQL error (ev-004).
- Total requests fell from 1346 because an admin page was busy before. Slip verifications did not fall: 316 to 379 per 12 minutes before, 387 after, median 210 ms (ev-005).
