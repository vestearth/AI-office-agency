# TASK-VS-133: Make customer-only packages easy to find on every purchase screen

Earth asked for a plan in Claude chat on 2026-12-16 and approved it the same
day up to staging. Production needs a separate yes.

## Problem

- A customer reported that a plan granted to their account was missing. The
  grant was correct. The plan was last in the 365-day tab, while every purchase
  screen opens on 30 days, and nothing said the plan existed.
- Found during verification: `GET /v1/merchants` also returns shops where the
  user is only staff, without a role. slip-front-end labelled all of them
  "owner", so a shop's staff member saw their own restricted plans there. The
  API refuses that purchase, so no money was at risk.

## Scope

- slip-api: `GET /v1/packages` and `/v1/packages/{id}` return `is_exclusive`
  (true for a restricted plan). The audience stays admin-only. No migration.
- slip-front-end, five purchase screens with one shared rule:
  - open the tab that holds the granted plan, unless the customer picked a tab;
  - list that plan first with the badge "สำหรับคุณ" / "For you";
  - preselect nothing when a granted plan exists (a renewal keeps its own plan);
  - a shop the user only works in has the role "staff".
- No change to price, credit deduction or eligibility.
- Not in scope: the LINE chat package menu, and the wrong tab labels ("365 m",
  "12 m") on two screens.

## Acceptance

1. A customer with a granted plan sees it first, in the tab that opens.
2. A customer without one sees the same tab, order and preselection as before.
3. A staff member never sees a restricted plan, whether theirs or the owner's.

## Deploy order

slip-api first, then slip-front-end. Without the new field the front-end
behaves as it does today. Rollback: the previous task definition of each
service, in any order.

## Staging check, 2026-12-16

The portal's staging address is `app-staging.up-slip.com`. (`staging.up-slip.com`
is the landing site, behind Basic Auth, and is not part of this task.)

- Ordinary customer: passed. The purchase page opens on 30 days, with no badge
  and no restricted plan, for API and LINE. Seen signed in, nothing bought. The
  shop had no branches, so preselection was not seen here.
- Customer with a granted plan: passed on the purchase page, the branch channel
  page and the change-package dialog. The 365-day tab opens, the plan carries
  the badge, nothing is preselected, and a tab the customer picks is kept. The
  restricted test plan was granted to a test account for this check and removed
  afterwards; the audience is back to one account and no credit moved. The
  create-branch step and the empty catalog were checked locally only.
- Staff member: checked locally only. No staging account has a `merchants.read`
  grant for a shop it does not own. Earth accepted this when approving production.

## Production scope

- slip-front-end: staging differs from prod by this task only.
- slip-api: staging also holds TASK-VS-119, 122, 129 and a verification
  retention purge, with migrations 094 and 095. Do not merge staging into prod
  for this task. Commit `6c4596a` applies cleanly on prod by itself.
- Earth approved production on 2026-12-16 ("ขึ้น prod เลย").

## Production, 2026-12-16

- slip-api #237 carries `6c4596a` alone: `slip-api-production:191`, 3/3.
- slip-front-end #82: `slip-front-end-production:132`, 1/1.
- After the rollout: no 5xx or ERROR lines, no exclusive plan in the public
  catalog, and the served portal bundle holds the change (ev-004).
- A later full slip-api promotion from staging still merges without a conflict.
- Seen signed in on production on 2026-12-17 with the internal test account:
  its own plan is listed first with the "สำหรับคุณ" label.
- The customer who reported it confirmed seeing the plan (told by Earth,
  2026-12-17).
- On 2026-12-17, Earth confirmed the API channel change-package dialog on
  production and shared a screenshot in the task chat. The 365-day tab is
  active, the Exclusive plan is listed first with the “สำหรับคุณ” badge, and
  its selection control is unchecked.
- Rollback: `slip-api-production:190`, `slip-front-end-production:131`.
