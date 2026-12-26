#!/usr/bin/env bash
# Operator answers: scripts/record-answer.rb changes hold / question / check_after /
# waits_on in one locked step and appends one `answer: <answer>` history row.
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
unset AI_DEV_OFFICE_OWNERSHIP_EPOCH AI_DEV_OFFICE_RUN_ID AI_DEV_OFFICE_HISTORY_OPERATOR CLAUDECODE CODEX_THREAD_ID CURSOR_AGENT
export AI_DEV_OFFICE_HOME="$ROOT"
WRITER="$ROOT/scripts/record-answer.rb"
VALIDATOR="$ROOT/validate-yaml.rb"

fail() { echo "[FAIL] $1"; exit 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }
yq() {
  ruby -ryaml -rdate -rjson - "$1" "$2" <<'RUBY'
data = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
puts eval(ARGV[1]).to_json # rubocop:disable Security/Eval -- test helper over a temp file
RUBY
}
# task <id> [phase] [extra yaml lines]
task() {
  local dir="$RUNS/$1"
  rm -rf "$dir"; mkdir -p "$dir"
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
updated_at: "2026-12-01T00:00:00Z"
history: []
${3:-}
YAML
}
FULL_EXTRA='waits_on:
  - kind: operator_decision
  - kind: operator_approval
    ref: TASK-AL-099
  - kind: qa
question:
  text: Try it on staging first?
  at: "2026-12-20T01:02:03Z"
hold:
  reason: parked
  by: Dana
  at: "2026-12-20T01:02:03Z"
check_after:
  at: "2027-01-10"
  what: look again'
run() { ruby "$WRITER" "$@"; }
expect_refusal() { # <code> <what> <needle> <file> args...
  local code="$1" what="$2" needle="$3" file="$4"; shift 4
  local before="$RUNS/before.yaml"
  cp "$file" "$before"
  set +e; ruby "$WRITER" "$@" >"$RUNS/out.log" 2>"$RUNS/err.log"; local rc=$?; set -e
  assert_eq "$rc" "$code" "$what (stderr: $(cat "$RUNS/err.log"))"
  if [[ -n "$needle" ]]; then grep -qF -- "$needle" "$RUNS/err.log" || fail "$what: message lacks '$needle': $(cat "$RUNS/err.log")"; fi
  cmp -s "$before" "$file" || fail "$what: status.yaml changed"
}
validate() { ruby "$VALIDATOR" "$1" >"$RUNS/validate.log" 2>&1; }
rows() { yq "$1" 'data["history"].count { |r| r["phase"] == "answer: '"$2"'" }'; }

# 1. yes: drops both operator waits, question, hold, check_after
task TASK-AL-001 assigned "$FULL_EXTRA"
S="$RUNS/TASK-AL-001/status.yaml"
out="$(run TASK-AL-001 yes --by Dana --reason "go ahead")"
assert_eq "$out" "answered:yes" "yes output"
assert_eq "$(yq "$S" 'data["waits_on"]')" '[{"kind":"qa"}]' "yes keeps other waits"
assert_eq "$(yq "$S" '%w[question hold check_after].map { |k| data.key?(k) }')" '[false,false,false]' "yes clears three fields"
assert_eq "$(yq "$S" 'data["history"].last.values_at("phase","agent","reason")')" '["answer: yes","Dana","go ahead"]' "yes history row"
assert_eq "$(yq "$S" 'data["history"].last["at"] =~ /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/ ? true : false')" 'true' "history at is UTC"
assert_eq "$(yq "$S" 'data["updated_at"].to_s')" '"2026-12-01T00:00:00Z"' "updated_at unchanged"
assert_eq "$(yq "$S" 'data.values_at("phase","current_agent","ready")')" '["assigned","devops",true]' "phase/agent/ready unchanged"
grep -q "answer_recorded" "$RUNS/TASK-AL-001/meta.yaml" || fail "meta event missing"
validate "$S" || fail "validate after yes: $(cat "$RUNS/validate.log")"
# 3. second yes refused, one row
expect_refusal 2 "second yes" "no operator wait" "$S" TASK-AL-001 yes --by Dana --reason again
assert_eq "$(rows "$S" yes)" '1' "one yes row"
# only-operator-decision waits: waits_on key removed when empty
task TASK-AL-010 assigned 'waits_on:
  - kind: operator_decision'
