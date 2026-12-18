# Cursor Guide

Cursor is the interactive coding cockpit for manual assist, UI-heavy edits, and
human-in-the-loop coding. Cursor Agent and Cursor IDE must still work from
source evidence, selected ai-skills, project `AGENTS.md`, current repository
truth, tests, and verification results.

In the operator model ([AGENTS.md](../AGENTS.md)) Cursor's default role is
**subagent** — a conductor (Claude or Codex) delegates workspace-local edits to
it. It may also conduct local-workspace tasks directly, and the dashboard's
[Start task](../dashboard/README.md) can run one step with its CLI.
`run-agent.sh` no longer runs Cursor or writes a `.cursor-prompt.md`
([run-agent-dispatch-retired.md](run-agent-dispatch-retired.md)).
As an operator it is never written into a machine field; provenance goes
in free-text. (Cursor is also the intentionally un-wired ai-skills oracle lane on
this team — see knowledge-base ADR-0002; that is independent of its operator role.)

## Doing a role in Cursor

1. Read `ai-dev-office/agents/<agent>.md`
2. Read `runs/<task-id>/task.md`, `status.yaml` and the earlier role outputs
3. Follow the Output Contract
4. Save `runs/<task-id>/<agent>-output.yaml`
5. Record it with the three commands in [getting-started.md](getting-started.md#first-task)

Every operator shares `runs/<task-id>/`. Different roles of one task may be done
in different tools, but never the same role in two tools at once.

## Cursor rules and subagents

Install and template guidance: [cursor-templates.md](cursor-templates.md).

For session-closeout `knowledge-librarian` on Cursor, keep Auto (`model:
inherit` on the Cursor adapter). Do not force Terra/Sol; that quality-first
profile remains Codex-only — see
[workflows/knowledge-librarian.md](../workflows/knowledge-librarian.md).

## Related docs

- [codex.md](codex.md) — Codex conductor
- [getting-started.md](getting-started.md) — validate and status
