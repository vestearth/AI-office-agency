# TASK-VS-135: Recover abandoned PROCESSING verification queue jobs

SPAR-105 / R4. slip-api only. Recover verification_queue rows left PROCESSING when a worker stops after claim, after a saved bank result, or during webhook delivery. Lease plus claim token so an in-progress job is not stolen and an old worker cannot overwrite. Do not call the bank or send the webhook again when the outcome is unknown; park those rows with a traceable reason. No staging or production deploy.
