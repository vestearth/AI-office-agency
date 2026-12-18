#!/usr/bin/env bash
# The validator accepts a role output that records where its context came from
# (`context_sources`, docs/socraticode.md).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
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

fail() { echo "[FAIL] $1"; exit 1; }

D="$WORK/TASK-901"; mkdir -p "$D"
cat > "$D/dev-output.yaml" <<'YAML'
summary: "implemented"
artifacts:
  - path: "service/internal/example.go"
    action: modified
next_action:
  agent: reviewer
  reason: "ready"
context_sources:
  github:
    branch: ""
    pr: ""
  socraticode:
    status: used
    queries:
      - "dev Implement order callback validation"
    relevant_symbols:
      - "service/internal/example.go:Example"
    notes: "Concise context summary only."
blockers: []
YAML
ruby "$ROOT/validate-yaml.rb" "$D/dev-output.yaml" >"$WORK/ok.log" 2>&1 || fail "context_sources rejected: $(cat "$WORK/ok.log")"

SUITE_DONE=1
echo "[PASS] context-sources: the validator accepts context_sources"
