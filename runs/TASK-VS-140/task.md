# TASK-VS-140: Queue worker: drain on shutdown, and no rejection for our own infrastructure errors

slip-api only. Follow-up to TASK-VS-135. (1) On shutdown the queue worker stops claiming and lets jobs in progress finish within a bound that fits the ECS stop timeout. (2) An infrastructure error from VerifyBank, such as a dropped database connection after the bank answered, no longer ends a job as not_verified. Regression test first for each. PR into main; no merge and no deploy.

## Review and merge

- Independent review of PR #241 at 687899d: nothing critical, verdict "with fixes". ef30398 makes the lost-connection test stable on slow machines, adds a test of the drain arithmetic and corrects the shutdown timing in the README. It changes tests and README only.
- Merged to main on 2026-12-18 as a068d70 (head ef30398). Full suite on ef30398: 1101 passed, 0 skipped (ev-003). The merged tree b172b320 passed 1104 tests before the merge.
- Not on staging or production, and neither is approved. Shutdown has not been checked on ECS.

Left open, all older than this task. They change what API clients see, so they need a decision first. A lookup failure before the bank call, a quota or package error after a bank 0000, and bank gRPC Unauthenticated, PermissionDenied, Internal or Unknown all still end FAILED / not_verified.

Rollback: revert ef30398 and 687899d. No migration.
