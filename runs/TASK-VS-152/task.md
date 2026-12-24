# TASK-VS-152: SPAR-107 CI1 slip-admin: PR workflow runs the Bun test suites

Multica SPAR-107 (CI1 of the 12 Dec 2026 VerifySlip review). Owner: Claude Speed. Approved only as far as opening a PR: no merge, no deploy, no required check.

## Problem

`package.json` `test` ran `node --test tests/*.test.ts`, which cannot load the `bun:test` import in `tests/package-visibility.test.ts`. No workflow ran tests before merge (deploy.yml only typechecks on `staging` push).

## Scope

- `test` script → `bun test ./tests` (Bun pinned by `packageManager`; loads node:test and bun:test files).
- New `.github/workflows/ci.yml` on `pull_request`, same-repo branches only: install, typecheck, test with JUnit + `.github/scripts/report-bun-test.py`.
- Job fails on any fail/skip, zero passes, or a test file missing from the report. No secrets, no `environment: staging`, deploy workflows unchanged, not a required check.

## Done

- PR https://github.com/SparqLab/slip-admin/pull/109 · commit `37ed679` on `main` `1970f0e`.
- Before (same revision): `bun run test` (Node) 11/12 files load, pass=100 fail=1. After: 12/12 files, pass=102 fail=0 skip=0 (ev-001).
- PR CI green: https://github.com/SparqLab/slip-admin/actions/runs/50964823993 (ev-002).
- Negative control on GitHub: temporary commit `3c49861` imports a missing package → run 50964647941 failed, file reported MISSING (ev-003); branch force-restored to `37ed679`.
- Review baseline 51 tests / 10 files at `5a1311b` reproduced; main is 21 commits later.

## Pending

- [x] independent_review by a non-author: approve with nits at `37ed679`, https://github.com/SparqLab/slip-admin/pull/109#issuecomment-8025179699. Posted 2026-12-24, after the merge. Before the merge the only verdict was Michael De Santa's APPROVE on Multica SPAR-107 (2026-12-22T03:51Z), not on the PR.
- [x] Merged 2026-12-22T05:23:43Z as `f8b603b` (shared GitHub account; no record found of who approved it). Earth asked to close the task on 2026-12-24. No deploy was made for this task.
