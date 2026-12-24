# TASK-VS-153: SPAR-107 CI1 slip-front-end: PR workflow runs the Bun test suites

Multica SPAR-107 (CI1 of the 12 Dec 2026 VerifySlip review). Owner: Claude Speed. Approved only as far as opening a PR: no merge, no deploy, no required check.

## Problem

`package.json` had no `test` script and `ci.yml` ran lint + typecheck only, so the files in `tests/` never ran before merge. Under Node directly, only 5 of 50 files load (12 tests pass); the other 45 files fail to load.

## Scope

- New `test` script `bun test ./tests` (Bun pinned by `packageManager`).
- New `.github/workflows/pr-test.yml` on `pull_request`, same-repo branches only: install, test with JUnit + `.github/scripts/report-bun-test.py`. Lint/typecheck stay in the unchanged `ci.yml`.
- Job fails on any fail/skip, zero passes, or a test file missing from the report. No secrets, no `environment: staging`, deploy workflows unchanged, not a required check.

## Done

- PR https://github.com/SparqLab/slip-front-end/pull/117 · commit `9afa527` on `main` `7793d30`.
- Before (same revision): CI ran 0 tests; `node --test` 5/50 files load, pass=12, 45 files fail to load. After: 50/50 files, pass=334 fail=0 skip=0 (ev-001). lint and typecheck pass.
- PR CI green: https://github.com/SparqLab/slip-front-end/actions/runs/50964828683 (ev-002); `ci` push run 50964821348 green.
- Negative control on GitHub: temporary commit `a80c7a9` imports a missing package → run 50964651055 failed, file reported MISSING (ev-003); branch force-restored to `9afa527`.
- Review baseline 141 tests / 21 files at `7eec1db` reproduced; main is 82 commits later.

## Pending

- [x] independent_review by a non-author: approve with nits at `9afa527`, https://github.com/SparqLab/slip-front-end/pull/117#issuecomment-8025179111, posted before the merge.
- [x] Earth approved the merge on 2026-12-24. Merged 2026-12-24T07:36:10Z as `9c8c45a` on `cba311b`. On that commit: 52/52 files, pass=348 fail=0 skip=0, lint and typecheck exit 0 (local); `ci` run 51537388676 green. No deploy.
