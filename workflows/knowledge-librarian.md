# Knowledge Librarian Workflow

This workflow reviews `knowledge-base/` for stale, unsupported, contradictory,
or operationally useful knowledge. It stays outside the AI Dev Office role and
phase machine: it never becomes `current_agent`, never mutates `status.yaml`,
and does not require a TASK id.

Repository source, tests, CI, logs, runtime config, current contracts, and
actual runtime behavior remain stronger evidence than the vault.

## Invocation And Limits

- Run at the end of every non-trivial working session, weekly, or on demand
  against an explicit scope.
- For session closeout, the conductor first runs the closeout decision in
  [`knowledge-closeout.md`](knowledge-closeout.md) and dispatches the librarian
  once before the final closeout or handoff only when that record calls for it
  (`librarian`, `librarian_reconcile`, or a task-less capture). A recorded
  `skip` is a complete closeout. Scope it to notes, flows, decisions, and source
  repositories touched or relied on during that session; do not expand it into
  a full-vault sweep.
- Use a stable closeout scope key made from the parent thread plus the coherent
  product workstream. The same feature or flow remains one scope across QA,
  design, implementation, configuration, publish, and follow-up turns. Do not
  use a turn id, task label, phase name, or closeout task name as the scope key.
- Before spawning, inspect active and completed subagents in the parent thread.
  If a librarian already exists for the scope, do not spawn another one. Reuse
  it with `followup_task` when later turns add material evidence and reconcile
  the existing findings/audit; skip the follow-up when no durable evidence
  changed. A new librarian is allowed only for a genuinely distinct product
  workstream.
- This trigger is independent of task `done` and never mutates task state.
- There is no reliable cross-lane after-session runtime, so the trigger runs
  before the final response. Report an unavailable or failed dispatch in the
  closeout instead of pretending that a post-session audit will run later.
- Default limit: at most 5 notes or 20 minutes, whichever comes first.
- Prefer high-risk notes first: current-behavior ADRs, end-to-end flows,
  frequently referenced notes, and publication candidates.
- **Model profile by runner (coordinator policy):**
  - **Codex:** explicitly dispatch as GPT-6 Luna at High reasoning with the
    Standard speed tier; do not leave a Codex librarian on Auto. Escalate to
    GPT-6 Sol at High only for a cross-repository scope, architecture
    decision, important contract, or materially conflicting evidence. Record
    the escalation reason in the audit scope or closeout. Ordinary Codex audits
    remain Luna High.
  - **Grok Build (IDE / Agent Task):** inherit the session model (omit an explicit model, or
    keep the Grok Build adapter `model: inherit`). Do not force Codex model slugs on
    the Grok Build lane. Check the selected model in the session. Codex escalation
    rules above apply only to Codex.
  - This split is a coordinator/model-routing policy only; it does not change
    the librarian's evidence or write boundaries.
- Write the audit artifact to:

```text
knowledge-reviews/<timestamp>-<scope>.yaml
```

The artifact must match `schemas/knowledge-librarian-output.schema.json` and
pass `scripts/validate-knowledge-librarian.rb`.

## Process

1. **Detect** — run or consume `knowledge-base/scripts/check_vault_links.py` and
   inspect the scoped notes for source, freshness, link, duplicate, orphan, and
   publication risks.
2. **Prioritize** — select the smallest high-value batch within the run limits.
3. **Source-review** — apply `ai-skills/skills/knowledge-source-review/SKILL.md`.
   Compare durable claims with current repository or runtime evidence.
4. **Track lifecycle** — give each finding a stable fingerprint and record
   `new`, `recurring`, `resolved`, or `suppressed`. A resolved finding requires
   an answer, closure evidence, and `closed_at`.
5. **Propose or write** — use the policy below. Record every proposed or applied
   change in the audit artifact.
6. **Verify** — validate the artifact and run the vault checker after any
   applied write.

## Capture Triggers

The librarian may capture completed work when it discovers durable knowledge:

- **Large feature** — completion is verified and the work introduces or changes
  a cross-repository flow, API/contract/schema, user-facing capability,
  operational behavior, or durable implementation decision. Diff size alone is
  not evidence that a feature is large.
- **Resolved debugging** — root cause, fix, and regression or runtime
  verification are all available. If any part is missing, keep the question
  open with `evidence_state: partial` instead of claiming resolution.

Search existing notes first and prefer updating the owning project note or flow
over creating a duplicate.

## Capture Precedence

Before proposing a new capture, check the existing vault notes, Review Queue,
any relevant `runs/<task-id>/knowledge-capture-output.yaml`, and prior
same-scope Librarian audits — the closeout record's `must_inspect` list names
them. When the closeout action is `[capture, librarian_reconcile]`, the capture
runs first and the librarian limits itself to the existing-note impact. When a pending capture proposal already covers the
same durable outcome, reconcile or reference that proposal instead of creating
a duplicate finding, note proposal, or write. Record the source proposal or
prior finding fingerprint in the audit evidence.

This precedence rule does not create a task `done` hook, make capture automatic,
or allow the Librarian to mutate `status.yaml` or role outputs. If no task-bound
capture artifact exists, continue with the normal bounded Librarian workflow.

## Write Policy

### Default

Use `write_mode: proposal_only`. Do not edit the vault. Human review happens
before a proposal is applied.

