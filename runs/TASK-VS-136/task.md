# TASK-VS-136: Show the same per-check price on every package screen

Found while checking TASK-VS-133 on production. Earth approved the fix in
Claude chat on 2026-12-17 ("แก้เลย"), up to a PR for review.

## Problem

1. Seven places format the price per check on their own, with 2 or 3 decimals.
   One plan (115,000 credits for 1,000,000 checks) shows 0.12 on the package
   catalog and 0.115 in the change-package dialog. Two decimals also hide
   differences between plans: 0.0952 and 0.0999 both show as 0.10.
2. The change-package and renew dialogs print an empty slot between two dots
   ("867183 · · Free Trial") when the branch has no address.

## Scope (slip-front-end only)

- One shared formatter with 3 decimals, used by every screen that shows a
  price per check.
- Both dialog subtitles leave out the address when there is none.
- No change to prices, credit deduction or the API.

## Acceptance

1. The same plan shows the same price per check on every package screen.
2. No doubled separator when a branch has no address; the address still shows
   when there is one.

Rollback: the previous slip-front-end task definition.

## Result, 2026-12-17

- slip-front-end #90 (`df48287`), merged as `babab3f`.
- Opened on a local build: catalog, change dialog, purchase page, create
  branch, channel activation, queued plan and renew dialog show the same price
  for the same plan, and no doubled separator. The checkout summary sheet was
  not opened; it uses the same formatter.
- A free plan now reads `0` on every screen; some showed `0.000`.

## Staging, 2026-12-17

- slip-front-end #91: `slip-front-end-staging:193`, 1/1. Rollback `:192`.
- All 21 paid 30-day API plans show the same price per check on the catalog and
  in the change dialog. The purchase page also shows three decimals.
- Both dialog subtitles read correctly for a branch with an address. The
  staging shop has no branch without one, so that case was seen locally only.

## Production, 2026-12-17

- slip-front-end #94: `slip-front-end-production:135`, 1/1. Rollback `:134`.
- The Exclusive plan reads 0.115 on the catalog and in the change dialog.
- A branch without an address shows no empty slot in the change dialog. This is
  the case staging could not show.
- 09:12-09:25 UTC: 131 front-end requests, no 4xx or 5xx; slip-api had no 5xx
  or ERROR line.

## Checkout summary sheet, checked 2026-12-17 after release

- Opened on staging (`:193`, same checkout code as production `:135`) without
  confirming a purchase. The rate matches the plan card for a 30, 90 and
  365-day plan (0.200, 0.396, 0.010).
- Found, not fixed, older than this task: the sheet always says "checks /
  month". A 90-day plan of 750 checks reads "750 checks / month". The quota is
  for the whole plan period. The same wording is in `packageQuota`.
