#!/usr/bin/env bash
# SPAR-98 Step 0D: structured review observations.
# Writer, validator, collector, and the history consumers that must ignore
# the metadata row. The collector stays read-only and does not invent a
# coverage denominator.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GATE="$ROOT/scripts/update-completion-gate.rb"
COLLECTOR="$ROOT/scripts/learning-collector.rb"
VALIDATOR="$ROOT/validate-yaml.rb"
TMP="$(mktemp -d)"
SUITE_DONE=
finish() {
  local rc=$?
  rm -rf "$TMP"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT
fail() { echo "[FAIL] $*" >&2; exit 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }
ok() { echo "ok - $*"; }

unset AI_DEV_OFFICE_HISTORY_OPERATOR CURSOR_AGENT CODEX_THREAD_ID CLAUDECODE
unset AI_DEV_OFFICE_RUN_ID AI_DEV_OFFICE_OWNERSHIP_EPOCH
export AI_OFFICE_RUNS_DIR="$TMP/runs"
export AI_OFFICE_REVIEWS_DIR="$TMP/reviews"
export AI_OFFICE_NOW="2026-12-10T12:00:00Z"
export AI_DEV_OFFICE_HOME="$ROOT"
mkdir -p "$AI_OFFICE_RUNS_DIR" "$AI_OFFICE_REVIEWS_DIR/closeouts"

SHA_A="$(ruby -e 'print "a"*40')"
SHA_B="$(ruby -e 'print "b"*40')"
SHA_C="$(ruby -e 'print "c"*40')"
V1="2026-12-01T10:00:00Z"
V2="2026-12-02T10:00:00Z"
V3="2026-12-03T10:00:00Z"

run() {
  set +e
  "$@" >"$TMP/out" 2>"$TMP/err"
  rc=$?
  set -e
}
file_sum() { shasum "$1" | awk '{print $1}'; }
tree_sum() {
  local dir="$1"
  (cd "$dir" && find . -type f -exec shasum {} + | sort)
}

seed() {
  local task="$1" phase="${2:-in_review}"
  mkdir -p "$AI_OFFICE_RUNS_DIR/$task"
  cat > "$AI_OFFICE_RUNS_DIR/$task/status.yaml" <<YAML
task_id: $task
phase: $phase
state: $phase
iteration: 1
current_agent: dev
created_at: "2026-12-01"
updated_at: "2026-12-01"
history:
  - phase: "pending -> in_review"
    agent: dev
    reason: implemented
    at: "2026-12-01T00:00:00Z"
YAML
}

record() {
  local task="$1" file="$2" actor="${3:-pm}"
  run ruby "$GATE" "$task" record-review --actor "$actor" --reason "Record product-code verdicts from their original sources" --review-observations-file "$file"
  [[ "$rc" -eq 0 ]] || fail "record-review $task failed ($rc): $(cat "$TMP/err")"
}

status_eval() {
  ruby -ryaml -rdate -e 'd = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time]); print(eval(ARGV[1]).to_s)' "$1" "$2"
}

echo "== record several PRs, findings, and a clean verdict =="
seed TASK-VS-901
cat > "$TMP/first.yaml" <<YAML
- repository: Example/Payments
  pr: 42
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1001
  verdict_at: "$V1"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:review_comment:1011", "github:comment:1010"]
    - id: missing-rollback-test
      defect_class: missing_tests
      evidence_refs: ["git:commit:$SHA_C"]
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_B
  verdict_ref: github:comment:1002
  verdict_at: "$V2"
  scope: Currency conversion change and regression tests
  disposition: no_defect
YAML
before="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")"
record TASK-VS-901 "$TMP/first.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: recorded 2" "writer records both PRs"
[[ ! -e "$AI_OFFICE_RUNS_DIR/TASK-VS-901/meta.yaml" ]] || fail "record-review wrote meta.yaml"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["phase"]')" "in_review" "phase stays"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["updated_at"]')" "2026-12-01" "updated_at stays"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd.key?("completion_gates")')" "false" "no gate was created"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].size')" "2" "one metadata row"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["at"]')" "$AI_OFFICE_NOW" "recording time is the writer clock"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["review_observations"][0]["verdict_at"]')" "$V1" "verdict time stays the source time"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["review_observations"][0]["repository"]')" "example/payments" "repository is canonical"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["agent"]')" "pm" "recording actor is pm"
[[ "$before" != "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")" ]] || fail "a real append left the file unchanged"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" >"$TMP/validate.out"
ok "multi-PR list, two findings, no_defect, distinct timestamps"

echo "== identical retry is a no-op, including reordered refs and canonical case =="
cat > "$TMP/retry.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1001
  verdict_at: "$V1"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: missing-rollback-test
      evidence_refs: ["git:commit:$SHA_C"]
      defect_class: missing_tests
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:comment:1010", "github:review_comment:1011"]
- repository: Example/Payments
  pr: 43
  reviewed_revision: $SHA_B
  verdict_ref: github:comment:1002
  verdict_at: "$V2"
  scope: Currency conversion change and regression tests
  disposition: no_defect
YAML
same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")"
record TASK-VS-901 "$TMP/retry.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: unchanged" "identical retry"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")" "$same" "noop does not rewrite status.yaml"
ok "identical retry"

echo "== mixed retry appends only the new occurrence =="
cat > "$TMP/mixed.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1001
  verdict_at: "$V1"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:review_comment:1011"]
- repository: example/payments
  pr: 44
  reviewed_revision: $SHA_C
  verdict_ref: github:review:1003
  verdict_at: "$V2"
  scope: Partial provenance for the refund path
  disposition: unknown
  unknown_reason: The review names a concern but no confirmed finding
YAML
run ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/mixed.yaml"
assert_eq "$rc" "2" "a changed payload for an existing key is a conflict, even beside a new entry"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")" "$same" "conflict does not write"
grep -qF "conflicts with an existing occurrence" "$TMP/err" || fail "conflict message: $(cat "$TMP/err")"

cat > "$TMP/mixed-ok.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1001
  verdict_at: "$V1"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:comment:1010", "github:review_comment:1011"]
    - id: missing-rollback-test
      defect_class: missing_tests
      evidence_refs: ["git:commit:$SHA_C"]
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_B
  verdict_ref: github:comment:1002
  verdict_at: "$V2"
  scope: Currency conversion change and regression tests
  disposition: no_defect
- repository: example/payments
  pr: 44
  reviewed_revision: $SHA_C
  verdict_ref: github:review:1003
  verdict_at: "$V2"
  scope: Partial provenance for the refund path
  disposition: unknown
  unknown_reason: The review names a concern but no confirmed finding
YAML
record TASK-VS-901 "$TMP/mixed-ok.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: recorded 1" "mixed retry writes only the new occurrence"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["review_observations"].size')" "1" "new row omits the replayed occurrences"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" 'd["history"].last["review_observations"][0]["pr"]')" "44" "the new row is PR 44"
ok "conflict rejected; mixed retry appends the new entry"

echo "== rejected payloads leave the file untouched =="
same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")"
reject() {
  local name="$1" snippet="$2"
  shift 2
  run "$@"
  [[ "$rc" -eq 2 ]] || fail "$name: expected exit 2, got $rc ($(cat "$TMP/err"))"
  grep -qF "$snippet" "$TMP/err" || fail "$name message: $(cat "$TMP/err")"
  assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")" "$same" "$name rewrote status.yaml"
  ok "$name"
}
cat > "$TMP/missing.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Nothing was reviewed
  disposition: missing
YAML
reject "explicit missing" "explicit missing" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/missing.yaml"
reject "reviewer actor" "pm or orchestrator" ruby "$GATE" TASK-VS-901 record-review --actor reviewer --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/first.yaml"
cat > "$TMP/bad-class.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: defects_found
  findings:
    - id: bad
      defect_class: not_a_class
      evidence_refs: ["github:comment:1"]
YAML
reject "invalid class" "defect_class" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/bad-class.yaml"
cat > "$TMP/no-reason.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: unknown
YAML
reject "unknown without reason" "unknown_reason is required" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/no-reason.yaml"
cat > "$TMP/no-evidence.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: defects_found
  findings:
    - id: bare
      defect_class: logic_error
YAML
reject "finding without evidence" "evidence_refs" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/no-evidence.yaml"
cat > "$TMP/short-sha.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: abcdef
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: no_defect
YAML
reject "short SHA" "full lowercase commit SHA" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/short-sha.yaml"
cat > "$TMP/future.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "2026-12-11T00:00:00Z"
  scope: Payment decision logic
  disposition: no_defect
YAML
reject "future verdict" "in the future" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/future.yaml"
cat > "$TMP/dup.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: no_defect
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: github:review:1004
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: no_defect
YAML
reject "duplicate key in one batch" "duplicate occurrence key" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/dup.yaml"
reject "gate flag" "does not accept" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/first.yaml" --defect-class logic_error

echo "== local evidence is optional; an unresolved local id fails closed =="
cat > "$TMP/local-missing.yaml" <<YAML
- repository: example/payments
  pr: 45
  reviewed_revision: $SHA_A
  verdict_ref: office:evidence:ev-099
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: no_defect
YAML
run ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/local-missing.yaml"
[[ "$rc" -eq 3 ]] || fail "unresolved evidence: expected exit 3, got $rc ($(cat "$TMP/err"))"
grep -qF "unresolved evidence id ev-099" "$TMP/err" || fail "unresolved message: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")" "$same" "unresolved evidence rewrote status.yaml"
ok "unresolved local evidence"

