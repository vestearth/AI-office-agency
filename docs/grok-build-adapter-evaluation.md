# Grok Build adapter evaluation

> Historical evaluation of a separate runner. For current CLI and IDE setup, use the [Grok Build guide](cursor.md). The existing `cursor-agent` ID remains in use.

Date: 2026-12-03. Status: **not enabled**.

Re-checked 2026-12-19 against Grok Build CLI `2.0.21`; see
[Re-check 2026-12-19](#re-check-2026-12-19). `cursor agent` no longer runs the
CLI described in the 2026-12-03 sections below (`2026.12.02-8b70b6c`), so read
those sections as history.

The `run-agent.sh` runner lane this evaluates is itself retired since 2026-12
([run-agent-dispatch-retired.md](run-agent-dispatch-retired.md)); the CLI facts below
still apply to anything else that starts this CLI.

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

## Re-check 2026-12-19

The Cursor CLI switched itself to the Grok host on 2026-12-08. `cursor-agent`,
`agent` and `grok` in `~/.local/bin` are now symlinks to
`~/.grok/bin/agent-host`, version `2.0.21`. Both `cursor` entry points (the
`~/.local/bin/cursor` shim and the IDE launcher in `/usr/local/bin`) route
`cursor agent` there. The office command is unchanged.

**Result.** `cursor agent -p "$PROMPT"` still starts, answers and can write
files, so it works as the fallback under this account's current settings. It is
not a fail-closed fallback: a refused write exits 0, and so does a run in an
untrusted directory that loaded no project rules. No real role prompt has been
run end to end on this CLI.

### Runs

Seven approved runs in an isolated fixture outside every repository, with no
`--trust`, `--always-approve` or `--yolo`. "Trusted" means
`GROK_FOLDER_TRUST=0`, which lifts the folder-trust gate for one process and
saves nothing.

| Run | Folder | Extra flags | Exit | Outcome |
|---|---|---|---|---|
| 1 | untrusted | none (office form) | 0 | Answered. `AGENTS.md` and skill canaries `NOT_INJECTED`. Hook did not run. No warning on stderr. |
| 2 | trusted | `--output-format streaming-messages-json` | 0 | `AGENTS.md` canary in context, `canary-skill` listed, hook ran, model `grok-4.7`. |
| 3 | trusted | none (office form) | 0 | Wrote the file with the edit tool and ran the shell redirect. |
| 4 | untrusted | `--model grok-4.6 --effort low --output-format json` | 0 | Ran on `grok-4.6`. Saved configuration unchanged. |
| 5 | untrusted | `--sandbox enabled` | 1 | Session not created: the background service could not apply the `workspace` profile. |
| 6 | untrusted | `--sandbox strict` | 1 | Session not created, same cause with the `strict` profile. |
| 7 | untrusted | `--permission-mode default` | 0 | Write refused, no file created, shell step not done. The refusal is only on stderr. |

### Updated matrix

| Check | Against 2026-12-03 | Evidence |
|---|---|---|
| Existing command | Changed, still works | Reaches Grok Build `2.0.21` instead of `2026.12.02-8b70b6c`. |
| Headless print and trust | Changed | An untrusted directory no longer exits 1. Run 1 exited 0 without project rules, skills or hooks. |
| File writes | New check | Run 3 wrote under the user setting `permission_mode = "auto"` in `~/.grok/config.toml`. Run 7, with `default`, was refused and still exited 0. The fallback depends on that user setting. |
| JSON output | Unchanged as an envelope | `json` returns one `type: result` object, now with `modelUsage` naming the model. `stream-json` was not run. |
| Model mapping | Changed in part | The office still passes no model and gets the CLI default, `grok-4.7`. `--model` and `--effort` no longer rewrote the saved selection: `~/.grok/config.toml` and `~/.cursor/cli-config.json` had the same hashes before and after run 4. The JSON does not report the effort used. |
| Authentication | Unchanged | `cursor agent status --format json` reports `authenticated`. |
| Quota | Not tested | No quota fault occurred, so it is unknown whether this CLI's quota message matches the office switch patterns. |
| Skills | Changed | Listed automatically when trusted (run 2), absent when not (run 1). The body is not injected until the skill is used. |
| Hooks | Changed | The project `beforeSubmitPrompt` hook ran in both trusted runs and in none of the untrusted ones. |
| MCP | Unchanged: not task-scoped | Run 2 listed the project server plus three user-level servers. Daemon logs show user-level servers being loaded in every run that created a session. No connection was confirmed. |
| `AGENTS.md` | Changed | In context when trusted (run 2), absent when not (run 1). |
| Replay TASK-VS-089 | Not tested | |
| Session resume | Not tested | |
| Sandbox | Changed, boundary not tested | Both profiles failed at startup (runs 5 and 6), so neither reached the read outside the workspace. The log names `~/.grok/managed_config.toml`, which does not exist here and could not be created under the profile. The local guide says `enabled` means `workspace`, which can read everywhere, and that `strict` limits reads. |

### What this means for the runner

- **Start directory matters.** The workspace root is trusted on this machine.
  `ai-dev-office/` is a nested checkout and is not. A fallback started inside
  `ai-dev-office/` runs without the workspace `AGENTS.md`, skills and guard
  hooks, and nothing in the exit code says so.
- **Exit 0 does not mean the role did its work.** A simulation in a throwaway
  copy of the office, with a stub `cursor` that printed a refusal and exited 0,
  gave two results for the `dev` role. With no `dev-output.yaml`, the run was
  recorded as `runner_complete` and `run-agent.sh` exited 0. With a
  `dev-output.yaml` left from an earlier round, the old file was synced and the
  task moved from `assigned` to `in_review`. From the code, the reviewer role is
  protected: its old output is archived first and a missing one exits 1.

### Rollback criteria after this re-check

- Criterion 2 (a one-off `--model` must not rewrite saved selection) held in one
  run.
- Criterion 3 (fail closed on an untrusted directory) is now worse: the run
  exits 0.
- Criterion 4 (sandbox refuses reads outside the workspace) is still unproven.
- Criterion 5 (rules, skills and hooks load deterministically) holds only in a
  trusted directory.
- Criterion 6 (MCP limited to the task workspace) is still not met.

The decision stays **not enabled** for a separate Grok Build runner, and the
runner priority stays as it is.
