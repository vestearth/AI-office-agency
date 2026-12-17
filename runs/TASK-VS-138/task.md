# TASK-VS-138: Real rate on the create-branch summary, and a lighter, safer home page

Earth asked for both on 2026-12-17 in Claude chat, after TASK-VS-137 went live.

## Problem

1. The create-branch summary says "เรต 1 token/ครั้ง" for every paid plan, right
   after a step that shows the real rate (for example 0.396 credits per check).
2. Since `cff68bc` the home page makes 4 to 5 API calls per shop, up from 1.
3. If the branch list of one shop fails, the whole home page shows an error.

## Why the extra calls are not needed (slip-api `7347303`, prod)

- `GET branches` without a status already returns closed branches, so the
  second call with `status=inactive` repeats data.
- `branch-packages?status=attention` already includes expired packages, so the
  call with `status=expired` before it is not needed.
- The summary totals follow from the same branch list: total, active, and the
  quota left on active packages of active branches.

## Scope (slip-front-end only)

- Show the plan's rate with the shared `packageUnitRate`.
- Two calls per shop, one for a shop without branches.
- A shop that fails shows "could not load" on its own card, with a retry. It
  must never look like a shop with zero branches. If every shop fails, the page
  error stays.
- No change to prices, the API or the branch status rules.

Rollback: the previous slip-front-end task definition.

## Result, 2026-12-17

- slip-front-end #98 (`3d75fee`), waiting for Earth's review. Not merged, not
  deployed.
- Local build with five test shops: 2 calls per shop, 1 for the shop without
  branches, and every total equals `branches/summary`.
- One shop forced to fail: the others stay, the failed one shows "could not
  load". All shops failing shows the page error. Retry recovers both.
- The create-branch summary shows the card's rate for three 365-day plans
  (0.115, 0.396, 0.200). No purchase was made.
- Not opened: the home page table view and the close, reopen and delete dialogs
  of a failed shop. Unit tests cover the dialog rows, not the table view.
- `listAllStatuses` is shared, so other screens also send one list call now.

## Staging, 2026-12-17

- Earth approved merge and staging. #98 merged as `7fd1c3d`, #99 as `08875d7`:
  `slip-front-end-staging:195`, 1/1. Rollback `:194`. Nothing else was included.
- Signed in on staging: 21 shops made 34 calls (2 per shop, 1 for each of the 8
  without branches). The counts of a shop with a closed branch match its
  branches page (5 total, 3 open, 1 stopped, 1 closed, 55,262 left).
- With one shop's request forced to fail in the browser, the card view, table
  view, close dialog and delete dialog show "—" or "could not load" for it, and
  retry recovers. This covers what was not opened on the local build, except
  the reopen dialog.
- Create-branch summary matches the card for 30, 90, 180 and 360-day plans. No
  branch was created and nothing was bought.

## Noted, not changed

- The package card on the branch detail page still says "1 token / ครั้ง".

## Production, 2026-12-17

- Earth approved production. slip-front-end #100 merged as `722eaa7`:
  `slip-front-end-production:137`, 1/1. Rollback `:136`.
- Signed in, 3 shops made 4 calls (15 before) and one shop's counts match its
  branches page. The new wording is served in Thai and English.
- 15:40-15:54 UTC: 29 front-end requests, no 4xx or 5xx; slip-api had no 5xx or
  ERROR line.
- Not seen on production: the create-branch summary, because the account has
  too little credit for any paid plan.
