# TASK-VS-145: SPAR-64 step 3: turn on receiver name review in production

Multica SPAR-64, step 3 of 3. Earth said "เตรียมเปิดสวิตช์" on 2026-12-18. This run prepares the change. Running it needs a separate yes from Earth.

## Change

Set `PAYMENT_RECEIVER_NAME_REVIEW=true` on `slip-api-production`. No code change.

- Live now: `slip-api-production:196`, image `production-sha-a750a5a` (= `origin/prod`), 3 tasks. The variable is not set, so the default `false` applies.
- New revision is a copy of `:196` with only that variable added. A masked diff of the two shows one added entry (26 to 27 variables).
- Later runs of `deploy-production.yml` keep it, because the workflow copies unknown variables from the live task definition. Staging works the same way (`slip-api-staging:250`, TASK-VS-122 ev-004).
- Rolling deploy, minimum healthy 100%, maximum 200%. The deployment circuit breaker is off, so the rollout is watched by hand.

## Already in production (checked 2026-12-18)

- slip-api: TASK-VS-122 (PR 230), TASK-VS-129 (PR 232).
- slip-admin `production-sha-0d74838`: TASK-VS-124 (PR 99) only.
  - Correction, 2026-12-18: this line first also listed TASK-VS-130 (PR 101) and TASK-VS-131 (PR 103). That was wrong; neither is in `0d74838`. They reached production after the switch, through PR 105: `slip-admin-production:136`, image `production-sha-fcee79e`, rollout started 15:36 Bangkok, rollback `:135`. From 12:22 until then, production had no admin form for the receiver names. The review screen (PR 99) was there the whole time.
- slip-front-end `production-sha-ace01ba`: TASK-VS-125 (PR 66), TASK-VS-128 (PR 70), TASK-VS-132 (PR 76).

## Expected effect (production data, read-only, 2026-12-18)

- One active receiving account, with 2 accepted receiver names.
- Last 30 days: 105 credited top-ups. All 105 receiver names match the list, so none would have been held.
- No pending top-ups now.
- `/ecs/slip-api-production` (no retention limit) has no `payment receiver name allowlist` line in the last 30 days, which agrees with the table. The line is written only for a missing or unlisted name, so this alone would not prove the check runs; the table above is the evidence.

## Staging evidence

- 2026-12-15: TASK-VS-122 ev-005, approve 200, reject 200, approve again 409.
- 2026-12-18: two held test rows (`VS124TESTMISS01` 103, `VS124TESTEMPTY01` 104) reviewed in the staging admin screen. Approve credited 103 with `INV-2569-000009`, reject kept the reason, wallet 101 to 204, two `top_up_review` activity rows, `POST reject 200` and `POST approve 200` once each.

## Steps (after Earth's yes)

1. Check that the live revision is still `:196`. Stop if not.
2. Register the copy with the variable, update the service, wait until stable.
3. Check: 3 tasks on the new revision, `/health`, no 5xx or boot errors in `/ecs/slip-api-production`, and the variable present in the running task definition.
4. Watch the first top-ups: credited ones as before, any `payment receiver name allowlist` log line now has `enforced=true`.

## Rollback

Register a copy of the live revision without the variable, update the service, and wait until stable. Do not go back to `:197`: since 08:48Z on 2026-12-18 the live revision is `:199` (another lane's deploy, image `production-sha-ca13214`, switch still on), so `:197` would also undo that deploy. Top-ups already held stay `pending` and still need an admin decision.

## Known gaps, not blocking

- Admins get no alert when a top-up is held. Someone has to open the top-up slip page.
- No slip image in the review screen yet (TASK-VS-144, slip-api PR 246, open).

## Done (2026-12-18)

- Earth said "เปิดเลย" (authz-001). The script stopped at first because the live revision had moved to `:197`: a TASK-VS-143 production deploy at 04:40Z, image `production-sha-deb3209`, same environment, no change to the payment path. The switch went on top of `:197` instead.
- `slip-api-production:198` = `:197` plus `PAYMENT_RECEIVER_NAME_REVIEW=true`. Rolled 05:22 to 05:31Z, 3 of 3 tasks running and healthy, steady state (ev-001, ev-002).
- After the deploy: `https://api.up-slip.com/health` 200, no 5xx and no ERROR lines. Status mix in the first minutes matched the 30 minutes before (409 and 422 only on `POST /v1/slips/verify`, as before). No top-up came in yet.
- Rollback target right after the switch was `slip-api-production:197`; see Rollback for what changed later.

## Production acceptance (2026-12-18, ev-003)

- First real top-up after the switch: 09:44:29Z, `POST /v1/payments/confirm` 200. The receiver name is on the account's list, so it was credited at once, as before, with a tax invoice number.
- The ledger has one matching `top_up` credit, and the wallet rose by exactly that amount.
- From 05:22:43Z to 09:55:00Z: 1 confirm request, 0 held top-ups, 0 `payment receiver name allowlist` lines, 0 5xx on `/v1/payments*`.
- It ran on `:199`. The payment code and migrations are the same as in `:198`.
- Not seen in production yet: a held top-up. That path is proven by the TASK-VS-122 tests and the staging rows above.
