#!/usr/bin/env bash
# M4: validation_failed is a bounded, route-out state. It routes current_agent to
# free-roam and counts retries (sync is skipped so `iteration` can't).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ENFORCE="$ROOT/scripts/enforce-output-contract.rb"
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

ok()   { echo "  ok: $1"; }
fail() { echo "[FAIL] $1"; exit 1; }
yval() { ruby - "$1" "$2" <<'RUBY'
require "yaml"; require "date"
path, key = ARGV
d = YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
puts key.split(".").reduce(d) { |m, p| m.is_a?(Hash) ? m[p] : nil }.to_s
RUBY
}
hsize() { ruby -ryaml -e 'puts((YAML.load_file(ARGV[0])["history"] || []).size)' "$1"; }

# ── Part 1: enforce routes to free-roam, counts retries, no history churn ──────
export AI_OFFICE_RUNS_DIR="$WORK/runs"
TD="$WORK/runs/TASK-M4"; mkdir -p "$TD"
cat > "$TD/status.yaml" <<'Y'
task_id: TASK-M4
phase: in_review
state: in_review
iteration: 2
current_agent: reviewer
history: []
Y
cat > "$TD/reviewer-output.yaml" <<'Y'
summary: "Reviewed."
artifacts: []
next_action:
  agent: done
  reason: "x"
blockers: []
review_verdict: totally_bogus_verdict
build_check:
  compile: pass
  tests: pass
  details: "x"
Y
ruby "$ENFORCE" TASK-M4 reviewer >/dev/null 2>&1 || true
[[ "$(yval "$TD/status.yaml" phase)" == "validation_failed" ]] || fail "M4: phase should be validation_failed"
[[ "$(yval "$TD/status.yaml" current_agent)" == "free-roam" ]] || fail "M4: current_agent should route to free-roam"
[[ "$(yval "$TD/status.yaml" validation_failed_retries)" == "1" ]] || fail "M4: retries should be 1"
h1="$(hsize "$TD/status.yaml")"
ruby "$ENFORCE" TASK-M4 reviewer >/dev/null 2>&1 || true   # second failure
[[ "$(yval "$TD/status.yaml" validation_failed_retries)" == "2" ]] || fail "M4: retries should increment to 2"
[[ "$h1" == "$(hsize "$TD/status.yaml")" ]] || fail "M4: history must not churn on repeated validation_failed"
ok "M4 enforce: routes to free-roam, retries 1->2, no history churn"

SUITE_DONE=1
echo "[PASS] validation-failed-bounded (M4)"
