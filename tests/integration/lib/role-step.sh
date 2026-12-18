# Sourced by integration suites. run_role_step runs one role step the way a
# runtime adapter does (docs/runtime-adapter-contract.md; the dashboard's
# stepGovernance.ts is the shipped one): an office run record, the task input
# integrity snapshot, the agent, then the checks in order, stopping at the first
# that fails. status.yaml is written only by the office scripts.
#
#   run_role_step <TASK_ID> <role> <agent command...>
#
# Needs ROOT and AI_OFFICE_RUNS_DIR. Returns 0 when the output was accepted and
# synced (a held completion, exit 5, counts as accepted), otherwise the exit
# code of the check that refused it.
run_role_step() {
  local task="$1" role="$2"; shift 2
  local dir="$AI_OFFICE_RUNS_DIR/$task" snap run rc=0
  run="$(printf 'prompt for %s' "$role" | ruby "$ROOT/scripts/record-run.rb" start "$dir" "$task" "$role" client=test)" || return 1
  snap="$(mktemp)"
  AI_DEV_OFFICE_RUN_ID="$run" ruby "$ROOT/scripts/task-input-integrity.rb" snapshot "$dir" "$task" "$role" "$snap" --office-dir "$ROOT" || { rm -f "$snap"; return 1; }
  AI_DEV_OFFICE_RUN_ID="$run" "$@" || rc=$?
  if [[ "$rc" -eq 0 ]]; then
    AI_DEV_OFFICE_RUN_ID="$run" ruby "$ROOT/scripts/task-input-integrity.rb" verify "$dir" "$task" "$role" "$snap" --office-dir "$ROOT" || rc=$?
  fi
  rm -f "$snap"
  [[ "$rc" -eq 0 ]] || return "$rc"
  if [[ "$role" == "reviewer" ]]; then
    echo "Review gate: $(ruby "$ROOT/scripts/review-gate.rb" "$task" 2>/dev/null)"
  fi
  AI_DEV_OFFICE_RUN_ID="$run" ruby "$ROOT/scripts/enforce-output-contract.rb" "$task" "$role" || return $?
  AI_DEV_OFFICE_RUN_ID="$run" ruby "$ROOT/scripts/sync-status-from-output.rb" "$task" "$role" \
    "$dir/status.yaml" "$dir/$role-output.yaml" "$(date +%F)" in_review || rc=$?
  [[ "$rc" -eq 5 ]] && rc=0
  return "$rc"
}
