# TASK-VS-148: LINE Up-Slip Bot and package charges must stop when the owner is suspended or the shop is closed

slip-api only. Found 2026-12-18 while answering what a ban or a closed shop does to users; Earth approved the fix in chat the same day. (1) The platform LINE bot (1:1 and group) keeps verifying slips and using quota when the owner account is suspended or the merchant is inactive, because requireUserBranch/requireGroupBranch read only branch.status. (2) A suspended owner is still debited when auto_renew_on_quota_exhausted renews on that path. (3) A closed shop or branch with a pending plan change is still charged at expiry, and a shop closed through the admin API keeps auto-renew on. Regression tests fail first. PR into main; no merge and no deploy.

## Done (2026-12-18, commits `2a43c20` and `4d7aab0`, merged to main as `7632618`)

- LINE: `requireOpenShop` reads the merchant and owner status for 1:1 chats, groups and new
  links. A closed shop or suspended owner gets one neutral card ("ร้านปิดใช้งาน"); the bank is
  not called and no quota is used. A failed status lookup asks the user to retry and does not
  verify. Cost: two primary-key reads per platform-bot event.
- Charges: `renewalBlockedByBranch` blocks every status except active for branch and merchant,
  so renewals and pending plans do not charge at expiry. This also covers shops closed before
  the fix and shops closed through the admin API. The quota-exhausted path uses the same reason
  and also covers a suspended owner. `AssertQuotaAvailable` refuses before the bank call.
- No migration, no API contract change, no change to reopening: an unexpired pending plan still
  applies after the shop reopens.

## Expectation changed

`cron on paused branch still renews` (TASK-VS-082, recorded there as "unchanged" and left open
for Earth) now expects no charge. Reason: Earth's go-ahead on 2026-12-18, and the portal tells
the owner that renewal stops while a branch or shop is closed.

## Review

Independent review, two rounds, both approve with nits. Round 1 (`2a43c20`) found two small bugs,
fixed in `4d7aab0`: a group on a shop LINE OA used the OA's own branch when the linked shop's
status could not be read, and the renewal top-up estimate still counted closed shops. Round 2
(`4d7aab0`) found nothing that blocks the merge. Optional notes left as they are: the wrong card
when a chat links again, or sends an unreadable image, during a failed status lookup; no separate
test for a failed owner lookup in the shop OA group case; a bind QR is used up before the check.

## Evidence

- ev-001: the new tests fail on `origin/main` (exit 1). ev-002: vet. ev-003: full suite, exit 0,
  on an empty PostgreSQL 16 with all four test DSNs set (verbose run: 1135 pass, 0 fail, 0 skip). Those two ran on
  `2a43c20`. ev-004 (vet) and ev-005 (full suite: 1141 pass, 0 fail, 0 skip) ran on `4d7aab0`.
- On the shared local `slip_repository_test`, `TestBankFlowFirstPageCanUseNativeUUIDIndexOrder`
  fails on `origin/main` as well; it passes on the empty database.

## Completeness check (2026-12-18, staging tree `1a85922`, ev-007)

Eight paths were run against an open shop, a suspended owner, a closed shop and a closed branch,
on real repositories and PostgreSQL with a fake bank.

- Closed in all three states: API key, shop LINE OA, buying a package, the quota precheck with the
  quota used up, and expiry with auto-renew and a pending plan. The bot, the quota-exhausted charge
  and the top-up estimate are covered by the 46 patch tests and subtests, which pass.
- Reopening does not charge by itself. The expired package keeps its pending plan, and buying again
  works.
- Still open in all three states at that time: the manual check debits 0.50 credit, and a slip or a
  batch queued before the closure reaches the bank and uses 1 quota. The second part below closes both.
- Reach of the manual check: no screen in slip-front-end `origin/prod` (`ace01ba`) calls
  `POST /v1/verifications/manual`, and prod logged no request to it in 7 days. The portal's own
  verify button uses the branch API key and already refuses a closed shop or branch.
- Dry run into prod: tree `1a85922`, the same as staging, 13 files, no migration or config change.

