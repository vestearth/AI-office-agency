# TASK-VS-099: Reject non-bank slip QR before the bank call; portal shows the real 422 quota

## Request (operator, 2026-11-27)

The operator checked a TrueMoney Wallet P2P slip with "ตรวจสลิปเอง" on Production (test shop,
16:28–16:35 ICT). Each check answered HTTP 422 `rejected` with every data field null. The result
sheet and toast said "ธนาคารไม่พบรายการ · ไม่หักโควตา", while the "โควตาที่ใช้" card (ledger) counted
them. The operator asked whether this is right, then asked to open a task and fix it.

## Findings (Production, read-only, 2026-11-27)

- Running images equal `origin/prod`: slip-api `11df770` (`slip-api-production:177`),
  slip-front-end `91c2396` (`:113`), slip-system `2dfc116` (`:30`).
- slip-api log: four `POST /v1/slips/verify/qr-code` 422 (440–600 ms, bank called) and one 409
  duplicate (196 ms, before the bank) on the test branch. No `bank 8404 quota decision` line for the
  branch all day, and the 422 body has no `bank_not_found_retry`, so the bank code was not 8404.
  slip-api `bankQuotaRule` charges every such answer 1 (`SaveWithQuota`). Card 4 = 4 × 1 + 0.
- The slip QR decodes to `0049 [00:01][01:01][02:P2P][03:<wallet txn id>][04:27112026] 9104 43a4`.
  A bank slip is `[00:000001][01:<3-digit bank>][02:<ref>]`. `parseSlipVerify` reads tag 01/02 only,
  so slip-api sent sending bank `01`, trans ref `P2P` to the bank. Every TrueMoney P2P slip gets the
  same identity and can never verify, yet costs the merchant 1 quota.
- Portal `mapVerifyBankResult` turns a 422 with an empty body into `bank_not_found`, which
  `wasQuotaCharged` treats as free, so the sheet and toast said "ไม่หักโควตา". Only an 8404 carries
  `bank_not_found_retry.quota_used`, which the composable uses instead.
- Not read: the exact bank status code (needs a Production DB read through ECS Exec).

## Scope

- slip-api (branch `task/TASK-VS-099-non-bank-qr`): `parseSlipVerify` rejects a sending bank that
  is not three digits, so the QR parses as `raw_only`. Image, payload, LINE, queue and top-up callers
  already answer `raw_only` without a bank call (400 / unclear-slip reply), so no quota is charged.
  `/v1/slips/decode` reports `raw_only` for such a QR instead of `ok`.
- slip-front-end (same branch name): a 422 single-slip result shows the 1 quota slip-api charges
  (an 8404 still takes `bank_not_found_retry.quota_used`); the "อ่านรูปสลิปไม่ได้" causes list adds
  e-Wallet slips.
- No schema, contract field or quota-rule change.

## Acceptance

- Regression tests seen failing, then green, in both repositories.
- Staging: a TrueMoney slip image gets 400 and no `quota_history` row; a non-8404 422 single-slip
  result shows "หัก 1 โควตา", equal to the ledger.
- Before Production: confirm no verified row on Production has a sending bank that is not three
  digits (read-only census), so the new check cannot block a real bank slip.

## Deploy order and rollback

Either order is safe: the two changes are independent. Rollback: revert the commit on main and
promote, or point the service at the previous task definition.

## Evidence (2026-11-27)

- `ev-001` slip-api new tests fail on `038140b` (TrueMoney parsed as `01`/`P2P`, route calls the
  bank with 200).
- `ev-002` slip-api `go vet ./...` and `go test ./... -count=1` green with the fix (17 packages).
- `ev-003` portal new test fails on `f216ba4` (tokenCost 0, want 1).
- `ev-004` portal eslint (changed files) and `nuxt typecheck` clean; `bun test tests/` 131 pass,
  3 fail.
- `ev-005` the same 3 fail on clean `origin/main` `f216ba4` (128 pass, 3 fail): credit-deduction
  free trial and two manual broken-image tests, unrelated to this change.
