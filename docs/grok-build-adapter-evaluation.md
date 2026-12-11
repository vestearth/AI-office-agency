# Grok Build adapter evaluation

Date: 2026-12-03. Status: **not enabled**.

This records a read-only probe of the rebranded Cursor / Grok Build CLI as a
possible execution adapter for AI Dev Office. It does not change
`runner_selector`, `run-agent.sh`, or model routing. AI Office `runs/` stays
the task and evidence owner. Provider chat sessions are not knowledge-base
memory.

## What was probed

- IDE launcher: Cursor 3.32.25 (`d3b7354f6e7809088c6623719f50cfbdf33a0480`).
  `/usr/local/bin/cursor` and `/usr/local/bin/grok-build` are the same symlink
  to `Cursor.app` `bin/code`. Its help text says `Usage: grok-build`.
- Agent CLI: `cursor-agent` and `agent` both point at
  `2026.12.02-8b70b6c`. `cursor agent` and `grok-build agent` reach that CLI.
  `~/.local/bin/cursor` is a shim that delegates to the IDE binary when one
  is on `PATH`.
- Office invocation, unchanged: `cursor agent -p "$PROMPT"` in
  `run-agent.sh`. No `--model`, `--trust`, `--sandbox`, or
  `--output-format`.
- Account CLI selection before the probe: `grok-4.7`, context `256k`,
  reasoning `medium`, `hasChangedDefaultModel: true`. Catalog label `auto`
  is the listed default, not this account's selected model.
- Live calls used an isolated fixture at `/tmp/grok-build-adapter-eval` with
  copies of `runs/TASK-VS-089/{task.md,status.yaml,decision.yaml,evidence.yaml}`.
  The canonical task directory was not modified.

## Compatibility matrix

| Check | Result | Evidence |
|---|---|---|
| Cursor CLI after rebrand | Pass for the existing command | `cursor agent --help` and `grok-build agent --version` both serve CLI `2026.12.02-8b70b6c`. The office command name still resolves. |
| Headless print | Pass only with trust | Without `--trust`, exit 1: `Workspace Trust Required`. With `--trust --mode ask --sandbox enabled -p`, exit 0. |
| JSON output | Pass as an envelope | `--output-format json` returns one `type: result` object with `session_id` and `usage`. `--output-format stream-json` returns `system/init`, assistant text, and `result`. The handoff probe's `result` string mixed a preamble with JSON, so it is not a role-output document. |
| Model mapping | Fail for office control | Office passes no model, so the CLI uses `~/.cursor/cli-config.json` `selectedModel`. `--model grok-4.7-low` on one stream call persisted `reasoning_effort: low`. Restored to `medium` in this session. `result` JSON has no model field; `stream-json` `system/init` does (`Grok 4.7 256K Low` on that call). |
| Authentication | Pass | `cursor agent status --format json` was `authenticated` with access and refresh tokens. `about` reported Premium and `apiKeySource: login`. Accepted env names are `GROK_BUILD_API_KEY` or `CURSOR_API_KEY`. Endpoint default remains `https://api2.cursor.sh`. |
| Quota | No fault observed; no balance | Status and about expose no remaining quota. The short calls returned usage tokens and did not match the office switch patterns (`insufficient_quota`, `quota exceeded`, `rate limit`). |
| Skills | Fail as an automatic contract | A fresh no-tool session answered `NOT_INJECTED`. The skill canary was returned only after the prompt told the model to read `.cursor/skills/canary-skill/SKILL.md`. |
| Hooks | Fail | Project `beforeSubmitPrompt` hook `.cursor/hooks/mark.sh` did not create its marker file. |
| MCP | Not task-scoped | In the fixture, project server `eval-dummy` was `not loaded (needs approval)`. User servers `socraticode` (`ready`) and `figma` (`requires_authentication`) were still listed. `--approve-mcps` was not passed. |
| `AGENTS.md` | Fail as an automatic contract | Same fresh session: `NOT_INJECTED`. The canary was returned only when the prompt named the file. |
| Replay TASK-VS-089 | Pass as read-only reconstruction | Ask-mode read of the copied handoff reported phase `done`, decision `approve`, production revision `114`. It did not write `runs/TASK-VS-089`. |
| Session resume vs evidence recovery | Separated | Resume of session `778ed49c-aa36-4cfd-b086-e9d18bfb3f70` answered `done` with tools forbidden. A new session (`b3284c52-ac02-4ecb-9c8a-871ac4bcb6a5`) answered `NOT_INJECTED`. There is no import subcommand. Session commands are `create-chat`, `ls`, `resume`, and `--continue`. |
| Permissions and privacy | Fail as a repository boundary | `--sandbox enabled` still read `/tmp/grok-outside-secret.txt`, outside `--workspace`. User CLI config has `sandbox.mode: disabled`, `approvalMode: unrestricted`, `ghostMode: false`, and `privacyMode: 4` (numeric cache only; this probe does not name that mode). Deny list was empty. |

## Rollback criteria

Do not enable a Grok Build runner, and do not change the current Cursor path,
unless every item below is already true. None of them are true after this
probe.

1. `runner_selector.priority` stays `codex`, `cursor-agent`, `cursor`.
   `run-agent.sh` stays on `cursor agent -p` with no `--model`, `--trust`,
   `--force`, `--yolo`, or `--approve-mcps`.
2. A one-off `--model` flag must not rewrite
   `~/.cursor/cli-config.json`. The 2026-12-03 probe did rewrite
   `reasoning_effort` from `medium` to `low`; it was restored before this
   note was written. Re-check `selectedModel` after any future probe.
3. Headless execution must fail closed on an untrusted directory without
   granting `--trust`. Adding `--trust` to the office runner would widen
   the current failure.
4. `--sandbox enabled` plus `--workspace` must refuse absolute reads outside
   that workspace. This probe did not.
5. Project hooks, project skills, and `AGENTS.md` must load deterministically,
   or the adapter contract must say they do not. Today they do not load unless
   the prompt tells the model to read the files. Hooks did not run.
6. MCP visibility must be the task workspace, not the operator's user MCP
   list.
7. Recovery of a task must come from `runs/<task-id>/` files. A provider
   `session_id` may be resumed for debugging, and must not be written into
   `status.yaml`, `evidence.yaml`, or `knowledge-base/`.
8. Role output remains `runs/<task-id>/<role>-output.yaml`, validated by
   `validate-yaml.rb`. A CLI `result` string is not that file.

If a later experiment flips any of those checks, revert the office diff,
restore `~/.cursor/cli-config.json` `selectedModel` to the pre-probe value,
and leave the runner priority untouched.