seed TASK-VS-902
cat > "$AI_OFFICE_RUNS_DIR/TASK-VS-902/evidence.yaml" <<YAML
task_id: TASK-VS-902
evidence:
  - id: ev-011
YAML
cat > "$TMP/local-ok.yaml" <<YAML
- repository: example/payments
  pr: 46
  reviewed_revision: $SHA_A
  verdict_ref: github:review:2001
  verdict_at: "$V1"
  scope: Ledger write
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      evidence_refs: ["office:evidence:ev-011"]
YAML
record TASK-VS-902 "$TMP/local-ok.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: recorded 1" "optional class and a resolved local ref"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-902/status.yaml" >"$TMP/validate.out"
ok "direct source ref and resolved local evidence"

echo "== another round is a new occurrence; reconfirmation is not a new finding =="
cat > "$TMP/round2.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_B
  verdict_ref: github:review:3001
  verdict_at: "$V3"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:review:3001"]
YAML
record TASK-VS-901 "$TMP/round2.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: recorded 1" "a later round is its own occurrence"
ok "second round"

echo "== supersession, overlap, and class conflict =="
cat > "$TMP/overlap.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_C
  verdict_ref: github:comment:3002
  verdict_at: "$V3"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: other-name-for-the-same-bug
      defect_class: logic_error
      evidence_refs: ["github:comment:3002"]