run TASK-AL-010 yes --by Dana --reason ok >/dev/null
assert_eq "$(yq "$RUNS/TASK-AL-010/status.yaml" 'data.key?("waits_on")')" 'false' "empty waits_on removed"
validate "$RUNS/TASK-AL-010/status.yaml" || fail "validate after empty waits: $(cat "$RUNS/validate.log")"

# 2. yes with only qa
task TASK-AL-002 assigned 'waits_on:
  - kind: qa'
expect_refusal 2 "yes without operator wait" "no operator wait" "$RUNS/TASK-AL-002/status.yaml" TASK-AL-002 yes --by Dana --reason r

# 4. not_yet without --until
task TASK-AL-004 assigned "$FULL_EXTRA"
S4="$RUNS/TASK-AL-004/status.yaml"
# start from a task with no hold and no check_after
task TASK-AL-004 assigned 'waits_on:
  - kind: operator_decision
question:
  text: Try it?
  at: "2026-12-20T01:02:03Z"'
run TASK-AL-004 not_yet --by Dana --reason "not now" >/dev/null
assert_eq "$(yq "$S4" 'data["hold"].values_at("reason","by")')" '["not now","Dana"]' "not_yet sets hold"
assert_eq "$(yq "$S4" 'data["hold"]["at"] =~ /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/ ? true : false')" 'true' "hold at UTC"
assert_eq "$(yq "$S4" '[data.key?("check_after"), data.key?("question"), data["waits_on"].size]')" '[false,true,1]' "not_yet leaves question/waits"
validate "$S4" || fail "validate after not_yet: $(cat "$RUNS/validate.log")"
expect_refusal 2 "repeat not_yet" "already on hold" "$S4" TASK-AL-004 not_yet --by Dana --reason again
assert_eq "$(rows "$S4" not_yet)" '1' "one not_yet row"

# 5. not_yet --until on a held task keeps the hold
before_hold="$(yq "$S4" 'data["hold"]')"
run TASK-AL-004 not_yet --by Dana --reason "ask again" --until 2027-01-15 >/dev/null
assert_eq "$(yq "$S4" 'data["hold"]')" "$before_hold" "hold untouched by not_yet --until"
assert_eq "$(yq "$S4" 'data["check_after"]')" '{"at":"2027-01-15","what":"ask again"}' "not_yet --until sets check_after"
validate "$S4" || fail "validate after not_yet --until: $(cat "$RUNS/validate.log")"
# not_yet --until on an unheld task sets both
task TASK-AL-011
run TASK-AL-011 not_yet --by Dana --reason both --until 2027-03-01 >/dev/null
assert_eq "$(yq "$RUNS/TASK-AL-011/status.yaml" '[data["hold"]["reason"], data["check_after"]["at"]]')" '["both","2027-03-01"]' "not_yet --until on unheld sets both"

# 6. continue
task TASK-AL-006 assigned "$FULL_EXTRA"
S6="$RUNS/TASK-AL-006/status.yaml"
run TASK-AL-006 continue --by Dana --reason "carry on" >/dev/null
assert_eq "$(yq "$S6" '%w[question hold check_after].map { |k| data.key?(k) }')" '[false,false,false]' "continue clears three"
assert_eq "$(yq "$S6" 'data["waits_on"].size')" '3' "continue keeps waits_on"
validate "$S6" || fail "validate after continue: $(cat "$RUNS/validate.log")"
expect_refusal 2 "continue with nothing" "nothing to continue" "$S6" TASK-AL-006 continue --by Dana --reason again
assert_eq "$(rows "$S6" continue)" '1' "one continue row"

# 7. later
task TASK-AL-007 assigned "$FULL_EXTRA"
S7="$RUNS/TASK-AL-007/status.yaml"
run TASK-AL-007 later --by Dana --reason "next month" --until 2027-02-01 >/dev/null
assert_eq "$(yq "$S7" 'data["check_after"]')" '{"at":"2027-02-01","what":"look again"}' "later moves date, keeps what"
assert_eq "$(yq "$S7" 'data["hold"]["reason"]')" '"parked"' "later keeps hold"
expect_refusal 2 "later without --until" "--until" "$S7" TASK-AL-007 later --by Dana --reason r
expect_refusal 2 "later same date" "nothing to move" "$S7" TASK-AL-007 later --by Dana --reason r --until 2027-02-01
task TASK-AL-012 assigned 'hold:
  reason: parked
  by: Dana
  at: "2026-12-20T01:02:03Z"'