## Second part: the manual check and the queue (2026-12-19, `fd8bf81` and `e93b5e3`)

Earth chose to fix the two open paths before prod ("แก้ 2 ทางก่อน", 2026-12-18).
PR into main: https://github.com/SparqLab/slip-api/pull/252.

- `BranchRepository.IsOpen` is one query with the same three statuses as `FindByAPIKey`. A test
  compares the two for nine states.
- Manual check: 403 `shop is closed` and no debit while the shop or branch is closed, for the owner
  and for staff, and for staff while the owner is suspended. A suspended owner's own token was
  already refused with 401.
- Queue: a slip queued before the closure ends before the bank call, `FAILED` without an outcome and
  `failure_reason=shop_closed`. A batch item ends `skipped` with `reason=shop_closed`. No quota and no
  webhook. A result the bank had already given is still delivered.
- A status that cannot be read is an error, not a closed shop: a single slip runs again (5 runs at
  most), a batch item ends `verification_failed`.
- Left as it is: a shop that closes while the bank call is running still uses quota for that slip.
- No migration and no config change.

Review: independent, two rounds. On `fd8bf81`: approve with nits, no bug found; the four nits were
wrong or missing text. `e93b5e3` fixes three of them in README and Postman and changes no Go file; the
fourth, the rollback note, was fixed in the PR body. On `e93b5e3`: nothing to change in the commit, one
more sentence corrected in the PR body.

Evidence: ev-008 and ev-009 are the new tests failing on main's code (`e4ac75d`); ev-008 stopped
early on a panic in a test fake, ev-009 is the complete run. On `e93b5e3`: ev-010 vet, ev-011 full
suite on an empty PostgreSQL 16 with all four test DSNs (1255 pass, 0 fail, 0 skip). ev-012 repeats
the completeness check on the same Go code: 32 results, nothing taken in any closed state. Breaking
the fix in ten ways, one at a time, made the tests fail each time (run by hand, not recorded).

Image rollback: versions before TASK-VS-147 do not know the newer queue reasons and show a stored
`shop_closed` job as 422 `rejected`. A shop can see that only after it is open again. The other
TASK-VS-147 reasons look the same there, and an open shop sees them at once.

## Closing a shop: branches and auto-renew (checked 2026-12-21, on the code of prod `06bc4f1`)

Earth's requirement: when a shop is closed, its branches must read as temporarily closed and auto-renew
should be off. Run through the real services on a temporary PostgreSQL 16 (closed and reopened by each side):

| Closed by | Branches after the close | Auto-renew after the close | After reopening |
|---|---|---|---|
| Portal, `PUT /v1/merchants/{id}` | still `active` | off on every package | stays off |
| Admin API, `PUT /v1/admin/merchants/{id}` | still `active` | still on | on, renews again |

- The branch and package pages of the portal read only the branch status, so they show an open branch
  while the shop is closed. Only the shop card on the home page says the branches are paused.
- Auto-renew can be switched on again while the shop is closed (`UpdateMine` has no check), although the
  close dialog says it can be managed after the shop reopens.
- No charge while the shop is closed in any of these cases: the first part of this task blocks renewal.
- The admin site has no button that closes a shop; the gap is reachable only by calling the API.
- Closing a single branch already turns auto-renew off on both sides.
- Constraint for a fix: the portal sends the branch status it read with every branch save, so answering
  `inactive` for a closed shop must not let a save store that status. Branches the owner closed before
  must stay closed when the shop reopens.

Fixed in the third part, below.

## First part on prod (2026-12-21, PR 253, `ca13214..06bc4f1`)

- Earth's go-ahead ("ขึ้น prod ก่อน", 2026-12-21) covered what staging ran: this task's first part and
  TASK-VS-140. https://github.com/SparqLab/slip-api/pull/253 merged 03:20:06Z; the merged tree equals
  the dry run `1a85922`. "Deploy PRODUCTION" run 50720433155 succeeded.
