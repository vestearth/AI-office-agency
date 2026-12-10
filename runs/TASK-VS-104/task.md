# TASK-VS-104: Admin user Packages tab: package history from branch_package_events (free trial visible)

Opened 2026-12-01 by Earth ("เปิด TASK แก้แบบ A") after QA reported that a user who had
claimed and used the Free Trial package saw no Free Trial row in the admin console
(`admin.up-slip.com`, Users → user detail → Packages tab).

## Root cause (from source, 2026-12-01)

- The Packages tab (`slip-admin` `app/features/users/ui/UserPurchaseHistory.vue`) builds its list
  only from credit-ledger debits: `GET /v1/admin/report-transaction?action=credit_usage`, filtered to
  `package_purchase` / `package_auto_renew` / `package_plan_change`.
- Free packages had no ledger row before `slip-api` `711a777` (on prod in `e4d279e`, 2026-11-05
  11:15 ICT): `debitUserBalanceWithLedger` returned `nil, nil` for price 0, and the table had
  `CHECK (amount > 0)`. Migration `073_free_package_credit_history.sql` only relaxed the check;
  there is no backfill. So every free package claimed before that deploy is invisible in the tab.
- Package history itself is complete in `branch_package_events` (since migration 007, 2026-08-18).
  It is the same table `HasUsedFreePackage` reads, but no admin endpoint exposes it.
- Second defect in the same tab: `planOf()` matches the ledger description ("Package: Essential")
  against the catalog name ("Essential"), so it never matches. "Slip quota bought" is always 0 and
  the "N slips · N days" label never shows.
- Not verified on prod data: the reported user's Free Trial date. The confirming read-only SQL is
  kept outside this public repo.

## Scope

1. `slip-api`: `GET /v1/admin/users/{id}/package-history?start_date&end_date&limit&offset`
   (admin-auth). One row per quota-grant event (`branch_created`, `package_changed`,
   `auto_renewed`) in the range, newest first, with package name/id, channel, quota, duration,
   list price, branch name/code, and the matching ledger debit (action, credits charged, ref/doc
   no) when one exists. Read-only: it must not run the lazy expiry/renewal that the merchant
   history endpoint runs.
2. `slip-admin`: the Packages tab and its CSV block read that endpoint. Summary counts, credits
   spent and slip quota come from it; the Credit transactions tab is unchanged.

Out of scope: the Report → Packages sales report (ledger-based by design), backfilling ledger rows,
any change to the merchant app.

## Acceptance

- A free package claimed with no ledger row (pre-2026-11-05 shape) appears in the endpoint and in
  the tab as a Purchase with 0 credits.
- A free package claimed after 2026-11-05 (0-amount ledger row) appears once, not twice.
- A paid purchase, an auto-renew and a scheduled plan change keep their current kind and the
  credits actually charged (coupon price, not list price), with ref/doc no.
- Two grant events on the same branch package a few seconds apart each match their own ledger
  row.
- "Slip quota bought" equals the sum of the granted package quotas, and rows show
  "N slips · N days".
- Real-PostgreSQL repository tests (18.3) cover the above; each fails when its rule is broken.

## Deploy order and rollback

slip-api first (additive endpoint, no migration), then slip-admin. Rollback: revert the slip-admin
change (the tab falls back to the ledger view); the slip-api endpoint can stay.

## Done

- slip-api SparqLab/slip-api#201 (`da2a310`, branch `task/TASK-VS-104-admin-package-history`):
  `GET /v1/admin/users/{id}/package-history`. The debit is matched by branch package, a −5 s/+2 min
  window and the description `Package: <name>` (or `… (coupon CODE)`), preferring debits stamped
  after the event started. Nearest time alone picked the previous grant's debit in the real
  `Purchase` test: the event is stamped at transaction start and the debit later. Read-only (no
  lazy renewal).
