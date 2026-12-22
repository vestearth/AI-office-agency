# The minimum stable task/transition contract

Companion to [`docs/orchestration-boundary.md`](orchestration-boundary.md).
Describes the implemented contract between a workflow operation and its
inputs/outputs. The fields below are backed by schemas or validator rules.

## What `status.yaml` must contain for "what's next" to be determinable

Required by `schemas/status.schema.yaml` (`required:`, lines 12-16):
`task_id`, `phase`, `iteration`, `current_agent`.

- `task_id` — pattern `^TASK(?:-[A-Z][A-Z0-9]*)?-[0-9]+$` (schema line 20;
  same pattern as `validate-yaml.rb`'s `TASK_ID_PATTERN`, line 21).
- `phase` — enum of 15 values (schema lines 21-38), identical to
  `validate-yaml.rb`'s `PHASES` constant (lines 12-16) — the two are pinned
  together by `tests/integration/schema-validator-parity.sh` per the
  schema file's own header comment (line 3).
- `iteration` — integer ≥ 0 (schema lines 57-59). Drives the loop guard
  (`office.config.yaml`'s `loop_guard.max_iterations`).
- `current_agent` — nullable, else one of the eight role/terminal values
  (schema lines 72-84). **This is the practical answer to "what's next"** —
  there is no contract-required `next_action` field on `status.yaml` (see the
  clarification below for where `next_action` actually lives).

Not required but load-bearing for correctness once present:

- `state` — must equal `phase` when both are present
  (`validate-yaml.rb`'s cross-field check, "status.yaml.state must match
  status.yaml.phase").
- `blocked_on` / `waiting_for` — a `blocked` phase/state requires at least
  one non-empty (`validate-yaml.rb`'s blocked-coherence check).
- `history` — array of `{phase, agent, reason}` (all three required,
  schema lines 161-165), `at` optional but present on every entry written
  since issue N1 (schema line 184). `operator` is optional: the AI tool that
  wrote the row (`CompletionGuard::HISTORY_OPERATORS`; see
  [the design](superpowers/specs/2026-10-21-history-operator-design.md)).
  This is what `./run-agent.sh status`
  reads to print "Recent:" transitions, and what
  `docs/run-agent-classification.md`'s workflow functions append to on every
  transition. A `review_observations_recorded` row stays in this raw history.
  The Recent window and `adapter-status.rb`'s `recent_history` skip those
  metadata rows, so a trailing observation cannot hide the latest transition.
- `last_synced_output` — `{file, digest, next}` fingerprint of the last
  output artifact applied (schema lines 68-71). Not required for a *new*
  task, but required for `sync_status_from_output`'s idempotency check to
  work correctly on a re-dispatch (see below).
- `completion_gates` (issue #28, optional) — declared gates that must all be
  `pass` or `na` before any writer may set `done`. See
  [`docs/completion-gates.md`](completion-gates.md). The guard is checked by
  `sync-status-from-output.rb`, `reconcile-decision.rb`,
  `force-status-route.rb` and `decide-next-step.rb`, and re-checked by
  `validate-yaml.rb` on stored state. A gate may wait on other gates
  (`after`, Phase 2B): it cannot pass until they are resolved. See
  [`docs/completion-gates.md`](completion-gates.md#gate-ordering-phase-2b).
  A gate may also require a record of what actually ran (`requires_record`,
  `ran`, Phase 2C); a required record missing on a stored pass leaves the gate
  unresolved. See [`docs/completion-gates.md`](completion-gates.md#gate-run-records-phase-2c).
  The PM plans gates in `pm-output.yaml` (`completion_gates`, Phase 2E); syncing
  the PM output declares them add-only, and a conflicting plan is refused with
  sync exit 6 (routed to `validation_failed`). See
  [`docs/completion-gates.md`](completion-gates.md#planning-gates-phase-2e).
- `branches` (issue #28 Phase 1C, optional) — independent portions of an
  assigned task. A branch may be `ready`, `blocked`, `done`, or `na`; a blocked
  branch does not block a ready sibling. All declared branches must be `done`
  or `na` before any writer may mark the task `done`. The governed writer is
  `scripts/update-task-branch.rb`; the validator checks shape and stored
  terminal state. See [`partial-branches.md`](partial-branches.md).
- `authorization.yaml` (issue #28 Phase 1B.1, optional) — an append-only ledger of grants/revokes per task. A gate that declares `requires_authorization` is checked against it by the guard (`can_transition_to_done_in`), as of the gate's own `(updated_at, authorization_through)`. See [`authorization-ledger.md`](authorization-ledger.md).
- Dispatch-time authorization check (issue #28 Phase 1B.2) — not a status field: `scripts/authorization-dispatch-check.rb` checks a configured role's dispatch against the pending bound gates and the ledger. It never writes. The dashboard asks it before each step of a chain; `run-agent.sh` asked it at dispatch, and logged an `authorization_dispatch_check` event, until its dispatcher was retired. See [`authorization-ledger.md`](authorization-ledger.md#dispatch-time-authorization-check-phase-1b2).
- Failure classification (issue #28 Phase 1D) — `scripts/classify-task-failure.rb` records a source-backed `failure_classified` event in `meta.yaml` and routes recovery through existing task phases. The event carries a machine-readable class, source reference, and recovery action; the status transition is written under the same task lock. See [`failure-recovery.md`](failure-recovery.md).
- `revisions` (issue #28 Phase 2A, optional) — append-only record of plan/scope changes, written only by `scripts/revise-task-plan.rb`. Each entry declares the gates/branches the change added (`effects`, created in the same write) or records `no_new_gates` with a reason. It adds no `done` rule; the gates and branches it declared are enforced by the existing guards. See [`plan-revisions.md`](plan-revisions.md).

**Clarification on "next_action":** `next_action` is required on the *role
output* file (`<role>-output.yaml`), where it drives the transition. Real
`status.yaml` files also carry a `next_action` (plus `assigned_to` and
`assignment.workstream`) that the driver does not read and the validator does
not check; `schemas/status.schema.yaml` does not list them. Treat them as
human-facing notes, not contract fields.

## What a role's `<role>-output.yaml` must produce for the workflow to transition

Base contract, `schemas/agent-output.schema.yaml`, `required:` (lines 12-16):
`summary`, `artifacts`, `next_action`, `blockers`.

- `next_action.agent` — required, one of the eight role/terminal values
  (schema lines 63-77). This is the field `sync_status_from_output` reads
  (`output["next_action"]["agent"]`) to decide the new `current_agent` and,
  via the hardcoded `actor_agent`/`next_agent` table, the new `phase`.
- `next_action.reason` — required (schema line 78-79); becomes the
  `history` entry's `reason` if present, else the sync falls back to the
  first line of `summary`, else a generic "Transitioned by `<agent>`
  output." string (never a hard failure on a missing reason).
- `artifacts[].path` — required per artifact (schema line 25); consumed by
  `show_verify_plan` (the `verify` operator command) to build a
  verification command list, and by the reviewer's evidence-policy gate.
- `blockers` — required, array (schema line 80-83); no downstream logic
  currently branches on its contents beyond presence.

Reviewer-specific extension (`schemas/reviewer-output.schema.yaml`,
`required:` lines 14-16): `review_verdict`, `build_check`. `review_verdict`
is the fallback `next_agent` source when `next_action.agent` is absent — see
`sync_status_from_output`'s reviewer-specific fallback
(`approved`→`done`, `changes_requested`→`debugger`, `escalate`→`free-roam`,
`infra_failure`→`devops`).

## What "record/import the resulting output" concretely means today for a manually-run role {#recordimport-a-manually-produced-output}

Traced directly through `sync_status_from_output` and
`scripts/enforce-output-contract.rb` (not assumed):

1. `enforce-output-contract.rb <TASK_ID> <AGENT>` takes only a task id and
   role name. It looks up the role's `output_file` in `agents/manifest.yaml`,
   skips entirely if the manifest has no entry or the validation policy
   isn't `strict`, and otherwise shells out to `ruby validate-yaml.rb
   <output_path>`. **No run identity, no runner name, no
   `AI_DEV_OFFICE_RUN_ID` is read anywhere in this script.** A hand-written
   `<role>-output.yaml` that happens to satisfy the schema passes this gate
   exactly like a machine-produced one.
2. `scripts/sync-status-from-output.rb`'s ARGV is
   `task_id, actor_agent, status_path, output_path, today,
   reviewer_queue_phase` — again, no run identity. It: takes the per-task
   file lock; fences on `TaskOwnership.fence!` (see coupling point #2
   below); loads `status.yaml`, hashes the output file
   (`Digest::SHA256.hexdigest`), and compares that digest plus the
   basename against `status["last_synced_output"]` — if they match, the
   sync is a no-op (idempotent re-dispatch protection, note M2 in the code).
   Otherwise it reads `next_action.agent`/`reason` (or the reviewer
   fallback), computes `new_phase` from the hardcoded table, updates
   `iteration`/`free_roam_entries` as appropriate, and atomically rewrites
   `status.yaml` with the new `phase`/`current_agent`/`handoff`/`history`
   entry.
3. Because neither step reads anything runner-specific, a manually-produced
   output file transitions the task **identically** to a runner-produced
   one, provided it passes schema validation.

One check is left to whoever runs the step: that the file was written by **this**
step and is not an older artifact. The dashboard compares it with a digest taken
before the agent started. Doing the role by hand, you know, because you just wrote it.

## What the scripts do not do for you {#coupling-points-not-yet-runtime-independent}

These protections belong to the step, not to the transition scripts. The
dashboard's Start task provides 1 to 3; a role done by hand has none of them
unless you add them. (`run-agent.sh` wrapped them around every dispatch until
that part was retired: [run-agent-dispatch-retired.md](run-agent-dispatch-retired.md).)

1. **The transition logic is standalone.** Applying an output is
   `scripts/sync-status-from-output.rb`; the others are
   `scripts/force-status-route.rb`, `scripts/reconcile-blocked-status.rb`,
   `scripts/reconcile-decision.rb` and `scripts/decide-next-step.rb`. None of them
   runs a preflight, takes a lease or checks input integrity.
2. **Ownership leases are keyed to `AI_DEV_OFFICE_RUN_ID`.** `scripts/record-run.rb
   start` mints it. With it unset the fence **fails open**, not closed, so a writer
   that never sets it is unfenced. A status write is still refused while somebody
   else holds a live lease.
3. **Task-input-integrity protection needs a snapshot before the agent and a
   verify after it** (`scripts/task-input-integrity.rb`). A role run outside an
   adapter gets none of it.
4. **`AI_DEV_OFFICE_RUN_ID` also tags `meta.yaml` events** (`log_meta_event`,
   `event["run_id"] = run_id unless run_id.empty?`) — purely observability,
   optional, and already designed to degrade gracefully (absent outside a
   dispatch). Not a hard coupling, listed here only so it isn't confused
   with #2/#3 above, which do gate real behavior.
5. **Multi-user git sync**: `run-agent.sh intake` pulls when `git_sync.enabled` is
   true. Pushing a role's result is manual:
   `bash scripts/office-git-sync.sh push <TASK_ID>`.
