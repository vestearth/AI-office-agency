#!/usr/bin/env bash
set -euo pipefail

# Loading RubyGems is most of a short Ruby launch (~50ms with it, ~14ms
# without), and every office helper needs only the standard library, so
# run-agent.sh runs its helpers with --disable-gems.
#   G: every library the office's Ruby requires loads without RubyGems, so a
#      gem-only require cannot slip in and break a command.
#   D: every Ruby that run-agent.sh itself launches gets --disable-gems (Ruby
#      launched by Ruby, e.g. Open3, is out of scope).

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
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
ok() { echo "  ok: $1"; }

echo "== G: stdlib only =="
libs="$(cat "$ROOT_DIR"/scripts/*.rb "$ROOT_DIR/validate-yaml.rb" "$ROOT_DIR/run-agent.sh" \
  | ruby -Eutf-8 -e 'puts STDIN.read.scrub.scan(/^\s*require\s+["\x27]([\w\/]+)["\x27]/).flatten.uniq.sort')"
[[ -n "$libs" ]] || fail "G: found no require lines to check"
for lib in $libs; do
  ruby --disable-gems -e "require '$lib'" 2>/dev/null \
    || fail "G: '$lib' does not load without RubyGems; the driver runs its helpers with --disable-gems"
done
ok "G: $(echo "$libs" | wc -l | tr -d ' ') required libraries load with --disable-gems"

echo "== D: command launches =="
unset AI_DEV_OFFICE_OWNERSHIP_EPOCH AI_DEV_OFFICE_RUN_ID AI_OFFICE_NOW OFFICE_PROFILE AI_DEV_OFFICE_CONFIG_DIR
OFFICE="$WORK/office"; RUNS="$WORK/runs"; BIN="$WORK/bin"; LOG="$WORK/ruby-calls.log"
mkdir -p "$OFFICE" "$RUNS" "$BIN"
export AI_OFFICE_RUNS_DIR="$RUNS" OFFICE_TASK_PREFIX=EAR
for f in run-agent.sh validate-yaml.rb office.config.yaml office.team.yaml; do cp "$ROOT_DIR/$f" "$OFFICE/"; done
for d in agents scripts schemas workflows templates profiles; do cp -R "$ROOT_DIR/$d" "$OFFICE/"; done

# A `ruby` shim that records whether run-agent.sh passed
# --disable-gems (parent command line names run-agent.sh) before running Ruby.
REAL_RUBY="$(command -v ruby)"
cat > "$BIN/ruby" <<SHIM
#!/usr/bin/env bash
parent="\$(ps -o args= -p \$PPID 2>/dev/null || true)"
if [[ "\$parent" == *run-agent.sh* ]]; then
  if [[ "\${1:-}" == "--disable-gems" ]]; then echo "flag \${*:2:2}" >> "$LOG"; else echo "noflag \$*" >> "$LOG"; fi
fi
exec "$REAL_RUBY" "\$@"
SHIM
chmod +x "$BIN/ruby"

step() {  # <run-agent.sh args...> — the command must succeed and launch Ruby
  local before after
  before="$(grep -c '' "$LOG" 2>/dev/null || true)"
  PATH="$BIN:$PATH" bash "$OFFICE/run-agent.sh" "$@" > "$WORK/step.log" 2>&1 || fail "D: '$*' failed: $(tail -5 "$WORK/step.log")"
  after="$(grep -c '' "$LOG" 2>/dev/null || true)"
  [[ "${after:-0}" -gt "${before:-0}" ]] || fail "D: '$*' launched no Ruby (shim not on the path?)"
}
# `open` execs scripts/open-task.rb, so it has no Ruby child to record; it only
# sets up the task the other commands read.
bash "$OFFICE/run-agent.sh" open TASK-EAR-901 --title x --no-gates y > "$WORK/open.log" 2>&1 || fail "D: open failed: $(cat "$WORK/open.log")"
step intake "x"
step status
step status TASK-EAR-901
step verify TASK-EAR-901
step cleanup
if grep -q '^noflag ' "$LOG"; then
  fail "D: Ruby launched without --disable-gems: $(grep '^noflag ' "$LOG" | head -3 | tr '\n' ';')"
fi
ok "D: all $(grep -c '' "$LOG") Ruby launches by run-agent.sh pass --disable-gems"

SUITE_DONE=1
echo "[PASS] driver-ruby-no-gems: run-agent.sh runs its Ruby helpers without RubyGems"
