---
name: ai-dev-office
description: >-
  Multi-agent dev office framework for orchestrating AI agents as a dev team.
  Use when the user wants to create tasks, assign work to agents, run the dev
  pipeline, check task status, or manage the AI Dev Office workflow. Triggers:
  "create task", "assign to dev", "run agent", "check status", "office",
  "pipeline", "PM", "reviewer", "debugger", "devops", "free roam".
---

# AI Dev Office

Seven agents (PM, Dev, Dev-2, Reviewer, Debugger, DevOps, Free Roam) with YAML handoffs under `ai-dev-office/runs/<task-id>/`.

AI Dev Office coordinates the workflow and records the verification trail. It
does not replace current repository files, tests, CI, logs, runtime config, API
contracts, or actual runtime behavior as source of truth.

This file is only the entrypoint. Before acting on runner, profile, Grok Build, or SocratiCode behavior, follow the linked guide for that topic.

Must-read runtime anchors:
- Role prompts in `agents/*.md` are authoritative.
- Task state in `runs/<task-id>/status.yaml` is the AI Dev Office run-state record.
- Use linked docs before changing runner, profile, Grok Build, or SocratiCode behavior.

## Docs (read these first)

| Guide | When |
|-------|------|
| [docs/getting-started.md](docs/getting-started.md) | First task, recording role outputs, status, validate |
| [docs/codex.md](docs/codex.md) | Codex conductor |
| [docs/cursor.md](docs/cursor.md) | Grok Build CLI and IDE |
| [docs/claude.md](docs/claude.md) | Claude conductor (interactive lane); closing a task |
| [docs/antigravity.md](docs/antigravity.md) | Antigravity CLI research / wide-context subagent |
| [docs/gemini.md](docs/gemini.md) | Superseded pointer (historical Gemini naming) |
| [docs/cursor-templates.md](docs/cursor-templates.md) | `.cursor/rules` / `.cursor/agents` |
| [docs/socraticode.md](docs/socraticode.md) | Indexed discovery (env-based paths) |
| [profiles/README.md](profiles/README.md) | `--profile` selection |
| [AGENTS.md](AGENTS.md) | Framework portability rules |

`run-agent.sh` runs no agents ([docs/run-agent-dispatch-retired.md](docs/run-agent-dispatch-retired.md)). Do the role's work in this session and record it as [docs/getting-started.md](docs/getting-started.md) shows.

## Minimal commands

```bash
./ai-dev-office/run-agent.sh intake "Describe the task"
TASK_ID="TASK-<PREFIX>-NNN" # use the exact id printed by intake
./ai-dev-office/run-agent.sh open "$TASK_ID" --title "…" --preset staging   # or --no-gates "<reason>"
./ai-dev-office/run-agent.sh status "$TASK_ID"
ruby ai-dev-office/validate-yaml.rb "$TASK_ID"
ruby ai-dev-office/scripts/knowledge-capture.rb "$TASK_ID"   # post-task durable capture (suggest-only)
ruby ai-dev-office/scripts/knowledge-closeout.rb --scope KEY --durable-delta yes|no --existing-impact yes|no --record   # session-closeout routing
ruby ai-dev-office/scripts/validate-knowledge-librarian.rb path/to/audit.yaml
```

Profile example: `./ai-dev-office/run-agent.sh --profile generic status "$TASK_ID"`

## Grok Build session

1. Read `agents/<role>.md` for Output Contract
2. Read `runs/<task-id>/task.md` and `status.yaml`
3. Save `runs/<task-id>/<role>-output.yaml`
4. Run `validate-yaml.rb`

Rules/subagents: [docs/cursor-templates.md](docs/cursor-templates.md). Role text stays in `agents/*.md`.

## Key paths

- `run-agent.sh` — task helpers (supports `--profile` / `OFFICE_PROFILE`)
- `agents/*.md` — role prompts (authoritative)
- `office.config.example.yaml` — portable config template
- `validate-yaml.rb` — runtime YAML validator
- `scripts/knowledge-capture.rb` — post-task durable knowledge capture, suggest-only (lane-neutral runner; see `workflows/knowledge-capture.md`)
- `scripts/knowledge-closeout.rb` — session-closeout routing between capture and librarian; records every pass, skip included (see `workflows/knowledge-closeout.md`)
- `scripts/validate-knowledge-librarian.rb` — validate session-closeout, weekly, or on-demand librarian audit artifacts outside TASK state

Integration tests: [README.md](README.md#integration-tests).
