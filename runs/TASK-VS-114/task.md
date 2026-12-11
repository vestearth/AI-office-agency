# TASK-VS-114: slip-admin Overview: skip the capped slip scan and stop it blocking the page

Earth asked in Claude chat on 2026-12-11 for a frontend fix after noticing that
the Today filter on the System overview loads slowly.

## Problem

Measured on production in the Claude browser on 2026-12-11. After the operator
picks Today, the main requests finish in about 0.65 s. `loadSlipUsage` in
`app/features/overview/ui/OverviewDashboard.vue` then pages
`GET /v1/admin/verifications` 100 rows at a time, one request after another, up
to 4,000 rows. That is 40 requests, about 6.3 s. The page keeps `loading` true
until the scan ends, so Finance and Users cells stay "—".

Today had 365,349 slips, so the scan always hits its cap. A capped scan is
discarded (`complete = false`), and Peak hours shows "Peak hour data not
available". The 6 s produce nothing on production. The scan came from slip-admin
commit `07b9071` (2026-12-11).

## Scope

- Skip the row scan when the period's slip total is already known to exceed the
  scan cap, because its result would be discarded.
- Clear the page `loading` state once the main requests settle. Slip usage keeps
  loading on its own.
- Do not change layout, copy, the cap, or how a complete scan is computed.
- Out of scope: server-side peak-hour and verified-amount aggregates in
  `slip-api`.

## Acceptance

- A regression test fails on the current code and passes after the fix.
- With a total above the cap, the Overview sends no `/v1/admin/verifications`
  list request.
- Finance and Users values render while slip usage is still loading.
- Bun tests, typecheck and build pass.
- On staging, Today and This month load without the 40-request scan and show the
  same numbers as before.