- `ev-006` slip-api router test on both `/v1/slips/verify` and `/v1/slips/verify/qr-code`
  (generated QR image) fails with the base parser (200, bank called), then `go vet ./...` and
  `go test ./...` green with the fix (`0446625`).
- `ev-007` portal eslint and typecheck clean; `bun test tests/` 132 pass, the same 3 fail (`2dadd17`).
- Portal CI `ci (ubuntu-latest, 22)` is red on the PR and on `main` alike: lint, 75 problems, none in
  `app/features/verification` or the new test. slip-api has no PR CI.

## Review and PRs (2026-11-27)

- SparqLab/slip-api#193 (`27ce1d3`, `0446625`) and SparqLab/slip-front-end#56 (`4ab9e28`, `2dadd17`),
  both to `main`, not merged.
- Independent review (fresh-context reviewer subagent): approve both. Done after review: a test on
  the image route, a test that an 8404 keeps `bank_not_found_retry.quota_used` through `verifyQr`,
  and the PR #193 wording (`/v1/slips/decode` is unchanged: it always answers `status: "ok"`).
- Follow-up, not in scope: a JSON payload (`{"sendingBank":"01","transRef":"P2P"}`) still skips the
  bank-code check, as before.

## Merge and staging (2026-11-27, Earth: "Merge + ขึ้น staging")

- Merged into `main`: slip-api#193 → `3b3a099`, slip-front-end#56 → `e62a302`. `staging..main` had
  no other commit in either repository.
- slip-api#194 main→staging (pinned head `3b3a099`), merged tree = dry-run T1 `30fe2a2`, no
  migration. `slip-api-staging:232` `staging-sha-df411e9` COMPLETED 1/1, Deploy STAGING success, boot
  clean (HTTP :8080 and gRPC :50051 started 10:38:07Z, 150 requests all 2xx, 0 ERROR). Rollback `:231`.
- slip-front-end#57 main→staging (pinned head `e62a302`), merged tree = T1 `2fb041d`.
  `staging-sha-8438c20` (`:161`) COMPLETED; a teammate (Thanwa) then pushed merge-only commits to
  staging (`cf211d7`, same tree) and to prod. Rollback staging `:160`.
- **Portal reached Production through the teammate's push, not this task's promotion:** slip-front-end
  `origin/prod` `d597d54` has tree T1; `slip-front-end-production:114` `production-sha-d597d54`
  1/1, Deploy PRODUCTION success, boot clean. Rollback `slip-front-end-production:113`.
- Evidence `ev-008` (refs, runs, task definitions, images, staging and portal-prod logs).

## Production census (2026-11-27, Earth: "รัน census เลย")

Read-only through ECS Exec on `slip-api-production:177` task `7eea5fd8`, the TASK-VS-055 runner:
`REPEATABLE READ READ ONLY`, 5 s statement / 1 s lock timeout, no parallel workers, ROLLBACK, aggregates
only (no ids, refs or merchant ids). Verified rows store the bank's spelling of the sending bank
(`fillFromBankResponse`), so the census reads rows the bank answered without slip data
(`rejected` / `not_found`, `test = false`), which keep the bank parsed from the slip QR.

- `ev-009`/`ev-010` preflight: 23.1M rows; an hour reads through
  `verifications_channel_status_created_idx`. Last hour: 20,022 verified, all three-digit.
- `ev-011` (31 days per day, with a later-verified lookup) and `ev-012` (per day, counts) hit the 5 s
  cap on the first heavy day: no result for those, not zero. Only ev-012's first two days returned.
- `ev-013` complete: 185 four-hour windows, 2026-10-28 00:00 – 2026-11-27 20:00 ICT, 0 errors,
  slowest statement 3.9 s, completion marker present.

| Rows (31 days) | Sending bank | Bank code | Count |
|---|---|---|---:|
| rejected | three digits | 8404 | 364,651 |
| rejected | three digits | other | 90 |
| rejected | `01`, ref `P2P` (TrueMoney P2P) | 6501 | 1,843 |
| rejected | `02`, ref not `P2P` | 6501 | 3 |
| not_found | any | — | 0 |