- `slip-api-production:200`, image `production-sha-06bc4f1`, 3 of 3 tasks since 03:29:51Z. Env and
  secrets unchanged from `:199`. Rollback: `slip-api-production:199`.
- Twelve minutes after the switch (ev-016): 3,162 requests, 0 5xx, 0 ERROR lines, p95 530 ms. The
  twelve minutes before the deploy: 3,192 requests, 0 and 0, p95 539 ms.
- ev-015 is the same check with the same numbers but exit 1. The script stopped before its verdict
  because its own summary file had no newline at the end; ev-016 is the rerun with that fixed.

## Third part: closing a shop closes its branches (2026-12-21, slip-api PR 254 and slip-front-end PR 111)

Earth approved the fix in chat ("แก้เลย", 2026-12-21).

- While a shop is closed, every branch answer shows `inactive`, and `closed_by_shop: true` marks the
  branches that open again with the shop. The stored status is not changed.
- Saving a branch of a closed shop keeps the stored status; opening one is refused with 403.
- Closing a shop through the admin API turns auto-renew off, as the portal does. Switching it on while
  the shop is closed is refused with 403; switching it off is allowed.
- slip-front-end has to ship first. Its home card counts quota only for branches that are not closed,
  so without the change a closed shop would say that 0 checks are on hold.
- slip-front-end no longer sends the branch status when it saves settings or IPs. A page opened while the
  shop was closed would otherwise close the branch for good when saved after the shop had reopened.
- The reopen dialog leaves out branches the owner had closed, and the portal says to open the shop first
  when the API refuses because the shop is closed.
- No migration and no config change.

Evidence: ev-013 is the new API tests failing on main's code (`4ea3f5f`). ev-014 is vet, build and the
full suite at `fc3103e` on fresh PostgreSQL 16 databases. ev-020 is the portal's 317 tests, ESLint on the
changed files and typecheck at `486d17e` (ev-017, ev-018 and ev-019 are the same check on the earlier
commits `c6afcd0`, `affecac` and `92e223e`). Taking out 15 parts of the API change and breaking 7 parts of
the portal change, one at a time, made a test fail each time (run by hand, not recorded). Not seen on
screen with a real closed shop.

Review: independent, two rounds, both PRs end at approve with nits. Round 1 asked for changes in the
portal (the out-of-date page, the missing message, the reopen dialog); `affecac` fixed them. `affecac`
also saved renewal before cancelling a queued plan, which could charge that plan when the package had
just expired; `92e223e` put the order back, and round 2 confirmed it against the API. `486d17e` came after
round 2 and changes one test file only.

Left as it is, none blocks:
- Closing one branch while its shop is closed answers 200 but is not stored.
- A closed shop can still issue a LINE bind QR; scanning it is refused.
- A queued plan survives closing the shop, and is charged at expiry after a reopening even with auto-renew
  off. Earth has not decided on this.
- Shops closed before this fix may still have auto-renew on. Not counted on prod.
- `TestBankFlowFirstPageCanUseNativeUUIDIndexOrder` failed in 2 of 6 repository runs on this branch and in
  0 of 5 on main. It checks a query plan in code this change does not touch.

## Second and third parts on staging (2026-12-21, slip-front-end PR 112 and slip-api PR 255)

On Earth's go-ahead, portal first. Both merged trees equal their dry runs; env and secrets are unchanged.

- Portal: `slip-front-end-staging:201`, image `staging-sha-29d1b5a` (ev-021). Rollback: `:200`.
- API: `slip-api-staging:261`, image `staging-sha-71ad8ea`, clean boot, migrations 098, 099 and 100 applied
  in 57, 6 and 9 ms (ev-022). Rollback: `:260`, which ignores the new columns. This also put TASK-VS-144,
  TASK-VS-146 and TASK-VS-147 on staging.
