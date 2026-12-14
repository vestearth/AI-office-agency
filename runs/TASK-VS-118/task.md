# TASK-VS-118: SPAR-102 R1: queue idempotency conflict

slip-api only. Same Idempotency-Key replays the original queue job. A different slip or check condition returns ErrIdempotencyConflict on POST /v1/slips/queue and on the verify overflow path. No schema change. Do not merge or deploy. Multica SPAR-102.
