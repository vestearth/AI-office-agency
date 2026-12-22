# Codex Guide

Codex is a primary **conductor** in the operator model ([AGENTS.md](../AGENTS.md)):
a human commands it directly to own a task, solo or delegating to subagents
(Grok Build, Antigravity CLI). It is also one of the CLIs the dashboard's
[Start task](../dashboard/README.md) can run for a single step. `run-agent.sh` no
longer runs Codex ([run-agent-dispatch-retired.md](run-agent-dispatch-retired.md)).

As an operator Codex is never written into a machine field — machine fields hold
role enums only; conductor/subagent provenance goes in free-text. The governed
writers add `operator: codex` to their history rows from Codex's shell.

Codex must execute against the real repository using source evidence, selected
ai-skills, project `AGENTS.md`, current tests/checks, and verification results.
It must not treat SocratiCode, run records, or historical notes as final truth.

As a conductor, Codex opens a new task with `./run-agent.sh open <TASK_ID>`
and a completion-gate decision (`--preset`, `--gate`, or `--no-gates "<reason>"`),
never by hand-writing `status.yaml` (see
[completion-gates.md](completion-gates.md#opening-a-task-with-gates-55)).

## Output contract

For each role, write `runs/<task-id>/<agent>-output.yaml` per the Output Contract
in `agents/<agent>.md`, then record it with the three commands in
[getting-started.md](getting-started.md#first-task).

Concise Codex-first role starters: `role-prompt-templates-codex-first.md`.

## SocratiCode in Codex sessions

Use SocratiCode MCP when exposed; otherwise fall back to `scripts/socraticode-tcp-wrapper.sh` or local CLI before manual repo inspection. See [socraticode.md](socraticode.md).

## Related docs

- [getting-started.md](getting-started.md) — first task, status, validate
- [cursor.md](cursor.md) — Grok Build subagent and IDE lane
- [config-profile-merge-contract.md](config-profile-merge-contract.md) — profile overlays
