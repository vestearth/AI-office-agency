# Getting Started

Commands assume the framework lives at `ai-dev-office/` relative to your workspace root.

## First task

```bash
./ai-dev-office/run-agent.sh intake "Fix wallet callback failure"
TASK_ID="TASK-<PREFIX>-NNN" # use the exact id printed by intake
./ai-dev-office/run-agent.sh open "$TASK_ID" --title "Fix wallet callback" --preset staging
```

`open` creates `runs/<task-id>/status.yaml` with the completion gates you chose (`--preset`,
`--gate <name>:<reason>` or `--no-gates "<reason>"`). Write `runs/<task-id>/task.md` next.

Then work through the roles in one session, PM → Dev or Dev-2 → Reviewer:

1. Read `agents/<role>.md`, `runs/<task-id>/task.md`, `status.yaml` and the earlier role outputs.
2. Do the role's work and write `runs/<task-id>/<role>-output.yaml`.
3. Record it, from the `ai-dev-office` directory, stopping at the first command that fails:

```bash
ruby validate-yaml.rb "$TASK_ID"
ruby scripts/enforce-output-contract.rb "$TASK_ID" dev
ruby scripts/sync-status-from-output.rb "$TASK_ID" dev \
  "runs/$TASK_ID/status.yaml" "runs/$TASK_ID/dev-output.yaml" "$(date +%F)" in_review
```

The sync moves `current_agent` to the next role. `run-agent.sh` does not run agents
([run-agent-dispatch-retired.md](run-agent-dispatch-retired.md)); for an unattended step, use
**Start task** in the [dashboard](../dashboard/README.md).

If upstream work is required, PM sets `phase: blocked` with `blocked_on`, `waiting_for`, and `ready: false`.
Do not start the next role while a task is blocked.

## Profiles

```bash
./ai-dev-office/run-agent.sh --profile generic status "$TASK_ID"
OFFICE_PROFILE=games-labs ./ai-dev-office/run-agent.sh verify "$TASK_ID"
```

See `docs/config-profile-merge-contract.md` and `profiles/README.md`.

## Validate runtime files

```bash
ruby ai-dev-office/validate-yaml.rb "$TASK_ID"
```

Run after saving `status.yaml` or any `<agent>-output.yaml` to catch missing fields,
invalid routing, malformed YAML, and `phase` vs `state` mismatches.

## Status command

```bash
./ai-dev-office/run-agent.sh status
./ai-dev-office/run-agent.sh status "$TASK_ID"
```

Read-only summary of phase, routed agent, readiness, blocked dependencies, validation state,
and the next role. Task ids may use `TASK-<PREFIX>-NNN`, `TASK-PKG-NNN`, or `TASK-NNN` (legacy; do not allocate new unprefixed ids when the registry is active) (see docs/multi-user-git.md).

## Operator helpers

```bash
./ai-dev-office/run-agent.sh intake "Fix wallet callback failure"
./ai-dev-office/run-agent.sh verify "$TASK_ID"
./ai-dev-office/run-agent.sh cleanup
```

Non-mutating in v2. Skill guides: `docs/skills/office-intake.md`, `docs/skills/office-verify.md`, `docs/skills/office-cleanup.md`.

## Bootstrap a target project

```bash
./ai-dev-office/scripts/bootstrap-project.sh --target ../target-project --profile generic
./ai-dev-office/scripts/sync-to-project.sh --target ../target-project --profile games-labs
```

Creates starter project files and refreshes installed framework files per `templates/install-manifest.yaml`.
Does not copy runtime task history, logs, or local machine config by default.

## Scaffold and migrate

```bash
./ai-dev-office/run-agent.sh "$TASK_ID" scaffold dev
./ai-dev-office/run-agent.sh "$TASK_ID" scaffold reviewer --force
ruby ai-dev-office/migrate-legacy-runtime.rb "ai-dev-office/runs/$TASK_ID/reviewer-output.yaml"
```

## Agents and workflow

| Agent | Role |
|-------|------|
| PM | Creates tasks, plans, assigns Dev/Dev-2 |
| Dev / Dev-2 | Implementation; hand off to Reviewer (`in_review`) |
| Reviewer | Review, build/test; route to Done, Debugger, DevOps, or Free Roam |
| Debugger | Root-cause fixes |
| DevOps | Docker, CI/CD, deployment |
| Free Roam | Escalation and unblocking |

```text
User Request -> PM -> Dev/Dev-2 -> Reviewer -> Done
                 |       \             |
            (unclear)  Dev-2        (rejected)     (infra)
                 |    (parallel)      |               |
                 v        |           v               v
             Free Roam   |        Debugger         DevOps
```

### Runtime state

- `phase` and `state` should stay aligned; `in_review` is the reviewer queue after Dev handoff
- `blocked` + `blocked_on` / `waiting_for` / `ready: false` mean no role should start
- `current_agent` names the next role; the status writers set it
- `iteration` counts rework rounds; past `office.config.yaml -> loop_guard.max_iterations` (default 8) hand the task to Free Roam
- `runs/` is runtime state and should stay gitignored except for `runs/.gitkeep`

## Runbooks

| Scenario | Path |
|----------|------|
| New feature | PM → Dev → In Review → Done |
| Urgent bugfix | PM (critical) → Dev → In Review → Done |
| Infra task | PM → DevOps → In Review → Done |
| Parallel dev | PM parallel plan → dev + dev-2 → Reviewer |

Target-project architecture and naming rules belong in the **target project's** `AGENTS.md`, not this framework doc.

## Integration tests

```bash
ai-dev-office/tests/integration/contract-foundation.sh
ai-dev-office/tests/integration/status-command.sh
ai-dev-office/tests/integration/bootstrap-sync.sh
ai-dev-office/tests/integration/profile-merge.sh
```

Full list: see [README.md](../README.md#integration-tests).
