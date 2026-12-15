# TASK-VS-127: Promote Portal Manual icons and mobile Webhook layout to production

Release slip-front-end staging aefe66e only. TASK-VS-121 and TASK-VS-126. Verify real production Manual callouts and Webhook at mobile widths.

## Release

- [PR #68](https://github.com/SparqLab/slip-front-end/pull/68) merged staging aefe66e into prod (6a16411 to b55517b). The production tree 328b6d4 matches staging. Only ad640e7 and dc1194f were promoted, affecting ManualArticleView.vue, manual/icons.ts and tests/manual.test.ts. Rollback target slip-front-end-production:125 (ev-001).
- [Deploy PRODUCTION](https://github.com/SparqLab/slip-front-end/actions/runs/49462189716) succeeded. ECS revision 126 completed 1/1, running production-sha-b55517b. Startup stream contained one listening line, no boot error (ev-002, ev-003).

## Production verification

- Public production callouts in Chromium passed at widths 320, 375, 390 and 430 px (ev-004). Includes /manual/account-settings/forgot-password, dashboard/dashboard-overview, branches/branch-bank-account-settings and api/api-integration-overview under /manual. All 52 callouts across 42 public articles passed at 390 px (ev-012). The first inventory checks (ev-007, ev-010) used innerText, which dropped a title's trailing space. The final check used textContent to match the full API title.
- Production /manual/api/api-webhook and its public API both returned 404 before and after deploy. Only api-integration-overview appeared under API. Four public LINE articles mentioning Webhook fit at 390 px (ev-006).
- Separate browser test with production JS and two intercepted public staging responses (topic and article) passed at 320, 375, 390 and 430 px, with all 3 callouts visible (ev-011). Initial runs ev-005/008/009 timed out on idle or navigation. Final test waits for Vue before client navigation. No content was written. This does not verify a published production Webhook article.
- On 2026-12-15 Earth confirmed the Webhook article was unpublished and authorized closing this release without waiting for publication. Acceptance covers the published Manual callouts. A live Webhook article check is excluded from this release.
