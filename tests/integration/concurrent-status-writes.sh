#!/usr/bin/env bash
# M1 regression: concurrent writers to one task must not lose updates.
#
# Before the per-task flock, every writer did an unlocked read-modify-write
# (load -> mutate -> tmp+rename), so last-rename-wins silently dropped the other
# writer's change. This test runs the real gate writer, which writes status.yaml
# and then appends to meta.yaml, under heavy contention and asserts that every
# gate, history row and event survives.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
GATE="$ROOT/scripts/update-completion-gate.rb"
WRITERS="${WRITERS:-40}"

WORK="$(mktemp -d)"
# EXIT trap: clean up, keep a failing status, and never let an abort pass as
# success. bash 3.2 can enter this trap with $?=0 after a set -u abort, so
# completion is proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  rm -rf "$WORK"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT
export AI_OFFICE_RUNS_DIR="$WORK"
TASK_DIR="$WORK/TASK-901"
mkdir -p "$TASK_DIR"
STATUS="$TASK_DIR/status.yaml"; META="$TASK_DIR/meta.yaml"
cat > "$STATUS" <<'YAML'
task_id: TASK-901
phase: assigned
state: assigned
iteration: 0
current_agent: dev
history: []
YAML

# Fire N concurrent writers at the SAME status.yaml and meta.yaml.
for i in $(seq 1 "$WRITERS"); do
  ruby "$GATE" TASK-901 declare "gate_$i" --actor pm --reason "writer $i" >"$WORK/w-$i.log" 2>&1 &
done
wait

# count <file> <ruby expression over d> — both files must still parse (no torn doc).
count() { ruby -ryaml -rdate -e 'd = YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date, Time]) || {}; puts eval(ARGV[1])' "$1" "$2"; }
gates="$(count "$STATUS" '(d["completion_gates"] || {}).size')"
rows="$(count "$STATUS" '(d["history"] || []).map { |h| h["phase"] }.uniq.size')"
events="$(count "$META" '(d["events"] || []).map { |e| e["details"] }.uniq.size')"

echo "writers=$WRITERS  gates=$gates  history_rows=$rows  events_in_meta=$events"
if [[ "$gates" -ne "$WRITERS" || "$rows" -ne "$WRITERS" || "$events" -ne "$WRITERS" ]]; then
  echo "FAIL: lost updates — expected $WRITERS gates, history rows and events"
  cat "$WORK"/w-*.log | sort | uniq -c | head -5
  exit 1
fi

SUITE_DONE=1
echo "PASS: all $WRITERS concurrent writes preserved in status.yaml and meta.yaml, files intact"