YAML
record TASK-VS-901 "$TMP/overlap.yaml"
ok "possible overlap is recorded, not rejected"

cat > "$TMP/fix.yaml" <<YAML
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_C
  verdict_ref: github:review:4001
  verdict_at: "$V3"
  scope: Currency conversion change and regression tests
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_B
    verdict_ref: github:comment:1002
YAML
record TASK-VS-901 "$TMP/fix.yaml"
ok "explicit supersession"

same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml")"
cat > "$TMP/missing-pred.yaml" <<YAML
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_A
  verdict_ref: github:review:4002
  verdict_at: "$V3"
  scope: Currency conversion
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_A
    verdict_ref: github:review:9999
YAML
reject "missing predecessor" "missing supersession predecessor" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/missing-pred.yaml"
cat > "$TMP/fork.yaml" <<YAML
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_A
  verdict_ref: github:review:4003
  verdict_at: "$V3"
  scope: Currency conversion
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_C
    verdict_ref: github:review:4001
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_B
  verdict_ref: github:review:4004
  verdict_at: "$V3"
  scope: Currency conversion
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_C
    verdict_ref: github:review:4001
YAML
reject "forked supersession" "forked supersession" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/fork.yaml"
cat > "$TMP/earlier.yaml" <<YAML
- repository: example/payments
  pr: 43
  reviewed_revision: $SHA_A
  verdict_ref: github:review:4005
  verdict_at: "2026-12-01T09:00:00Z"
  scope: Currency conversion
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_C
    verdict_ref: github:review:4001
YAML
reject "earlier correction" "verdict_at is earlier" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/earlier.yaml"
cat > "$TMP/class-conflict.yaml" <<YAML
- repository: example/payments
  pr: 42
  reviewed_revision: $SHA_A
  verdict_ref: github:review:5001
  verdict_at: "$V3"
  scope: Payment decision logic and tests
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: regression
      evidence_refs: ["github:review:5001"]
YAML
reject "conflicting class" "conflicting defect class" ruby "$GATE" TASK-VS-901 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/class-conflict.yaml"

echo "== classifying a previously unclassified finding is not a conflict =="
seed TASK-VS-903
cat > "$TMP/unclassified.yaml" <<YAML
- repository: example/payments
  pr: 50
  reviewed_revision: $SHA_A
  verdict_ref: github:review:6001
  verdict_at: "$V1"
  scope: Refund path
  disposition: defects_found
  findings:
    - id: refund-rounding
      evidence_refs: ["github:comment:6001"]
YAML
record TASK-VS-903 "$TMP/unclassified.yaml"
cat > "$TMP/classify.yaml" <<YAML
- repository: example/payments
  pr: 50
  reviewed_revision: $SHA_B
  verdict_ref: github:review:6002
  verdict_at: "$V2"
  scope: Refund path
  disposition: defects_found
  findings:
    - id: refund-rounding
      defect_class: logic_error
      evidence_refs: ["github:review:6002"]
YAML
record TASK-VS-903 "$TMP/classify.yaml"
ok "nil class then a class"

echo "== late capture on a finished task does not reopen it =="
seed TASK-VS-904 done
same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml")"
run ruby "$GATE" TASK-VS-904 declare independent_review --actor pm
[[ "$rc" -eq 2 ]] || fail "a finished task still accepted a gate write ($rc)"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml")" "$same" "refused gate write changed a finished task"
cat > "$TMP/late.yaml" <<YAML
- repository: example/payments
  pr: 51
  reviewed_revision: $SHA_A
  verdict_ref: multica:comment:018f4f3a-6a1e-7c2b-9d10-6d5c3a2b1e00
  verdict_at: "$V1"
  scope: No-gate conductor review of the refund path
  disposition: no_defect
YAML
record TASK-VS-904 "$TMP/late.yaml" orchestrator
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml" 'd["phase"]')" "done" "late capture keeps phase"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml" 'd["updated_at"]')" "2026-12-01" "late capture keeps updated_at"
assert_eq "$(status_eval "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml" 'd["history"].last["agent"]')" "orchestrator" "orchestrator may record"
[[ ! -e "$AI_OFFICE_RUNS_DIR/TASK-VS-904/meta.yaml" ]] || fail "late capture wrote meta.yaml"
ok "late terminal capture without a gate"

echo "== scalar gate classes still union with structured classes =="
seed TASK-VS-905
ruby "$GATE" TASK-VS-905 declare independent_review --actor pm >/dev/null
ruby "$GATE" TASK-VS-905 pass independent_review --actor pm --reason "reviewed" --defect-class logic_error >/dev/null
ruby "$GATE" TASK-VS-905 pass independent_review --actor pm --reason "reviewed again" --defect-class regression >/dev/null
cat > "$TMP/scalar.yaml" <<YAML
- repository: example/payments
  pr: 52
  reviewed_revision: $SHA_A
  verdict_ref: github:review:7001
  verdict_at: "$V1"
  scope: Payment decision logic
  disposition: defects_found
  findings:
    - id: dropped-ledger-write
      defect_class: logic_error
      evidence_refs: ["github:review:7001"]
    - id: missing-rollback-test
      defect_class: missing_tests
      evidence_refs: ["github:comment:7002"]
