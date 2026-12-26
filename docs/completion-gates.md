# Completion Gates (Phase 1A)

Issue: vestearth/AI-office-agency#28. Opt-in, in `status.yaml` only.

## Guarantee

> Declared completion gates are enforced before `done`. Every resolution to
> `pass` or `na` is explicit and auditable with actor, reason, timestamp, and
> supporting evidence where applicable. Phase 1A does not guarantee that the
> acceptance judgment was made by an actor independent of the implementer.

## What it does not guarantee

Phase 1A does **not** provide independent verification, separation of duties,
authenticated actor identity, role-based authorization for who may resolve a
gate, or automatic discovery of the gates a task should have. A gate marked
`pass` by the same agent that implemented the work is structurally valid. That
is intentional for this slice; independent attestation belongs with the later
authorization/policy work and needs evidence that it is required.

Gate evidence is also verifiable only in the checkout that recorded it. A gate's
`evidence_refs` resolve against `evidence.yaml`, which stays local, so a
worktree or fresh clone fails validation until the task's evidence is copied in
(see [evidence-contract.md](evidence-contract.md#where-evidence-lives)).

## Shape

```yaml
completion_gates:
  authenticated_runtime:
    status: pending          # pending | pass | na
    actor: reviewer          # required for pass / na (free text, not verified)
    reason: authenticated production response contains the expected month.api and month.line values
    updated_at: "2026-09-30T00:00:00Z"
    evidence_refs:           # optional; each id must resolve in evidence.yaml
      - ev-012
```

- A gate that is present is **required**. There is no `required:` flag.
- `pending` blocks `done`. `pass` means the actor recorded an acceptance
  judgment. `na` means the gate was explicitly judged not applicable, with a
  reason. There is no `failed` / `waived` / `skipped`: a failed acceptance check
  leaves the gate `pending` and goes through the normal workflow.
- The guard itself, not only the validator, requires `actor`, `reason` and
  `updated_at` (non-empty strings) on a `pass` / `na` gate; a gate missing any of
  them stays unresolved and blocks `done` (fail closed).
- `evidence_refs` are support, not proof. The validator only checks that the ids
  resolve; the judgment is the recorded `reason`. Where acceptance is a human
  observation, record it in `reason` — there is no `human_attestation` evidence
  type.
- Removing a requirement must be explicit: resolve the gate to `na` with actor
  and reason. Do not delete the key.

## Who writes gates

Gates should be written only through `scripts/update-completion-gate.rb`:

```bash
ruby scripts/update-completion-gate.rb <TASK_ID> declare <GATE> --actor <A> [--reason <R>]
ruby scripts/update-completion-gate.rb <TASK_ID> pass    <GATE> --actor <A> --reason <R> [--evidence ev-001,ev-002]
ruby scripts/update-completion-gate.rb <TASK_ID> na      <GATE> --actor <A> --reason <R>
```

This is a convention, not enforcement: a hand-edited gate carries no history
or `meta.yaml` record, so it is not auditable, and the validator checks
structure (plus, for authorization-bound gates, their refs against the ledger).

`--evidence` takes a comma-separated list and is valid only with `pass`.
`declare` creates the gate as `pending` and refuses a gate that already exists;
`pass` / `na` refuse a gate that was not declared first. `declare` accepts
`--requires-authorization <action>` and `pass` accepts `--authorization
authz-NNN[,…]` for bound gates (see
[authorization-ledger.md](authorization-ledger.md)).

It takes the task lock and the ownership fence, refuses to edit a `done` or
`aborted` task (exit `2`), appends a `status.yaml` history entry, and records a
`completion_gate_updated` event in `meta.yaml`. Arguments are read as UTF-8
whatever the locale (`LANG` unset included), so free text such as a Thai
`--reason` is stored as plain text, never YAML `!binary`. Exit codes: `0` ok; `2` usage
error (including an argument that is not valid UTF-8) or invalid transition;
`3` missing or unreadable `status.yaml`, a
`completion_gates` value that is not a map, an evidence id not in
`evidence.yaml`, an unreadable authorization ledger (Phase 1B.1), a malformed
stored ordering (Phase 2B) or run record (Phase 2C); `9` ownership fence refused. Gates originate from the
task's planning side (PM/operator declares them); the Office does not derive
them.

## Enforcement

`scripts/completion-guard.rb` is the single implementation
(`CompletionGuard.can_transition_to_done_in(status, task_dir)`, a wrapper over
the pure `can_transition_to_done`). It is called by every path that can produce
`done`:

| Path | On refusal |
|---|---|
| `scripts/sync-status-from-output.rb` (any output that would move the task to `done`, e.g. reviewer `approved`; any actor except free-roam that emits `next_action.agent: done`, e.g. devops on a standalone infra task, is guarded too) | exit `5`, status untouched |
| `scripts/reconcile-decision.rb` (human `approve`) | prints `blocked:<decision>:<gates>` (e.g. `blocked:approve:<gates>`), exit `0`, decision stays pending and applies on the next non-pm dispatch after gates resolve (nothing triggers by itself). When the decision carries `against_phase` and the task's phase differs by then, it is not applied: prints `stale:approve:<against>-><current>`, marks the decision applied and adds a `superseded` history entry |
| `scripts/force-status-route.rb ... done` | exit `5`, no implicit bypass |
| `scripts/decide-next-step.rb` (auto loop, when given the optional status file argument) | `terminal=false` and empty `next`, the loop does not announce completion (an unreadable status file also fails closed; a status path that does not exist skips the check, i.e. fails open, though the loop always has a status file) |
| `validate-yaml.rb` (stored state; uses the pure function only when no task directory is known) | error: phase/state `done` with an unresolved gate |

A refusal keeps the current phase, does not route to `validation_failed`, does
not consume `validation_failed_retries`, and records a `completion_blocked`
event in `meta.yaml` (identical repeats are not re-logged). `decide-next-step.rb`
is a pure decision and only warns; it does not write the event.

A refused role output is not re-applied automatically: the operator
re-dispatches the role or re-runs sync once the gates are resolved.

A held human `approve` is re-tried on each non-pm dispatch and applies only when
the gates resolve. If the decision carries `against_phase` (the dashboard writes
it) and the task has since moved to a different phase (e.g. the reviewer
requested changes), the approval is treated as stale and is not applied. Without
`against_phase` the approval can still apply late; this is a known limit of
Phase 1A.

A gate cannot be re-opened in Phase 1A: `declare` refuses an existing gate,
while `pass` and `na` can be switched between each other (audited in history and
`meta.yaml`).

Because dependent tasks unblock when their upstream reaches `done`
(`dependency_policy.unblock_when_upstream_phase`), the guard also prevents a
false `done` from releasing downstream work.

## Gates bound to an authorization (Phase 1B.1)

A gate can declare `requires_authorization: <action>` at declare time. Such a gate resolves only with valid `authorization_refs` (and `authorization_through`) — see [authorization-ledger.md](authorization-ledger.md). `na` on a bound gate is not an authorization waiver. The guard entry point for writers and the validator is `CompletionGuard.can_transition_to_done_in(status, task_dir)`; the pure `can_transition_to_done(status, authorizations:)` remains. Gates without `requires_authorization` never read the ledger and behave exactly as described above. This records and checks authorization as of the pass (a later revoke or expiry is kept for audit and does not reopen the gate); it does not block the action itself.

## Gate ordering (Phase 2B)

A gate can wait on other gates: `after: [gate, ...]`. It cannot be **passed** until every gate it waits on is resolved, judged exactly as the `done` guard judges it. That means `pass` or `na` with actor, reason and `updated_at`; a gate bound to an authorization also needs its recorded grant to hold, as of its own snapshot. `na` is not ordered: a gate that does not apply has nothing to wait for. Ordering adds no `done` rule.

```bash
# declare a gate that waits on another
ruby scripts/update-completion-gate.rb TASK-EXAMPLE-001 declare staging_acceptance \
  --actor pm --reason "staging smoke after implementation" --after implementation_verification

# add an ordering to a gate that already exists and is still pending
ruby scripts/update-completion-gate.rb TASK-EXAMPLE-001 depend implementation_verification \
  --after shared_lib_publication --actor pm --reason "verification runs against the published shared-lib"
```

- `--after G1,G2` takes one or more declared gates. A name that is unknown, the gate itself, repeated, already present, or that would create a cycle is refused (exit 2), and nothing is written.
- `depend` works only on a `pending` gate and requires `--reason`. It changes only `after`, and records a history row `gate X: after += …` and a `completion_gate_updated` meta event.
- Orderings are add-only. To drop a gate that no longer applies, mark it `na`.
- A refused pass names what it waits on, for example `waits on: shared_lib_publication (pending)`. A bound dependency that passed without a valid grant shows as `(pass, authorization not satisfied)`.
- The writer carries `after` forward on every transition. The validator checks the shape, that every name is a declared gate, that there are no cycles, and that no gate is `pass` while one of its `after` gates is unresolved.

Limits: ordering is enforced only when a gate passes. It does not stop work from starting and does not affect dispatch. `status.yaml` can be hand-edited to remove an ordering. Only gate-on-gate ordering exists. Spec: [`superpowers/specs/2026-10-08-gate-ordering-phase-2b-design.md`](superpowers/specs/2026-10-08-gate-ordering-phase-2b-design.md).

## Gate run records (Phase 2C)

A gate that passes can record **what actually ran**: who performed it and a reference to it. This is often not the gate's `actor`. For example, the operator merges and `dev-2` records the gate.

```bash
# pass with a record
ruby scripts/update-completion-gate.rb TASK-EXAMPLE-001 pass shared_lib_publication \
  --actor dev-2 --reason "merged to main" \
  --ran-by operator --ran-ref 05fae97f --ran-url https://github.com/SparqLab/shared-lib/pull/88

# require a record: at declare time, or added later while the gate is pending
ruby scripts/update-completion-gate.rb TASK-EXAMPLE-001 declare staging_acceptance \
  --actor pm --reason "staging smoke" --requires-record
ruby scripts/update-completion-gate.rb TASK-EXAMPLE-001 require-record shared_lib_publication \
  --actor pm --reason "publication must cite the merge"
```

- `ran` is stored on the gate as `{by, ref, url}`. `--ran-by` is required, together with `--ran-ref` and/or `--ran-url`. The URL must start with `https://`. `ran` may be given on any pass; it is written only by `pass`, replaced by a later pass, and dropped by `na`.
- `requires_record: true` makes `pass` refuse without a record (exit 2). It is add-only and carried forward on every transition. `require-record` works only on a `pending` gate, needs `--reason`, changes only `requires_record`, and records a history row `gate X: requires_record` and a `completion_gate_updated` meta event.
- A stored `pass` of a gate that requires a record but has no well-formed `ran` (for example, after a hand edit) is **not resolved**. It blocks `done`, and it blocks any gate ordered after it, which reports it as `(pass, missing ran record)`. The validator reports it as well.
- A gate can be both bound to an authorization and require a record. It is resolved only when both hold.

Limits: `by`, `ref` and `url` are not checked against GitHub or any other system. They are a structured claim at the trust level of `actor`. `ran` is not linked to `evidence.yaml`, which stays local. `status.yaml` can be hand-edited to remove `requires_record`. Spec: [`superpowers/specs/2026-10-08-gate-run-records-phase-2c-design.md`](superpowers/specs/2026-10-08-gate-run-records-phase-2c-design.md).

## Seeing gates (Phase 2D)

`run-agent.sh status <TASK>` prints a `Gates:` block for a task that has
`completion_gates`, and a `Revisions:` line for a task that has
`completion_gates` or `revisions`:

```
Gates: 2/4 resolved
  product_contract: pass
  shared_lib_publication: pass — ran: operator 05fae97f5ea5d38c7aded6f2eccbb627c0e72c2f
  implementation_verification: pending — can pass now
  staging_acceptance: pending — waits on implementation_verification (pending)
Revisions: none
```

- `can pass now`: a `pass` now would not be refused for ordering or
  authorization. ` (needs --ran-by and --ran-ref/--ran-url)` is appended when
  the gate requires a record.
- `waits on X (pending)`: the gate waits on unresolved gates, worded exactly
  as the writer's refusal words them.
- `waits for a <action> grant`: the gate is bound and no grant is valid now.
- `NOT resolved: <reason>`: the gate is `pass`/`na` but does not count, e.g.
  `missing ran record`.
- `Gates: unreadable (…; run validate-yaml.rb)`: the stored gates are
  malformed, or hold state the view cannot present truthfully: a
  `requires_authorization` key whose value is not a known action (e.g. `null`;
  the writer refuses it too), or `ran` text that is not UTF-8.
- `task is aborted` / `task is done`: the task is finished, so the writer
  refuses every gate edit and nothing can pass.
- If `authorization.yaml` cannot be read, bound gates fail closed as the
  done guard does: a bound `pass` shows `NOT resolved: authorization ledger
  unreadable`, and pending bound gates wait for a grant.

`run-agent.sh status` (all tasks) appends `gates=pass:2,pending:2,ready:1`,
where `ready` counts the gates that can pass now. The adapter JSON carries the
same view (see [runtime-adapter-contract.md](runtime-adapter-contract.md)).
Tasks without gates or revisions print exactly what they printed before, and
`Next:` is unchanged. Nothing is written.

Limits: "can pass now" is a snapshot. A grant can expire or be revoked
before `pass` runs, and the writer stays the authority. It does not check
`actor`/`reason` or verify `ran`. The dashboard shows the same view since
Phase 2F (see [Gates in the dashboard](#gates-in-the-dashboard-phase-2f)). Spec:
[`superpowers/specs/2026-10-08-gate-status-view-phase-2d-design.md`](superpowers/specs/2026-10-08-gate-status-view-phase-2d-design.md).

## Planning gates (Phase 2E)

The PM plans a task's gates in `pm-output.yaml`, and syncing the PM output declares them. No one hand-edits `completion_gates`:

```yaml
completion_gates:
  - name: shared_lib_publication
    reason: "Game and gateway consume the published contract"
    after: [product_contract]                  # optional
    requires_authorization: deploy_production  # optional
    requires_record: true                      # optional
```

- The validator checks the plan's shape:
  - names follow the gate-name grammar, with no duplicates;
  - every gate has a non-empty `reason`;
  - `after` is non-empty, has no duplicates and does not name the gate itself;
  - an action is a known one, and `requires_record` is `true`;
  - the listed gates contain no cycle.
- `sync-status-from-output.rb` applies the plan when it syncs the PM output, in the same lock, fence and single write as the transition. It is **add-only**:
  - **new gate:** declared `pending` with actor `pm`. The record, the history row (`gate X: absent -> pending`) and the `completion_gate_updated` meta event are the same as `declare` writes.
  - **unchanged gate:** left as it is. A repeated sync changes nothing.
  - **pending gate gaining `after` names or `requires_record`:** they are added with the same rows `depend` and `require-record` write.
  - **conflict:** the whole sync is refused with **exit 6** and nothing is written. A conflict is any plan that would change `requires_authorization`, drop an `after` name or `requires_record`, add to a gate that is no longer `pending`, name an unknown gate in `after`, or create a cycle. The conflict is printed; correct the plan in `pm-output.yaml` and sync it again.
  - **gate missing from the plan:** kept. Retire a gate with `na` through the writer.
- Each role contract (`agents/pm.md`, `dev.md`, `dev-2.md`, `devops.md`, `reviewer.md`) carries a "Completion gates" rule.
- A role sees the gates with `./run-agent.sh status <TASK_ID>`, rendered by `scripts/gate-status-text.rb`. A task without gates or revisions shows no gate lines.

Limits: roles may still not act on a gate; the writer and guards keep the rules. The PM decides which gates a task needs, and nothing infers them. Gates added mid-task do not require a 2A revision. Spec: [`superpowers/specs/2026-10-08-gate-aware-roles-phase-2e-design.md`](superpowers/specs/2026-10-08-gate-aware-roles-phase-2e-design.md).

## Gates in the dashboard (Phase 2F)

The dashboard reads the same view, through `ruby scripts/gate-view-json.rb
<task_dir>`. That script prints `CompletionGuard.gate_view` as JSON and adds
to each gate its CLI text as `detail` (the words after `name: status — `). It
never writes and always exits 0; a view it cannot build is `readable: false`
with the problem.

- **Action Center.** For a task with `completion_gates`, three kinds come
  right after `decision_pending`:
  - `gates_unreadable`: the view is unreadable, or `authorization.yaml` cannot
    be read (the view's top-level `ledger_readable: false`, reported even when
    no gate is bound to the ledger, since a grant recorded on it would be refused).
  - `authorization_required`: a pending bound gate waits only for a grant. It
    names the gate, shows the
    `ruby scripts/record-authorization.rb <TASK> grant --action <action> …`
    command, with placeholders for scope, actor, channel and reason, and has a
    **Record grant** button (#56, below).
  - `completion_held`: the review approved, but unresolved gates hold `done`.
    This replaces the misleading `awaiting_review` for such a task.

  A bound gate still waiting on another gate, and any gate on a `done`/`aborted`
  task, is not flagged.
- **Monitor.** A **Completion Gates** card lists every gate with its status and
  the CLI text, plus an `open run` link for an `http(s)` `ran.url` and, for an
  available grant that expires, `grant valid until <time>` (`grant_valid_until`:
  the latest `expires_at` among the valid grants of the gate's action; null when
  one never expires). An unreadable view shows `Gate state unreadable: <problem>`
  instead of a list, and an unreadable ledger adds a line saying so.

Tasks without `completion_gates` never run the script, and their Action Center
result and JSON are unchanged. Any failure to get the view (no Ruby, a timeout,
unexpected output) is shown as unreadable, never as nothing to do. At most eight
gate-view processes run at once; a refresh of many gated tasks queues the rest.
A grant that expires changes no file, so the server re-announces the task's
ledger as changed a second after the earliest expiry it has seen, and open views
refresh. The dashboard never passes a gate; since #56 it can record a grant
(see [authorization-ledger.md](authorization-ledger.md#recording-a-grant-from-the-dashboard-56)).
Spec:
[`superpowers/specs/2026-10-08-dashboard-gates-phase-2f-design.md`](superpowers/specs/2026-10-08-dashboard-gates-phase-2f-design.md).

## Opening a task with gates (#55)

Conductors open a task with `./run-agent.sh open` (`scripts/open-task.rb`)
instead of hand-writing `status.yaml`. It writes `task.md`, `status.yaml` and
`meta.yaml` and requires a gate decision:

```
./run-agent.sh open <TASK_ID> --title "<title>" [--agent <role>] [--actor <role>] [--description "<text>"]
    ( --preset <name> ... | --gate <name>:<reason> ... | --no-gates "<reason>" )
```

Presets live in `tasks/templates/gate-presets.yaml`:

| Preset | Gates, in order |
|---|---|
| `staging` | `implementation_verification` → `deploy_staging` (bound to `deploy_staging`) → `staging_acceptance` |
| `production` | the `staging` chain → `deploy_production` (bound to `deploy_production`) → `production_acceptance` |
| `train` | `deploy_production` (bound to `deploy_production`) → `production_acceptance`, for a release train |
| `backfill` | `production_backfill` (bound to `production_backfill`) |

Every preset gate requires a run record (`--ran-by` plus `--ran-ref`/`--ran-url`
on pass), and each is ordered after the one before it. Presets merge by gate
name, then custom gates follow; the same name with a different definition is
refused. Names and reasons are stripped exactly as the writer strips its flags,
and the plan is declared with the PM gate-plan reconcile (Phase 2E), so every
record and history row is byte-identical to `update-completion-gate.rb declare`.

- `--gate <name>:<reason>` declares a plain pending gate. Ordering and record
  requirements can be added later (`depend`, `require-record`); an
  authorization binding cannot (it is declare-only and immutable), so a gate
  that needs a grant comes from a preset, or is declared as a new gate with
  `declare --requires-authorization`.
- `--no-gates "<reason>"` opens without delivery gates and records the reason
  in the first history row and the `task_opened` meta event. The task still
  gets `knowledge_closeout` (below).
- **Every task gets `knowledge_closeout`** (2026-10-18), appended after the
  preset and custom gates and defined once in `GatePresets::KNOWLEDGE_CLOSEOUT`.
  It blocks `done` until a knowledge closeout is recorded for the task. Before
  this gate existed, 32 of the 59 tasks closed between 2026-09-28 and
  2026-10-18 had neither a closeout record nor a capture, so a deliberate skip
  could not be told apart from a forgotten one. Resolve it with
  `ruby scripts/knowledge-closeout.rb --task <TASK_ID> … --record --resolve-gate [--actor <role>]`,
  which writes the record and then passes the gate through this writer. A
  recorded `skip` **passes** it: the gate asks for a closeout decision, not for
  new knowledge. Resolve it `na` only when the task needs no closeout at all,
  such as a throwaway smoke test. `--gate knowledge_closeout:<other reason>` is
  refused as a conflicting definition. Tasks opened earlier do not have the
  gate, and `--resolve-gate` on one of them writes the record and exits `0`.
- `--agent` is the role taking the task (default `pm`, phase `pending`; any
  other of `dev dev-2 reviewer debugger devops free-roam` gives `assigned`).
- The id must pass the same namespace rules as intake and the PM creation gate
  (`scripts/task-namespace.rb`); `PKG` and `GW` are reserved. With a registry,
  the id's prefix is `office.task_prefix` or a registered prefix listed in
  `office.extra_task_prefixes` (both local config; `OFFICE_TASK_PREFIX`
  replaces them with exactly one prefix), so `open TASK-VS-063` needs no env
  on a machine that lists `VS`.

Exit codes: `0` opened; `1` namespace refused; `2` usage error; `3` the presets
file is unreadable or malformed; `4` the task already exists; `5` a write failed
after the directory was created (the directory was removed). Nothing is written
unless the exit is 0. INT, TERM and HUP are deferred from just before the
directory is created until the task is fully written: a signal in that window
rolls the open back (removing only the directory this run created) and then
ends the run with that signal. Only an uncatchable SIGKILL can leave a partly
written task behind. `open` makes no git commit, push or sync. Spec:
[`superpowers/specs/2026-10-09-open-task-gates-design.md`](superpowers/specs/2026-10-09-open-task-gates-design.md).

## Release trains (`carries`)

Games Labs promotes staging-accepted features to production in batches: one
release-train task (TASK-EAR-363, TASK-EAR-402) carries many features. A
feature keeps the `staging` preset and can reach `done` at staging
acceptance; the train holds the production gates, opened with
`--preset train` (`deploy_production` → `production_acceptance`).

The train records which tasks it carries:

```
ruby scripts/update-train-carries.rb TASK-EAR-402 add TASK-EAR-389 TASK-EAR-390 --actor devops --reason "operator added both to the train"
ruby scripts/update-train-carries.rb TASK-EAR-402 remove TASK-EAR-389 --actor devops --reason "pulled from the train"
```

It writes `status.yaml` `carries` (distinct ids, never the train itself, only
on a non-terminal train), appends a history row (`carries: +TASK-… -TASK-…`,
not a phase transition) and a `train_carries_updated` meta event, under the
task lock and ownership fence. `validate-yaml.rb` checks the shape. Membership
records intent only: it resolves no gate and authorizes nothing. The dashboard
release ladder credits a carried task's production rungs from the train's
`deploy_production` / `production_acceptance` gates by those exact names; a
train whose gates use other names (`prod_boot_acceptance`) credits nothing.

A task can be carried by more than one train when its changes are split
across repos that promote separately (TASK-EAR-389/390: Go parts on the Go
train TASK-EAR-402, backoffice tabs on the backoffice train TASK-EAR-406).
Its production rung then passes only when **every** carrying train passed it;
until then the ladder shows the first train still pending. A train that ended
without shipping (`aborted`, `failed`) carries nothing and is ignored.

Name the staging proof `staging_acceptance` (preset `staging`): the dashboard's
release ladder reads gates by these names. `authenticated_staging`, which earlier
versions of this page used as the example, is read as `staging_acceptance` when a
task has no gate of that name (7 runs used it, 2026-10-15); new tasks should not.

Carrying is a manual step: when a feature passes `staging_acceptance` and has no
production gate of its own, add it to the open train that ships its repo. The
dashboard's Attention › Bookkeeping lists every such task that no train carries
(and every blocked task with no `waits_on`), with the command to fix it.

The backoffice promotes by merging `main` into its `prod` branch (Deploy PROD,
ArgoCD on k3s), so it has its own train, opened with `--preset train` like the
Go train (TASK-EAR-406, 2026-10-15).

## Structured waits (`waits_on`)

`waiting_for` stays prose. `waits_on` is its structured twin, so tools can
group waiting work without reading prose ("4 tasks wait on prod_run"):

```
ruby scripts/update-waits-on.rb TASK-EAR-391 add prod_run --ref TASK-EAR-402 --actor pm --reason "needs the Missions prod train"
ruby scripts/update-waits-on.rb TASK-EAR-391 remove prod_run --ref TASK-EAR-402 --actor pm --reason "train promoted"
```

| kind | waits on |
|---|---|
| `prod_run` | approval to run production (cost-gated) |
| `aws_permission` | someone with an AWS permission the agents lack |
| `operator_decision` | an operator's product or architecture decision |
| `operator_approval` | an operator's approval for an action other than a prod run |
| `qa` | manual QA |
| `external` | a party outside the office (vendor, another team) |

`ref` (optional) names the task whose progress unblocks this one, such as a
release train. The writer takes the task lock and ownership fence, works only
on a non-terminal task, never repeats a kind/ref pair, appends a history row
(`waits_on: +kind (ref)`, not a phase transition) and a `waits_on_updated`
meta event. It changes nothing else: phase, ready, `waiting_for` and gates
are untouched. `validate-yaml.rb` checks the shape (`WAIT_KINDS`, parity with
`schemas/status.schema.yaml`). The unblock reconcile clears `waits_on`
together with `waiting_for` when `dependency_policy.on_unblock.clear_waiting_for`
is on. Branches keep prose waits only (V1).

## Scheduled checks (`check_after`)

A task that must be looked at again later ("after 08:00 tomorrow, confirm the
prod deploy's daily digest was sent") records when and what, instead of leaving
it in `next_action` prose that nothing watches (TASK-VS-054/055 missed their
2026-10-29 check that way):

```
ruby scripts/update-check-after.rb TASK-VS-054 set --at 2026-10-29T01:00:00Z --what "daily digest sent, no daily digest errors" --actor devops --reason "post-deploy check"
ruby scripts/update-check-after.rb TASK-VS-054 clear --actor devops --reason "checked: digest sent 08:00, no errors"
```

`--at` is a date (midnight in the office's time zone) or a timestamp with `Z`
or an offset; a time without a zone is refused. A task holds one check: `set`
replaces it. The writer takes the task lock and ownership fence, works only on
a non-terminal task, does not touch `updated_at`, and appends a history row
(`check_after: <at>` or `check_after: cleared`, not a phase transition) and a
`check_after_updated` meta event. `validate-yaml.rb` checks the shape.

Once `at` has passed, the dashboard's Attention lists the open task under
**Check due**. That kind replaces `stale_work`; any other kind the task already
has stays, with the check added to its reason. A scheduled check authorizes
nothing and resolves no gate.

## Holds (`hold`)

A task that is parked on purpose (waiting for a customer, a decision, a person)
records it in `status.yaml` `hold` instead of leaving it in `next_action` prose:

```
ruby scripts/update-hold.rb TASK-VS-054 set --reason "waiting for the customer's answer" --actor pm [--by NAME]
ruby scripts/update-hold.rb TASK-VS-054 clear --actor pm --reason "customer answered"
```

A hold is `{reason, by, at}`: `by` defaults to `--actor`, `at` is stamped by the
script in UTC, `--reason` is one line of at most 500 characters. A task holds one
hold: `set` replaces it. A hold changes no `phase` and closes no gate; to be
reminded on a date use `update-check-after.rb`. The writer takes the task lock
and ownership fence, works only on a non-terminal task, does not touch
`updated_at`, and appends a history row (`hold: on` or `hold: off`, not a phase
transition) and a `hold_updated` meta event. `validate-yaml.rb` checks the shape.

## Operator questions (`question`)

A task that starts waiting on the operator records the one question it asks in
`status.yaml` `question`, so the dashboard can show it without reading prose:

```
ruby scripts/update-question.rb TASK-VS-054 set --text "Try it on staging first?" --detail "A yes starts a 10 minute run; prod is untouched." --actor pm --reason "waiting on the operator"
ruby scripts/update-question.rb TASK-VS-054 clear --actor pm --reason "operator answered"
```

A question is `{text, detail?, at}`: `text` is one line of 1 to 160 characters,
`detail` (optional) one line of 1 to 320 characters, counted as characters, not
bytes; `at` is stamped by the script in UTC. A task holds one question: `set`
replaces the whole field, so a `set` without `--detail` drops the old detail.
A question changes no `phase` and closes no gate. The writer takes the task lock
and ownership fence, works only on a non-terminal task, does not touch
`updated_at`, and appends a history row (`question: set` or `question: cleared`,
not a phase transition; its `reason` is `--reason`, the question text is not
copied) and a `question_updated` meta event. `validate-yaml.rb` checks the shape.

The question is cleared where the wait ends: the unblock reconcile
(`reconcile-blocked-status.rb`) removes it together with `waits_on`, and
`reconcile-decision.rb` removes it when it applies a decision. An approve held
because a completion gate is unresolved applies nothing, so the question stays.

## Answers (`record-answer.rb`)

When the operator answers a task's question, one script records it under one
lock and writes one history row, instead of several writers each taking the lock:

```
ruby scripts/record-answer.rb TASK-AL-001 yes      --by Dana --reason "go ahead"
ruby scripts/record-answer.rb TASK-AL-001 not_yet  --by Dana --reason "wait for the customer" [--until 2027-01-15]
ruby scripts/record-answer.rb TASK-AL-001 continue --by Dana --reason "carry on"
ruby scripts/record-answer.rb TASK-AL-001 later    --by Dana --reason "ask next month" --until 2027-02-01
ruby scripts/record-answer.rb TASK-AL-001 granted  --by Dana --reason "granted"
```

| Answer | Refused (exit 2) when | Changes in `status.yaml` |
|---|---|---|
| `yes` | `waits_on` has no `operator_decision` or `operator_approval` (`no operator wait`) | removes every `operator_decision` and `operator_approval` entry of `waits_on` (the key goes when it is empty); removes `question`, `hold`, `check_after` |
| `not_yet` | already on hold and no `--until` (`already on hold`) | no `hold`: sets `hold` {reason, by, at}; a `hold` already there is kept; with `--until`: sets `check_after` {at, what: reason} |
| `continue` | no `hold` and no `check_after` (`nothing to continue`) | removes `hold`, `check_after`, `question` |
| `later` | no `--until`, no `hold` and no `check_after`, or the date is the one already set (`nothing to move`) | sets `check_after.at` to the date and keeps its `what` (the reason when there was no `check_after`) |
| `granted` | never | removes `question`, `hold`, `check_after` where present; when none is present it writes nothing and prints `noop` |

It prints `answered:<answer>` (or `noop`) and exits 0; 2 refused (bad arguments,
the table, a finished task), 3 no such task or unreadable, 9 another run owns
the task. `--by` is 1 to 80 characters and `--reason` 1 to 500, each one line;
`--until` is a real `YYYY-MM-DD` date (no time). The script does not check that
the date is in the future: the dashboard server does, because it knows the
office time zone.

The history row is `answer: <answer>` with `agent` = `--by` and `reason` =
`--reason` (not a phase transition), plus an `answer_recorded` meta event. An
answer never moves `updated_at`, `phase`, `current_agent`, `ready` or any gate.
An agent that resumes a task reads the latest `answer:` row in `history[]` first:
it is the operator's answer.

## Compatibility

A task with no `completion_gates` key behaves exactly as before.
