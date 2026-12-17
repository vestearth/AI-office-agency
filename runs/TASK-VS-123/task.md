# TASK-VS-123: SPAR-104 R3: bank timeout must not read as a rejected slip in the Queue API

slip-api only. A queue job whose bank call ends in DeadlineExceeded or Unavailable returns FAILED without an outcome that reads as rejected, and takes no quota. Real rejections and bank busy requeue keep their contract. Only additive JSON fields. No schema change. No deploy. Multica SPAR-104. PR targets main.

## Result, 2026-12-17

- Merged as slip-api #229 (7eb34bf). Earth then approved staging and production in chat, which replaces "No deploy" above.
- 53f8afb follows the review: a timeout on our side reads `internal_timeout`, so `bank_timeout` means only the bank call timed out.
- Staging: slip-api #239, `slip-api-staging:256`. Production: slip-api #240, `slip-api-production:195`, 5/5. Rollback `slip-api-production:194`.
- The reproduction fails on main before the fix and passes after it (ev-003).
- 10 minutes after the rollout: 3754 requests, no 5xx or ERROR line (ev-002).

## Not checked

- Whether a queue job failed with one of the new reasons on production.
- Merchants who poll `GET /v1/slips/queue/{id}` were not told that these failed jobs no longer carry `outcome` and `data.status_code`.

## Out of scope

- Other worker failures (bad payload, branch or receiver lookup, quota full, other bank errors) still read `not_verified`.
