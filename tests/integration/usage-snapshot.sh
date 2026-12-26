#!/usr/bin/env bash
# scripts/claude-usage-snapshot.sh: turns Claude Code status line input into the
# quota snapshot file, and never prints or fails.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
# bash 3.2 can enter the EXIT trap with $?=0 after a set -u abort: completion is
# proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=
finish() {
  local rc=$?
  rm -rf "$WORK"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT

fail() { echo "[FAIL] $1"; exit 1; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$2', got '$1'"; }

command -v jq >/dev/null 2>&1 || fail "jq is not installed: the snapshot script and this suite need it"

SCRIPT="$ROOT/scripts/claude-usage-snapshot.sh"
[[ -x "$SCRIPT" ]] || fail "$SCRIPT is not executable"
DIR="$WORK/claude"
mkdir -p "$DIR"
DEST="$DIR/usage-snapshot.json"

# run <destination> <stdin>: runs the script, keeps stdout and stderr apart, checks exit 0 and silence.
run() {
  local dest="$1" input="$2" rc=0
  printf '%s' "$input" | CLAUDE_USAGE_SNAPSHOT="$dest" "$SCRIPT" >"$WORK/out.log" 2>"$WORK/err.log" || rc=$?
  assert_eq "$rc" "0" "exit code for input '${input:0:40}'"
  [[ ! -s "$WORK/out.log" ]] || fail "stdout not empty for '${input:0:40}': $(cat "$WORK/out.log")"
  [[ ! -s "$WORK/err.log" ]] || fail "stderr not empty for '${input:0:40}': $(cat "$WORK/err.log")"
}
leftovers() { ls -A "$1" | grep -v '^usage-snapshot.json$' || true; }

BOTH='{"model":{"id":"model-a"},"rate_limits":{"five_hour":{"used_percentage":68,"resets_at":1767625200},"seven_day":{"used_percentage":41.5,"resets_at":1768000000}},"cwd":"/tmp/x"}'
run "$DEST" "$BOTH"
assert_eq "$(jq -c 'del(.at)' "$DEST")" '{"version":1,"five_hour":{"used_percentage":68,"resets_at":1767625200},"seven_day":{"used_percentage":41.5,"resets_at":1768000000}}' "both windows"
[[ "$(jq -r .at "$DEST")" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$ ]] || fail "at is not a UTC timestamp: $(jq -r .at "$DEST")"
assert_eq "$(jq -r '[.five_hour.used_percentage, .seven_day.used_percentage] | map(type) | join(",")' "$DEST")" "number,number" "percentages stay numbers"
assert_eq "$(leftovers "$DIR")" "" "no temporary file after a write"

run "$DEST" '{"rate_limits":{"seven_day":{"used_percentage":12,"resets_at":1768000000}}}'
assert_eq "$(jq -c '[.five_hour, .seven_day.used_percentage]' "$DEST")" '[null,12]' "one window leaves the other null"
run "$DEST" '{"rate_limits":{"five_hour":{"used_percentage":5,"resets_at":1767625200},"seven_day":null}}'
assert_eq "$(jq -c '[.five_hour.used_percentage, .seven_day]' "$DEST")" '[5,null]' "null window stays null"

# Inputs that must leave the file as it was.
cp "$DEST" "$WORK/before.json"
for input in '{"model":{"id":"model-a"}}' '{"rate_limits":{}}' '{"rate_limits":null}' '{"rate_limits":{"five_hour":null,"seven_day":null}}' \
             '{"rate_limits":{"five_hour":{"used_percentage":"x"}}}' '[]' 'not json at all' ''; do
  run "$DEST" "$input"
  cmp -s "$DEST" "$WORK/before.json" || fail "file changed for input '${input:0:40}'"
done
assert_eq "$(leftovers "$DIR")" "" "no temporary file after refused inputs"

# Not JSON and nothing there yet: no file appears.
FRESH="$DIR/fresh.json"
run "$FRESH" 'not json at all'
[[ ! -e "$FRESH" ]] || fail "a file was written for non-JSON input"
assert_eq "$(ls -A "$DIR" | grep -c '^\.usage-snapshot' || true)" "0" "no temporary file for non-JSON input"

# Destination that cannot be written (its parent is a regular file; holds for root too).
: > "$WORK/not-a-folder"
run "$WORK/not-a-folder/usage-snapshot.json" "$BOTH"
# Destination folder that does not exist is not created.
run "$WORK/missing/usage-snapshot.json" "$BOTH"
[[ ! -e "$WORK/missing" ]] || fail "the destination folder was created"

# Destination that is itself a folder: nothing is left in it or beside it.
mkdir -p "$WORK/parent/a-folder"
run "$WORK/parent/a-folder" "$BOTH"
run "$WORK/parent/a-folder/" "$BOTH"
assert_eq "$(ls -A "$WORK/parent/a-folder")" "" "nothing written into a destination that is a folder"
assert_eq "$(ls -A "$WORK/parent")" "a-folder" "nothing written beside a destination that is a folder"

# No jq on the path: still silent and successful.
rc=0
printf '%s' "$BOTH" | PATH="$WORK/nowhere" CLAUDE_USAGE_SNAPSHOT="$WORK/nojq.json" /bin/bash "$SCRIPT" >"$WORK/out.log" 2>"$WORK/err.log" || rc=$?
assert_eq "$rc" "0" "exit code without jq"
[[ ! -s "$WORK/out.log" && ! -s "$WORK/err.log" ]] || fail "output without jq"
[[ ! -e "$WORK/nojq.json" ]] || fail "wrote a file without jq"

SUITE_DONE=1
echo "[PASS] usage-snapshot: both/one/null windows, untouched on bad input, silent, exit 0, no leftovers"
