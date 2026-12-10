# Workflow learning (issue #58)

Issue #58 scopes structured post-run observations, recurring-failure
detection, human-approved workflow proposals, and knowledge-backed preflight
warnings. This file covers **step 0**: one vocabulary for what went wrong
(`defect_class`) and a read-only collector that counts it. Nothing here
changes a contract, a policy, or a rule on its own. #58 was closed on
2026-11-27 with steps 1–3 unbuilt; see [Status](#status-2026-11-27).

## `defect_class`

The primary class of a defect, recorded where the defect is diagnosed:

- debugger: `diagnosis.defect_class` in `debugger-output.yaml`
- reviewer: `defect_class` in `reviewer-output.yaml` when the verdict is not
  `approved`

Both fields are schema-optional, so every earlier output stays valid. Both
role contracts (`agents/debugger.md`, `agents/reviewer.md`) require the field
for new work. The vocabulary is `DEFECT_CLASSES` in `validate-yaml.rb`, and
`tests/integration/schema-validator-parity.sh` pins both schemas to it.

It is **not** `failure_classification` (Phase 1D,
[failure-recovery.md](failure-recovery.md)). That is a routing judgment: who
takes the failed task next (`implementation_defect` → debugger,
`environment_runtime` → devops, …). `defect_class` describes what kind of
mistake it was, so recurring kinds can be seen across tasks. One task can carry
both.

| Class | Meaning |
|---|---|
| `missing_tests` | Behavior shipped without the test that would have caught it, or acceptance criteria left unverified. |
| `silent_fallback` | A failure is swallowed or turned into a default, empty, or success value (discarded errors, synthetic fallback data). |
| `logic_error` | The code does the wrong thing on a path it does handle (wrong condition, order, timestamp source, query shape). |
| `regression` | A change undid behavior that was already approved or tested. |
| `idempotency` | Retries, replays, or repeated calls change the outcome (keys, buckets, once-per-period rules). |
| `wrong_target` | The right change landed on the wrong item (file, request, entry, environment). |
| `contract_break` | An API, proto, or generated-artifact change breaks or skips a consumer (signature change, stale generated code). |
| `stale_context` | Work acted on an outdated read of code, docs, or runtime state. |
| `data_migration` | A migration or backfill writes wrong data or drops a constraint's meaning. |
| `config_or_environment` | Config, env vars, deploy wiring, or infrastructure differ from what the code assumes. |
| `other` | None of the above. Use it rather than forcing a poor fit. |

### Where the classes came from

These classes were derived from the 25 debugger diagnoses on record on
2026-10-19. The classification below is an operator-side reading, kept here as
provenance only. The outputs themselves were **not** backfilled.

| Class | Tasks |
|---|---|
| `missing_tests` | TASK-021, TASK-034 (with logic), TASK-055, TASK-056, TASK-EAR-098 |
| `silent_fallback` | TASK-057 (publish errors ignored), TASK-067, TASK-EAR-109, TASK-EAR-197, TASK-EAR-224 |
| `logic_error` | TASK-035, TASK-057 (timestamp source), TASK-EAR-099, TASK-EAR-110, TASK-VS-026 |
| `regression` | TASK-022, TASK-023 |
| `idempotency` | TASK-018, TASK-047 |
| `wrong_target` | TASK-044, TASK-059 |
| `contract_break` | TASK-066, TASK-EAR-107 |
| `stale_context` | TASK-032, TASK-070 |
| `data_migration` | TASK-EAR-108 |
| `config_or_environment` | none of the 25; added for the env/deploy lessons in the knowledge base (an unset env var renders `""` and crashes boot; an unset `USER_API_URL` makes every level-gated launch fail) |

## Collector v0

```bash
ruby scripts/learning-collector.rb            # markdown report
ruby scripts/learning-collector.rb --json     # machine-readable
ruby scripts/learning-collector.rb --since 2026-10-01
```

The collector is read-only (`tests/integration/workflow-learning.sh` checksums
the fixture before and after a run). It reports:

- **Rework**: per project prefix, how many runs ever moved *into*
  `debugging`, and how many such entries there were. `in_review -> in_review`
  rows are mostly progress notes, so they are never counted.
- **Defect classes**: tasks per class, from debugger and reviewer outputs or
  classified independent-review history. A task counts once per class.
  Unknown values and unclassified outputs are listed separately.
- **Recurring**: classes seen in 2 or more distinct tasks. These are
  candidates for a human-reviewed proposal, never a rule.
- **Repositories** named in debugger `affected_files`.
- **Knowledge closeout**: `done` runs with neither a closeout record nor a
  capture.

Baseline on 2026-10-19 (570 runs, 533 done):

- Rework: 15 of 414 EAR runs (4%) and 1 of 38 VS runs entered debugging; 18 of
  112 legacy runs (16%) did.
- Repositories: Missions appears in 11 of the 25 diagnoses.
- Defect classes: none yet (all 25 diagnoses predate the field).

### Slice 0B opt-in pilot

When recording a passing `independent_review` gate under this pilot, the
conductor can add `--defect-class CLASS` to the existing gate command for
a confirmed product-code defect found during review, even when it was
fixed before the gate passed. The class is written on that history row and
as `defect_class=CLASS` in the `completion_gate_updated` event in `meta.yaml`.
Omit the flag if no class was recorded; omission does not mean no defect.
Earlier records are not backfilled, and other gates and verdicts are outside
this pilot. The report remains read-only and does not trigger work.

This covers only the class half of step 0 below. The gate flag still has no
no-defect or unknown disposition, so a passing gate without a class cannot be
read as either one.

### Step 0D review observations

`record-review` on `scripts/update-completion-gate.rb` appends a metadata-only
history row, `phase: review_observations_recorded`, with an optional
`review_observations` list. The recording actor is `pm` or `orchestrator`.
The reviewer is the typed `verdict_ref`, not that actor. One occurrence is
repository + PR + full reviewed SHA + verdict event. Repository + PR alone
does not collapse rounds. An identical later submission is a no-op. A
conflicting payload for the same key fails the whole write. A correction
uses a new event with `supersedes` pointing at the prior effective occurrence
on the same PR; a later round never supersedes anything by itself.

`defects_found`, `no_defect`, and `unknown` are explicit. `unknown` needs
`unknown_reason`. An explicit `missing` disposition is rejected. A field that
is absent is not a no-defect result. Missing reviews are counted only when an
external PR inventory is joined, which this collector does not do.

The collector stays read-only. It unions effective structured classes with
the existing scalar and role-output classes, one count per task and class.
It reports occurrence, disposition, and classified/distinct finding counts,
plus a possible-overlap note when the same class appears under different
finding ids across rounds of one PR. Those structured totals include only
tasks whose observation rows all validated. If one row in a task is
malformed, the collector drops every observation row of that task, names the
task in `excluded_tasks`, and sets `invalid` to that task's observation-row
count, including rows that were themselves valid. That number is not a count
of malformed occurrences and not a review-coverage percentage. A legacy
`defect_class` on the same task, and observations on a peer task, still
count. `--since` still filters on `status.updated_at`. A gate pass or a
merge authorization is not a verdict.

At an external inventory join, roll a PR up in this order: `defects_found` if
any effective occurrence confirms a finding (a later clean round does not
erase it; an explicit supersession can); `no_defect` only when no effective
finding remains and an in-scope clean verdict covers the merged head or an
evidenced equivalent; `unknown` when some evidence exists and those two rules
fail; `missing` when no eligible review evidence exists. Extra commits after
the reviewed revision, without a mapping, block a clean rollup. A cross-PR
backport mapping is an external join, not `supersedes`. No cohort is active.

## Status (2026-11-27)

#58 was closed without building steps 1–3
([closing review](https://github.com/vestearth/AI-office-agency/issues/58#issuecomment-7209388018)).

- **The collector has no input under the current workflow.** It reads
  `defect_class` only from reviewer and debugger outputs, and since
  2026-10-17 almost no work produces them. Reviewer subagents post their
  verdict on the PR, and conductor work closes through `decision.yaml` and
  `reconcile-decision.rb`, which carry no class. A zero in the report means
  nothing was recorded, not that nothing went wrong. (Since the
  [Slice 0B pilot](#slice-0b-opt-in-pilot), a class can also come from a
  passing `independent_review` gate row, or from an effective Step 0D
  review observation; both are still opt-in.)
- **Agent-behaviour learning runs in ai-skills.** On-request reviews of
  session transcripts and Multica runs, kept as dated knowledge-base notes,
  find recurring operator corrections. Fixes land as reviewed ai-skills PRs
  and are checked by replays with the expected answers withheld. Those
  failures (unchecked claims, omissions, under-autonomy) do not fit
  `defect_class`, so that loop does not use it.
- **Product-defect learning is deferred.** Nothing measures recurring
  product-code defects across tasks. Reopen it with evidence, for example when
  an on-request review of reviewer verdicts and decision notes finds the same
  class in 2 or more tasks. The Multica audit SPAR-87 (2026-11-27) proposed
  the first slice: wherever a manual or conductor review result is recorded,
  record a class from `DEFECT_CLASSES`, or a no-defect or unknown disposition.

The collector stays as a read-only report for rework and knowledge-closeout
counts.

## If product-defect learning is reopened

Each step needs collected data first, and each needs a human decision:

0. **Producer**: record the class where reviews actually close (see above),
   keeping no-defect and unknown apart, before any of the steps below.
1. **Proposals**: a recurring class with evidence (task ids, diagnoses)
   becomes a knowledge or workflow proposal through the existing capture and
   librarian lanes. It never becomes a rule automatically.
2. **Preflight lessons**: when a task opens, show at most three relevant
   lessons with their evidence and freshness. They are context, not authority,
   the same principle as [policy-preflight.md](policy-preflight.md). The cap
   keeps this from working against context efficiency.
3. **Proof it helps**: track the recurrence rate of a class after its lesson
   has been surfaced. A lesson that does not lower recurrence is retired.
