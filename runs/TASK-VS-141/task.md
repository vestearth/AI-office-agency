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
- Not merged. Staging and production still show "1 token / ครั้ง".
