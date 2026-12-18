#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
RUNS_DIR="$ROOT_DIR/runs"
RUN_AGENT="$ROOT_DIR/run-agent.sh"

SUFFIX="$(date +%s)$$"
FALLBACK_TASK="TASK-${SUFFIX}1"
CURSOR_TASK="TASK-${SUFFIX}2"
NONTRIGGER_TASK="TASK-${SUFFIX}3"
AUTO_FAIL_TASK="TASK-${SUFFIX}4"
MISSING_TASK="TASK-${SUFFIX}5"
STALE_TASK="TASK-${SUFFIX}6"
REWRITE_TASK="TASK-${SUFFIX}7"
TEST_BIN_DIR="$(mktemp -d)"
CALL_DIR="$(mktemp -d)"

cleanup() {
  rm -rf "$RUNS_DIR/$FALLBACK_TASK" "$RUNS_DIR/$CURSOR_TASK" "$RUNS_DIR/$NONTRIGGER_TASK" "$RUNS_DIR/$AUTO_FAIL_TASK" "$RUNS_DIR/$MISSING_TASK" "$RUNS_DIR/$STALE_TASK" "$RUNS_DIR/$REWRITE_TASK" "$TEST_BIN_DIR" "$CALL_DIR"
}
# EXIT trap: clean up, keep a failing status, and never let an abort pass as
# success. bash 3.2 can enter this trap with $?=0 after a set -u abort, so
# completion is proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  cleanup
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT

assert_eq() {
  local expected="$1"
  local actual="$2"
  local message="$3"
  if [[ "$expected" != "$actual" ]]; then
    echo "[FAIL] $message: expected '$expected' got '$actual'"
    exit 1
  fi
}

assert_contains() {
  local file="$1"
  local pattern="$2"
  local message="$3"
  if ! grep -Fq "$pattern" "$file"; then
    echo "[FAIL] $message: missing '$pattern' in $file"
    exit 1
  fi
}

yaml_value() {
  local file="$1"
  local key="$2"
  ruby - "$file" "$key" <<'RUBY'
require "yaml"
require "date"
path, key = ARGV
data = YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
value = key.split(".").reduce(data) { |memo, part| memo.is_a?(Hash) ? memo[part] : nil }
puts value.to_s
RUBY
}

assert_runner_switch() {
  ruby - "$1" "$2" "$3" <<'RUBY'
require "yaml"
require "date"
path, from, to = ARGV
meta = YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true)
found = meta.fetch("events").any? do |event|
  event["type"] == "runner_switch" && event["details"].include?("from=#{from} to=#{to}")
end
abort "[FAIL] missing runner_switch from=#{from} to=#{to} in #{path}" unless found
RUBY
}

write_ready_task() {
  local task_id="$1"
  mkdir -p "$RUNS_DIR/$task_id"
  cat > "$RUNS_DIR/$task_id/status.yaml" <<YAML
task_id: $task_id
phase: assigned
state: assigned
iteration: 0
current_agent: dev
assignment:
  primary: dev
  parallel: false
ready: true
created_at: "2026-05-13"
updated_at: "2026-05-13"
history: []
YAML
  cat > "$RUNS_DIR/$task_id/pm-output.yaml" <<YAML
task:
  id: "$task_id"
  title: "Runner fallback"
  short_name: "runner-fallback"
  type: feature
  priority: high
scope: {}
description: "test"
acceptance_criteria: []
plan: {}
assignment:
  primary: dev
  parallel: false
  reason: "test"
summary: "test"
artifacts: []
next_action:
  agent: dev
  reason: "test"
blockers: []
YAML
  cat > "$RUNS_DIR/$task_id/dev-output.yaml" <<'YAML'
summary: "fallback handoff"
artifacts:
  - path: "foo"
    action: modified
next_action:
  agent: reviewer
  reason: "ready for review"
blockers: []
YAML
}

cat > "$TEST_BIN_DIR/codex" <<'SH'
#!/usr/bin/env bash
count_file="$RUNNER_FALLBACK_CALL_DIR/codex.count"
count=0
if [[ -f "$count_file" ]]; then
  count="$(cat "$count_file")"
fi
count=$((count + 1))
echo "$count" > "$count_file"
echo "insufficient_quota: Codex quota exhausted" >&2
exit 42
SH
chmod +x "$TEST_BIN_DIR/codex"

cat > "$TEST_BIN_DIR/cursor" <<'SH'
#!/usr/bin/env bash
echo "$*" >> "$RUNNER_FALLBACK_CALL_DIR/cursor.args"
if [[ "${RUNNER_FALLBACK_CURSOR_FAIL:-false}" == "true" ]]; then
  echo "rate limit: Cursor Agent quota exhausted" >&2
  exit 43
fi
[[ -z "${STUB_OUTPUT_DST:-}" ]] || cp "$STUB_OUTPUT_SRC" "$STUB_OUTPUT_DST"
exit 0
SH
chmod +x "$TEST_BIN_DIR/cursor"

