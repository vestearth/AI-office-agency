# TASK-VS-130: SPAR-64 step 3 prep: accepted receiver names field in slip-admin

Multica SPAR-64. Uses the API from TASK-VS-129 (slip-api PR 232). Started as an open pull request only; Earth approved the merge and staging on 2026-12-16.

## Scope

Repository: `slip-admin`, branch `feat/TASK-VS-130-receiver-names` from `origin/main` `2770bf1`.
Worktree: `/Users/earth/Documents/GitHub/slip-admin-TASK-VS-130`.

- Settings → platform accounts: see, add and remove accepted receiver names for bank and PromptPay accounts.
- The list marks an active account that has no names.

## Acceptance

- The screen never sends `receiver_name_allowlist` to a slip-api that does not return it.
- A new account number, bank, type or PromptPay number asks the admin to confirm the names again.
- 400 and 409 show a clear Thai message.
- New tests fail first. Tests, type check and build pass. The screen is checked in the built-in browser.

## Decisions

- Names are sent only when they or the receiving account changed. An old form then cannot overwrite names that someone else saved.
- After a 409 for a changed account, the form reloads with the latest version. slip-api would accept a second save of the old form.
- With an empty account list the screen cannot tell which slip-api it has, so it shows the field and sends it only when filled.
- The client does not block an active account without names, because the screen cannot see the switch. It shows a warning, and slip-api answers 400 while the switch is on.

## Result (2026-12-16)

Pull request: https://github.com/SparqLab/slip-admin/pull/101 (`cc500f6`), merged to `main` as `ef04c91` and on staging since 2026-12-16 (PR 102, `slip-admin-staging:153`), and on production since 2026-12-18 (PR 105, see TASK-VS-131). Tests pass (ev-001), type check and build pass (ev-002). `package-visibility.test.ts` needs `bun test`, also on `main`. The repository has no lint setup. The screen was checked in the built-in browser on a local mock with made-up data, at desktop and phone width.

Reviewed in a second session: no blocking finding. The real screen code also passed against local slip-api builds with the review switch on and off, and against the older API.

Seen on staging, signed in by Earth: the account shows its two names; a test name was added, saved and removed, and the original two names are stored again; a duplicate is refused; a new account number asks to confirm the names (cancelled); saving without names is refused with a Thai message. The form fits a phone screen.

Not checked on staging: a PromptPay account, two admins saving at once, and a real slip.

## Known limit

Correction: an outdated form could also pair an old account number with another admin's names. Fixed in TASK-VS-131, on staging since 2026-12-16.

slip-api answers 409 only when two saves overlap. A form left open can still overwrite another admin's edit to fields other than the names.

## Next

- Done on 2026-12-18: production (PR 105) and the switch (TASK-VS-145).
- Staging runs out of database connections during a deploy and when the admin overview loads, because `POSTGRES_MAX_CONNS` is not set there (default 100, the database allows 81). This is older than this change.
