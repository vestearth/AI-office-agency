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

- slip-front-end #101 (`c3028c8`) merged into main, then #102 into staging
  (`d0bcbc9`, `slip-front-end-staging:196`, rollback `:195`). Not on production.
- Staging, opened in the browser: API 0.400, 0.500 and 0.280, LINE 0.205, each
  equal to the branch's price divided by its quota. An expired plan shows "-".
  No free trial or cancelling plan was found there to open.
- Local build with a test database: API 0.396 and 0.115, LINE 0.248, free trial
  0, no plan "-". A catalog price changed after the purchase does not move the
  rate. Desktop and 375 px were opened; the gap beside the rate is smaller on
  phones because the longer text broke the auto-renew labels.
- An expired or cancelling plan shows "-": the page only loads plans with
  status `active`.
- English (staging only): "Rate: 0.280 credits / check", on desktop and 375 px.
  On a phone the longer English auto-renew labels wrap to several lines.
- The staging log holds only the start line, so it shows a clean start but says
  nothing about requests.

## Decision, 2026-12-18: not shipped, going back to "1 token / ครั้ง"

Superseded the same day: Earth asked for the credit rate back, see TASK-VS-141.

Earth looked at staging and chose the old text. A credit price per check can
read as expensive, and the quota history on the same branch counts in checks.

- The change never reached production.
- slip-front-end #103 (`90edc7f`) reverts #101. Its tree is identical to
  `origin/prod` (`722eaa7`), so production needs no deploy. Tests, lint,
  typecheck and build pass (ev-006). Merged into main as `8803616`.
- #104 promoted it to staging (`cbe26cd`, `slip-front-end-staging:197`, rollback
  `:196`). Settings are unchanged and the log shows only a clean start (ev-007).
- Opened on staging in Thai: an active LINE plan shows "เรต: 1 token / ครั้ง" and
  an unopened API channel shows "เรต: - token / ครั้ง". English was checked only
  in the served messages. main, staging and prod now hold the same tree.
- The purchase screens and the create-branch summary keep the credit rate.

## Noted, not changed (same on the build before this change)

- The package page and the renewal window still show a rate in tokens.
- Opening the LINE tab directly shows the word "แพ็กเกจ" instead of the plan
  name.
- Opening a branch of another shop by its address returns a 500 page.
- The API tab logs a hydration mismatch in the browser console.
