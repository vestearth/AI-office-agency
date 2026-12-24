# TASK-VS-161: CI1 follow-up: run the test workflows on push to main in the four slip repos

Follow-up to Multica SPAR-107 (CI1, TASK-VS-150..153). Earth asked on 2026-12-24 to open PRs so the tests run on push to `main`. First approved only as far as opening PRs; the merge was approved later the same day (see Merged). No deploy, no required check.

## Problem

The CI1 workflows run on `pull_request` only. Commits pushed straight to `main`, and the merge commits themselves, get no test run. On 2026-12-24 three commits went straight to slip-admin `main` with no tests.

## Scope

One workflow file in each of slip-api, slip-system, slip-admin (`ci.yml`) and slip-front-end (`pr-test.yml`):

- Add `push` on `main`.
- Let the job run on `push`. The same-repository check reads `github.event.pull_request`, which is empty on a push, so the trigger alone would give a skipped job.
- Use the commit SHA in the concurrency group when there is no pull request number, so two pushes to `main` do not cancel each other.

Out of scope: test steps, deploy workflows, required checks, and the other open suggestions from the CI1 reviews.

## Acceptance

- [x] On a real push event the test job runs and passes in all four repos (not skipped). Seen on the change plus one temporary line that added the branch to the trigger (ev-001): slip-api 1312 / 0 / 0, slip-system 68 / 0 / 0, slip-front-end 348 / 0 / 0, slip-admin 119 / 0 / 0. The temporary commit was removed before the PRs were opened.
- [x] The PR run passes in all four repos (ev-003; ev-002 is the earlier read, when slip-api had not finished).
- [x] Independent review posted on each PR before its merge: approve on slip-api, slip-system and slip-admin, approve with nits on slip-front-end (the workflow is still named `PR tests`).
- [x] Merge approved by Earth on 2026-12-24: independent review posted, CI green, then merge the four PRs, no deploy.
- [x] After the merge: the first run on `main` itself is seen in each repo and passes (ev-004), with the same totals as the PR runs.

## Pull requests (2026-12-24)

| Repo | PR | Head | Base |
|---|---|---|---|
| slip-api | https://github.com/SparqLab/slip-api/pull/272 | `f397c92` | `fa2799d` |
| slip-system | https://github.com/SparqLab/slip-system/pull/32 | `23a9e63` | `658936a` |
| slip-front-end | https://github.com/SparqLab/slip-front-end/pull/123 | `e1114d0` | `53979bf` |
| slip-admin | https://github.com/SparqLab/slip-admin/pull/111 | `b97bc89` | `c5dbf72` |

Each PR changes one workflow file. A failed run on `main` does not block a deploy.

## Load (GitHub activity on `main`, month to 2026-12-24)

| Repo | Direct pushes | PR merges | Test job time |
|---|---|---|---|
| slip-api | 17 | 37 | about 4 min |
| slip-system | 0 | 2 | about 2 min |
| slip-front-end | 49 | 36 | under 1 min |
| slip-admin | 57 | 17 | under 1 min |

At that rate the new runs use about 380 Actions minutes a month, each job rounded up to a full minute.

## Merged (2026-12-24)

| Repo | Merge commit | First run on `main` | Review comment |
|---|---|---|---|
| slip-api | `d1c101f` | 51552129324, 1312 / 0 / 0 | https://github.com/SparqLab/slip-api/pull/272#issuecomment-8027593305 |
| slip-system | `efdbaf3` | 51552130394, 68 / 0 / 0 | https://github.com/SparqLab/slip-system/pull/32#issuecomment-8027593991 |
| slip-front-end | `825aafb` | 51552129360, 348 / 0 / 0 | https://github.com/SparqLab/slip-front-end/pull/123#issuecomment-8027594613 |
| slip-admin | `02add5c` | 51552129534, 119 / 0 / 0 | https://github.com/SparqLab/slip-admin/pull/111#issuecomment-8027595318 |

Merged at 09:07Z, each pinned to the reviewed head. No deploy was started by this task. The branches `ci/TASK-VS-161-test-on-push-main` are still on the remotes.
