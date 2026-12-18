# TASK-VS-141: Branch package card shows the real credit rate (restores TASK-VS-139)

Earth changed the decision on 2026-12-18: bring back the real credit rate on the branch package card, reverted in TASK-VS-139.

## Scope (slip-front-end only)

- Restore slip-front-end #101 by reverting the revert (#103). No new code.
- The rate is the price stored on the branch divided by its quota, in credits.
- No change to prices, quota, credit deduction, renewal or the API.

Rollback: the previous slip-front-end task definition.

## Result, 2026-12-18

- #105 (`cd9a1f8`) is open into main. Its tree is identical to `0e090fd`, the
  version reviewed and opened on staging in TASK-VS-139. 305 tests, lint,
  typecheck and build pass (ev-001). It was not opened in a browser again.
- #105 merged into main as `6da79a7`; #106 promoted it to staging (`4c06c23`,
  `slip-front-end-staging:198`, rollback `:197`). Settings are unchanged, the log
  shows a clean start, and th/en messages carry the credit rate texts (ev-003).
  ev-002 has the same output but its error check read the previous task's log
  file; ev-003 is the corrected run.
- Opened on staging, signed in by Earth: an active LINE plan shows "เรต: 0.205
  เครดิต / ครั้ง" (14,999 / 73,323) and an unopened API channel shows
  "เรต: - เครดิต / ครั้ง". English was checked only in the served messages.
- Production: #107 merged into prod as `ace01ba`; `slip-front-end-production:138`
  runs it 1/1 with unchanged settings (rollback `:137`). Signed in by Earth, one
  branch with two Free Trial plans shows "เรต: 0 เครดิต / ครั้ง" on both. The
  account has no paid plan, so a paid rate was seen on staging only.
- 02:20-02:32 UTC: 92 front-end requests, no 4xx or 5xx; slip-api had no 5xx or
  ERROR line (ev-006).
