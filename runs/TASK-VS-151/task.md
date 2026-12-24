# TASK-VS-151: SPAR-107 CI1 slip-system: PR workflow with temporary Redis

Multica SPAR-107 (CI1 of the 12 Dec 2026 VerifySlip review). Owner: Tommy Vercetti. Approved only as far as opening a PR: no merge, no deploy, no required check.

## Problem

On `main`, Redis integration tests skip when `BANK_ATTEMPT_TEST_REDIS_ADDR` is unset. slip-system has no PR workflow and no test job on staging deploy. Review baseline on `36bb3d0` was 68 passing tests with temporary Redis 7; 7 tests skipped without Redis.

## Scope

- slip-system only. Add a `pull_request` workflow for branches in this repository.
- Check out `slip-contracts` with repo-level `secrets.GH_PAT`. Do not use `environment: staging`. Do not use existing `REDIS_ADDR` secrets.
- Start a temporary Redis service, set `BANK_ATTEMPT_TEST_REDIS_ADDR` to that instance, run build/vet/test, and report pass/fail/skip.
- Fail the job when Redis is missing, or when a previously skipped Redis suite is still skipped.
- Do not change `deploy.yml` / `deploy-production.yml` triggers or steps. Do not weaken or skip tests.

## Acceptance

- [x] Before/after test counts on the same `main` revision, including names of suites that used to skip. On `36bb3d0`: 61 pass / 7 skip without Redis, 68 / 0 skip with Redis (`evidence/before-*.counts.txt`; the 7 test names are in the 22 Dec comment on SPAR-107).
- [x] Per-suite pass/fail/skip, and an explanation if the total differs from the review baseline of 68. The total matches: 68.
- [x] Evidence that the job fails when Redis is missing: 61 pass / 7 fail, reporter rejects it (ev-005). Local only; not exercised on a GitHub runner.
- [x] PR opened into `main` with a workflow run link: https://github.com/SparqLab/slip-system/pull/31, run 50962410419 (68 / 0 / 0). Merged later under Earth's 24 Dec approval, see Closed. No deploy.

## Closed (2026-12-24)

- Independent review before the merge: approve with nits at `825b70f`, https://github.com/SparqLab/slip-system/pull/31#issuecomment-8025293930.
- Earth approved the merge on 2026-12-24. Merged 2026-12-24T07:40:48Z as `658936a` on `36bb3d0`.
- On `658936a`: build and vet exit 0, pass=68 fail=0 skip=0 (local, ev-004). No GitHub run exists on this exact commit because CI runs on pull requests only.
- No deploy: the merge adds two CI files; `k3s/`, `ecs/` and the deploy workflows are unchanged.
- Open suggestions from the review (none blocking) are in the PR comment linked above.
