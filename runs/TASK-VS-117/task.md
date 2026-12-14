# TASK-VS-117: slip-admin Overview acquisition channels card: buyer bars, coverage note, label fixes

Earth asked in Claude chat on 2026-12-14 to review the Overview → ผู้ใช้ →
"ผู้ใช้รู้จักเราผ่านช่องทางไหน" card (Data and UI) against a design mockup,
then "เปิด run แล้วแก้เลย".

## Review findings (production, 1–14 Dec 2569)

- Data is right: `GET /v1/admin/users/acquisition-channels` signup total
  equals `users/summary` for the range. Paid buyers are 0 in every channel, and
  `package-sales/summary` for the same range has no new purchases (renewals
  only), so the zeros are real.
- The API sends `coverage.acquisition_channel_from` (2026-12-01); the UI ignores
  it. A range that starts earlier shows every channel at 0, with older signups
  under "ไม่ระบุ" and no explanation.
- Paid buyers are counted up to the range end, so short ranges understate the
  rate. The card does not say so.
- UI: the "ช่องทาง" tile counts channels with 0 signups; long channel names
  truncate at 112px; the sort buttons look like column headers; rates show one
  decimal while the top tile shows whole percent.
- Mockup: the "ยอดสั่งซื้อสูงสุด" tile picked the best rate, not the most
  buyers; channel names (LINE, no TikTok/ChatGPT) and "อื่นๆ / ไม่ระบุ" do not
  match the signup answers in slip-api `models/acquisition.go`; no period shown.

## Scope (slip-admin only, no API change)

- Card layout follows the mockup: tiles สมัครใหม่ / ซื้อแพ็กเกจแล้ว (n, % of
  signups) / อัตราซื้อสูงสุด; segmented sort ผู้ซื้อ / สมัครใหม่ / อัตราซื้อ
  (default ผู้ซื้อ); legend; one bar per channel with purchasers drawn over
  signups; `buyers / signups` and a rate pill per row.
- Channel names: real API values, short display labels for long ones;
  "อื่นๆ" and "ไม่ระบุ" stay separate rows.
- Best-rate tile only ranks channels with at least a minimum number of signups;
  shows — when none qualifies or nobody bought.
- Period and "ซื้อนับถึง {end}" in the subtitle.
- Coverage note when the range starts before `coverage.acquisition_channel_from`.
- Rates formatted the same everywhere (whole percent).

## Acceptance

- Unit tests for the row/tile computation (rate ranking, minimum sample,
  sorting, coverage check) seen failing before the change.
- slip-admin tests, lint and typecheck pass.
- Card checked in the browser pane with real-shaped data.
- PR to slip-admin main; staging deploy and acceptance per gates.
