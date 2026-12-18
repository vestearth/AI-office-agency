#!/usr/bin/env bash
# run-agent.sh no longer runs agents (docs/run-agent-dispatch-retired.md).
#  R: every old dispatch form exits 2, says so on stderr with what to do instead,
#     and changes nothing: no task directory, no file, no runner process.
#  U: an unknown second argument is a usage error (exit 1), not a retired dispatch.
#  S: the scaffold form, which shares the <TASK_ID> <word> shape, still works.
#  G: no live guide, template or script tells anyone to dispatch through it.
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

ok()   { echo "  ok: $1"; }
fail() { echo "[FAIL] $1"; exit 1; }

export AI_OFFICE_RUNS_DIR="$WORK/runs"
BIN="$WORK/bin"; CALLS="$WORK/calls"
mkdir -p "$AI_OFFICE_RUNS_DIR/TASK-901" "$BIN"
for cli in codex cursor claude; do
  printf '#!/usr/bin/env bash\necho "%s $*" >> "%s"\n' "$cli" "$CALLS" > "$BIN/$cli"
done
chmod +x "$BIN"/*
cat > "$AI_OFFICE_RUNS_DIR/TASK-901/status.yaml" <<'YAML'
task_id: TASK-901
phase: assigned
state: assigned
iteration: 0
current_agent: dev
assignment:
  primary: dev
  parallel: false
ready: true
history: []
YAML
tree() { (cd "$AI_OFFICE_RUNS_DIR" && find . -print | sort && find . -type f -exec shasum {} + | sort); }
BEFORE="$(tree)"

# run <args...> — stdout in $WORK/out, stderr in $WORK/err, exit code in $RC.
run() { RC=0; PATH="$BIN:$PATH" bash "$ROOT/run-agent.sh" "$@" >"$WORK/out" 2>"$WORK/err" </dev/null || RC=$?; }

refused() {  # <task> <role> <args...>
  local task="$1" role="$2"; shift 2
  run "$@"
  [[ "$RC" -eq 2 ]] || fail "R: '$*' must exit 2, got $RC: $(cat "$WORK/out" "$WORK/err")"
  grep -qF "[ERROR] ./run-agent.sh no longer runs agents; '$task $role' did nothing." "$WORK/err" || fail "R: '$*' does not say it did nothing: $(cat "$WORK/err")"
  grep -qF "docs/run-agent-dispatch-retired.md" "$WORK/err" || fail "R: '$*' does not name the guide: $(cat "$WORK/err")"
  [[ ! -s "$WORK/out" ]] || fail "R: '$*' wrote to stdout: $(cat "$WORK/out")"
  [[ "$(tree)" == "$BEFORE" ]] || fail "R: '$*' changed runs/"
  [[ ! -e "$CALLS" ]] || fail "R: '$*' started a runner: $(cat "$CALLS")"
}
for role in pm dev dev-2 reviewer debugger devops free-roam auto; do
  refused TASK-901 "$role" TASK-901 "$role"
done
refused TASK-901 dev TASK-901 dev codex
refused TASK-901 reviewer TASK-901 reviewer cursor-agent
refused TASK-901 dev TASK-901 dev cursor
refused TASK-901 dev --profile generic TASK-901 dev
refused TASK-902 pm TASK-902 pm   # used to create the task directory
[[ -f "$ROOT/docs/run-agent-dispatch-retired.md" ]] || fail "R: the guide the message names does not exist"
ok "R: every dispatch form is refused with exit 2 and changes nothing"

run TASK-901 nosuchrole
[[ "$RC" -eq 1 ]] || fail "U: an unknown word must be a usage error (1), got $RC"
grep -q "^Usage:" "$WORK/out" "$WORK/err" || fail "U: no usage text: $(cat "$WORK/out" "$WORK/err")"
[[ "$(tree)" == "$BEFORE" ]] || fail "U: a usage error changed runs/"
ok "U: an unknown word is a usage error"

printf 'task:\n  id: TASK-901\n  title: x\nsummary: plan\nnext_action: {agent: dev, reason: r}\n' > "$AI_OFFICE_RUNS_DIR/TASK-901/pm-output.yaml"
run TASK-901 scaffold dev
[[ "$RC" -eq 0 && -f "$AI_OFFICE_RUNS_DIR/TASK-901/dev-output.yaml" ]] || fail "S: scaffold failed ($RC): $(cat "$WORK/out" "$WORK/err")"
ok "S: scaffold still writes the output template"

# Dated records of past work may still describe the dispatcher, but each one has to
# say so at the top.
for doc in event-gateway execution-budget phase4-auto-runner-decision run-agent-classification orchestration-boundary; do
  head -8 "$ROOT/docs/$doc.md" | grep -qF "run-agent-dispatch-retired.md" \
    || fail "G: docs/$doc.md describes the dispatcher without saying it is retired"
done
stale="$(cd "$ROOT" && grep -rnE 'run-agent\.sh( --profile [a-z-]+)? ("?\$\{?TASK_ID\}?"?|<[A-Za-z_-]+>|TASK-[A-Z0-9-]+) +(pm|dev|dev-2|reviewer|debugger|devops|free-roam|auto|<[A-Za-z]+>)([^a-z-]|$)' \
  AGENTS.md README.md QUICKSTART.md SKILL.md agents docs profiles templates scripts office.config.yaml office.config.example.yaml \
  --include='*.md' --include='*.mdc' --include='*.rb' --include='*.sh' --include='*.yaml' \
  | grep -vE '^docs/(superpowers/|run-agent-dispatch-retired\.md|phase4-auto-runner-decision\.md|run-agent-classification\.md|orchestration-boundary\.md|event-gateway\.md|execution-budget\.md|start-task-redesign)' || true)"
[[ -z "$stale" ]] || fail "G: these lines still tell the reader to dispatch through run-agent.sh:
$stale"
ok "G: no live guide dispatches through run-agent.sh"

SUITE_DONE=1
echo "[PASS] dispatch-retired: old dispatch commands are refused and change nothing"