- Tried in the portal on test shop 000019 (3 branches: one open with auto renew on, one closed by hand first,
  one with an expired package):
  - Closing the shop: all 3 branches read as temporarily closed on the shop, branch and package screens, both
    auto renew switches went off and the credit needed for the next renewal went from 99 to 0.
  - Shop closed: switching auto renew on and opening a branch were both refused with the message to open the
    shop first (API: 403 `shop is closed`, ev-023).
  - Shop reopened: the open branch came back, the branch closed by hand stayed closed, auto renew stayed off.
  - Put back afterwards: that branch open, both auto renew switches on, wallet still 30 credits.
- Found, not caused by this change: loading the page of a closed branch directly (or refreshing it) shows the
  text "closed" in a green badge with the status switch on. From the branch list it is right. A branch closed
  by hand does the same, and this change does not touch that code. Fixed below.
- Not tried on staging: a slip check with the API key of a closed shop, the manual check, the queue, LINE,
  closing from slip-admin, and a queued plan.

## Branch status after a page refresh (2026-12-21, slip-front-end PR 113, `8f5ab24` and `e84c342`)

- Cause: the server renders the branch page once, after the data arrives, but `useBranchDetail` copied the
  branch status, the quota alert and the receiver check from the data with a watch. On the server that watch
  only runs before the data is there, so the server always sent "open", "off" and "off", and production Vue
  does not repair a badge colour or a switch afterwards. TASK-VS-006 fixed the auto renew switches the same way.
- Fix: the three values are read from the loaded branch; a change made on the page is kept until the branch is
  loaded again. A failed reload empties the data, so the last known values stay (`e84c342`).
- Tests: `tests/branch-detail-first-render.test.ts` fails on the code before the fix (ev-024) and passes after
  it; 325 portal tests, ESLint on the changed files and the typecheck pass (ev-026; ev-025 is the same check
  before `e84c342`). Nine broken versions of the fix are all caught.
- Seen in a production build with a mock API: refreshing a closed branch went from a green badge with the
  switch on to a grey badge with the switch off; the quota alert and the receiver check, saved as on, went
  from off to on.
- Review: independent reviewer, two rounds. The first approved with nits and found that a failed reload
  showed a closed branch as open; corrected in `e84c342`. The second approved `7c28d42..e84c342` with no findings:
  1,500 random sequences of reloads, saves and toggles behaved as on `main`.
- https://github.com/SparqLab/slip-front-end/pull/113 merged into `main` as `6fc974f` on Earth's go-ahead (2026-12-21 05:28Z). The merged tree equals the
  tested tree of `e84c342`. On staging (PR 115) and prod (PR 116) since 2026-12-21.

## Buy button and allowed IPs (2026-12-21, slip-front-end PR 114, `b088e5f`, `6df135b`, `4479317`)

Found by the review of PR 113, on prod before this task. Earth asked to fix both before staging.

- Buy button: on the API or LINE tab of a branch without that package, a refresh left the button disabled, even
  after picking another package. A watch preselected the package, the same server-render cause as above. The
  selection is now worked out from the catalog (`usePackageChoice`). A pick now survives switching the duration
  tab, and a reloaded catalog can change a default that the customer did not pick.
- Allowed IPs: saving the settings and opening or closing a branch sent the IP list on the page. After a failed
  reload that list is empty; slip-api stores it and refuses every API key request of the branch. Only the IP
  dialog sends the list now. slip-api on prod and `main` keeps the stored list when none is sent.
- Tests: fail on the code before the fix (ev-027); 334 portal tests, ESLint and typecheck pass at `4479317`
  (ev-029). Broken versions of the fixes are all caught.
- Seen in a browser with production builds and a mock API: the button went from disabled to opening the order of
  the picked package; closing and reopening a branch while reloads fail wiped the list before and keeps it now.
- Review: independent reviewer approved `6df135b` with nits. `4479317` adds only the test the review asked for.
- https://github.com/SparqLab/slip-front-end/pull/114 merged into `main` as `0e48fbb` on Earth's go-ahead
  (2026-12-21 05:45Z). On staging (PR 115) and prod (PR 116) since 2026-12-21.
- Not known: whether a shop on prod has lost its IP list this way. Not checked.

## Refresh fixes on staging (2026-12-21, slip-front-end PR 115, `e07b780..b26db54`)

