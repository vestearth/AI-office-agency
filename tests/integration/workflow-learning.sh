#!/usr/bin/env bash
# Issue #58 (workflow learning), step 0: defect_class on debugger/reviewer
# outputs, and the read-only post-run collector (scripts/learning-collector.rb).
#
# The collector must count only structured rework signals (a transition INTO
# debugging, a classified failure) — never `in_review -> in_review`, which is
# mostly progress notes, nor `debugging -> debugging`, which is already inside
# debugging — and must never write anything.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
COLLECTOR="$ROOT/scripts/learning-collector.rb"
VALIDATOR="$ROOT/validate-yaml.rb"
TMP_DIR="$(mktemp -d)"
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  rm -rf "$TMP_DIR"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT
fail() { echo "[FAIL] $*" >&2; exit 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }

RUNS="$TMP_DIR/runs"
REVIEWS="$TMP_DIR/knowledge-reviews"
mkdir -p "$RUNS" "$REVIEWS/closeouts"
export AI_OFFICE_RUNS_DIR="$RUNS" AI_OFFICE_REVIEWS_DIR="$REVIEWS"

# status <task> <phase> <updated_at> <history phase>... — a minimal status.yaml.
status() {
  local task="$1" phase="$2" updated="$3"; shift 3
  mkdir -p "$RUNS/$task"
  {
    printf 'task_id: %s\nphase: %s\nstate: %s\niteration: 2\nupdated_at: "%s"\nhistory:\n' "$task" "$phase" "$phase" "$updated"
    for h in "$@"; do printf -- '- phase: "%s"\n  agent: dev\n  reason: x\n' "$h"; done
  } > "$RUNS/$task/status.yaml"
}

echo "== Fixture =="
status TASK-EAR-1 done 2026-10-10 "assigned -> in_review" "in_review -> debugging" "debugging -> in_review" "in_review -> done"
cat > "$RUNS/TASK-EAR-1/debugger-output.yaml" <<'YAML'
diagnosis:
  root_cause: a read failure was turned into an empty result
  defect_class: silent_fallback
  confidence: high
  affected_files:
    - path: Games-Labs-User/internal/adapter.go
      lines: "10-20"
YAML
printf 'review_verdict: approved\n' > "$RUNS/TASK-EAR-1/reviewer-output.yaml"
# Three progress notes on in_review must not count as rework.
status TASK-EAR-2 done 2026-10-11 "assigned -> in_review" "in_review -> in_review" "in_review -> in_review" "in_review -> in_review" "in_review -> done"
printf 'review_verdict: changes_requested\ndefect_class: silent_fallback\n' > "$RUNS/TASK-EAR-2/reviewer-output.yaml"
# A progress note while already in debugging is not a new entry into it.
status TASK-VS-3 in_review 2026-09-01 "assigned -> in_review" "in_review -> debugging" "debugging -> debugging" "debugging -> in_review" "in_review -> debugging"
# An absolute path under the workspace root counts as its repository, not "Users".
cat > "$RUNS/TASK-VS-3/debugger-output.yaml" <<YAML
diagnosis:
  root_cause: unclassified diagnosis
  confidence: medium
  affected_files:
    - path: $(dirname "$ROOT")/slip-api/internal/x.go
      lines: 1
YAML
printf 'review_verdict: changes_requested\n' > "$RUNS/TASK-VS-3/reviewer-output.yaml"
mkdir -p "$RUNS/not-a-task"
printf 'task_id: TASK-EAR-2\nscope: s\n' > "$REVIEWS/closeouts/20261011T000000Z-s.yaml"

before="$(cd "$TMP_DIR" && find . -type f -exec shasum {} + | sort)"

echo "== Scenario 1: JSON counts structured signals only =="
json="$(ruby "$COLLECTOR" --json)"
j() { ruby -rjson -e 'v = JSON.parse(STDIN.read).dig(*ARGV.map { |k| k =~ /\A\d+\z/ ? k.to_i : k }); print(v.is_a?(String) ? v : JSON.generate(v))' "$@" <<<"$json"; }
assert_eq "$(j totals runs)" "3" "runs (non-task dirs ignored)"
assert_eq "$(j totals done)" "2" "done runs"
assert_eq "$(j by_prefix EAR runs_with_debugging)" "1" "EAR: only the run that entered debugging"
assert_eq "$(j by_prefix EAR debugging_cycles)" "1" "EAR: in_review -> in_review is not rework"
assert_eq "$(j by_prefix VS debugging_cycles)" "2" "VS: two entries into debugging; debugging -> debugging is not one"
assert_eq "$(j defect_classes silent_fallback tasks)" '["TASK-EAR-1","TASK-EAR-2"]' "class from debugger and reviewer, by task"
assert_eq "$(j recurring)" '["silent_fallback"]' "a class seen in 2+ distinct tasks is recurring"
assert_eq "$(j unclassified debugger)" '["TASK-VS-3"]' "debugger output without a class"
assert_eq "$(j unclassified reviewer_changes_requested)" '["TASK-VS-3"]' "changes_requested without a class"
assert_eq "$(j debugger_repos)" '{"Games-Labs-User":1,"slip-api":1}' "repos from affected_files"
assert_eq "$(j closeout done)" "2" "closeout: done runs"
assert_eq "$(j closeout missing)" '["TASK-EAR-1"]' "closeout: done run without a record or capture"