YAML
record TASK-VS-905 "$TMP/scalar.yaml"
ok "scalar re-pass beside structured findings"

echo "== collector counts are descriptive and read-only =="
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-901/status.yaml" >"$TMP/validate.out"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-903/status.yaml" >"$TMP/validate.out"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml" >"$TMP/validate.out"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-905/status.yaml" >"$TMP/validate.out"
before="$(tree_sum "$AI_OFFICE_RUNS_DIR")"
json="$(ruby "$COLLECTOR" --json)"
assert_eq "$(tree_sum "$AI_OFFICE_RUNS_DIR")" "$before" "collector rewrote a run"
j() { ruby -rjson -e 'v = JSON.parse(STDIN.read).dig(*ARGV.map { |k| k =~ /\A\d+\z/ ? k.to_i : k }); print(v.nil? ? "null" : (v.is_a?(String) ? v : JSON.generate(v)))' "$@" <<<"$json"; }
assert_eq "$(j review_observations dispositions missing)" "null" "collector does not invent missing"
assert_eq "$(j review_observations occurrences observed)" "11" "observed occurrences"
assert_eq "$(j review_observations occurrences superseded)" "1" "the corrected clean verdict is superseded"
assert_eq "$(j review_observations findings distinct)" "7" "distinct finding ids"
assert_eq "$(j review_observations findings classified)" "6" "an unclassified finding stays out of the classified count"
assert_eq "$(j defect_classes logic_error count)" "3" "no double count inside a task"
ruby -rjson -e '
  data = JSON.parse(STDIN.read)
  got = data.dig("defect_classes", "logic_error", "tasks").sort
  abort got.inspect unless got == %w[TASK-VS-901 TASK-VS-903 TASK-VS-905]
  got = data.dig("defect_classes", "missing_tests", "tasks").sort
  abort got.inspect unless got == %w[TASK-VS-901 TASK-VS-905]
  got = data.dig("defect_classes", "regression", "tasks")
  abort got.inspect unless got == %w[TASK-VS-905]
' <<<"$json"
overlaps="$(j review_observations possible_overlaps)"
ruby -rjson -e 'list = JSON.parse(STDIN.read); abort list.inspect unless list.size == 1 && list[0]["task"] == "TASK-VS-901" && list[0]["pr"] == 42 && list[0]["finding_ids"].sort == %w[dropped-ledger-write other-name-for-the-same-bug]' <<<"$overlaps"
md="$(ruby "$COLLECTOR")"
grep -qF "not a review-coverage percentage" <<<"$md" || fail "markdown implied a coverage denominator: $md"
ok "collector union, overlap diagnostic, and no coverage percentage"

echo "== observation rows do not change workflow selection =="
SEL="$TMP/select"
mkdir -p "$SEL"
cat > "$SEL/status.yaml" <<YAML
task_id: TASK-VS-906
phase: in_review
state: in_review
iteration: 1
current_agent: dev
history:
  - phase: "assigned -> in_review"
    agent: dev
    reason: implemented
    at: "2026-12-01T00:00:00Z"
  - phase: review_observations_recorded
    agent: pm
    reason: Record product-code verdicts from their original sources
    at: "$AI_OFFICE_NOW"
    review_observations:
      - repository: example/payments
        pr: 42
        reviewed_revision: $SHA_A
        verdict_ref: github:review:1001
        verdict_at: "$V1"
        scope: Payment decision logic
        disposition: no_defect
YAML
echo dev > "$SEL/dev-output.yaml"
echo pm > "$SEL/pm-output.yaml"
awk '/^find_latest_output_for_agents\(\)/,/^}/' "$ROOT/run-agent.sh" > "$TMP/fn.sh"
TASK_DIR="$SEL"
# shellcheck disable=SC1090
source "$TMP/fn.sh"
got="$(find_latest_output_for_agents "$SEL/status.yaml" pm dev)"
assert_eq "$got" "$SEL/dev-output.yaml" "previous output skips the pm observation and keeps the dev row"
rm "$SEL/dev-output.yaml"
got="$(find_latest_output_for_agents "$SEL/status.yaml" pm dev)"
assert_eq "$got" "$SEL/pm-output.yaml" "file fallback still runs when history has no preferred role"
roles="$(ruby -e 'require ARGV.shift; puts ReviewGate.roles_that_ran(ARGV.shift).join(",")' "$ROOT/scripts/review-gate.rb" "$SEL")"
assert_eq "$roles" "dev" "review-gate does not treat the observation as a role that ran"
ok "previous-output selection and review-gate roles"

echo "== a supersession cycle rejects the whole batch; a same-second chain does not =="
seed TASK-VS-907
cycle_same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-907/status.yaml")"
reject_cycle() {
  local name="$1" file="$2"
  run ruby "$GATE" TASK-VS-907 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$file"
  [[ "$rc" -eq 2 ]] || fail "$name: expected exit 2, got $rc ($(cat "$TMP/err"))"
  grep -qF "supersession cycle" "$TMP/err" || fail "$name message: $(cat "$TMP/err")"
  assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-907/status.yaml")" "$cycle_same" "$name rewrote status.yaml"
  ok "$name"
}
cat > "$TMP/cycle2.yaml" <<YAML
- repository: example/payments
  pr: 61
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8101
  verdict_at: "$V1"
  scope: Mutual supersession
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_B
    verdict_ref: github:review:8102
