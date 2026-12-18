#!/usr/bin/env bash
# M2: syncing the same agent-output artifact twice must be a no-op (a retried or
#     duplicate dispatch must not re-advance the state machine / re-increment).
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

# ── M2: idempotent sync ───────────────────────────────────────────────────────
# The writer every runtime adapter calls (docs/runtime-adapter-contract.md).
sync_status_from_output() { ruby "$ROOT/scripts/sync-status-from-output.rb" "$@"; }
mkdir -p "$WORK/M2"
cat > "$WORK/M2/status.yaml" <<'Y'
task_id: TASK-M2
phase: assigned
state: assigned
iteration: 0
current_agent: dev
history: []
Y
cat > "$WORK/M2/dev-output.yaml" <<'Y'
summary: implemented the thing
artifacts:
  - path: foo.go
    action: modified
next_action:
  agent: reviewer
  reason: ready for review
blockers: []
Y
sync_status_from_output TASK-M2 dev "$WORK/M2/status.yaml" "$WORK/M2/dev-output.yaml" 2026-01-01 in_review >/dev/null
it1="$(yval "$WORK/M2/status.yaml" iteration)"
ph1="$(yval "$WORK/M2/status.yaml" phase)"
[[ "$it1" == "1" ]] || fail "M2: first sync should increment iteration to 1, got '$it1'"
[[ "$ph1" == "in_review" ]] || fail "M2: first sync should advance to in_review, got '$ph1'"
# Re-sync the SAME artifact (simulates a retried/duplicate dispatch).
out2="$(sync_status_from_output TASK-M2 dev "$WORK/M2/status.yaml" "$WORK/M2/dev-output.yaml" 2026-01-01 in_review)"
it2="$(yval "$WORK/M2/status.yaml" iteration)"
[[ "$it2" == "1" ]] || fail "M2: re-sync must NOT re-increment iteration (got '$it2', want 1)"
echo "$out2" | grep -q "already synced" || fail "M2: re-sync should report an idempotent skip"
ok "M2: re-syncing the same output artifact is a no-op (iteration stays 1)"

SUITE_DONE=1
echo "[PASS] idempotency-and-reentry (M2)"
