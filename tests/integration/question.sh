#!/usr/bin/env bash
# Operator question: scripts/update-question.rb writes status.yaml `question`
# under the task lock; validate-yaml.rb checks its shape.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RUNS="$(mktemp -d)"
# bash 3.2 can enter the EXIT trap with $?=0 after a set -u abort: completion is
# proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=
finish() {
  local rc=$?
  rm -rf "$RUNS"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT
export AI_OFFICE_RUNS_DIR="$RUNS"
unset AI_DEV_OFFICE_OWNERSHIP_EPOCH AI_DEV_OFFICE_RUN_ID
WRITER="$ROOT/scripts/update-question.rb"
VALIDATOR="$ROOT/validate-yaml.rb"

fail() { echo "[FAIL] $1"; exit 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }
yq() {
  ruby -ryaml -rdate -rjson - "$1" "$2" <<'RUBY'
data = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
puts eval(ARGV[1]).to_json # rubocop:disable Security/Eval -- test helper over a temp file
RUBY
}
task() {
  local dir="$RUNS/$1"
  mkdir -p "$dir"
  cat > "$dir/status.yaml" <<YAML
task_id: $1
phase: ${2:-assigned}
state: ${2:-assigned}
iteration: 1
current_agent: devops
ready: true
blocked_on: []
waiting_for: []
assignment:
  primary: devops
  parallel: false
history: []
YAML
}
expect_refusal() {
  local code="$1" what="$2"; shift 2
  set +e; ruby "$WRITER" "$@" >/dev/null 2>"$RUNS/err.log"; local rc=$?; set -e
  assert_eq "$rc" "$code" "$what (stderr: $(cat "$RUNS/err.log"))"
}
validate() { ruby "$VALIDATOR" "$1" >"$RUNS/validate.log" 2>&1; }

task TASK-AL-002
S="$RUNS/TASK-AL-002/status.yaml"
ruby "$WRITER" TASK-AL-002 set --text "$(ruby -e 'print "\u0e43\u0e2b\u0e49\u0e17\u0e14\u0e25\u0e2d\u0e07\u0e1a\u0e19 staging \u0e44\u0e2b\u0e21?"')" --detail "$(ruby -e 'print "\u0e43\u0e0a\u0e49\u0e40\u0e27\u0e25\u0e32\u0e23\u0e32\u0e27 10 \u0e19\u0e32\u0e17\u0e35 \u0e44\u0e21\u0e48\u0e01\u0e23\u0e30\u0e17\u0e1a prod"')" --actor pm --reason "waiting on the operator" >/dev/null
assert_eq "$(yq "$S" 'data["question"].values_at("text","detail")')" '["ให้ทดลองบน staging ไหม?","ใช้เวลาราว 10 นาที ไม่กระทบ prod"]' "set writes question"
assert_eq "$(yq "$S" 'data["question"]["at"] =~ /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/ ? true : false')" 'true' "at is a UTC timestamp string"
assert_eq "$(yq "$S" 'data["history"].last.values_at("phase","agent","reason")')" '["question: set","pm","waiting on the operator"]' "history row"
assert_eq "$(yq "$S" 'data.key?("updated_at")')" 'false' "updated_at untouched"
grep -q "question_updated" "$RUNS/TASK-AL-002/meta.yaml" || fail "meta event missing"
validate "$S" || fail "question status invalid: $(cat "$RUNS/validate.log")"
ruby "$WRITER" TASK-AL-002 set --text "Short?" --actor pm --reason "reworded" >/dev/null
assert_eq "$(yq "$S" 'data["question"].key?("detail")')" 'false' "set without detail drops the old detail"
validate "$S" || fail "question without detail invalid: $(cat "$RUNS/validate.log")"
ruby "$WRITER" TASK-AL-002 clear --actor pm --reason "answered" >/dev/null
assert_eq "$(yq "$S" 'data.key?("question")')" 'false' "clear removes question"
assert_eq "$(yq "$S" 'data["history"].last["phase"]')" '"question: cleared"' "clear history row"
validate "$S" || fail "status without question invalid: $(cat "$RUNS/validate.log")"

# Thai text survives a shell with no locale (LANG unset in CI and test shells).
LANG= LC_ALL= ruby "$WRITER" TASK-AL-002 set --text "ให้ทดลองบน staging ไหม?" --actor pm --reason "รอผู้ดูแล" >/dev/null
assert_eq "$(yq "$S" 'data["question"]["text"]')" '"ให้ทดลองบน staging ไหม?"' "Thai survives LANG unset"
assert_eq "$(yq "$S" 'data["history"].last["reason"]')" '"รอผู้ดูแล"' "Thai history reason survives LANG unset"
validate "$S" || fail "Thai question status invalid: $(cat "$RUNS/validate.log")"
ruby "$WRITER" TASK-AL-002 clear --actor pm --reason r >/dev/null

expect_refusal 2 "clearing nothing refused" TASK-AL-002 clear --actor pm --reason r
expect_refusal 2 "text required" TASK-AL-002 set --actor pm --reason r
expect_refusal 2 "actor required" TASK-AL-002 set --text t --reason r
expect_refusal 2 "reason required" TASK-AL-002 set --text t --actor pm
expect_refusal 2 "unknown flag refused" TASK-AL-002 set --text t --actor pm --reason r --at 2026-12-26
expect_refusal 2 "clear takes no --text" TASK-AL-002 clear --actor pm --reason r --text t
expect_refusal 2 "malformed task id refused" task-al-2 set --text t --actor pm --reason r
expect_refusal 2 "newline in text refused" TASK-AL-002 set --text "$(printf 'one\ntwo')" --actor pm --reason r
expect_refusal 2 "newline in detail refused" TASK-AL-002 set --text t --detail "$(printf 'one\ntwo')" --actor pm --reason r
expect_refusal 2 "text over 160 characters refused" TASK-AL-002 set --text "$(ruby -e 'print "a" * 161')" --actor pm --reason r
expect_refusal 2 "Thai text of 161 characters refused" TASK-AL-002 set --text "$(ruby -e 'print "\u0e01" * 161')" --actor pm --reason r
ruby "$WRITER" TASK-AL-002 set --text "$(ruby -e 'print "\u0e01" * 160')" --actor pm --reason r >/dev/null
assert_eq "$(yq "$S" 'data["question"]["text"].length')" '160' "160 characters accepted (characters, not bytes)"
expect_refusal 2 "detail over 320 characters refused" TASK-AL-002 set --text t --detail "$(ruby -e 'print "\u0e01" * 321')" --actor pm --reason r
ruby "$WRITER" TASK-AL-002 set --text t --detail "$(ruby -e 'print "\u0e01" * 320')" --actor pm --reason r >/dev/null
assert_eq "$(yq "$S" 'data["question"]["detail"].length')" '320' "320 characters accepted"
ruby "$WRITER" TASK-AL-002 clear --actor pm --reason r >/dev/null
expect_refusal 3 "unknown task refused" TASK-AL-999 set --text t --actor pm --reason r

# A finished task has nothing to ask.
task TASK-AL-003 done
expect_refusal 2 "terminal task refused" TASK-AL-003 set --text t --actor pm --reason r

# Validator: shape errors.
bad_question() {
  task TASK-AL-500
  ruby -ryaml -rdate -rjson - "$RUNS/TASK-AL-500/status.yaml" "$1" <<'RUBY'
s = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
s["question"] = JSON.parse(ARGV[1])
File.write(ARGV[0], YAML.dump(s))
RUBY
  if validate "$RUNS/TASK-AL-500/status.yaml"; then fail "validator accepted question=$1"; fi
}
bad_question 'true'
grep -q "question must be a map with text, optional detail and at" "$RUNS/validate.log" || fail "non-map question message: $(cat "$RUNS/validate.log")"
bad_question '{"at":"2026-12-26T01:02:03Z"}'
grep -q "question.text" "$RUNS/validate.log" || fail "missing text not reported: $(cat "$RUNS/validate.log")"
bad_question '{"text":"t","at":"2026-12-26T01:02:03Z","x":1}'
grep -q "question has unknown key(s): x" "$RUNS/validate.log" || fail "unknown key message: $(cat "$RUNS/validate.log")"
bad_question "{\"text\":\"$(ruby -e 'print "a" * 161')\",\"at\":\"2026-12-26T01:02:03Z\"}"
grep -q "question.text" "$RUNS/validate.log" || fail "long text not reported: $(cat "$RUNS/validate.log")"
bad_question "{\"text\":\"t\",\"detail\":\"$(ruby -e 'print "a" * 321')\",\"at\":\"2026-12-26T01:02:03Z\"}"
grep -q "question.detail" "$RUNS/validate.log" || fail "long detail not reported: $(cat "$RUNS/validate.log")"
bad_question '{"text":"t","at":"2026-12-26"}'
grep -q "question.at" "$RUNS/validate.log" || fail "date-only at not reported: $(cat "$RUNS/validate.log")"
bad_question '{"text":" ","at":"2026-12-26T01:02:03Z"}'
grep -q "question.text" "$RUNS/validate.log" || fail "blank text not reported: $(cat "$RUNS/validate.log")"

SUITE_DONE=1
echo "[PASS] question: set/replace/clear, refusals, terminal freeze, locale-free Thai, validator shape"