echo "== Scenario 1: Codex quota switches to Cursor Agent =="
write_ready_task "$FALLBACK_TASK"
mv "$RUNS_DIR/$FALLBACK_TASK/dev-output.yaml" "$CALL_DIR/handoff.yaml"  # the stub runner writes it
STUB_OUTPUT_SRC="$CALL_DIR/handoff.yaml" STUB_OUTPUT_DST="$RUNS_DIR/$FALLBACK_TASK/dev-output.yaml" RUNNER_FALLBACK_CALL_DIR="$CALL_DIR" PATH="$TEST_BIN_DIR:$PATH" "$RUN_AGENT" "$FALLBACK_TASK" dev codex >/tmp/runner-fallback.log 2>&1

assert_eq "3" "$(cat "$CALL_DIR/codex.count")" "codex should run initial attempt plus two retries"
assert_contains "$CALL_DIR/cursor.args" "agent -p" "cursor-agent fallback should invoke cursor agent"
assert_contains "$RUNS_DIR/$FALLBACK_TASK/meta.yaml" "type: runner_switch" "runner switch should be audited"
assert_runner_switch "$RUNS_DIR/$FALLBACK_TASK/meta.yaml" codex cursor-agent
assert_eq "in_review" "$(yaml_value "$RUNS_DIR/$FALLBACK_TASK/status.yaml" "phase")" "successful fallback should still sync status"
ruby "$ROOT_DIR/validate-yaml.rb" "$FALLBACK_TASK"

echo "== Scenario 2: Cursor Agent quota switches to Cursor prompt =="
write_ready_task "$CURSOR_TASK"
rm -f "$CALL_DIR/codex.count" "$CALL_DIR/cursor.args"
RUNNER_FALLBACK_CALL_DIR="$CALL_DIR" RUNNER_FALLBACK_CURSOR_FAIL=true PATH="$TEST_BIN_DIR:$PATH" "$RUN_AGENT" "$CURSOR_TASK" dev codex >/tmp/runner-cursor-prompt.log 2>&1

assert_eq "3" "$(cat "$CALL_DIR/codex.count")" "codex should run initial attempt plus two retries before cursor-agent"
assert_contains "$CALL_DIR/cursor.args" "agent -p" "cursor-agent should be tried before interactive cursor"
assert_runner_switch "$RUNS_DIR/$CURSOR_TASK/meta.yaml" cursor-agent cursor
if [[ ! -f "$RUNS_DIR/$CURSOR_TASK/.cursor-prompt.md" ]]; then
  echo "[FAIL] cursor fallback should generate .cursor-prompt.md"
  exit 1
fi
assert_contains /tmp/runner-cursor-prompt.log "Skipping status sync to avoid replaying stale artifacts." "interactive fallback should reject stale output"
assert_eq "assigned" "$(yaml_value "$RUNS_DIR/$CURSOR_TASK/status.yaml" "phase")" "interactive fallback should not sync stale output"

echo "== Scenario 3: Non-trigger failure propagates exit code =="
# Create a codex stub that fails with a non-trigger error (no quota/auth keywords)
NONTRIGGER_BIN_DIR="$(mktemp -d)"
cat > "$NONTRIGGER_BIN_DIR/codex" <<'SH'
#!/usr/bin/env bash
echo "FATAL: unexpected internal compiler error" >&2
exit 1
SH
chmod +x "$NONTRIGGER_BIN_DIR/codex"

write_ready_task "$NONTRIGGER_TASK"
nontrigger_status=0
PATH="$NONTRIGGER_BIN_DIR:$PATH" "$RUN_AGENT" "$NONTRIGGER_TASK" dev codex >/tmp/runner-nontrigger.log 2>&1 || nontrigger_status=$?

if [[ "$nontrigger_status" -eq 0 ]]; then
  echo "[FAIL] non-trigger runner failure should propagate non-zero exit code, got 0"
  exit 1
fi
# Status should NOT have advanced (still assigned, not in_review)
actual_phase="$(yaml_value "$RUNS_DIR/$NONTRIGGER_TASK/status.yaml" "phase")"
assert_eq "assigned" "$actual_phase" "status should not advance after non-trigger failure"

rm -rf "$NONTRIGGER_BIN_DIR"

echo "== Scenario 4: Auto mode does not advance state machine on runner failure =="
# Create a codex stub that fails with a non-trigger error for auto mode
AUTO_FAIL_BIN_DIR="$(mktemp -d)"
cat > "$AUTO_FAIL_BIN_DIR/codex" <<'SH'
#!/usr/bin/env bash
echo "FATAL: segfault in sandbox" >&2
exit 1
SH
chmod +x "$AUTO_FAIL_BIN_DIR/codex"

# Write a task that auto mode would start from pm
mkdir -p "$RUNS_DIR/$AUTO_FAIL_TASK"
cat > "$RUNS_DIR/$AUTO_FAIL_TASK/status.yaml" <<YAML
task_id: $AUTO_FAIL_TASK
phase: pending
state: pending
iteration: 0
current_agent: pm
ready: true
created_at: "2026-05-13"
updated_at: "2026-05-13"
history: []
YAML
cat > "$RUNS_DIR/$AUTO_FAIL_TASK/task.md" <<'MD'
Test task for auto-fail scenario.
MD

