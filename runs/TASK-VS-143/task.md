# TASK-VS-143: Restore paid buyer counts and rates in slip-api acquisition channels with bounded SQL

Scope: slip-api only. Restore paid_buyer_count and paid_rate for admin acquisition channels. Count each signup once for qualifying positive package debits through the selected end. Verify Bangkok dates, timestamps, empty channels and query cost locally with the existing 3s timeout. No deploy.

Local review on fix/TASK-VS-143-acquisition-buyers, base 5d2db6a, PR target main. No deploy.
- Before ev-002 missing JSON fields, final ev-008 PostgreSQL regression passed. ev-006 slip-admin overview tests passed with fixtures.
- ev-007 compared indexed EXISTS and deduplicated buyers. ev-009 final EXPLAIN ANALYZE on PostgreSQL 16 synthetic temporary tables (200k users, 1M ledger rows, 3 runs per range) took 76–98 ms. The plan scans the ledger once per request. Actual volume, load and cold I/O remain unverified.
- ev-010 Go tests (without repository DSN), vet, build and formatting passed. Verify real ranges and API latency on staging before production. Roll back by reverting the code change. No schema changes.

## Release authorization and staging

On 2026-12-18 Earth requested PR to main, merge and test staging, then production only if staging passes. No other release changes authorized.
- Local GOWORK=off checks ev-012. Scope ev-013 only cd7cf2c (Sichol-Earth), 4 files, no migrations. Both preview trees 78beaf9c72815a9dea118febbc5c91b84172e55c.
- PR #244 fix/TASK-VS-143-acquisition-buyers to main 5d2db6a..eed9ad5. PR #245 main to staging c205d1d..94c84d6. Both merged trees match. GitHub Actions 50218568057.
- Rollback ev-011 slip-api-staging:257 and slip-api-production:196 (a750a5a). slip-system unchanged. ev-014 flagged compatibility array order only, ev-015 confirmed equivalent task config including environment and secrets for staging revision 258.
- Before production, confirm successful staging rollout and authenticated Overview buyer counts and rates across date windows. Recheck production scope and revision before publishing.
- Staging ECS ev-020 COMPLETED 1/1 slip-api-staging:258 staging-sha-94c84d6. Deploy STAGING success ev-021. ev-018 /health 200, unauthenticated acquisition-channels 401 as expected. ev-019 512 requests, no 5xx or ERROR through 10:47 ICT. Authenticated staging checks still needed before production. Earth signs in, Codex verifies and promotes if successful.
Production PR target prod via release/TASK-VS-143-production, exact staging tree 78beaf9c. Earth reaffirmed after login. Authenticated staging QA ev-022/026/030 passed for this route, 14/14 HTTP 200, 6–1953 ms. 4/29 buyers (14%), unspecified 4/24 (17%), December 0/5 (0%), empty cohort no rate. Other Overview endpoints produced 16 HTTP 500 under parallel loads, including pre-existing status-counts connection failures ev-031. Users page alone 27/27 HTTP 200.

## Production

PR #247 release/TASK-VS-143-production to prod a750a5a..deb3209. Deploy PRODUCTION 50226290720 succeeded. Same ECR digest as staging (ev-032) and unchanged environment and secrets (ev-033). ECS 197 completed 3/3 at 11:49 ICT, rollback 196 (ev-036 to ev-038). Health 200. From 11:39:29 to 11:51:29 ICT CloudWatch counted 3,409 HTTP completions, no 5xx or ERROR (ev-039). No authenticated requests for the changed endpoint in this window. Production admin session expired. Check after next day for actual usage. Staging report connection failures outside this endpoint remain a separate investigation.