- Every non-three-digit request in 31 days (1,846) got KBank 6501; none got 8404 or any other answer.
  Real slips checked too early show up as 8404, and all 364,651 of those carry a three-digit bank.
  So the new check blocks only requests the bank already rejects. 32–89 a day, at most 2 merchants
  in any window.
- These 1,846 rows were each charged 1 quota under the current rule (non-8404 rejection). A refund
  is Earth's decision; not sized beyond this count.

## Bank → TrueMoney top-up slip (2026-11-30, sample from the team)

- An SCB app "เติมเงินสำเร็จ" slip (SCB account → TrueMoney wallet) carries a standard bank slip QR:
  `0046 [00:000001][01:014][02:<25-char ref>] 5102TH 9104 <crc>`.
- The VS-099 parser (`0446625`, run through a `go test -overlay` file, worktree untouched) returns
  `ok`, bank `014` and the ref, so it goes to the bank as before; the TrueMoney P2P payload still
  returns `raw_only`. VS-099 needs no change for this direction.
- How the bank answers a bank → e-wallet top-up is unchanged by VS-099. Production read
  (Earth: "เช็คใน prod", same read-only runner, task `1ebbfaca`, `slip-api-production:177`):
  - `ev-014` column list: receiver shape is stored in `receiver_proxy_type`,
    `receiver_account_type`, `receiving_bank` (`response_payload` is binary proto, not JSON).
  - `ev-015` the sample ref has no `verifications` row from 07:00 to 10:32 ICT on 2026-11-30 (any
    status, channel or test flag): it was not checked on Production.
  - `ev-015` verified results on 2026-11-29 ICT (24 hourly reads, slowest 0.23 s): 402,092 in all;
    401,619 to a bank account (`BANKAC`, three-digit bank); 265 `MSISDN`, 76 `BILLERID`,
    48 `EWALLETID`, 35 `NATID`, 47 blank. KBank does verify transfers whose receiver is a biller or an
    e-wallet; no `receiver_mismatch` on any of them that day.
  - `ev-016` verified results 2026-11-23..29 ICT with a `BILLERID` / `EWALLETID` receiver (84
    two-hour reads, slowest 3.6 s, counts only): 818 in all. 29 name TrueMoney as the receiver, all
    `BILLERID`, sent from seven banks (034: 8, 004: 5, 006: 5, 014 SCB: 4, 030: 3, 011: 3, 002: 1).
    So bank → TrueMoney top-ups verify through KBank. The name match can undercount (an
    `EWALLETID` receiver carries the wallet owner's name), and failed top-ups leave no receiver data.
  - Which receiver type an SCB "เติมเงิน" to TrueMoney returns is not known until one is checked
    on Production. Staging cannot show it: `slip-system-staging:35` runs `MOCK_BANK=false` against
    `openapi-test.kasikornbank.com` (KBank test), which does not know real slips.
- TrueMoney → bank slips: no sample seen yet.

## Production promotion (2026-11-30, Earth: "ขึ้น prod slip-api เลย")

- Scope: `prod..staging` = 27ce1d3, 0446625 only; `staging..main` empty; prod ran
  `production-sha-11df770` = `origin/prod`; no deploy run active.
- Dry run T2 = `30fe2a2` (= staging tree); prod→T2 changes `qrdecode.go` and two test files; no
  migration, no `ecs/` or workflow change.
- `release/TASK-VS-099-production` from `origin/prod` `11df770` + `origin/staging`, tree = T2;
  SparqLab/slip-api#195 merged pinned to `915920d` → `origin/prod` `4391617`, tree = T2.
- Deploy PRODUCTION success (reused the staging image); `slip-api-production:178`
  `production-sha-4391617` COMPLETED 3/3, tasks healthy from 03:47:44Z. Env and secrets hash-equal
  to `:177` (27 entries).
- `ev-017` window 03:47:30–04:00Z: 4,800 requests (2xx 4,629, 4xx 168, 5xx 3). The 3 are 502
  `bank verifier unavailable` (~6.1 s, slip-system `cause=bank_network`, KBank timeouts after the
  QR parse); 156 of them the same day before the deploy, 1,401 in the 7 days before. ERROR lines 3
  = those 502. Two 400 `slip QR missing` since the deploy, against 108 in the 24 h before, so logs
  cannot single out TrueMoney slips.
- Rollback: point `slip-api-production` at `:177` (Earth's go-ahead).
- `check_after` 2026-12-01T04:00Z: rejected rows with a non-three-digit sending bank since 03:49Z
  must be 0 (they were 32–89 a day, KBank 6501).

## Fix-effect check, interim (2026-11-30 14:03 ICT)

- Prod moved on after `:178`: `:179` = `production-sha-9d7fcfd` (TASK-VS-102 promotion, 11:35 ICT)
  and `:180` = `production-sha-fa66775` (a teammate's staging→prod merge, 13:47 ICT). Both contain
  `4391617`; `origin/prod` `qrdecode.go` still has the three-digit check.
- `evidence/fix-check.sql`: rejected / not_found rows per 2 h window from 2026-11-29 03:49Z, with a
  non-three-digit sending bank, and all such rows as a positive control.
- `ev-018`..`ev-020` are cut off (ECS Exec drops output when psql exits; `ev-018` stops after the
  read-only line, the others after the fourth window): no result, not zero.
  `evidence/prod-readonly-psql-buffered.py` (the TASK-VS-055 runner writing psql output to a remote
  file printed at the end) completes.
- `ev-021` complete (`PSQL_EXIT=0`, slowest window 6 ms):
  - pre, 24 h before 03:49Z: 34 non-three-digit rows, all `01`/`P2P`, KBank 6501, one merchant per
    window, of 7,303 rejected / not_found rows.
  - post, 03:49Z to 07:03Z (3 h 14 min): 0 non-three-digit rows of 1,424 rejected / not_found rows.
- The full 24 h read runs at `check_after` (scheduled task `vs099-fix-effect-check`).

## Fix-effect check (2026-12-01)

- Running: `slip-api-production:180`, image `production-sha-fa66775` (= `origin/prod`), 3/3, rollout
  COMPLETED. `4391617` is an ancestor and `qrdecode.go` still has `isBankCode`.
- `ev-022` complete (`VS099_FIX_CHECK_COMPLETE`, `PSQL_EXIT=0`, slowest window 0.70 s),
  `evidence/fix-check.sql` read at 2026-12-01 04:00:42Z:

| Window (UTC) | non-three-digit | all rejected / not_found |
|---|---:|---:|
| pre: 2026-11-29 03:49 – 11-30 03:49 (12 windows) | 34 (all `01`/`P2P`, KBank 6501) | 7,303 |
| post: 2026-11-30 03:49 – 12-01 04:00 (13 windows) | 0 | 10,326 |

- Verdict: **PASS**. No `rejected` / `not_found` row with a non-three-digit sending bank since the
  fix, and every post window had rejected / not_found rows (100–1,273).
- Supporting only (all pages, not recorded in the ledger): `http request completed` 400
  `slip QR missing` was 108 in the 24 h before 03:49Z and 207 from 03:49Z to 12-01 04:00Z (24 h 11 m).
  Other unreadable QRs give the same 400, and the size of the rise was not investigated.

## Pending

- Staging acceptance: one TrueMoney slip gets "อ่านรูปสลิปไม่ได้" with no `quota_history` row (needs a
  staging test account). Staging talks to the KBank test API, so "a real bank slip still verifies"
  can only be shown on Production (unit tests and the 31-day census cover the parse side).
- 2026-12-01T04:00Z fix measurement (`check_after`), then `implementation_verification`, the
  knowledge closeout and Earth's refund decision for the 1,846 charges.
