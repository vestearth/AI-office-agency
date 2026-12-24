# TASK-VS-150: SPAR-107 CI1 slip-api: PR workflow with temporary PostgreSQL

Multica SPAR-107 (CI1 of the 12 Dec 2026 VerifySlip review). Owner: Tommy Vercetti. Approved only as far as opening a PR: no merge, no deploy, no required check.

## Problem

On `main`, `go test ./...` skips PostgreSQL integration suites when the four `SLIP_API_*_TEST_DSN` variables are unset. The staging `verify` job runs `go test ./...` with no database, so those suites never run before merge. Review baseline on `cf93ac5` was 946 passing tests with a temporary PostgreSQL.

## Scope

- slip-api only. Add a `pull_request` workflow for branches in this repository.
- Check out `slip-contracts` with repo-level `secrets.GH_PAT`. Do not use `environment: staging`. Do not use existing `POSTGRES_*` secrets.
- Start a temporary PostgreSQL service, create the four disposable databases the suites already expect, run build/vet/test, and report pass/fail/skip.
- Fail the job when PostgreSQL or a required DSN is missing, or when a previously skipped integration suite is still skipped.
- Do not change `deploy.yml` / `deploy-production.yml` triggers or steps. Do not weaken or skip tests.

## Acceptance

- [x] Before/after test counts on the same `main` revision, including names of suites that used to skip. On `00fd992`: 742 pass / 295 skip without DSNs, 1271 / 0 skip with PostgreSQL (`evidence/before-*.counts.txt`; suite names in the 22 Dec comment on SPAR-107).
- [x] Per-suite pass/fail/skip, and an explanation if the total differs from the review baseline of 946. The reviewer reran `cf93ac5` and got 946 / 0 / 0, so the difference is tests added on `main` since then.
- [x] Evidence that the job fails when PostgreSQL is missing: 729 pass / 341 fail, reporter rejects it (ev-005). Local only; not exercised on a GitHub runner.
- [x] PR opened into `main` with a workflow run link: https://github.com/SparqLab/slip-api/pull/257, run 50962408916 (1271 / 0 / 0). Merged later under Earth's 24 Dec approval, see Closed. No deploy.

## Closed (2026-12-24)

- Independent review before the merge: approve with nits at `63fb05c`, https://github.com/SparqLab/slip-api/pull/257#issuecomment-8025293249.
- Earth approved the merge on 2026-12-24. Merged 2026-12-24T07:40:45Z as `fa2799d` on `16128f2`.
- On `fa2799d`: build and vet exit 0, pass=1312 fail=0 skip=0 (local, ev-004). No GitHub run exists on this exact commit because CI runs on pull requests only.
- No deploy: the merge adds two CI files; `k3s/`, `ecs/` and the deploy workflows are unchanged.
- Open suggestions from the review (none blocking) are in the PR comment linked above.
