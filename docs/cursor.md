# Grok Build guide

Grok Build was formerly Cursor. Open the IDE with `grok-build .` or run
`grok` in the workspace. Check `grok --version` and `grok-build agent --version`
when diagnosing an installation. On installations with the unified agent host,
`cursor-agent` and `agent` can be aliases for `grok`.

## Working on a task

1. Open the workspace and repository `AGENTS.md` files. Read the assigned
   `agents/<role>.md`, `runs/<task-id>/task.md`, `status.yaml` and previous outputs.
2. Confirm the scope with the conductor. Use the relevant skill and verify
   source, tests and runtime evidence. Only one operator runs a given role at a time.
3. Write `runs/<task-id>/<role>-output.yaml` and run
   `ruby validate-yaml.rb <task-id>` from the office directory. Follow the
   [output contract](runtime-adapter-contract.md) when recording the result.

Claude and Codex are the default conductors. Grok Build can take scoped work
or run an interactive session. Use the session or dashboard **Start task**.
The shell dispatcher is retired. Use the conductor session or the dashboard to run a role.

## Compatibility and discovery

- Keep `cursor-agent` and `cursor` in runner configuration, historical records
  and UI integrations that require them. Use `cursor` in the existing
  `history[].operator` enum for this adapter. Record Grok Build and the actual
  model in free text. A role field takes the role name. The dashboard shows
  these names as `grok` or Grok Build; the stored values do not change.
- [Install the IDE templates](cursor-templates.md). Keep `.cursor/rules/`,
  `.cursor/agents/` and the host's `~/.cursor/mcp.json` in their existing locations.
  Never copy private settings into a repository.
- From the project root, check `grok inspect --json`. Inspect the names of
  `agents` and `mcpServers` and the paths in `projectInstructions`. Discovery
  alone does not establish that a model ran or a server is healthy.
- If the CLI misses an IDE role, link the corresponding file as described in
  [the template guide](cursor-templates.md) or use
  `grok --agent .cursor/agents/ai-dev-office-dev.md` for that role.
- Keep `model: inherit` for the [knowledge librarian](../workflows/knowledge-librarian.md).
  The session supplies the model. Do not force a Codex slug or assume a model
  from the executable name.

See [SocratiCode](socraticode.md), [Codex](codex.md) and the
[historical adapter evaluation](grok-build-adapter-evaluation.md).
