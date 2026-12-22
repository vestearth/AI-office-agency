# TASK-VS-155: slip-api: return the acquisition channel start date again so the Overview coverage note shows

Earth answered "Yes, open a run" in Claude chat on 2026-12-22, after the
closing check of TASK-VS-119 found the note missing.

## Problem

The admin Overview channel card (TASK-VS-117) shows a note when the range
starts before 2026-12-01, the day signups were first asked for a channel. It
says that earlier accounts are in the "ไม่ระบุ" row. slip-admin reads the date
from `coverage.acquisition_channel_from` of
`GET /v1/admin/users/acquisition-channels`. slip-api e91d674 (2026-12-17)
removed `coverage` from that response as unused, so the note cannot show.

## Scope

- slip-api: the endpoint returns `coverage.acquisition_channel_from` again.
- Only that key comes back. The removed version also returned dates for other
  reports and ran a query on `goose_db_version` for each request; slip-admin
  uses neither.
- No slip-admin change, no migration.

## Acceptance

- A regression test fails without the field and passes with it.
- On staging, a range that starts before 2026-12-01 shows the note, and a
  range that starts on or after that day does not.

## Not in scope

- Merge, staging and production need Earth's go-ahead.

`independent_review` is not declared: AGENTS.md skips it for slip-api PRs until
2026-12-25T15:00Z.

## State (2026-12-22)

slip-api #258 (bdd730a) merged to main (9cf31be) and reached staging via #259
(slip-api-staging:263, staging-sha-18b8060). The note shows for a range that
starts on 1 Nov and stays hidden for one that starts on 1 Dec. Production is
not promoted and needs Earth's approval.
