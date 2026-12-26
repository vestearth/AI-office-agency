#!/usr/bin/env bash
# Keeps the Claude Code quota numbers where the dashboard can read them.
# Wire it into your own ~/.claude/statusline.sh, right after `input=$(cat)`:
#   printf '%s' "$input" | <path>/scripts/claude-usage-snapshot.sh
# Reads the status line JSON on stdin, takes only rate_limits.five_hour and
# rate_limits.seven_day, and writes ${CLAUDE_USAGE_SNAPSHOT:-$HOME/.claude/usage-snapshot.json}.
# Needs jq. It prints nothing and always exits 0, so it can never break a status line.

# jq builds the file itself: numbers stay numbers, nothing of the input is echoed.
FILTER='
def win: if type == "object" and (.used_percentage | type) == "number"
         then {used_percentage: .used_percentage, resets_at: (if (.resets_at | type) == "number" then .resets_at else null end)}
         else null end;
(.rate_limits | if type == "object" then . else {} end) as $r
| ($r.five_hour | win) as $five
| ($r.seven_day | win) as $seven
| if $five == null and $seven == null then empty
  else {version: 1, at: $at, five_hour: $five, seven_day: $seven} end
'

snapshot() {
  command -v jq >/dev/null 2>&1 || return 0
  local input dest dir now out tmp
  input=$(cat) || return 0
  dest=${CLAUDE_USAGE_SNAPSHOT:-$HOME/.claude/usage-snapshot.json}
  dir=$(dirname -- "$dest")
  [ -d "$dir" ] || return 0
  # mv would put the temporary file inside a folder of that name and leave it there.
  [ ! -d "$dest" ] || return 0
  now=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  out=$(printf '%s' "$input" | jq -c --arg at "$now" "$FILTER") || return 0
  [ -n "$out" ] || return 0
  tmp=$(mktemp "$dir/.usage-snapshot.XXXXXX") || return 0
  if printf '%s\n' "$out" > "$tmp" && mv -f "$tmp" "$dest"; then
    return 0
  fi
  rm -f "$tmp"
  return 0
}

snapshot >/dev/null 2>&1
exit 0