- repository: example/payments
  pr: 61
  reviewed_revision: $SHA_B
  verdict_ref: github:review:8102
  verdict_at: "$V1"
  scope: Mutual supersession
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_A
    verdict_ref: github:review:8101
YAML
reject_cycle "two-item cycle" "$TMP/cycle2.yaml"
cat > "$TMP/cycle3.yaml" <<YAML
- repository: example/payments
  pr: 62
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8201
  verdict_at: "$V1"
  scope: Three-item supersession cycle
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_C
    verdict_ref: github:review:8203
- repository: example/payments
  pr: 62
  reviewed_revision: $SHA_B
  verdict_ref: github:review:8202
  verdict_at: "$V1"
  scope: Three-item supersession cycle
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_A
    verdict_ref: github:review:8201
- repository: example/payments
  pr: 62
  reviewed_revision: $SHA_C
  verdict_ref: github:review:8203
  verdict_at: "$V1"
  scope: Three-item supersession cycle
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_B
    verdict_ref: github:review:8202
YAML
reject_cycle "three-item cycle" "$TMP/cycle3.yaml"
cat > "$TMP/cycle-mixed.yaml" <<YAML
- repository: example/payments
  pr: 61
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8101
  verdict_at: "$V1"
  scope: Mutual supersession
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_B
    verdict_ref: github:review:8102
- repository: example/payments
  pr: 61
  reviewed_revision: $SHA_B
  verdict_ref: github:review:8102
  verdict_at: "$V1"
  scope: Mutual supersession
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_A
    verdict_ref: github:review:8101
- repository: example/payments
  pr: 63
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8301
  verdict_at: "$V1"
  scope: Unrelated clean verdict in the same batch
  disposition: no_defect
YAML
reject_cycle "cycle mixed with a new occurrence" "$TMP/cycle-mixed.yaml"
cat > "$TMP/chain.yaml" <<YAML
- repository: example/payments
  pr: 60
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8001
  verdict_at: "$V1"
  scope: Same-second chain
  disposition: no_defect
- repository: example/payments
  pr: 60
  reviewed_revision: $SHA_B
  verdict_ref: github:review:8002
  verdict_at: "$V1"
  scope: Same-second chain
  disposition: no_defect
  supersedes:
    reviewed_revision: $SHA_A
    verdict_ref: github:review:8001
YAML
record TASK-VS-907 "$TMP/chain.yaml"
assert_eq "$(cat "$TMP/out")" "review observations: recorded 2" "same-second chain records both occurrences"
ruby -ryaml -rdate -e '
  require ARGV.shift
  data = YAML.safe_load(File.read(ARGV.shift), permitted_classes: [Date, Time])
  counts = ReviewObservations.summarize(data["history"])["occurrences"]
  abort counts.inspect unless counts["observed"] == 2 && counts["effective"] == 1 && counts["superseded"] == 1
' "$ROOT/scripts/review-observations.rb" "$AI_OFFICE_RUNS_DIR/TASK-VS-907/status.yaml"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-907/status.yaml" >"$TMP/validate.out"
mkdir -p "$TMP/cycle-task"
cp "$AI_OFFICE_RUNS_DIR/TASK-VS-907/status.yaml" "$TMP/cycle-task/status.yaml"
ruby -ryaml -rdate -e '
  path, sha_a, sha_b = ARGV
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  data["history"] = [{
    "phase" => "review_observations_recorded",
    "agent" => "pm",
    "reason" => "stored cycle",
    "at" => "2026-12-10T12:00:00Z",
    "review_observations" => [
      {
        "repository" => "example/payments", "pr" => 61, "reviewed_revision" => sha_a,
        "verdict_ref" => "github:review:8101", "verdict_at" => "2026-12-01T10:00:00Z",
        "scope" => "Mutual supersession", "disposition" => "no_defect",
        "supersedes" => { "reviewed_revision" => sha_b, "verdict_ref" => "github:review:8102" }
      },
      {
        "repository" => "example/payments", "pr" => 61, "reviewed_revision" => sha_b,
        "verdict_ref" => "github:review:8102", "verdict_at" => "2026-12-01T10:00:00Z",
        "scope" => "Mutual supersession", "disposition" => "no_defect",
        "supersedes" => { "reviewed_revision" => sha_a, "verdict_ref" => "github:review:8101" }
      }
    ]
  }]
  File.write(path, YAML.dump(data))
' "$TMP/cycle-task/status.yaml" "$SHA_A" "$SHA_B"
run ruby "$VALIDATOR" "$TMP/cycle-task/status.yaml"
[[ "$rc" -eq 1 ]] || fail "stored cycle validated ($rc)"
grep -qF "supersession cycle" "$TMP/err" || fail "stored cycle message: $(cat "$TMP/err")"
ok "cycle rejected; same-second chain is 2/1/1"

echo "== an unreadable ledger is checked only when an observation cites office evidence =="
seed TASK-VS-908
printf 'evidence: [\n' > "$AI_OFFICE_RUNS_DIR/TASK-VS-908/evidence.yaml"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-908/status.yaml" >"$TMP/validate.out"
ok "legacy status ignores an unreadable ledger"
cat > "$TMP/github-only.yaml" <<YAML
- repository: example/payments
  pr: 64
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8401
  verdict_at: "$V1"
  scope: Direct source only
  disposition: no_defect
