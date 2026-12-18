Multica issue SPAR-64

# TASK-VS-144: SPAR-64: store top-up slip image server-side for admin review

Follow-up to TASK-VS-122 (slip-api PR 230) and TASK-VS-124 (slip-admin PR 99). With
`PAYMENT_RECEIVER_NAME_REVIEW` on, a held top-up shows the admin only the bank's
details: the portal never sends `slip_image_url`, and slip-api stores whatever URL
a client sends without a check.

## Gap (slip-api origin/main eed9ad5, 2026-12-18)

- `POST /v1/payments/slips` reads the image for its QR code and drops the bytes.
- `POST /v1/payments/confirm` (and the duplicate path) stores the client's
  `slip_image_url` as-is.
- slip-front-end origin/main b356b27 never sends `slip_image_url`.

## Decisions (Earth, 2026-12-18)

1. Link: when the check on `/v1/payments/slips` passes, slip-api stores the image
   under a key it derives from the user and the slip's transaction reference.
   `/v1/payments/confirm` looks for that object and saves its key on the row.
   `slip_image_url` from the client is ignored. slip-front-end does not change.
2. Read access: admin responses return a presigned S3 GET link that lasts 15
   minutes. Customer responses carry no image link.
3. Retention: 90 days. slip-api stops issuing a link after 90 days; an S3
   lifecycle rule on the `private/topup-slips/` prefix must delete the objects
   (not settable with the vestearth profile; needs someone with bucket rights).

## Scope

- slip-api only: storage (private prefix, presign), payment service and handler,
  migration adding `payment_transactions.slip_image_key`, tests.
- Not in scope: merge, deploy, bucket lifecycle rule, slip-admin, slip-front-end.

## Acceptance

- A top-up held as `pending` returns a server-issued image link in
  `GET /v1/admin/payment-transactions`.
- A URL made up by the client is not stored.
- Tests cover both, and the migration is idempotent.

## Done

- slip-api PR https://github.com/SparqLab/slip-api/pull/246 (branch feat/TASK-VS-144-topup-slip-image, 8122b84), open against main. Not merged, not deployed.
- Only slips that will be held are kept (narrower than "every passing check"), to keep less personal data.
- Migration 098 adds `payment_transactions.slip_image_key`. Customer responses no longer carry `slip_image_url`.
- Tests: ev-001 (go test ./... and go vet on local PostgreSQL). Mutation checks listed in the PR.

## Pending

- Independent review of PR 246, then merge and staging deploy (Earth's call).
- Someone with bucket rights: a lifecycle rule that expires `private/topup-slips/` after 90 days on both buckets.
- App IAM user: s3:PutObject and s3:GetObject on `private/topup-slips/*`, plus s3:ListBucket for clean 404s. Not checked.
- Confirm CloudFront serves only `public/`. Not checked.
- Staging acceptance: switch on, upload an unlisted-name slip in the portal, see the photo in slip-admin.
