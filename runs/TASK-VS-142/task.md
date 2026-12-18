# TASK-VS-142: Promote viewsupat's stopped-branch colour and KYC button fixes to staging

Earth asked on 2026-12-18 to put viewsupat's two slip-front-end commits on main (d84dc3b, 7149423) on staging. Not on production.

## Scope

viewsupat's two commits on slip-front-end `main`, promoted as they are:

- `d84dc3b`: a stopped branch card and table row are red (error) instead of
  orange, with the plain "stopped" label. The `packageStopped` text stays in the
  translation files but nothing uses it now.
- `7149423`: the action buttons sit at the bottom of the KYC type choice cards.

## Result, 2026-12-18

- On `7149423`: 305 tests, lint, typecheck and build pass (ev-001).
- #108 merged main into staging as `71bcaf4`; `slip-front-end-staging:199`, 1/1,
  same settings as `:198`, clean start (ev-002). Rollback `:198`.
- Opened on staging, signed in: in shop Test the stopped branch has a red card
  (error background and border) with a red "สาขาหยุดทำงาน" label, and a red row in
  the table view.
- Not seen: the KYC type choice. It only shows for an account with no shop and
  no KYC; the test account has 21 shops.
- Earth accepted staging without the KYC check.
- Not on production.
