# TASK-VS-107: Per-project KBank attempt floors in slip-system: verify slip vs agent slip

Operator decision (Earth, 2026-12-08): option B, a guaranteed floor for each
project plus borrowing of capacity the other project is not using. This
implements DEC-06 of agent-slip-api `PRD.md` (one shared bank budget, with caps
per product).

## Problem (checked 2026-12-08)

- `agent-slip-api-production` (3 tasks) calls the same `slip-system:50050` as
  slip-api.
- slip-system admits KBank attempts through one Redis sliding window per KBank
  host (`slip:bank-attempt:kbank:<host>`, `BANK_ATTEMPT_LIMIT_PER_MINUTE=1200`
  in `slip-system-production:30`). It does not know which project sent a call,
  so the first caller to arrive wins and a burst from one project starves the
  other.
- `agent-slip-api` `origin/prod` has no rate limit of its own.

## Measurements (ALB `RequestCount`, 60 s sums, 24 Nov to 8 Dec 2026)

| Target group | p50 | p99 | p99.9 | max | 14-day total |
|---|---:|---:|---:|---:|---:|
| `slip-api-prod-tg` | 351 | 669 | 785 | 1,262 (once, 30 Nov 15:13 ICT) | — |
| `agent-slip-api-prod-tg` | 0 | 0 | — | 106 | 415 |

ALB counts are an upper bound for bank attempts: they also count duplicates,
cache hits and non-verify calls.

## Scope

1. slip-system: make the attempt limiter caller-aware.
   - The caller comes from gRPC metadata `x-caller-service`; a call without it
     counts as the configured default caller (`verify-slip`), so slip-api needs
     no change.
   - `BANK_ATTEMPT_FLOORS` (for example `verify-slip:900,agent-slip:100`)
     sets each caller's floor. Unset keeps today's single shared window.
   - The global 1,200 window stays the authority for the total, so a rolling
     deploy with old and new tasks stays within the KBank budget.
   - A caller under its floor is admitted whenever the global window has room.
     A caller at or over its floor may borrow only what leaves room for the
     unused floors of callers that asked for capacity in the last 60 s.
2. agent-slip-api: send `x-caller-service: agent-slip` on `VerifyBankSlip`.
   - Found at about 06:00 UTC on 2026-12-08: every agent-slip-api branch,
     `origin/prod` (`f6cc57e`) included, called `VerifyBankSlip` without the
     `x-merchant-id` and `idempotency-key` metadata that slip-system requires
     (`internal/handler/grpc/bank.go:69-76`), so slip-system answered
     InvalidArgument before any bank call.
   - A teammate pushed `b1ec321` at 06:18 UTC (main = staging = prod) that
     sends both keys (tenant = raw merchant ID, plus `x-branch-id`). This run's
     first client fix was dropped for it (local branch
     `backup/TASK-VS-107-first-attempt`), and only the caller header remains.
   - Rechecked 06:30 UTC: "Deploy PRODUCTION" for `b1ec321` succeeded;
     `agent-slip-api-production:11` (`production-sha-b1ec321`) finished rollout
     at 06:20:43 UTC, staging `:17` at 06:20:32 UTC. No commit after `b1ec321`
     on any branch. ALB `agent-slip-api-prod-tg`, 5-minute sums: 06:10 UTC had
     14 × 2xx, 16 × 4xx and 2 × 5xx, plus 4 × 5xx at 06:15 (before the
     rollout); 06:25 had 6 × 2xx. Which endpoints those were is not visible
     without the request-log table. From 06:20 UTC, live agent-slip calls
     reach the shared KBank window with no split until slip-system#28 ships
     with `BANK_ATTEMPT_FLOORS` set.

Out of scope: per-product concurrency caps (bulkhead, gRPC in-flight), slip-api
changes, prod env values (the operator picks the floors at deploy time).

## Acceptance

- Unit and Redis integration tests show: floors are guaranteed while the other
  caller is active, an idle caller's floor can be borrowed, the global limit is
  never exceeded, and an unset `BANK_ATTEMPT_FLOORS` behaves as before.