run TASK-AL-012 later --by Dana --reason "see you then" --until 2027-02-01 >/dev/null
assert_eq "$(yq "$RUNS/TASK-AL-012/status.yaml" 'data["check_after"]')" '{"at":"2027-02-01","what":"see you then"}' "later with only hold uses reason"
validate "$RUNS/TASK-AL-012/status.yaml" || fail "validate after later: $(cat "$RUNS/validate.log")"
task TASK-AL-013
expect_refusal 2 "later with nothing" "nothing to move" "$RUNS/TASK-AL-013/status.yaml" TASK-AL-013 later --by Dana --reason r --until 2027-02-01

# 8. granted
task TASK-AL-008 assigned 'question:
  text: Grant it?
  at: "2026-12-20T01:02:03Z"
hold:
  reason: parked
  by: Dana
  at: "2026-12-20T01:02:03Z"
waits_on:
  - kind: operator_approval'
S8="$RUNS/TASK-AL-008/status.yaml"
out="$(run TASK-AL-008 granted --by Dana --reason "granted")"
assert_eq "$out" "answered:granted" "granted output"
assert_eq "$(yq "$S8" '%w[question hold check_after].map { |k| data.key?(k) }')" '[false,false,false]' "granted clears"
assert_eq "$(yq "$S8" 'data["waits_on"].size')" '1' "granted leaves waits_on"
assert_eq "$(rows "$S8" granted)" '1' "one granted row"
# a grant with nothing to clear still records its row, and changes nothing else:
# the file is the one before plus exactly that row, byte for byte
cp "$S8" "$RUNS/g.before"
out="$(run TASK-AL-008 granted --by Dana --reason "again")"
assert_eq "$out" "answered:granted" "granted with nothing to clear output"
assert_eq "$(rows "$S8" granted)" '2' "granted with nothing to clear adds one granted row"
assert_eq "$(yq "$S8" 'data["history"].last.reject { |k, _| k == "at" }')" '{"phase":"answer: granted","agent":"Dana","reason":"again"}' "granted row with nothing to clear"
assert_eq "$(yq "$S8" 'data["history"].last["at"] =~ /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/ ? true : false')" 'true' "granted row at is UTC"
ruby -ryaml -rdate - "$S8" "$RUNS/g.after" <<'RUBY'
data = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time], aliases: true)
data["history"].pop
File.write(ARGV[1], YAML.dump(data))
RUBY
cmp -s "$RUNS/g.before" "$RUNS/g.after" || fail "granted with nothing to clear changed more than its history row: $(diff "$RUNS/g.before" "$RUNS/g.after")"
validate "$S8" || fail "validate after granted: $(cat "$RUNS/validate.log")"

# 9. bad input leaves the file alone
task TASK-AL-009 assigned "$FULL_EXTRA"
S9="$RUNS/TASK-AL-009/status.yaml"
expect_refusal 2 "unknown answer" "" "$S9" TASK-AL-009 maybe --by Dana --reason r
expect_refusal 2 "impossible date" "--until" "$S9" TASK-AL-009 later --by Dana --reason r --until 2027-02-30
expect_refusal 2 "unpadded date" "--until" "$S9" TASK-AL-009 later --by Dana --reason r --until 2027-1-5
expect_refusal 2 "timestamp" "--until" "$S9" TASK-AL-009 later --by Dana --reason r --until 2027-01-15T10:00:00Z
expect_refusal 2 "blank by" "--by" "$S9" TASK-AL-009 yes --by "   " --reason r
expect_refusal 2 "long by" "--by" "$S9" TASK-AL-009 yes --by "$(ruby -e 'print "a" * 81')" --reason r
expect_refusal 2 "newline reason" "single line" "$S9" TASK-AL-009 yes --by Dana --reason "$(printf 'one\ntwo')"
expect_refusal 2 "long reason" "--reason" "$S9" TASK-AL-009 yes --by Dana --reason "$(ruby -e 'print "\u0e01" * 501')"
expect_refusal 2 "duplicate flag" "duplicate" "$S9" TASK-AL-009 yes --by Dana --by Dana --reason r
expect_refusal 2 "unknown flag" "unknown flag" "$S9" TASK-AL-009 yes --by Dana --reason r --what x
expect_refusal 2 "missing reason" "--reason" "$S9" TASK-AL-009 yes --by Dana
expect_refusal 2 "--until on yes" "--until" "$S9" TASK-AL-009 yes --by Dana --reason r --until 2027-02-01
expect_refusal 2 "malformed task id" "invalid task id" "$S9" task-al-9 yes --by Dana --reason r
# 80 and 500 characters are accepted (characters, not bytes)
ruby "$WRITER" TASK-AL-009 continue --by "$(ruby -e 'print "\u0e01" * 80')" --reason "$(ruby -e 'print "\u0e01" * 500')" >/dev/null

