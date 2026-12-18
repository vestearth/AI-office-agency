# AI Dev Office Model Routing (Codex-first)

> **Scope:** this was the routing policy of `run-agent.sh`'s automated runner lane,
> which is retired ([docs/run-agent-dispatch-retired.md](docs/run-agent-dispatch-retired.md)).
> No script applies it. Use it as guidance for which tool suits a role when you pick a
> CLI for Start task or delegate. Who conducts a task is in [AGENTS.md](AGENTS.md).

## Routing Matrix

| Role | Default runtime | Goal |
|---|---|---|
| `pm` | Codex | Task slicing, acceptance criteria, risk register |
| `dev` | Codex, Cursor CLI Agent, or Cursor IDE | Implementation, focused tests, merge-ready output |
| `dev-2` | Codex, Cursor CLI Agent, or Cursor IDE | Cross-service implementation, migration safety |
| `reviewer` | Codex | Regression, compatibility, release risk review |
| `debugger` | Codex | RCA, minimal-risk fixes, production-aware mitigations |
| `devops` | Codex | CI/CD, deploy risk, runbook and infra changes |
| `free-roam` | Codex | Ambiguity resolution, stuck-pipeline arbitration |

## Trigger Rules (Codex-first)

- Require evidence from build/tests, scoped changes, and the existing YAML handoff contract.
- Escalate to `free-roam` when blockers repeat, scope is unclear, or risk is too high for a single pass.
- For high-risk work (multi-service, contract change, production incident), add **human** review or an extra Codex review round with stricter checklist—no separate model required unless evidence shows it's necessary.

## Secondary Manual Advisory Lanes

- Claude and Antigravity CLI may be used as `manual advisory lanes` for PM critique, reviewer second opinion, and selective dev/debugger cross-checks.
- They do not replace `reviewer` / `debugger` gates.
- Any role response remains draft until normalized into AI Dev Office artifacts and validated.

## Cost and Throughput Guardrails

- One focused pass per phase unless risk demands another.
- Avoid repeated calls for formatting-only edits.
- Keep prompts short: scope, acceptance criteria, artifact paths, and prior `blockers`.

## Minimal Workflow

1. `pm` (Codex): scope and acceptance criteria.
2. `dev` or `dev-2` (Codex, Cursor CLI Agent, or Cursor IDE): implement and test.
3. `reviewer` (Codex): release readiness and verdict.
4. `debugger` (Codex): only when review requests fixes or incidents need RCA.