- Tests that encode the new behaviour were seen failing before the change.
- agent-slip-api sends the required metadata; its test fails before the fix.
- PRs into `main` of both repositories; promotion to staging and prod only with
  the operator's go-ahead.

## Progress (2026-12-08)

- slip-system SparqLab/slip-system#28 (`task/TASK-VS-107-caller-floors`,
  `bank_attempt_limiter.go` floor script, handler caller, config, deploy
  workflows reading the GitHub environment variable `BANK_ATTEMPT_FLOORS`,
  README). Unset variable = previous behaviour.
- agent-slip-api SparqLab/agent-slip-api#6
  (`task/TASK-VS-107-slip-system-metadata`, on `b1ec321`).
- Evidence: `evidence/ev-001-red.log` (slip-system RED on stubs),
  `ev-002-slip-system-green.log` (full suite with `-race` and local Redis),
  `ev-003-agent-slip-red.log`, `ev-004-agent-slip-green.log`.
- Headroom (operator decision, 2026-12-08, option 2 at 250): with the whole
  unused floor held back, agent slip could never pass 300/min because verify
  slip is almost never silent for a minute. Commit `9c05bf9` adds
  `BANK_ATTEMPT_FLOOR_HEADROOM` (0 / unset = previous behaviour). At
  production numbers against local Redis (`evidence/ev-006`): verify slip 350
  then agent 1,000 gives agent 300 with headroom 0 and 600 with 250; a
  following verify-slip rise of 600 gets 550 / 250 at once. 250 covers 99.9 %
  of verify slip's minute-to-minute rises (p99 103, p99.9 213, max 703).
  Evidence `ev-005-headroom-red.log`, `ev-007-headroom-green.log`.
- Planned values for staging and prod (GitHub environment variables):
  `BANK_ATTEMPT_FLOORS=verify-slip:900,agent-slip:100`,
  `BANK_ATTEMPT_FLOOR_HEADROOM=250`.
- Merged into `main` at 07:46 UTC (operator go-ahead): slip-system#28 →
  `36bb3d0` (head `9c05bf9`), agent-slip-api#6 → `66bc05e` (head `c49865a`).
  On each merged `main`: `go vet` and `go test -race` all pass, slip-system with
  a local Redis 7 (`evidence/ev-008-merged-main.log`); gate
  `implementation_verification` passed. Merging into `main` deploys nothing:
  both repos deploy only on pushes to `staging` / `prod`.
- Before/after comparison before promotion (`evidence/ev-009-before-after-compare.log`,
  merged `main`, local Redis, all asks inside one 60 s window):
  - What would be promoted: only the two TASK-VS-107 commits in slip-system and
    one in agent-slip-api, against both `staging` and `prod`. Staging
    (`slip-system-staging:35`) and prod (`slip-system-production:30`) run
    `BANK_ATTEMPT_LIMIT_PER_MINUTE=1200` with no floor variables. The legacy
    script is byte-identical to `origin/prod`, and the deny path in `kbank.go`
    is unchanged.
  - Same as today: normal and busy minutes (VS 351, or VS 669 + agent 106),
    floors unset, and a VS silence of over 60 s before an agent burst (agent
    still takes all 1,200).
  - Better: agent burst while VS is active, VS gets 600 of 750 (today 350).
    VS record minute, agent gets its 100 (today 20).
  - Cost: while VS is active but below its floor, up to 250 attempts per minute
    stay unused when the agent wants more (VS 600 + agent 1,000 → total 1,070,
    agent 470 vs 600; VS 300 + agent 1,500 → agent 650 vs 900). This only shows
    when the agent asks for more than about 600 per minute; its 14-day maximum
    is 106.
  - Rolling deploy with an old and a new task: total stays at 1,200.
  - Per call: 184 µs vs 173 µs on local Redis (one script call either way);
    up to 2 extra keys per caller.
