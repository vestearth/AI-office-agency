# `run-agent.sh` no longer runs agents

`run-agent.sh` used to start an agent for one role, or for a whole pipeline
(`auto`). That part is retired. The file stays as a small helper for task runs.

## What to use instead

| Old command | Now |
| --- | --- |
| `run-agent.sh <TASK_ID> <role>` (any runner) | The conductor does the role's work in its own session: read `agents/<role>.md`, `task.md` and `status.yaml`, write `<role>-output.yaml`, then run the checks below. |
| `run-agent.sh <TASK_ID> auto` | One role at a time, as above, or **Start task** in the dashboard, which can chain steps. |
| `run-agent.sh <new id> pm` | `./run-agent.sh intake "<request>"`, then `./run-agent.sh open <TASK_ID> --title "…" (--preset <name> \| --no-gates "<reason>")`. |
| `scripts/event-gateway.rb` (GitHub `/agent` comments) | No replacement. It had never been used on a real task. |

An old dispatch command now exits **2**, says what to do instead on stderr, and
changes nothing in `runs/`.

Still supported: `open`, `intake`, `status`, `verify`, `cleanup`, `<TASK_ID> scaffold`. They
work as before. Only the wording that named a dispatch changed: `status` shows the
next role instead of a command, and `intake` and `scaffold` point to `open`.

## Recording a role's output

After writing `runs/<TASK_ID>/<role>-output.yaml`:

```bash
ruby validate-yaml.rb <TASK_ID>
ruby scripts/enforce-output-contract.rb <TASK_ID> <role>
ruby scripts/sync-status-from-output.rb <TASK_ID> <role> \
  runs/<TASK_ID>/status.yaml runs/<TASK_ID>/<role>-output.yaml "$(date +%F)" in_review
```

Stop at the first command that fails. `status.yaml` changes only through these
scripts. [runtime-adapter-contract.md](runtime-adapter-contract.md) is the full
contract, including the ownership lease and the task input integrity check that
an unattended runner must also use. The dashboard follows it.

## Why

Counted on this office's own machine from `runs/*/meta.yaml` on 2026-12-18:

| Month (2026) | Tasks opened | Dispatched through `run-agent.sh` |
| --- | --- | --- |
| July | 145 | 20 |
| August | 113 | 16 |
| September | 91 | 3 |
| October | 79 | 3 |
| November | 53 | 0 |
| December (to the 18th) | 45 | 0 |

The last dispatch was on 2026-10-20. Work is done in conductor sessions, and the
dashboard has its own dispatcher. The earlier decision to keep `auto`
([phase4-auto-runner-decision.md](phase4-auto-runner-decision.md)) counted
finished tasks, not dispatches.

## What went with it

Runner selection and fallback, the runner sandbox flags, parallel dev lanes, the
loop guard and execution budget checkpoints, prompt building (context provider,
completion gate and evidence blocks), the policy preflight and authorization
checks at dispatch, automatic git sync around a dispatch, and the event gateway.

What checks the work itself is unchanged: `validate-yaml.rb`, the output
contract, the reviewer evidence gate, completion gates, the ownership lease, task
input integrity, and the status writers.

The config keys `runner_selector`, `runner_sandbox`, `dependency_guard`,
`context_provider`, `execution_budget` and `gateway` have no reader left in
`run-agent.sh`. They and their validators stay for now, so older run directories
and local config files still validate.

## Steps that now need a command

These ran only when `run-agent.sh` dispatched a role, so most tasks already went
without them:

| Step | Command |
| --- | --- |
| Apply a review decision recorded in the dashboard | `ruby scripts/reconcile-decision.rb <TASK_ID>` |
| Re-check a `blocked` task when the task it waits for is done | `ruby scripts/reconcile-blocked-status.rb` (arguments in its header) |
| See the reviewer evidence gaps while the policy is `warn_only` | `ruby scripts/review-gate.rb <TASK_ID>` |
| Check Go dependency rules before review or deploy | `bash scripts/check-service-dependencies.sh` |
| Push a task's result when `git_sync` is on | `bash scripts/office-git-sync.sh push <TASK_ID>` |

## Going back

Revert the commit that added this file. No run data was migrated.
