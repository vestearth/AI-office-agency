# TASK-VS-131: SPAR-64: stop an outdated platform account form from mixing receiver names

Multica SPAR-64. Follow-up to TASK-VS-130, from the independent review of slip-admin PR 101 that Earth asked for on 2026-12-16. The review finished after PR 101 was merged and on staging.

## Problem

A form opened before another admin saved could put the old account number back while slip-api kept the new names. The result is one account with another account's names, with no prompt and no error. With the review switch on, real slips would then wait in the queue. TASK-VS-130 said that names were safe from this. That was wrong.

## Scope

Repository: `slip-admin`, branch `fix/TASK-VS-131-outdated-account-form` from `origin/main` `ef04c91`.
Worktree: `/Users/earth/Documents/GitHub/slip-admin-TASK-VS-131`.

- Read the account again before a save. If it changed or is gone, send nothing and show the latest version.
- Update the list row right after a save.
- Send exactly what was confirmed, name the new account in the dialog, and lock the form while it is open.
- Reload instead of asking for a name when the form has names and slip-api says they are missing.
- Remove every space and dash from a PromptPay number before it is sent.

## Result (2026-12-16)

Pull request: https://github.com/SparqLab/slip-admin/pull/103 (`1a97880`), merged to `main` as `bfd49e9` on 2026-12-16 at Earth's request. The merged tree equals the tested tree. Promoted to staging by PR 104 (`57c2e8a`) on 2026-12-16; `slip-admin-staging:154` runs that image and is healthy. Rollback: `slip-admin-staging:153`. On production since 2026-12-18 (below). Tests pass (ev-003), type check and build pass (ev-004). Screen checked in the built-in browser on a local mock.

The independent reviewer approved the first commit (`74d5283`) with four notes. The second commit fixes them, with tests. PR 104 says that commit was also reviewed before the promotion, with no blocking finding; that review was done in the SPAR-64 closeout session. The main note: another account opened behind the confirm dialog could receive the confirmed number and names.

Checked on staging with the real slip-api (ev-005), in two windows: two saves from an outdated form, one with a new account number, were refused, and the form reloaded with the latest version. slip-api logged only the two intended writes. The account is back to its original names and number.

Not checked: a PromptPay account or a deleted account on staging, and whether any stored PromptPay number has an unusual space.

## Known limit

A save by someone else between the check and the save is still missed. Closing that needs slip-api to accept the `updated_at` that the form was opened with.

## Production (2026-12-18)

Earth said "ขึ้น production เลย". PR 105 (https://github.com/SparqLab/slip-admin/pull/105) took PR 101 and PR 103 to `prod` as `fcee79e`, with no other commits. The merged tree equals the staging tree (`b59099b`).

- Before the merge, on `57c2e8a`: type check and build pass. `npm test` passes 97 of 98; `package-visibility.test.ts` imports `bun:test`, fails under node on the old `prod` too, and passes with bun.
- Live: `slip-admin-production:136`, image `production-sha-fcee79e`, 1 of 1 task. Only the image changed from `:135`. Clean start, the login page answers 200, and the served code contains the names field (ev-006).
- Rollback: `slip-admin-production:135`.
- The review switch went on about two hours earlier the same day (TASK-VS-145). Nobody has opened the names screen on production yet.
