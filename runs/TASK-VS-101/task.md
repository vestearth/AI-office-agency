# TASK-VS-101: Fix Bangkok date bounds for admin user filter in slip-api PR #196

Scope is Slip API PR #196 into main. Date-only from and to select Bangkok calendar days with an inclusive start and exclusive start of the following day. RFC3339 retains inclusive instant bounds. Verify actual items and total against disposable PostgreSQL and document the query in Postman.