YAML
record TASK-VS-908 "$TMP/github-only.yaml"
ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-908/status.yaml" >"$TMP/validate.out"
ledger_same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-908/status.yaml")"
cat > "$TMP/office-unread.yaml" <<YAML
- repository: example/payments
  pr: 65
  reviewed_revision: $SHA_A
  verdict_ref: office:evidence:ev-011
  verdict_at: "$V1"
  scope: Local evidence while the ledger cannot be read
  disposition: no_defect
YAML
run ruby "$GATE" TASK-VS-908 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/office-unread.yaml"
[[ "$rc" -eq 3 ]] || fail "unreadable ledger with an office ref: expected exit 3, got $rc ($(cat "$TMP/err"))"
grep -qF "evidence.yaml is unreadable" "$TMP/err" || fail "unreadable ledger message: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-908/status.yaml")" "$ledger_same" "unreadable ledger wrote status.yaml"
ok "github-only observations skip a broken ledger; an office ref still fails closed"

echo "== a dropped task keeps its row count and its legacy class, and the peer still counts =="
seed TASK-VS-910
cat > "$TMP/peer.yaml" <<YAML
- repository: example/payments
  pr: 70
  reviewed_revision: $SHA_A
  verdict_ref: github:review:9001
  verdict_at: "$V1"
  scope: Peer task that stays valid
  disposition: defects_found
  findings:
    - id: peer-finding
      defect_class: idempotency
      evidence_refs: ["github:review:9001"]
YAML
record TASK-VS-910 "$TMP/peer.yaml"
seed TASK-VS-911
ruby "$GATE" TASK-VS-911 declare independent_review --actor pm >/dev/null
ruby "$GATE" TASK-VS-911 pass independent_review --actor pm --reason "reviewed" --defect-class regression >/dev/null
cat > "$TMP/dropped-valid.yaml" <<YAML
- repository: example/payments
  pr: 71
  reviewed_revision: $SHA_A
  verdict_ref: github:review:9101
  verdict_at: "$V1"
  scope: Valid row on a task that also has a bad row
  disposition: defects_found
  findings:
    - id: should-not-count
      defect_class: logic_error
      evidence_refs: ["github:review:9101"]
- repository: example/payments
  pr: 72
  reviewed_revision: $SHA_B
  verdict_ref: github:review:9103
  verdict_at: "$V1"
  scope: Second valid occurrence on the dropped task
  disposition: defects_found
  findings:
    - id: also-should-not-count
      defect_class: logic_error
      evidence_refs: ["github:review:9103"]
YAML
record TASK-VS-911 "$TMP/dropped-valid.yaml"
ruby -ryaml -rdate -e '
  path, sha = ARGV
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  data["history"] << {
    "phase" => "review_observations_recorded",
    "agent" => "pm",
    "reason" => "malformed observation row",
    "at" => "2026-12-10T12:00:00Z",
    "review_observations" => [{
      "repository" => "example/payments",
      "pr" => 73,
      "reviewed_revision" => sha,
      "verdict_ref" => "github:review:9104",
      "verdict_at" => "2026-12-01T10:00:00Z",
      "scope" => "Explicit missing is not a disposition",
      "disposition" => "missing"
    }]
  }
  File.write(path, YAML.dump(data))
' "$AI_OFFICE_RUNS_DIR/TASK-VS-911/status.yaml" "$SHA_C"
json2="$(ruby "$COLLECTOR" --json)"
j2() { ruby -rjson -e 'v = JSON.parse(STDIN.read).dig(*ARGV.map { |k| k =~ /\A\d+\z/ ? k.to_i : k }); print(v.nil? ? "null" : (v.is_a?(String) ? v : JSON.generate(v)))' "$@" <<<"$json2"; }
assert_eq "$(j2 review_observations invalid)" "2" "dropped-task observation rows include the valid row"
assert_eq "$(j2 review_observations excluded_tasks)" '["TASK-VS-911"]' "the dropped task is named"
assert_eq "$(j2 review_observations occurrences observed)" "15" "structured totals omit the dropped task"
ruby -rjson -e '
  data = JSON.parse(STDIN.read)
  logic = data.dig("defect_classes", "logic_error", "tasks").sort
  abort "logic_error #{logic.inspect}" unless logic == %w[TASK-VS-901 TASK-VS-903 TASK-VS-905]
  regression = data.dig("defect_classes", "regression", "tasks").sort
  abort "regression #{regression.inspect}" unless regression == %w[TASK-VS-905 TASK-VS-911]
  peer = data.dig("defect_classes", "idempotency", "tasks")
  abort "idempotency #{peer.inspect}" unless peer == %w[TASK-VS-910]
' <<<"$json2"
md2="$(ruby "$COLLECTOR")"
grep -qF "only tasks whose observation rows all validated" <<<"$md2" || fail "markdown did not limit structured totals: $md2"
grep -qF "TASK-VS-911" <<<"$md2" || fail "markdown did not name the dropped task: $md2"
grep -qF "not a count of malformed occurrences" <<<"$md2" || fail "markdown still reads as a malformed-occurrence count: $md2"
ok "dropped task, legacy class, and peer task"

