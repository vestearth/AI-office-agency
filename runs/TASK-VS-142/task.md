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

## Second promote, 2026-12-18

Earth asked for viewsupat's three commits of the day: `d84dc3b`, `7149423` and
`04b491d` (KYC onboarding empty state and type choice: layout and text wrapping,
CSS only).

- On `04b491d`: 305 tests, lint, typecheck and build pass; Tailwind is 4.3.3 and
  the built CSS has the new `wrap-break-word` class (ev-004). ev-003 is a failed
  run of the same check: a wrong checkout path, nothing ran.
- #109 merged main into staging as `51653ad`. **It also carried `b356b27`**,
  which viewsupat pushed to main at 10:26, between the check and the PR. Earth
  had not named it. The script's guard that main was still `04b491d` did not
  stop it. It changes the hint under "shops that need attention" on the home
  page from the list of shop names to one fixed sentence (th and en added).
- Checked after the fact on `b356b27`: 305 tests, lint, typecheck and build pass
  (ev-005). `slip-front-end-staging:200`, 1/1, same settings as `:199`, clean
  start (ev-006). Rollback `:199`.
- Seen on staging: the home tile reads "มีสาขาภายในบางร้านหยุดทำงานและต้องจัดการด่วน".
  The KYC screens were not opened (the test account has shops).
- Earth decided to keep `b356b27` on staging.
- Not on production.
