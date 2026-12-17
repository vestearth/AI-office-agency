# TASK-VS-137: Checkout summary shows a plan's quota for its real length, not per month

Found while checking the checkout summary for TASK-VS-136. Earth approved the
fix in Claude chat on 2026-12-17 ("แก้เลย"), up to a PR for review.

## Problem

1. The checkout summary and the payment result say "checks / month" for every
   plan, and the create-branch summary says "1-month cycle". The quota covers
   the whole plan (30, 90, 180 or 365 days), so longer plans are overstated.
2. Found while testing: the payment result puts the next billing date one month
   ahead for every plan. The create-branch result does the same for the trial
   end date.
3. Found while testing: the payment result takes the price off the remaining
   credit twice. The wallet itself is right.

## Scope (slip-front-end only)

- Show the plan's own number of days in all of these places, and the real
  remaining credit.
- Display only: no change to prices, credit deduction or the API.

## Acceptance

1. The checkout summary of a 90-day and a 365-day plan shows its own length.
2. After paying, the next billing date and remaining credit match the API.

Rollback: the previous slip-front-end task definition.

## Result, 2026-12-17

- slip-front-end #95 (`b3c75b8` wording, `7518ff6` date and credit), merged as
  `4971f7b`.
- On a local build: summary for 30, 90 and 365-day plans, a completed 365-day
  purchase (balance and expiry match the database), and the create-branch
  summary for a 90-day plan are right.
- Not opened: the trial end date on the create-branch result.
- Seen, not changed: the create-branch summary says "เรต 1 token/ครั้ง" for every
  paid plan, next to a real rate such as 0.396 on the step before.

## Staging, 2026-12-17

- slip-front-end #96: `slip-front-end-staging:194`, 1/1. Rollback `:193`. It also
  ships `90d7c9c` (LINE disconnect sheet) and `cff68bc` (shop overview), both by
  another author and not tested in this run.
- The site serves the new wording in Thai and English (ev-009). ev-008 looked in
  the wrong files: translations are not in the JavaScript bundle.
- Signed in by Earth: the checkout summary shows "/ 30", "/ 90", "/ 180" and
  "/ 365" days for plans of those lengths, and the next billing date matches.
- No purchase was made on staging, so the next billing date and remaining credit
  after paying were seen on a local build only.

## Not done

- Not on production. That needs Earth's approval, which would also cover the two
  other changes now on staging.
- 2026-12-17: Earth chose to hold production until the author of `cff68bc` and
  `90d7c9c` has checked both on staging. Resume with the staging to prod PR after
  Earth's approval.
