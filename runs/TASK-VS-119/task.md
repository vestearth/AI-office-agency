# TASK-VS-119: Overview signup funnel by acquisition channel (slip-api endpoint + slip-admin card)

Earth asked in Claude chat on 2026-12-14 for the new-signup funnel of the
month, then answered "Yes, open a run" to adding a funnel-by-channel view to
the admin Overview. Follows TASK-VS-117 (the acquisition channels card).

## Why

A read-only check of prod admin APIs for 1–14 Dec showed most new signups
never create a shop, and only a few reach a slip check or a paid package.
The admin API could not split those steps by acquisition channel: the users
list does not return the channel.

## Scope

- slip-api (SparqLab/slip-api#224, branch `feat/TASK-VS-119-signup-funnel`):
  `GET /v1/admin/users/acquisition-channels` adds `shop_count`,
  `branch_count`, `slip_check_count` per channel. Each step counts a signup
  in the window once, only when it happened before the window's end (the same
  end as `paid_buyer_count`). A shop deleted later still counts. A slip check
  is any `verifications` row, any status. Additive fields; no schema change.
- slip-admin (SparqLab/slip-admin#98, same branch name): new
  `OverviewSignupFunnelCard` under the channel card on Overview → ผู้ใช้.
  Five step tiles with share of signups, drop from the step before and the
  biggest drop marked; a per-channel table. Older API → steps show "—" and a
  note.

## Acceptance

- Step counts match the API on staging for a recent range and for a range
  that starts before 2026-12-01.
- The card renders at 375px and desktop without page overflow.
- Deploy order: slip-api before slip-admin (slip-admin alone shows the note).

## Not in scope

- Package start as a step: every branch gets a package on creation, so it
  repeats the branch step.
- Production promotion: needs Earth's approval.

## Hold (2026-12-14)

Earth: the card is not confirmed by UX/UI yet. slip-admin #98 is back to
draft and must not merge until UX/UI signs off. slip-api #224 is additive
(no UI) and may ship on its own with Earth's go-ahead.

slip-api #224 reached staging via #227 (staging-sha-66da888, 2026-12-14).
Earth then held the whole run: no prod promotion of slip-api, and #98
stays draft, until UX/UI approves the card.

## UX/UI decision (2026-12-19)

UX/UI asked, via Earth, to keep the existing Overview for now: the funnel
card is new UI that did not come from their design. slip-admin #98 stays an
unmerged draft. Checked the same day: the card is not on slip-admin main,
staging or prod.

The slip-api fields this card needs are gone. #224 reached prod with a
staging to prod merge on 2026-12-17 (23cd01c), then slip-api e91d674 removed
shop_count, branch_count and slip_check_count as unused. They are absent from
main, staging and prod. TASK-VS-143 restored only the paid buyer count and
rate. Picking this card up again needs a UX/UI design first, then the API
fields again.

Earth confirmed on 2026-12-19 that this covers the funnel card only. The
TASK-VS-117 channel card on prod stays as it is.

## Closed without the card (2026-12-22)

Earth: the funnel is not being added for now, close the PR. slip-admin #98
was closed unmerged. Its branch feat/TASK-VS-119-signup-funnel (2388837) is
kept on GitHub, so the PR can be reopened.