- Earth's go-ahead ("ขึ้น staging", 2026-12-21) covered `main` at `0e48fbb`: PR 113 and PR 114 only.
  https://github.com/SparqLab/slip-front-end/pull/115 merged 05:48Z, tree `e9f53dc` equal to `main`.
- `slip-front-end-staging:203`, image `staging-sha-b26db54`, env and secrets unchanged from `:202`, no error
  line since the start (ev-031; ev-030 failed on a too wide search in the check itself, not on the site).
  Rollback: `slip-front-end-staging:202`.
- Seen on the test shop after a refresh. LINE tab of 193525: the buy button was disabled before the deploy and
  works now, also after picking another package; nothing was bought. Branch 364449, closed for the test: grey
  badge and switch off. It was opened again and reads as before; wallet still 30 credits.
- slip-api staging answered no 4xx or 5xx between the deploy and 05:56Z.
- Not tried on staging: keeping a filled IP list, because the two branches opened there have none. The served
  code sends the list from the IP dialog only (ev-031), and the local browser trial covered the case.

## Portal on prod without Thanwa's commits (2026-12-21, slip-front-end PR 116, `ace01ba..8848ecf`)

- Earth first said "ขึ้น prod". Stopped before any PR: `523c383`, already on staging, had been summarized by its
  title only. Its new sign-up page does not send the first and last name, which slip-api on prod (`06bc4f1`), staging
  and `main` requires (`newRegisteredUser`; read in the code, not tried), and it opens top-up and shop creation
  before KYC approval, while slip-api on prod still refuses the shop. Earth then chose "แยกงาน Thanwa ออก".
- `b0f9521` reached staging in between. It sends a business type but still no name; left out as well.
- Release branch from `prod`: merge of staging at `29d1b5a`, then the five commits of PR 113 and PR 114 cherry-picked
  with `-x`. Tree `1e782ac` equals the dry run. It holds PR 111, 113, 114 and four layout commits by viewsupat;
  sign-up, payment, profile, shop and workflow files are as on prod. A later staging to prod merge gives exactly
  the staging tree, so the two commits still arrive.
- Before the merge: 334 tests, ESLint on the whole repo, typecheck and production build pass (ev-032). In a browser with
  a mock API: sign-up keeps its name fields, a closed branch reads closed after a refresh, the buy button works.
  slip-api on prod keeps the stored status and IP list when they are not sent (read in the code).
- https://github.com/SparqLab/slip-front-end/pull/116 merged 08:58Z, pinned to `8eac616`, CI passed.
- `slip-front-end-production:139`, image `production-sha-8848ecf`, serving alone since 09:05Z; of 24 settings only the
  image differs from `:138` (rollback). Pages answer, the served code sends the IP list from the IP dialog only, sign-up
  still asks for the names, one log line and no error (ev-033). Sign-up and login pages opened in a browser, no console error.
- Not proven yet: no customer request reached the shop and branch routes of slip-api between the switch (09:04Z) and
  09:05Z, so the absence of errors there says nothing. In the 30 minutes before the merge there were 7, none 5xx.
  Not tried signed in on prod, and no filled IP list was tried outside the local mock.

## Preparing slip-api for prod (2026-12-21, read only, nothing merged or deployed)

Earth: "เตรียม slip-api ขึ้น prod". Prod runs `06bc4f1` (`slip-api-production:200`, 3 of 3), staging `2555689`.

- Staging to prod now carries more than this task: VS-144, VS-146, VS-147, parts 2 and 3 of VS-148, and four commits by
  watcharapol-spl from PR 234 (`4683228`, `beb7a99`, `49c992b`, `00fd992`), merged into `main` without a review and put
  on staging at 06:36Z. Those four remove the KYC check for creating a shop or a branch, reword the welcome email and the
  LINE steps, and give a top-up its document by KYC: company `WHR` (withholding refund confirmation), person `INV` (tax
  invoice), no approved KYC `REC` (plain receipt). Prod gives every top-up an `INV` tax invoice today.
