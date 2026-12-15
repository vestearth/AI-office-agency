# TASK-VS-126: Manual Webhook mobile overflow on Portal

Follow up TASK-VS-121 ev-007. Fix slip-front-end Manual Webhook clipping at 390 px, preserve tables and icons. PR into main then staging, browser QA only, no prod.

## Reproduction and implementation

- Original staging image staging-sha-2943e0e, ECS slip-front-end-staging:180 (rollback). At 390 px, the article used 469 px in a 342 px column and clipped all three callouts. Width alone left three overflowing paragraphs with long API paths (ev-001). Browser check also failed at 320, 375 and 430 px.
- In ManualArticleView.vue the flex column aligns children at the start. The article used intrinsic sizing with long unbroken endpoint paths. Give the article full column width and allow emergency line breaks with wrap-anywhere. Keep the table scroll container and existing desktop flex layout.
- Regression test in tests/manual.test.ts failed before the change (ev-002). All 147 tests and focused lint passed (ev-003), as did typecheck and build (ev-004). The same Chromium check passed on the local build at 320, 375, 390, 430, 768, 1280 and 1360 px (ev-005).
- [PR #65](https://github.com/SparqLab/slip-front-end/pull/65) merged dc1194f into main (8fed94a to d46379f). [PR #67](https://github.com/SparqLab/slip-front-end/pull/67) promoted main to staging (2943e0e to aefe66e). All three revisions have the same tree 328b6d4 (ev-006). No production change.

## Staging acceptance

[Deploy STAGING](https://github.com/SparqLab/slip-front-end/actions/runs/49460953115) and main CI passed. ECS revision 181 completed 1/1 running staging-sha-aefe66e, one listening log line and no startup errors observed (ev-007, ev-008).
[Webhook](https://app-staging.up-slip.com/manual/api/api-webhook) passed all seven Chromium viewport checks on staging (ev-009). At 390 px the article width is now 342 px, all three boxes fit, and no overflowing paragraphs remain. Repeated TASK-VS-121 ev-007 with the same script at 390 and 1360 px. All 23 boxes across 14 articles passed at both widths, including icons, colors and layout (ev-010). Screenshots before.png and after.png are in local evidence/.
