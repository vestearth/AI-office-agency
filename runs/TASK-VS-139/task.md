# TASK-VS-139: Real rate on the branch detail package card

Earth asked for this on 2026-12-18 in Claude chat, after TASK-VS-138 went live.

## Problem

The package card on the branch detail page says "เรต 1 token / ครั้ง" for every
plan. The text is fixed in the translation files.

## Scope (slip-front-end only)

- Show the price stored on the branch divided by its quota, in credits, with
  the shared `packageUnitRate`. The page already loads both values.
- slip-api writes `price` and `quota_limit` together on every purchase and plan
  change, so the pair always belongs to the same plan (checked on `origin/prod`).
- No change to prices, quota, credit deduction or the API.

Rollback: the previous slip-front-end task definition.

## Result, 2026-12-18

- slip-front-end #101 (`c3028c8`), waiting for Earth's review. Not merged, not
  deployed.
- Local build with a test database: API 0.396 and 0.115, LINE 0.248, free trial
  0, no plan "-". A catalog price changed after the purchase does not move the
  rate. Desktop and 375 px were opened; the gap beside the rate is smaller on
  phones because the longer text broke the auto-renew labels.
- An expired or cancelling plan shows "-": the page only loads plans with
  status `active`.
- English is only switched on for staging, so it was not opened.

## Noted, not changed (same on the build before this change)

- The package page and the renewal window still show a rate in tokens.
- Opening the LINE tab directly shows the word "แพ็กเกจ" instead of the plan
  name.
- Opening a branch of another shop by its address returns a 500 page.
- The API tab logs a hydration mismatch in the browser console.