echo "== workflow summary still shows the latest transition after metadata rows =="
SUM_RUNS="$(mktemp -d)"
mkdir -p "$SUM_RUNS/TASK-VS-912"
cat > "$SUM_RUNS/TASK-VS-912/status.yaml" <<YAML
task_id: TASK-VS-912
phase: in_review
state: in_review
iteration: 1
current_agent: dev
created_at: "2026-12-01"
updated_at: "2026-12-01"
history:
  - phase: "pending -> in_review"
    agent: dev
    reason: implemented
    at: "2026-12-01T00:00:00Z"
YAML
ruby -ryaml -rdate -e '
  path = ARGV[0]
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  5.times do |i|
    data["history"] << {
      "phase" => "review_observations_recorded",
      "agent" => "pm",
      "reason" => "metadata #{i}",
      "at" => "2026-12-10T12:00:0#{i}Z",
      "review_observations" => [{
        "repository" => "example/payments",
        "pr" => 80 + i,
        "reviewed_revision" => "a" * 40,
        "verdict_ref" => "github:review:#{8500 + i}",
        "verdict_at" => "2026-12-01T10:00:00Z",
        "scope" => "metadata",
        "disposition" => "no_defect"
      }]
    }
  end
  File.write(path, YAML.dump(data))
' "$SUM_RUNS/TASK-VS-912/status.yaml"
assert_eq "$(status_eval "$SUM_RUNS/TASK-VS-912/status.yaml" 'd["history"].size')" "6" "raw history keeps the transition and the metadata rows"
summary="$(AI_OFFICE_RUNS_DIR="$SUM_RUNS" ruby "$ROOT/scripts/adapter-status.rb" TASK-VS-912)"
ruby -rjson -e '
  recent = JSON.parse(STDIN.read)["recent_history"]
  phases = recent.map { |row| row["phase"] }
  abort phases.inspect unless phases.include?("pending -> in_review")
' <<<"$summary"
status_out="$(AI_OFFICE_RUNS_DIR="$SUM_RUNS" "$ROOT/run-agent.sh" status TASK-VS-912 2>&1)" || true
grep -qF "implemented" <<<"$status_out" || fail "status Recent hid the latest transition: $status_out"
grep -qF "Next: ./run-agent.sh TASK-VS-912 dev" <<<"$status_out" || fail "next command changed: $status_out"
rm -rf "$SUM_RUNS"
ok "workflow summary keeps the latest transition"

echo "== a hand-written observation still has to validate =="
ruby -ryaml -rdate -e '
  path = ARGV[0]
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  data["history"].last["agent"] = "reviewer"
  File.write(path, YAML.dump(data))
' "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml"
run ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-904/status.yaml"
[[ "$rc" -eq 1 ]] || fail "reviewer observation validated"
grep -qF "pm or orchestrator" "$TMP/err" || fail "validator message: $(cat "$TMP/err")"
ok "validator rejects a reviewer observation row"

echo "== a ledger the process cannot read is opened only for an office ref =="
seed TASK-VS-914
printf 'evidence: []\n' > "$AI_OFFICE_RUNS_DIR/TASK-VS-914/evidence.yaml"
chmod 000 "$AI_OFFICE_RUNS_DIR/TASK-VS-914/evidence.yaml"
ruby -e 'abort "process can still read the ledger" if File.readable?(ARGV[0])' \
  "$AI_OFFICE_RUNS_DIR/TASK-VS-914/evidence.yaml"
cat > "$TMP/eacces-github.yaml" <<YAML
- repository: example/payments
  pr: 90
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8601
  verdict_at: "$V1"
  scope: Direct source while the ledger is unreadable
  disposition: no_defect
YAML
record TASK-VS-914 "$TMP/eacces-github.yaml"
eacces_same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml")"
cat > "$TMP/eacces-office.yaml" <<YAML
- repository: example/payments
  pr: 91
  reviewed_revision: $SHA_A
  verdict_ref: office:evidence:ev-011
  verdict_at: "$V1"
  scope: Office ref while the ledger is unreadable
  disposition: no_defect
YAML
run ruby "$GATE" TASK-VS-914 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/eacces-office.yaml"
[[ "$rc" -eq 3 ]] || fail "EACCES office ref: expected exit 3, got $rc ($(cat "$TMP/err"))"
grep -qF "evidence.yaml is unreadable" "$TMP/err" || fail "EACCES office ref message: $(cat "$TMP/err")"
grep -qE '\.rb:[0-9]+:in `|Errno::|Psych::' "$TMP/err" && fail "EACCES office ref leaked a stack: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml")" "$eacces_same" "EACCES office ref rewrote status.yaml"
ruby -ryaml -rdate -e '
  path, sha = ARGV
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  data["history"] << {
    "phase" => "review_observations_recorded",
    "agent" => "pm",
    "reason" => "stored office ref",
    "at" => "2026-12-10T12:00:00Z",
    "review_observations" => [{
      "repository" => "example/payments", "pr" => 91, "reviewed_revision" => sha,
      "verdict_ref" => "office:evidence:ev-011", "verdict_at" => "2026-12-01T10:00:00Z",
      "scope" => "Office ref while the ledger is unreadable", "disposition" => "no_defect"
    }]
  }
  File.write(path, YAML.dump(data))
