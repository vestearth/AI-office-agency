#!/usr/bin/env bash
# M3: the free-roam loop guard must be BOUNDED. free-roam no longer zeroes the
# work-agent iteration budget; a separate non-resettable free_roam_entries
# counter is kept instead, so whoever runs the task can see the budget is spent.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d)"
# EXIT trap: clean up, keep a failing status, and never let an abort pass as
# success. bash 3.2 can enter this trap with $?=0 after a set -u abort, so
# completion is proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  rm -rf "$@"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap 'finish "$WORK"' EXIT

ok()   { echo "  ok: $1"; }
fail() { echo "[FAIL] $1"; exit 1; }
yval() { ruby - "$1" "$2" <<'RUBY'
require "yaml"; require "date"
path, key = ARGV
d = YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
puts key.split(".").reduce(d) { |m, p| m.is_a?(Hash) ? m[p] : nil }.to_s
RUBY
}

# ── Part 1: sync carries iteration forward + increments free_roam_entries ──────
# The writer every runtime adapter calls (docs/runtime-adapter-contract.md).
sync_status_from_output() { ruby "$ROOT/scripts/sync-status-from-output.rb" "$@"; }
mkdir -p "$WORK/P1"
cat > "$WORK/P1/status.yaml" <<'Y'
task_id: TASK-P1
phase: escalated
state: escalated
iteration: 5
free_roam_entries: 0
current_agent: free-roam
Y
cat > "$WORK/P1/out.yaml" <<'Y'
summary: handled the escalation
next_action:
  agent: dev
  reason: retry implementation
Y
sync_status_from_output TASK-P1 free-roam "$WORK/P1/status.yaml" "$WORK/P1/out.yaml" 2026-01-01 in_review >/dev/null
it="$(yval "$WORK/P1/status.yaml" iteration)"
fr="$(yval "$WORK/P1/status.yaml" free_roam_entries)"
[[ "$it" == "6" ]] || fail "M3: iteration must carry forward (5->6 for dev), got '$it' (free-roam reset bug?)"
[[ "$fr" == "1" ]] || fail "M3: free_roam_entries must increment to 1, got '$fr'"
ok "M3 sync: iteration carries (6, not reset to 0/1) + free_roam_entries=1"

SUITE_DONE=1
echo "[PASS] loop-guard-bounded: free-roam entries are counted, not reset (M3)"