- The portal code on prod has no rule for the new numbers: `REC` and `WHR` top-ups are still treated as the "receipt / tax
  invoice" sheet with a VAT split, while the email for the same number is a plain receipt or a withholding confirmation
  (mapping run on the prod files; the PDF itself was not opened).
- Two candidate sets, both merge without a conflict: all of staging, tree `7027486`; or staging as of `71ad8ea`, without
  the four commits, tree `d148d2f`. Staging served `71ad8ea` from 04:41Z to 06:39Z. A later staging to prod merge
  still brings the four commits.
- Build, vet and the whole suite on fresh PostgreSQL 16: 1271 tests on `7027486` (ev-039), 1268 on `d148d2f` (ev-038),
  0 failed and 0 skipped. ev-034 to ev-037 failed on my test setup (no database server, missing `slip-contracts` folder,
  database names the tests refuse), not on the code.
- Migrations 098 to 100 only add columns, without a table rewrite. Staging: 57, 6 and 9 ms. Row counts on prod are not
  readable. Rollback: the code on prod passes its 861 repository and service tests on a database already at version 100
  (ev-040), so `slip-api-production:200` can come back without a goose down.
- No new setting; workflow, task definition and Dockerfile unchanged. `PAYMENT_RECEIVER_NAME_REVIEW` is on in prod, so
  keeping slip photos (VS-144) starts at once there.
- The prod bucket has no lifecycle rule for `private/topup-slips/`; the staging bucket has one (90 days). The CDN can
  read `public/` only in both. The rights of the app's storage user cannot be read with our profile (AccessDenied), and
  staging holds no photo yet.
- Staging proves the boot and the closed-shop paths only: since 06:39Z 3048 requests, all 200, but no top-up, no queued
  slip and no batch.

## slip-api on prod without watcharapol's commits (2026-12-21, slip-api PR 256, `06bc4f1..80cd795`)

- Earth read the summary above and chose "แยก 4 commit ออก".
- https://github.com/SparqLab/slip-api/pull/256 merged 10:02Z, pinned to `d518feb`: `prod` at `06bc4f1` plus staging at
  `71ad8ea`. The merged tree is the tested tree `d148d2f`. It holds VS-144, VS-146, VS-147 and parts 2 and 3 of VS-148.
  `4683228`, `beb7a99`, `49c992b` and `00fd992` are not in it.
- `slip-api-production:201`, image `production-sha-80cd795`, 3 of 3, serving alone since 10:05Z. 28 settings unchanged
  from `:200` (rollback; the new columns can stay). Migrations 098, 099 and 100 took 47, 4 and 6 ms at boot.
- 12 minutes after the switch (10:05:20Z to 10:17:20Z, ev-042): 3225 requests, 0 5xx, 0 ERROR lines, p95 542 ms; 3035 requests and 538 ms in the 12 minutes before the merge. ev-041 is the same check over the first 7.5 minutes. The check failed on the old version, as it should.
- Verify answered 422 for 2.59% of the calls in those 12 minutes; six windows of the old version read 2.21% to 2.99%.
- Not proven on prod: no top-up, no batch, no queued slip and no closed-shop request in that window. Whether S3 takes the
  photos is still open.
- Check of 2026-12-22 (10:05Z to 03:18Z, 17 hours, ev-043): the only 5xx are 20 "bank verifier unavailable" on verify; the bank
  service logs give `bank_network` for the ones traced (16:13 to 16:17Z), and the 17 hours before the deploy had 47. Shop and branch pages answer 200, one shop was
  created, the portal log holds no error. Still no top-up, no queued slip and no closed shop, so those stay unproven.
- 90-day rule for the prod bucket: `add-topup-slip-expiry.sh` in this folder (on this Mac only, not tracked) adds it and keeps the two rules that are there. Tested
  against a fake S3 (refused, lost write, repeat, conflicting rule); only the read-only preview ran on the real buckets. The
  result equals the staging rules. Applied to the prod bucket on 2026-12-22 03:23Z on Earth's go-ahead ("รันให้เลย"), with the
  `vestearth` profile; read back: the new rule is there and the two earlier rules are unchanged (ev-044). This corrects the
  VS-144 note that this profile cannot set it. The prod folder held no photo then.