# 10. terminal and missing tasks
task TASK-AL-014 done 'hold:
  reason: parked
  by: Dana
  at: "2026-12-20T01:02:03Z"'
expect_refusal 2 "terminal phase" "non-terminal" "$RUNS/TASK-AL-014/status.yaml" TASK-AL-014 continue --by Dana --reason r
set +e; ruby "$WRITER" TASK-AL-999 yes --by Dana --reason r >/dev/null 2>&1; rc=$?; set -e
assert_eq "$rc" "3" "missing task"

# 11. Thai survives a shell with no locale
task TASK-AL-015
env -u LANG -u LC_ALL ruby "$WRITER" TASK-AL-015 not_yet --by "ดานา" --reason "รอลูกค้าตอบ" >/dev/null
S15="$RUNS/TASK-AL-015/status.yaml"
assert_eq "$(yq "$S15" 'data["hold"].values_at("reason","by")')" '["รอลูกค้าตอบ","ดานา"]' "Thai hold survives LANG unset"
assert_eq "$(yq "$S15" 'data["history"].last.values_at("agent","reason")')" '["ดานา","รอลูกค้าตอบ"]' "Thai history survives"
validate "$S15" || fail "Thai status invalid: $(cat "$RUNS/validate.log")"

# 12. a live ownership lease held by another run refuses with 9
task TASK-AL-016 assigned "$FULL_EXTRA"
S16="$RUNS/TASK-AL-016/status.yaml"
AI_DEV_OFFICE_RUN_ID=run-owner ruby "$ROOT/scripts/task-ownership.rb" acquire "$RUNS/TASK-AL-016" TASK-AL-016 agent=dev "worktree=$RUNS/wt" >/dev/null \
  || fail "could not set up the ownership lease"
cp "$S16" "$RUNS/own.before"
set +e; AI_DEV_OFFICE_RUN_ID=run-other AI_DEV_OFFICE_OWNERSHIP_EPOCH=1 ruby "$WRITER" TASK-AL-016 yes --by Dana --reason r >/dev/null 2>&1; rc=$?; set -e
assert_eq "$rc" "9" "live lease refuses"
cmp -s "$RUNS/own.before" "$S16" || fail "fenced write changed status.yaml"

# 13. two simultaneous yes: one wins, one refuses
task TASK-AL-017 assigned "$FULL_EXTRA"
S17="$RUNS/TASK-AL-017/status.yaml"
( rc=0; ruby "$WRITER" TASK-AL-017 yes --by Dana --reason a >/dev/null 2>&1 || rc=$?; echo "$rc" > "$RUNS/rc1" ) &
( rc=0; ruby "$WRITER" TASK-AL-017 yes --by Dana --reason b >/dev/null 2>&1 || rc=$?; echo "$rc" > "$RUNS/rc2" ) &
wait
assert_eq "$(printf '%s\n' "$(cat "$RUNS/rc1")" "$(cat "$RUNS/rc2")" | sort | tr '\n' ' ')" "0 2 " "concurrent yes exit codes"
assert_eq "$(rows "$S17" yes)" '1' "concurrent yes leaves one row"

# 14. operator provenance
task TASK-AL-018
AI_DEV_OFFICE_HISTORY_OPERATOR=claude ruby "$WRITER" TASK-AL-018 not_yet --by Dana --reason r >/dev/null
assert_eq "$(yq "$RUNS/TASK-AL-018/status.yaml" 'data["history"].last["operator"]')" '"claude"' "operator recorded"
task TASK-AL-019
ruby "$WRITER" TASK-AL-019 not_yet --by Dana --reason r >/dev/null
assert_eq "$(yq "$RUNS/TASK-AL-019/status.yaml" 'data["history"].last.key?("operator")')" 'false' "no operator without marker"

SUITE_DONE=1
echo "[PASS] answer: yes/not_yet/continue/later/granted, refusals, Thai, ownership fence, concurrency, operator"