echo "== Scenario 2: --since filters on updated_at =="
assert_eq "$(ruby "$COLLECTOR" --json --since 2026-10-01 | ruby -rjson -e 'print JSON.parse(STDIN.read)["totals"]["runs"]')" "2" "--since drops the September run"
rc=0; ruby "$COLLECTOR" --since yesterday >/dev/null 2>&1 || rc=$?
assert_eq "$rc" "2" "a malformed --since is a usage error"

echo "== Scenario 3: markdown report names the recurring class =="
md="$(ruby "$COLLECTOR")"
grep -qF "# Workflow learning report" <<<"$md" || fail "markdown heading: $md"
grep -qF "silent_fallback" <<<"$md" || fail "markdown lacks the recurring class"

echo "== Scenario 4: the collector never writes =="
after="$(cd "$TMP_DIR" && find . -type f -exec shasum {} + | sort)"
assert_eq "$after" "$before" "files under runs/ and knowledge-reviews/ are unchanged"

echo "== Scenario 5: validator accepts a known defect_class and rejects others =="
cp -R "$ROOT/runs/TASK-EAR-109" "$TMP_DIR/TASK-EAR-109"
V="$TMP_DIR/TASK-EAR-109"
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d["diagnosis"]["defect_class"] = ARGV[1]; File.write(ARGV[0], YAML.dump(d))' "$V/debugger-output.yaml" silent_fallback
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d["defect_class"] = ARGV[1]; File.write(ARGV[0], YAML.dump(d))' "$V/reviewer-output.yaml" missing_tests
ruby "$VALIDATOR" "$V" >"$TMP_DIR/v.log" 2>&1 || fail "known classes must validate: $(cat "$TMP_DIR/v.log")"
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d["diagnosis"]["defect_class"] = "bad_luck"; File.write(ARGV[0], YAML.dump(d))' "$V/debugger-output.yaml"
if ruby "$VALIDATOR" "$V" >"$TMP_DIR/v.log" 2>&1; then fail "an unknown debugger defect_class validated"; fi
grep -qF "diagnosis.defect_class" "$TMP_DIR/v.log" || fail "debugger error names the field: $(cat "$TMP_DIR/v.log")"
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d["diagnosis"].delete("defect_class"); File.write(ARGV[0], YAML.dump(d))' "$V/debugger-output.yaml"
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d["defect_class"] = "bad_luck"; File.write(ARGV[0], YAML.dump(d))' "$V/reviewer-output.yaml"
if ruby "$VALIDATOR" "$V" >"$TMP_DIR/v.log" 2>&1; then fail "an unknown reviewer defect_class validated"; fi
grep -qF ".defect_class" "$TMP_DIR/v.log" || fail "reviewer error names the field: $(cat "$TMP_DIR/v.log")"

echo "== Scenario 6: the collector and the validator share one enum =="
validator_enum="$(ruby -e 'src = File.read(ARGV[0], encoding: "UTF-8"); m = src.match(/^DEFECT_CLASSES\s*=\s*%w\[([^\]]*)\]/m) or abort("DEFECT_CLASSES missing"); print m[1].split.sort.join(",")' "$VALIDATOR")"
collector_enum="$(ruby "$COLLECTOR" --json | ruby -rjson -e 'print JSON.parse(STDIN.read)["classes"].sort.join(",")')"
assert_eq "$collector_enum" "$validator_enum" "collector reports the validator's classes"

echo "== Opt-in conductor review classifications =="
gate() { ruby "$ROOT/scripts/update-completion-gate.rb" "$@"; }
for id in TASK-VS-901 TASK-VS-902 TASK-VS-903; do
  status "$id" assigned 2026-10-11 "pending -> assigned"
  gate "$id" declare independent_review --actor pm
