# TASK-VS-164: slip-front-end production release: closed branch guard and queued plan texts (VS-157)

Earth asked on 2026-12-24 to prepare the web PR ("เตรียม PR เว็บต่อเลย"). Earth approved the production merge the same day ("ขึ้น prod เลย").

## Scope

- PR https://github.com/SparqLab/slip-front-end/pull/124, `release/TASK-VS-164-production` at `c00fbc1`, base `prod` `295200b`.
- One commit, `97f9dec` (VS-157, PR 120), cherry-picked with `-x`. Same patch id, 12 files, no config, workflow or dependency change.
- It follows slip-api PR 273 (TASK-VS-163): on a closed branch the portal on prod saves auto renew first and only then gets the refusal to queue a plan. It also says that closing cancels the queued plan.
- Left out: everything else on staging (KYC and tax documents, profile and top-up pages, reCAPTCHA) and PR 122 (TASK-VS-159, not merged).

## Checks before the merge

- Lint, type check, 345 tests and the production build pass at `c00fbc1`. The four new tests fail on the prod code (ev-001).
- A later staging merge has no conflict and gives the staging tree.
- Production before the release: `slip-front-end-production:140`, 1 of 1. This is the rollback revision.
- slip-api with the matching change runs on production since 2026-12-24 (`slip-api-production:202`), so the deploy order is met.

## Independent review (2026-12-24)

- Approve with nits at `c00fbc1`, posted by the reviewer: https://github.com/SparqLab/slip-front-end/pull/124#issuecomment-8029465281
- No blocking finding. Three suggestions, none new on prod: the package page can still save auto renew first from a tab opened before the closing; `merchant is inactive` has no customer text; the guard tests read the source and do not run the function.
- Not verified: a browser.

## Result on production (2026-12-24)

- PR 124 merged 10:30Z pinned to `c00fbc1` (merge `4bac60c`); the tree equals the reviewed tree.
- `slip-front-end-production:141`, `production-sha-4bac60c`, 1 of 1, COMPLETED. Env unchanged, 6 names. The site answered every probe during the rollout. Rollback: `slip-front-end-production:140`.
- The live site serves the closed branch guard and all 7 changed texts in Thai and in English (ev-002).
- Not done: nobody clicked through the closed branch flow while signed in on production.
