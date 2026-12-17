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

- slip-front-end #90 (`df48287`), waiting for Earth's review. Not merged, not
  deployed.
- Opened on a local build: catalog, change dialog, purchase page, create
  branch, channel activation, queued plan and renew dialog show the same price
  for the same plan, and no doubled separator. The checkout summary sheet was
  not opened; it uses the same formatter.
- A free plan now reads `0` on every screen; some showed `0.000`.