done
review() { gate "$1" pass independent_review --actor reviewer --reason "$2" "${@:3}"; }
cp "$RUNS/TASK-VS-901/status.yaml" "$TMP_DIR/before.yaml"
# Refused as a usage error (exit 2) with its own message: a crash also exits
# non-zero and must not pass for a refusal.
rc=0; review TASK-VS-901 "time source" --defect-class unknown >"$TMP_DIR/gate.log" 2>&1 || rc=$?
assert_eq "$rc" "2" "an unknown class is a usage error"
grep -qF "unknown defect class: unknown" "$TMP_DIR/gate.log" || fail "unknown class refused for another reason: $(cat "$TMP_DIR/gate.log")"
cmp "$TMP_DIR/before.yaml" "$RUNS/TASK-VS-901/status.yaml"
if gate TASK-VS-901 pass another_gate --actor reviewer --reason test --defect-class logic_error >"$TMP_DIR/gate.log" 2>&1; then
  fail "classifier accepted a non-review gate"
fi
grep -qF -- "--defect-class requires pass independent_review" "$TMP_DIR/gate.log"
cmp "$TMP_DIR/before.yaml" "$RUNS/TASK-VS-901/status.yaml"
review TASK-VS-901 "corrected time source" --defect-class logic_error
review TASK-VS-902 "corrected receipt selection" --defect-class logic_error
review TASK-VS-903 "review complete"
if grep -q 'defect_class:' "$RUNS/TASK-VS-903/status.yaml"; then fail "opt-out wrote a class"; fi
# The meta.yaml event mirrors the class; an opt-out event names none.
gate_event() { ruby -rdate -ryaml -e 'm = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time]); print m["events"].select { |e| e["type"] == "completion_gate_updated" }.last["details"]' "$RUNS/$1/meta.yaml"; }
assert_eq "$(gate_event TASK-VS-901)" "gate=independent_review pending->pass actor=reviewer defect_class=logic_error" "meta event records the class"
assert_eq "$(gate_event TASK-VS-903)" "gate=independent_review pending->pass actor=reviewer" "an opt-out meta event names no class"
# A class on any other row (here a review gate leaving pass) is not a review
# classification: the collector skips it, as the validator rejects it.
ruby -rdate -ryaml -e 'f = ARGV[0]; d = YAML.safe_load(File.read(f), permitted_classes: [Date, Time]); d["history"] << { "phase" => "gate independent_review: pass -> na", "agent" => "pm", "reason" => "x", "defect_class" => "regression" }; File.write(f, YAML.dump(d))' "$RUNS/TASK-VS-903/status.yaml"
printf 'review_verdict: changes_requested\ndefect_class: logic_error\n' > "$RUNS/TASK-VS-901/reviewer-output.yaml"
json="$(ruby "$COLLECTOR" --json)"
assert_eq "$(j defect_classes regression)" "null" "a class off a passing review row is not counted"
assert_eq "$(j defect_classes logic_error tasks)" '["TASK-VS-901","TASK-VS-902"]' "one count per distinct task"
assert_eq "$(j defect_classes logic_error count)" 2 "duplicate sources counted once"

# Feed a row produced by the real writer into an otherwise valid task fixture.
ruby -ryaml -e '
  dst, src = ARGV
  opts = { permitted_classes: [Date, Time] }
  data = YAML.safe_load(File.read(dst), **opts)
  row = YAML.safe_load(File.read(src), **opts).fetch("history").last
  abort "classification missing in gate history" unless row["defect_class"] == "logic_error"
  data.fetch("history") << row
  File.write(dst, YAML.dump(data))
' -rdate "$V/status.yaml" "$RUNS/TASK-VS-901/status.yaml"
ruby -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0])); d.delete("defect_class"); File.write(ARGV[0], YAML.dump(d))' "$V/reviewer-output.yaml"
ruby "$VALIDATOR" "$V" >"$TMP_DIR/v.log" 2>&1 || fail "writer output must validate: $(cat "$TMP_DIR/v.log")"
ruby -rdate -ryaml -e 'd = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time]); d["history"].last["phase"] = "assigned -> done"; File.write(ARGV[0], YAML.dump(d))' "$V/status.yaml"
if ruby "$VALIDATOR" "$V" >"$TMP_DIR/v.log" 2>&1; then fail "classification on a non-review history row validated"; fi
grep -qF "requires a passing independent_review transition" "$TMP_DIR/v.log"

SUITE_DONE=1
echo "[PASS] workflow-learning: defect_class and read-only collector (#58)"