## Pending

- Handed to a new session on 2026-12-22 (Earth: "handoff ไป session ใหม่ได้เลย"): a read-only review of the six commits held
  back from prod (slip-api PR 234, and `523c383` and `b0f9521` in slip-front-end). The next staging to prod merge has no
  conflict in either repo (dry run), so nothing technical stops those commits from shipping with it.
- Left in this run: the prod check on 2026-12-28 (`check_after`) and the `knowledge_closeout` gate.
- Removed on 2026-12-22 on Earth's yes ("ลบได้เลย"): both worktrees and all nine branches of this task, local and on GitHub. Every
  commit is still in the history of `main` or `prod`. Tips, to restore one with `git branch <name> <sha>`:
  - slip-api: `fix/…-closed-shop-line-charges` `4d7aab0`, `fix/…-closed-shop-queue-manual` `e93b5e3`,
    `fix/…-shop-close-branches` `fc3103e`, `release/…-production` `cc0c1b0`, `release/…-production-2` `d518feb`.
  - slip-front-end: `fix/…-branch-refresh-actions` `4479317`, `fix/…-branch-status-refresh` `e84c342`,
    `fix/…-shop-closed-branches` `486d17e`, `release/…-production` `8eac616`.
- `523c383` and `b0f9521` (Thanwa) are on `main` and staging, not on prod. Before they ship, slip-api has to accept a
  sign-up without first and last name, and Earth has to decide whether top-up without an approved KYC is intended.
  By the code, email sign-up on staging has the same mismatch now; not tried.
- Small display faults found by the reviews, already on `main` before this task, not fixed:
  - After saving the quota alert or the receiver check, saving an allowed IP shows the old value until a refresh.
  - The quota bar of the API and LINE tabs can differ from its text when the two sources differ.
  - Package page: when the first row is a LINE package, the quota bar keeps 3 grey segments after a refresh.
  - Package lists: "not enough credit" can stay after a refresh when the balance in the cookie is out of date.
- https://github.com/SparqLab/slip-front-end/pull/111 merged into `main` as `045bccf` and
  https://github.com/SparqLab/slip-api/pull/254 as `548dd4a` on Earth's go-ahead (2026-12-21 04:22Z). The
  merged trees equal the tested trees of `486d17e` and `fc3103e`. Both on staging and prod since 2026-12-21
  (PR 116 and slip-api PR 256).
- watcharapol's four commits (slip-api PR 234) are on `main` and staging, not on prod. The next full staging to prod merge
  brings them. Before that: a review, a decision on creating shops without KYC, a yes from accounting on the `WHR`, `INV`
  and `REC` documents, and portal pages that match them.
- S3 rights for `private/topup-slips/` are not proven. If S3 refuses, the top-up goes on without the photo.
- https://github.com/SparqLab/slip-api/pull/252 merged into `main` as `4ea3f5f` on Earth's go-ahead
  (2026-12-18 21:11Z), after Earth read the summary. The merged tree `481a843` is the tested tree of
  `e93b5e3`. On staging and prod since 2026-12-21.
- https://github.com/SparqLab/slip-api/pull/249 merged 2026-12-18 on Earth's go-ahead.
- Staging since 2026-12-18 10:29Z on Earth's go-ahead (PR 250, `15bed4d..c3fcacf`, together with
  TASK-VS-140): `slip-api-staging:260`, image `staging-sha-c3fcacf`, tree equal to the dry run
  `1a85922`, no migration, env and secrets unchanged from `:259`, clean boot (ev-006). Rollback:
  `slip-api-staging:259`. The LINE behavior itself has not been tried on staging: staging
  logged no LINE webhook request in the 7 days before (52,939 requests read), so it needs a
  test LINE OA pointed at staging first.
- Not seen in a real LINE chat. The number of affected shops on prod is unknown.
- slip-front-end (not in scope): the suspension page says the API answers 403; it answers 401.
