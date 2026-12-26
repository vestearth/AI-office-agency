#!/usr/bin/env bash
# Task hold: scripts/update-hold.rb writes status.yaml `hold` under the task
# lock; validate-yaml.rb checks its shape.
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
WRITER="$ROOT/scripts/update-hold.rb"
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

task TASK-AL-001
S="$RUNS/TASK-AL-001/status.yaml"
ruby "$WRITER" TASK-AL-001 set --reason "รอผลจากลูกค้า" --actor pm --by "operator" >/dev/null
assert_eq "$(yq "$S" 'data["hold"].values_at("reason","by")')" '["รอผลจากลูกค้า","operator"]' "set writes hold"
assert_eq "$(yq "$S" 'data["hold"]["at"] =~ /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/ ? true : false')" 'true' "at is a UTC timestamp string"
assert_eq "$(yq "$S" 'data["history"].last.values_at("phase","agent","reason")')" '["hold: on","pm","รอผลจากลูกค้า"]' "history row"
assert_eq "$(yq "$S" 'data.key?("updated_at")')" 'false' "updated_at untouched"
grep -q "hold_updated" "$RUNS/TASK-AL-001/meta.yaml" || fail "meta event missing"
validate "$S" || fail "held status invalid: $(cat "$RUNS/validate.log")"
# --by defaults to the actor; set replaces the earlier hold
ruby "$WRITER" TASK-AL-001 set --reason "second" --actor dev >/dev/null
assert_eq "$(yq "$S" 'data["hold"].values_at("reason","by")')" '["second","dev"]' "by defaults to actor"
ruby "$WRITER" TASK-AL-001 clear --actor pm --reason "resumed" >/dev/null
assert_eq "$(yq "$S" 'data.key?("hold")')" 'false' "clear removes hold"
assert_eq "$(yq "$S" 'data["history"].last["phase"]')" '"hold: off"' "clear history row"
validate "$S" || fail "status without hold invalid: $(cat "$RUNS/validate.log")"

# Thai text survives a shell with no locale (LANG unset in CI and test shells).
LANG= LC_ALL= ruby "$WRITER" TASK-AL-001 set --reason "รอผลจากลูกค้า" --actor pm --by "ผู้ดูแล" >/dev/null
assert_eq "$(yq "$S" 'data["hold"].values_at("reason","by")')" '["รอผลจากลูกค้า","ผู้ดูแล"]' "Thai survives LANG unset"
assert_eq "$(yq "$S" 'data["history"].last["reason"]')" '"รอผลจากลูกค้า"' "Thai history reason survives LANG unset"
validate "$S" || fail "Thai held status invalid: $(cat "$RUNS/validate.log")"
ruby "$WRITER" TASK-AL-001 clear --actor pm --reason "resumed" >/dev/null

expect_refusal 2 "clearing nothing refused" TASK-AL-001 clear --actor pm --reason r
expect_refusal 2 "reason required" TASK-AL-001 set --actor pm
expect_refusal 2 "actor required" TASK-AL-001 set --reason r
expect_refusal 2 "unknown flag refused" TASK-AL-001 set --reason r --actor pm --at 2026-11-02
expect_refusal 2 "clear takes no --by" TASK-AL-001 clear --reason r --actor pm --by x
expect_refusal 2 "malformed task id refused" task-al-1 set --reason r --actor pm
expect_refusal 2 "newline in reason refused" TASK-AL-001 set --reason "$(printf 'one\ntwo')" --actor pm
LONG="$(ruby -e 'print "\u0e01" * 501')"
expect_refusal 2 "reason over 500 characters refused" TASK-AL-001 set --reason "$LONG" --actor pm
OK500="$(ruby -e 'print "\u0e01" * 500')"
ruby "$WRITER" TASK-AL-001 set --reason "$OK500" --actor pm >/dev/null
assert_eq "$(yq "$S" 'data["hold"]["reason"].length')" '500' "500 characters accepted (characters, not bytes)"
ruby "$WRITER" TASK-AL-001 clear --actor pm --reason r >/dev/null
expect_refusal 3 "unknown task refused" TASK-AL-999 set --reason r --actor pm

# A finished task has nothing to hold.
task TASK-AL-002 done
expect_refusal 2 "terminal task refused" TASK-AL-002 set --reason r --actor pm

# Validator: shape errors.
bad_hold() {
  task TASK-AL-500
  ruby -ryaml -rdate -rjson - "$RUNS/TASK-AL-500/status.yaml" "$1" <<'RUBY'
s = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
s["hold"] = JSON.parse(ARGV[1])
File.write(ARGV[0], YAML.dump(s))
RUBY
  if validate "$RUNS/TASK-AL-500/status.yaml"; then fail "validator accepted hold=$1"; fi
}
bad_hold 'true'
grep -q "hold must be a map with reason, by and at" "$RUNS/validate.log" || fail "non-map hold message: $(cat "$RUNS/validate.log")"
bad_hold '{"reason":"r","at":"2026-12-26T01:02:03Z"}'
grep -q "hold" "$RUNS/validate.log" || fail "missing by not reported: $(cat "$RUNS/validate.log")"
bad_hold '{"reason":"r","by":"b","at":"2026-12-26T01:02:03Z","x":1}'
grep -q "hold has unknown key(s): x" "$RUNS/validate.log" || fail "unknown key message: $(cat "$RUNS/validate.log")"
bad_hold '{"reason":"r","by":"b","at":"2026-12-26"}'
grep -q "hold.at" "$RUNS/validate.log" || fail "date-only at not reported: $(cat "$RUNS/validate.log")"
bad_hold '{"reason":"r","by":"b","at":"2026-12-26T01:02:03+07:00"}'
grep -q "hold.at" "$RUNS/validate.log" || fail "offset at not reported: $(cat "$RUNS/validate.log")"
bad_hold '{"reason":" ","by":"b","at":"2026-12-26T01:02:03Z"}'
grep -q "hold.reason" "$RUNS/validate.log" || fail "blank reason not reported: $(cat "$RUNS/validate.log")"

SUITE_DONE=1
echo "[PASS] hold: set/replace/clear, refusals, terminal freeze, locale-free Thai, validator shape"