- Review round 1 of #201 requested changes; fixed in `8a10943`:
  - My first claim, that packages before `3cf9efb` charged nothing, was wrong.
    `debitUserBalance` debited the balance with no ledger row (`git show 3cf9efb^`, lines
    238/1083/1129). With no ledger row, credits now fall back to the list price. Coupons only
    arrived in `02c5186` (2026-11-06), so that price is exact.
  - A double-submitted purchase gave both rows the same receipt (reproduced through the real
    `Purchase` path). The debit from the same transaction (`ct.xmin = e.xmin`) now wins, with
    time order as the fallback.
  - The no-renewal test now prices the catalog package, so it also catches a charge.
  - A router auth test was added.
- Tests on real PostgreSQL 18.3: 9 repository tests, 1 service test and 1 router auth test. A
  mutation check broke 9 guards in turn; each broke at least one test, and the files were
  restored byte-identical. The tests also ran 10× with no flake after the review fixes. Full `go build`, `go vet` and `go test ./...` with the
  DSN: green. `ev-001`.
- slip-admin SparqLab/slip-admin#72: the tab reads the endpoint, and quota/period come from each
  row (the catalog-name match is removed). The new node test failed on `main` before the change.
  `node --test` 39/40; the one failure is `package-visibility.test.ts`, which imports `bun:test`
  and already fails on main. Typecheck shows 0 errors and is proven live by a deliberate error.
  Build OK. `ev-002`.
- Local check on seeded data shaped like the QA case: the tab shows Free Trial "50 slips · 30
  days", Purchase −0, two Essential rows at −99, and quota 850. No console errors.

- Merged and on staging (Earth: "รีวิวเสร็จแล้ว merge แล้ว promote ขึ้น staging เลย", authz-001;
  production not covered):
  - slip-api #201 is in main (`68633a8`) and was promoted via #202. The staging tree equals the
    dry-run T1. `slip-api-staging:236` (`staging-sha-157e19b`) is COMPLETED. The boot is clean
    (0 ERROR/panic), and the route answers 401, vs 404 for an unknown path (`ev-003`).
  - slip-admin #72 is in main (`d37f57b`) and was promoted via #73. The staging tree equals T1.
    `slip-admin-staging:117` (`staging-sha-48cfc19`) is COMPLETED, and the served chunk calls
    `/package-history` (`ev-005`; `ev-004` is invalid because of a check-script pipefail bug).
  - Rollback: `slip-api-staging:235`, `slip-admin-staging:116`.

- On prod (Earth: "ขึ้น prod เลย", then chose to include TASK-VS-103; authz-002):
  - slip-api `fa66775..1afecd0` via #203 (tree = dry-run T2). `slip-api-production:181`
    (`production-sha-1afecd0`) is at 5/5. Env and secrets are unchanged; migration 091 ran in
    66 ms. From 11:48 to 12:00Z: 7,571 requests, 0 5xx, 0 ERROR. The route answers 401 (`ev-008`).
  - slip-admin `18a35d9..0bf802b` via #74. `slip-admin-production:102` (`production-sha-0bf802b`)
    is up with env unchanged, and admin.up-slip.com serves the new chunk (`ev-009`).
  - Rollback: `slip-api-production:180`, `slip-admin-production:101`.

- Accepted on prod (operator-attested, 2026-12-01). Earth's screenshot of the reported user's
  Packages tab shows Free Trial (API) and Free Trial Line, both claimed 2026-10-12, before
  `711a777`. Each shows 50 slips · 30 days and −0. Two Essential rows show −99 each. Quota is
  750 and credits spent 198. This confirms the root cause on prod data.
- Worktrees `slip-api-TASK-VS-104` and `slip-admin-TASK-VS-104` were removed at Earth's request.
  The local task branches are kept.

- Closed 2026-12-01 on Earth's word ("ปิดเลย"). All four gates passed. The knowledge closeout
  (scope `verifyslip-admin-package-history`) was routed to capture.

## Follow-ups (outside this run)

- TASK-VS-103 is now on prod, outside its own run's scope: read its allowlist log line after the
  next real top-up confirm.
