# Execution Evidence Contract

The canonical contract for **evidence that a verification command was actually
executed**. Downstream repos (`ai-skills`, `knowledge-base`) consume this
grammar verbatim — change it here first.

- Ledger: `runs/<task-id>/evidence.yaml`
- Logs: `runs/<task-id>/evidence/<ev-id>.log`
- Schema (documentation): [evidence.schema.yaml](../schemas/evidence.schema.yaml)
- Runtime rules: `validate-yaml.rb` (hardcoded, as with every other contract here)

## Principle

A claim ("tests pass", "the build is green") is prose. Evidence is a command
that ran, its exit code, and a hash of its captured output taken at a known repo
sha. The validator **recomputes** the hash, so a fabricated record or an edited
log fails validation instead of being taken on trust.

## Recording evidence

```bash
scripts/record-evidence.sh <TASK_ID> [--type command|test|build|static_check|artifact] -- <command...>
```

Run it from the directory the command should execute in — repo provenance is
taken from that working directory, not from the office repo. It:

1. runs the command for real, capturing stdout+stderr to `evidence/<ev-id>.log`;
2. records exit code, `repo` (git toplevel path, or the cwd outside a repo),
   `repo_origin` (portable identity — see below), `repo_sha` (HEAD, or
   `unknown`), `working_tree_dirty` (`git status --porcelain`), an ISO-8601
   UTC `executed_at`, and `run_id` (the run it was recorded under — see below);
3. appends the record to `evidence.yaml` under the per-task `.lock` (the same
   advisory flock the driver uses for `status.yaml` / `meta.yaml`);
4. prints the evidence id and **exits with the command's exit code** — a failing
   check still fails the caller; the failure is recorded, not swallowed.

The recorded `command` is UTF-8 whatever the locale. Because the command has
already run, bytes that are not valid UTF-8 are replaced with U+FFFD rather
than refused; the log keeps the exact output.

## Repository identity vs path

Two fields, two jobs:

- `repo_origin` is the **identity** — `owner/repo`, e.g. `SparqLab/missions`.
  It is normalized from `git remote get-url origin`: the remote path after the
  host, minus a trailing `.git`. Both remote forms normalize to the same value
  (`git@github.com:SparqLab/missions.git` and
  `https://github.com/SparqLab/missions.git` → `SparqLab/missions`), and GitLab
  subgroups keep their full path (`group/sub/repo`). It is `null` when the repo
  has no origin or the remote is a local / `file://` path — those carry no
  portable identity. This is the field downstream consumers should read.
- `repo` is the **local git toplevel path** (or the cwd outside a repo). It is
  operator-specific and not portable; it exists so the strict-SHA check below
  has something it can resolve on this machine.

## Tracing evidence back to its run

Each record carries `run_id`, its **foreign key into the run store** —
`runs/<task-id>/run-records/<run_id>.yaml` (see
[run-records.md](run-records.md)). It answers "which execution produced this
evidence", and through the record: which `client` ran, under which `role`, at
which `repo_sha`. The join is **one-directional**: evidence points at runs, runs
carry no list of the evidence they produced.

The value is read from `AI_DEV_OFFICE_RUN_ID`, which an adapter (the dashboard's
Start task) sets for the scripts of its run. It uses the run-id grammar verbatim — this contract
does not define a second one.

`run_id` is `null` when that variable is unset or empty: the wrapper is
legitimately usable outside a dispatch (an operator recording evidence by hand),
and it records nothing rather than guessing an id, exactly as `repo_origin` does
for a repo with no origin. A null `run_id` never fails validation and never
changes how the wrapper behaves.

Resolution rules in the validator:

- a non-null `run_id` must match the grammar **and** name an existing record
  under this task's `run-records/`. A dangling id fails validation, exactly as a
  dangling `evidence_refs` id does. Since resolution is scoped to the citing
  task's directory, an id belonging to another task cannot resolve either.
- the record store not existing is **not** an excuse. It is tolerated only while
  nothing points into it: a legacy task with no `run-records/` directory and
  null (or absent) `run_id`s validates unchanged, while a non-null id against a
  missing store is a dangling FK and fails.
- the field is optional, not required. Records written before this join existed
  carry no `run_id` key at all and keep validating; the wrapper writes it — null
  or real — on every record from here on.

## ID grammar

`ev-NNN` — literal `ev-`, then a zero-padded sequence of at least 3 digits
(`ev-001`, `ev-002`, … `ev-1000`). Ids are allocated by the wrapper, stable once
written, and unique within a task. They are **not** globally unique: an id is
only meaningful together with its task id.

## Referencing evidence from role outputs

Any `<role>-output.yaml` may carry an optional `evidence_refs` list at the top
level and/or per claim:

```yaml
evidence_refs: [ev-001]
claims:
  - claim: "the unit suite passes on this branch"
    evidence_refs: [ev-001, ev-002]
```

`evidence_refs` is optional — outputs written before this contract keep
validating unchanged. But every id that IS listed must exist in the same task's
`evidence.yaml`: a dangling id fails validation. Ids resolve only within the
citing task, so citing an id that happens to also exist in another task is not
detectable — evidence ids are task-scoped, not global.

## Staleness rule

`repo_sha` is provenance, not a liveness assertion. By default the validator
does **not** compare it against the repo's current HEAD — re-validating a
finished task months later must not start failing because the branch moved on.

Set `EVIDENCE_STRICT_SHA=1` to opt into the strict check, which fails validation
when `repo_sha` differs from HEAD of `repo`. It is skipped when `repo_sha` is
`unknown` or the path is no longer a git repo. Use it when the evidence is meant
to describe the tree in front of you right now (e.g. a merge-readiness gate).

## Where evidence lives

`evidence.yaml`, `evidence/` and `run-records/` are gitignored by the `runs/`
allowlist in `.gitignore`. They stay in the checkout that recorded them. The
files that do sync (`status.yaml` gates, `*-output.yaml`) cite their ids, so
those ids resolve only in that checkout. `authorization.yaml` is different: it
syncs.

A copy without these files fails validation for every task that cites
evidence. That includes a worktree, a fresh clone, a `git archive` export and a
cloud session. The errors read `references evidence but … evidence.yaml does
not exist` or `artifact_path not found`. This is expected and is not a defect
in the task. On 2026-11-27, 121 of 638 runs failed this way from a git-only copy
and passed in the main checkout.

To validate or run a gate writer in such a copy, first copy the three paths that
exist for the task from the recording checkout:

```bash
rsync -a <recording-checkout>/runs/<TASK>/evidence.yaml \
  <recording-checkout>/runs/<TASK>/evidence \
  <recording-checkout>/runs/<TASK>/run-records \
  <copy>/runs/<TASK>/
```

Never recreate, edit or stub evidence to make a copy validate.

Why it stays local: logs can hold account ids, email addresses and internal
addresses, and this repo is public. The ledger is not synced either, because
every runtime that works office tasks runs on the operator's machine against the
main checkout. Decision and revisit trigger: ADR-AIO-0008 in knowledge-base
(`30 ADR/`). Revisit when an office task is worked from another machine or a
cloud session, or when two or more sessions in 30 days are blocked by these
errors.

## Scope

This slice implements the **producer wrapper** lane only: evidence exists because
an agent invoked the wrapper. Post-hoc re-execution of recorded commands for
high-risk tasks is separate work (issue #12).