' "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml" "$SHA_A"
before_validate="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml")"
run ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml"
[[ "$rc" -eq 1 ]] || fail "EACCES validator: expected exit 1, got $rc ($(cat "$TMP/err"))"
grep -qF "evidence.yaml is unreadable" "$TMP/err" || fail "EACCES validator message: $(cat "$TMP/err")"
grep -qE '\.rb:[0-9]+:in `|Errno::|Psych::' "$TMP/err" && fail "EACCES validator leaked a stack: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-914/status.yaml")" "$before_validate" "validator rewrote status.yaml"
chmod 644 "$AI_OFFICE_RUNS_DIR/TASK-VS-914/evidence.yaml"
ok "EACCES: github-only records, office ref fails closed, validator has no stack"

echo "== a disallowed ledger class uses the same diagnostic =="
seed TASK-VS-915
cat > "$AI_OFFICE_RUNS_DIR/TASK-VS-915/evidence.yaml" <<'YAML'
--- !ruby/regexp /not-allowed/
YAML
ruby -ryaml -rdate -e '
  begin
    YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
    abort "disallowed-class fixture was accepted by safe_load"
  rescue Psych::DisallowedClass
  end
' "$AI_OFFICE_RUNS_DIR/TASK-VS-915/evidence.yaml"
cat > "$TMP/disallowed-github.yaml" <<YAML
- repository: example/payments
  pr: 92
  reviewed_revision: $SHA_A
  verdict_ref: github:review:8602
  verdict_at: "$V1"
  scope: Direct source while the ledger class is rejected
  disposition: no_defect
YAML
record TASK-VS-915 "$TMP/disallowed-github.yaml"
disallowed_same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-915/status.yaml")"
cat > "$TMP/disallowed-office.yaml" <<YAML
- repository: example/payments
  pr: 93
  reviewed_revision: $SHA_A
  verdict_ref: office:evidence:ev-011
  verdict_at: "$V1"
  scope: Office ref while the ledger class is rejected
  disposition: no_defect
YAML
run ruby "$GATE" TASK-VS-915 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/disallowed-office.yaml"
[[ "$rc" -eq 3 ]] || fail "DisallowedClass office ref: expected exit 3, got $rc ($(cat "$TMP/err"))"
grep -qF "evidence.yaml is unreadable" "$TMP/err" || fail "DisallowedClass office ref message: $(cat "$TMP/err")"
grep -qE '\.rb:[0-9]+:in `|Errno::|Psych::' "$TMP/err" && fail "DisallowedClass office ref leaked a stack: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-915/status.yaml")" "$disallowed_same" "DisallowedClass office ref rewrote status.yaml"
ruby -ryaml -rdate -e '
  path, sha = ARGV
  data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time])
  data["history"] << {
    "phase" => "review_observations_recorded",
    "agent" => "pm",
    "reason" => "stored office ref",
    "at" => "2026-12-10T12:00:00Z",
    "review_observations" => [{
      "repository" => "example/payments", "pr" => 93, "reviewed_revision" => sha,
      "verdict_ref" => "office:evidence:ev-011", "verdict_at" => "2026-12-01T10:00:00Z",
      "scope" => "Office ref while the ledger class is rejected", "disposition" => "no_defect"
    }]
  }
  File.write(path, YAML.dump(data))
' "$AI_OFFICE_RUNS_DIR/TASK-VS-915/status.yaml" "$SHA_A"
run ruby "$VALIDATOR" "$AI_OFFICE_RUNS_DIR/TASK-VS-915/status.yaml"
[[ "$rc" -eq 1 ]] || fail "DisallowedClass validator: expected exit 1, got $rc ($(cat "$TMP/err"))"
grep -qF "evidence.yaml is unreadable" "$TMP/err" || fail "DisallowedClass validator message: $(cat "$TMP/err")"
grep -qE '\.rb:[0-9]+:in `|Errno::|Psych::' "$TMP/err" && fail "DisallowedClass validator leaked a stack: $(cat "$TMP/err")"
ok "DisallowedClass: github-only records, office ref fails closed, validator has no stack"

echo "== a missing evidence id stays a different diagnostic =="
seed TASK-VS-916
cat > "$AI_OFFICE_RUNS_DIR/TASK-VS-916/evidence.yaml" <<YAML
task_id: TASK-VS-916
evidence: []
YAML
missing_same="$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-916/status.yaml")"
cat > "$TMP/missing-id.yaml" <<YAML
- repository: example/payments
  pr: 94
  reviewed_revision: $SHA_A
  verdict_ref: office:evidence:ev-099
  verdict_at: "$V1"
  scope: Office ref that is not in the ledger
  disposition: no_defect
YAML
run ruby "$GATE" TASK-VS-916 record-review --actor pm --reason "Record product-code verdicts from their original sources" --review-observations-file "$TMP/missing-id.yaml"
[[ "$rc" -eq 3 ]] || fail "missing id: expected exit 3, got $rc ($(cat "$TMP/err"))"
grep -qF "unresolved evidence id ev-099" "$TMP/err" || fail "missing id message: $(cat "$TMP/err")"
grep -qF "evidence.yaml is unreadable" "$TMP/err" && fail "missing id was reported as an unreadable ledger: $(cat "$TMP/err")"
assert_eq "$(file_sum "$AI_OFFICE_RUNS_DIR/TASK-VS-916/status.yaml")" "$missing_same" "missing id rewrote status.yaml"
ok "missing evidence id"

SUITE_DONE=1
echo "[PASS] review-observations"
