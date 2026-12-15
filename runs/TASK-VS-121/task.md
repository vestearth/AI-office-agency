# TASK-VS-121: Portal Manual callout icons match Admin preview

slip-front-end only. Verify info, success, warning and danger icons and colors. Implementation PR to main, promotion PR to staging, browser acceptance. No prod.

## Scope and release

Earth requested PRs into main and staging and a live check of all four Manual callouts. The first local regression test and fix predate this task. The staged release was authorized in chat before either PR and recorded as authz-001. No API, Admin, production or content edits.

- Portal used a fixed circle-check even when the tone changed. Admin ManualPreview.vue defines circle-check, info, triangle-alert and circle-x. The Portal now selects the matching icon by tone in app/features/manual/icons.ts and ui/ManualArticleView.vue.
- tests/manual.test.ts failed on the static circle-check before the fix, then passed all 16 tests. Local build, typecheck and targeted lint passed. ev-001 records the 146-test suite.
- [Implementation PR 63](https://github.com/SparqLab/slip-front-end/pull/63) merged ad640e7 into main (5f10b1c to 8fed94a). [Promotion PR 64](https://github.com/SparqLab/slip-front-end/pull/64) merged main into staging (526206b to 2943e0e). Same Git tree 71dd973, both CI runs green (ev-003).
- Staging rollback target is slip-front-end-staging:179. Before rollout, ev-002 reproduced circle-check on every tone at 1360 and 390 pixels in Chromium. Compare the first three tones on /manual/getting-started/how-up-slip-works and danger on /manual/branches/delete-branch.

## Staging results

[Deploy STAGING](https://github.com/SparqLab/slip-front-end/actions/runs/49455074455) succeeded. ECS revision 180 completed 1/1 with staging-sha-2943e0e, startup log contained one listening line (ev-004, ev-005). No production action.

- ev-006 passed the same Chromium check as ev-002 at both widths. The live staging articles now show info, circle-check, triangle-alert and circle-x, all 20 px.
- ev-007 checked all 23 callouts across 14 published articles twice. All 46 icon and color checks passed. The extra layout assertion failed on the 390 px Webhook article (2 info boxes and 1 warning). The right edge of the first box reached 441 px. Track separately, cause unconfirmed. No content edited. Screenshots and logs in local evidence/.
