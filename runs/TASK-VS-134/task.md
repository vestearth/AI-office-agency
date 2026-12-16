# TASK-VS-134: Portal shows an empty package catalog on the first page load after sign-in

Found on 2026-12-16 during TASK-VS-133. Present before that change.

## Problem

Opening `/packages` by URL right after sign-in shows the empty catalog and
"0 branches | 0 packages", although the shop has both. A reload shows them.

## Root cause (slip-front-end, `useMerchant`)

- Server: the shop is picked during the render, but each server `useCookie`
  call returns its own ref, so the page still sees no shop.
- Browser: the new shop cookie changes the data key. During hydration Nuxt
  4.5.2 treats a non-undefined `default` as loaded data and never fetches.
- Sign-in: the flag that binds the shop watchers was in `useState`, so the
  browser received it as set and never bound them. No shop was stored.

## Change

slip-front-end PR https://github.com/SparqLab/slip-front-end/pull/81: one shop ref
and the binding flag per Nuxt app. No API, schema or data change.
Rollback: revert the commit.

## Acceptance

1. The first full load after sign-in shows the real branches and packages.
2. A shop that has none, or an account without a shop, still gets the empty
   catalog.
3. `bun test`, `bun run lint` and `bun run typecheck` pass.

## Checked

- Local production builds, before and after, against a mock API.
- Staging, old code: same mechanism (page rendered without a shop, no branch
  request). The first shop of the account used there has no branches, so the
  wrong numbers themselves were not visible.

## Review and staging, 2026-12-17

- Review: approved. Also tried on local builds: a second shop stays selected
  across pages, deleting the current shop switches to the remaining one, and
  signing out then in with another account leaves nothing behind.
- slip-front-end #83: `slip-front-end-staging:191`, 1/1. Rollback `:190`.
- Without a shop cookie, the server now loads `/packages`, `/branches` and
  `/dashboard` for the shop it picked; before, it loaded them for no shop.
- The corrected counts were seen on local builds only: the first shop of the
  staging account has no branches. Signing out was not tried on staging.

## Seen on staging, not caused by this change

- 17:53:55Z: slip-api-staging logged 12 "claim queue job failed" lines because
  the database had no free connection. This was before the new front-end task
  started (17:55:09Z). slip-api staging does not set `POSTGRES_MAX_CONNS`, so
  its pool may grow to the default 100, while the database allows 81.
  Production sets 80.
- 17:57:23Z: two requests returned 500 within 1 ms, as the test left the page.
  The log gives no cause. The same requests before and after returned 200.

## Production, 2026-12-17

- slip-front-end #84: `slip-front-end-production:133`, 1/1. Rollback `:132`.
  Only `b33176f` was new, and the merged tree equals staging.
- Settings are unchanged from `:132`, and the served bundle holds the change.
- 19:17Z to 19:31Z: 61 front-end requests with no 4xx or 5xx; slip-api had no
  5xx and no ERROR lines.
- Signed in, with no shop cookie: the first load of `/packages`, `/branches`
  and `/dashboard` loads data for the shop the portal picked. A shop with one
  branch and two plans shows those counts after a full page load.
- The first shop of that account has no branches, so a non-zero count on the
  very first load was seen on local builds only.

## Not done

- The hydration mismatch that remains on `/packages` comes from the package
  detail panel and is also present on the old code.
- slip-api staging still has no `POSTGRES_MAX_CONNS`; that is separate work.