### Explicitly approved scope

Use `write_mode: approved_scope_auto_write` only when the target workspace's
`knowledge-base/AGENTS.md` explicitly names the product scope and allowed write
targets. The audit artifact must cite that policy in `authorization`.

The authorization must point to a machine-readable policy file. The validator
loads that file and checks the approved scope, approver/date, target class,
path, action, and resulting status for every applied change. Human-readable
evidence and decision boundaries remain in the target `knowledge-base/AGENTS.md`.

Auto-written changes use `review_mode: post_write`; they are reviewed during
Weekly Review. The librarian never commits or pushes.

## Weekly Re-check Run

Findings close only when a later audit re-checks their fingerprint, so a
weekly run exists for that alone (decision record:
`docs/knowledge-finding-closure-spec.md`). It is the same librarian contract
with a fixed scope rule:

- **Trigger:** the `knowledge-weekly-recheck` scheduled task (Claude lane),
  Fridays 18:00 local. Nothing else schedules it. The operator can also start
  the same run on demand from the dashboard (Knowledge › Open findings › Run
  re-check now): the server builds the same task-audience brief, inlines it in
  the same steps (`dashboard/server/src/services/knowledgeRecheckPrompt.ts`;
  keep it in step with the scheduled task's prompt) and runs `claude -p` with
  `claude-opus-5-5`, git commit and push refused. It can run 3 or 5 rounds back
  to back, each with a brief built when it starts; the next round starts only
  after the previous one succeeded.
- **Scope:** `GET http://localhost:4310/api/knowledge-reviews/findings/brief?audience=task`
  from the dashboard server. The brief holds at most 5 notes / 15 open
  findings: worst priority first, then longest since an audit looked, only
  notes inside the approved auto-write scope, confirmed evidence first, and
  no finding that needs a human decision, and no finding an audit looked at in the last 24 hours
  (the brief says how many it skipped). If the endpoint is unreachable the
  run stops and reports; the librarian never picks its own scope.
- **Write mode:** `approved_scope_auto_write` under the Games Labs policy.
  Apply a `proposed_patch` only when its evidence is still `confirmed` and
  the note matches a policy write target; record the change as `applied`
  and the finding as `resolved` with answer, closure evidence, and
  `closed_at`. Partial, missing, or conflicted evidence is never applied:
  record `recurring` with why. Product or architecture questions stay open.
- **Artifact:** `knowledge-reviews/<timestamp>-weekly-recheck.yaml`,
  validated with `scripts/validate-knowledge-librarian.rb`, never committed
  or pushed. Report applied / resolved / recurring counts.
- **Operator answers:** the brief's "Operator answers to record" section lists
  answers the operator gave in the dashboard's Knowledge › Decisions queue
  (ledger `knowledge-reviews/decisions/human-decisions.yaml`, input only) after
  the finding's latest audit. Re-check each listed fingerprint, keep it, and
  follow the brief's per-answer instruction; cite `operator answer <id> by
  <actor> on <date>` as closure evidence. An answer is a human decision, so it
  may close a product or architecture question; it never authorizes a write
  outside the policy (vault edits stay in scope or proposed) or any action
  outside the vault. `check_it` means verify from sources yourself; `defer`
  never appears. Run even when the brief has answers but no notes.
- **No duplicate-proposal questions:** when a note already carries an open
  proposal for the same correction, record the new evidence as `recurring`
  on that proposal's fingerprint instead of opening a human-decision finding
  that asks whether to propose again (7 of the 30 decisions on 2026-10-15
  were such questions).
- **Review:** Weekly Review checks the latest `weekly-recheck` audit's applied
  changes (post-write review, as for every auto-write audit). After four runs
  the operator reviews the open-count trend; a flat count means the patches
  are stale, not that more runs are needed.

## Output Rules

- `requires_human_review` remains `true`: proposal-only work is reviewed before
  write, approved-scope work is reviewed after write.
- Every finding has at least one source, explicit verification scope,
  confidence, closure criteria, and a proposed patch (which may be empty for
  `no_change`).
- Every applied change points to its finding fingerprint and matches the
  machine-readable authorization policy.
- Do not invent evidence, silently upgrade staging evidence to production, or
  close a question that still requires human judgment.
- Do not auto-publish or auto-promote shared knowledge.

## Provenance Carries Through Promotion

When a proposed or applied patch derives from a `runs/<task-id>/knowledge-capture-output.yaml`
that carries a `provenance` block, copy that block verbatim into the note's YAML
frontmatter. The office field names are already the vault's, so it transfers
without transformation and the promoted note keeps its task, run, evidence, and
`repo_sha` provenance. Do not re-key, re-word, or summarize it.

Never raise a note's `freshness` while promoting. Only an actual re-check earns
`current`, and the day of that check goes in `verified_at`.

Before relying on a durable claim, check whether its supporting evidence has been
marked: `ruby scripts/knowledge-freshness.rb <TASK_ID>` (or `--degraded` across
all runs) reports declared vs effective freshness. Knowledge resting on marked
evidence is a revalidation candidate — surface it as a finding with the mark as
its source. Do not delete, hide, or suppress it for being stale; a stale note is
still evidence that someone once verified something, and it stays discoverable.

Contract: [`docs/knowledge-provenance.md`](../docs/knowledge-provenance.md).