auto_status=0
PATH="$AUTO_FAIL_BIN_DIR:$PATH" "$RUN_AGENT" "$AUTO_FAIL_TASK" auto codex >/tmp/runner-auto-fail.log 2>&1 || auto_status=$?

if [[ "$auto_status" -eq 0 ]]; then
  echo "[FAIL] auto mode should exit non-zero when runner fails, got 0"
  exit 1
fi

rm -rf "$AUTO_FAIL_BIN_DIR"

# A headless CLI whose write is refused prints the refusal and still exits 0.
REFUSED_BIN_DIR="$CALL_DIR/refused-bin"
mkdir -p "$REFUSED_BIN_DIR"
cat > "$REFUSED_BIN_DIR/codex" <<'SH'
#!/usr/bin/env bash
echo "permission required: Write was not run, as a headless run cannot ask for approval"
exit 0
SH
chmod +x "$REFUSED_BIN_DIR/codex"
cp "$REFUSED_BIN_DIR/codex" "$REFUSED_BIN_DIR/cursor"

# dispatch_refused <task_id> <runner> — the dispatch must fail, leave
# status.yaml alone, and record a failed run instead of a finished role.
dispatch_refused() {
  local task_id="$1" runner="$2" rc=0
  local dir="$RUNS_DIR/$task_id" log="$CALL_DIR/refused.log"
  cp "$dir/status.yaml" "$CALL_DIR/status.before"
  PATH="$REFUSED_BIN_DIR:$PATH" "$RUN_AGENT" "$task_id" dev "$runner" >"$log" 2>&1 || rc=$?
  assert_contains "$log" "permission required" "$runner: the refusal should stay visible"
  [[ "$rc" -ne 0 ]] || { echo "[FAIL] $runner exited 0 without writing dev-output.yaml; the dispatch should fail, got 0"; exit 1; }
  cmp -s "$CALL_DIR/status.before" "$dir/status.yaml" || { echo "[FAIL] $runner: status.yaml should not change without a fresh output"; exit 1; }
  if grep -Fq "dev completed for" "$log"; then echo "[FAIL] $runner: the role should not be reported as completed"; exit 1; fi
  ruby - "$dir" <<'RUBY'
require "yaml"
require "date"
load = ->(path) { YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) }
dir = ARGV.fetch(0)
record = load.call(Dir[File.join(dir, "run-records", "*.yaml")].max_by { |path| File.mtime(path) })
abort "[FAIL] the run record should be failed, got #{record['outcome']}" unless record["outcome"]["status"] == "failed"
events = load.call(File.join(dir, "meta.yaml")).fetch("events").select { |e| e["run_id"] == record["run_id"] }
abort "[FAIL] runner_complete logged for a role without output" if events.any? { |e| e["type"] == "runner_complete" }
failed = events.find { |e| e["type"] == "runner_failed" } or abort "[FAIL] missing runner_failed event"
abort "[FAIL] wrong classification: #{failed['details']}" unless failed["details"].include?("classification=no-output")
RUBY
}

echo "== Scenario 5: A runner that exits 0 without an output file fails the dispatch =="
for runner in cursor-agent codex; do
  rm -rf "$RUNS_DIR/$MISSING_TASK"
  write_ready_task "$MISSING_TASK"
  rm "$RUNS_DIR/$MISSING_TASK/dev-output.yaml"
  dispatch_refused "$MISSING_TASK" "$runner"
done

echo "== Scenario 6: An output file from an earlier round is not synced as this run's =="
for runner in cursor-agent codex; do
  rm -rf "$RUNS_DIR/$STALE_TASK"
  write_ready_task "$STALE_TASK"
  cp "$RUNS_DIR/$STALE_TASK/dev-output.yaml" "$CALL_DIR/stale-output.yaml"
  dispatch_refused "$STALE_TASK" "$runner"
  cmp -s "$CALL_DIR/stale-output.yaml" "$RUNS_DIR/$STALE_TASK/dev-output.yaml" || { echo "[FAIL] $runner: the earlier output should be left in place"; exit 1; }
done

echo "== Scenario 7: Rewriting the same content in this run is a fresh output =="
write_ready_task "$REWRITE_TASK"
cmp -s "$CALL_DIR/handoff.yaml" "$RUNS_DIR/$REWRITE_TASK/dev-output.yaml" || { echo "[FAIL] scenario 7 needs an identical earlier output"; exit 1; }
STUB_OUTPUT_SRC="$CALL_DIR/handoff.yaml" STUB_OUTPUT_DST="$RUNS_DIR/$REWRITE_TASK/dev-output.yaml" RUNNER_FALLBACK_CALL_DIR="$CALL_DIR" PATH="$TEST_BIN_DIR:$PATH" "$RUN_AGENT" "$REWRITE_TASK" dev cursor-agent >"$CALL_DIR/rewrite.log" 2>&1
assert_eq "in_review" "$(yaml_value "$RUNS_DIR/$REWRITE_TASK/status.yaml" "phase")" "a rewritten output should sync status"

SUITE_DONE=1
echo "[PASS] runner fallback integration scenarios passed"
