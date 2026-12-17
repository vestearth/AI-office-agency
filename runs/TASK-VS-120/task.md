# TASK-VS-120: SPAR-103 R2: stop a stale KYC draft from clearing submitted

slip-api only. A KYC write from a draft snapshot must not clear submitted status or submitted_at after submit. Document columns update one field at a time. No schema change. No deploy. Multica SPAR-103. PR targets main.

## Result, 2026-12-17

- Merged as slip-api #228 (41bc11d). Earth then approved staging and production in chat, which replaces "No deploy" above.
- Staging: slip-api #239, `slip-api-staging:256`. Production: slip-api #240, `slip-api-production:195`, 5/5. Rollback `slip-api-production:194`.
- The reproduction fails on main before the fix and passes after it (ev-001).
- 10 minutes after the rollout: 3754 requests, no 5xx or ERROR line (ev-002).
- Portal code read on slip-front-end prod: on a 409 it shows a toast and keeps the form open, so the user can submit again.

## Not checked

- No KYC request reached production in that window, so the fix was not seen working on live traffic.
- The portal shows the new 409 text as it comes, in English: "kyc changed since it was read". Read from code, not opened in a browser.
- A file whose write is refused stays in storage, as before this change.