- Staging-only promotion authorized by Earth in Codex chat on 2026-12-08
  (`authz-001`). Set the two planned floor variables in the slip-system
  GitHub staging environment. Staging promotions matched the dry-run trees
  and carried no migrations.
  - [slip-system #29](https://github.com/SparqLab/slip-system/pull/29)
    `15c61c4..93e7f37`; ECS `:36`, rollback reference `:35`.
  - [agent-slip-api #7](https://github.com/SparqLab/agent-slip-api/pull/7)
    `b1ec321..54f81c2`; ECS `:18`, rollback reference `:17`.
- The released slip-system Lua script passed three scenarios on staging Redis
  using temporary keys, with no bank requests. It preserved 250 attempts for
  active VerifySlip, preserved the Agent Slip floor when VerifySlip was over
  its floor, and allowed borrowing to the shared 1,200 cap while the other
  service was idle. The agent-slip gRPC integration test on the staging
  merge tree confirmed `x-caller-service: agent-slip` on the wire to the test
  receiver.
- Authenticated staging acceptance (2026-12-08 ICT, `ev-006`): used the
  operator-provided test account and its existing active branch key to make
  exactly one live-path verify request through the staging API and KBank
  sandbox. Request `e84bafa098a1a4f6bf5a8c4969429b8d` returned HTTP 422
  `rejected` for a fresh synthetic reference. The sole new Redis attempt
  was present in both the shared KBank set and the `agent-slip` caller
  set, with zero attempts in `verify-slip` and zero unmatched attempts.
  This confirms caller attribution for the live staging path.
- Production promotion authorized by Earth on 2026-12-09 ICT (`authz-002`),
  with the same values as staging. Both prod merge trees matched the dry
  runs and carried no database migrations.
  - [slip-system #30](https://github.com/SparqLab/slip-system/pull/30)
    `2dfc116..701b730`; ECS `:31`, 3/3, rollback revision `:30`
    (`ev-007`). Production variables set to
    `BANK_ATTEMPT_FLOORS=verify-slip:900,agent-slip:100` and
    `BANK_ATTEMPT_FLOOR_HEADROOM=250`. The shared limit stayed at 1,200.
    The environment hash changed only for those two variables and the
    secret references were identical.
  - [agent-slip-api #8](https://github.com/SparqLab/agent-slip-api/pull/8)
    `b1ec321..f2e3ddf`; ECS `:12`, 3/3, rollback revision `:11`
    (`ev-011`). Environment and secret-reference hashes matched the
    previous revision. Rolled out after slip-system reached steady state.
- Production smoke (`ev-012`): Agent Slip health, readiness, and slip-system
  readiness returned HTTP 200. VerifySlip logged 469 verify requests before
  rollout and 511 after both rollouts, with zero 5xx in either two-minute
  window. No attempt-budget availability errors or panics were found in
  either affected service over the rollout window.
- Production Redis observation, 01:46:21–01:49:21 ICT (`ev-014`): 797
  shared attempts, all attributed to `verify-slip`, with zero unattributed
  or double-counted. Largest sampled rolling minute: 302 of 1,200.
  No `agent-slip` attempt appeared in this window. The production
  acceptance gate remains pending for live Agent Slip attribution.
- Earth confirmed on 2026-12-09 ICT that Agent Slip has yet to start
  real use in production. The read-only Redis watch was stopped at Earth's
  request. The last sample was at 10:57:56 ICT. No `agent-slip` attempt was
  observed in the sampled windows, which had gaps when the connection was
  interrupted (`ev-015`, `ev-016`, `ev-017`). The watcher sent zero verify
  requests.
- At Agent Slip go-live, resume the read-only Redis check in time to observe
  the first real verify. Confirm the same attempt appears in both the shared
  KBank window and the `agent-slip` caller window. Record the evidence before
  passing `production_acceptance`. Until then, keep the gate pending.
- Noted for the agent-slip-api owner (PR #6 body): tenant = merchant while the
  client key is branch-scoped, so two branches of one merchant reusing a key
  for different slips within slip-system's 5-minute cache get AlreadyExists.
