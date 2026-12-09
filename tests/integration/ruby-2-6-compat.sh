#!/usr/bin/env bash
# The office runs on the macOS system Ruby 2.6.10 (Psych 3.1.0), but CI runs
# the suites on Ubuntu's Ruby 3.x, so a Ruby 2.7+/3.x-only call passes CI and
# breaks on the operator's machine. PR #161 shipped YAML.safe_load_file that way:
# every `--defect-class` pass crashed with NoMethodError on 2.6, CI stayed green.
#
# This suite scans the office's Ruby and shell sources for a denylist of such
# APIs and syntax. A denylist only catches what it names; running the touched
# suites with /usr/bin/ruby on the Mac is still the real check. Not covered:
# pattern matching, and newer keyword arguments on otherwise-old methods.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
SELF="$ROOT/tests/integration/$(basename "$0")"
TMP_DIR="$(mktemp -d)"
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  rm -rf "$TMP_DIR"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT
fail() { echo "[FAIL] $*" >&2; exit 1; }
ok() { echo "ok - $*"; }

# scan [--rules] FILE... — prints `FILE:LINE: RULE (needs VERSION); use: HINT`
# per hit and exits 1 if there is any. Full-line comments are skipped, so a
# comment may name an API to explain why it is avoided.
scan() {
  ruby - "$@" <<'RUBY'
RULES = [
  ["YAML.safe_load_file", "Psych 3.3 / Ruby 3.0", /\bsafe_load_file\b/, "YAML.safe_load(File.read(path), ...)"],
  ["YAML.unsafe_load", "Psych 3.3.2 / Ruby 3.0", /\bunsafe_load(?:_file)?\b/, "YAML.safe_load(File.read(path), permitted_classes: [...])"],
  ["permitted_classes on YAML.load/load_file", "Psych 4 / Ruby 3.1", /\b(?:YAML|Psych)\.load(?:_file)?\([^)]*\bpermitted_classes:/, "YAML.safe_load(File.read(path), permitted_classes: [...])"],
  ["Enumerable#filter_map", "Ruby 2.7", /\.filter_map\b/, "map { ... }.compact"],
  ["Enumerable#tally", "Ruby 2.7", /\.tally\b/, "each_with_object(Hash.new(0)) { |x, h| h[x] += 1 }"],
  ["Hash#except", "Ruby 3.0", /\.except\(/, "reject { |k, _| keys.include?(k) }"],
  ["Array#intersect?", "Ruby 3.1", /\.intersect\?/, "!(a & b).empty?"],
  ["numbered block parameter", "Ruby 2.7", /\b_[1-9]\b/, "a named block parameter"],
  ["endless method definition", "Ruby 3.0", /\bdef\s+(?:self\.)?\w+[?!]?(?:\([^)]*\)\s*|\s+)=(?![=~>])/, "def ... end"],
  ["argument forwarding (...)", "Ruby 2.7", /[\w?!]\(\.\.\.\)/, "*args, **opts, &block"]
].freeze

if ARGV.first == "--rules"
  RULES.each { |name, *| puts name }
  exit 0
end

hits = 0
ARGV.each do |path|
  File.read(path, encoding: "UTF-8").scrub.each_line.with_index(1) do |line, number|
    next if line.lstrip.start_with?("#")

    RULES.each do |name, version, pattern, hint|
      next unless line.match?(pattern)

      puts "#{path}:#{number}: #{name} (needs #{version}); use: #{hint}"
      hits += 1
    end
  end
end
exit(hits.zero? ? 0 : 1)
RUBY
}

echo "== Positive control: every rule fires on its planted line =="
# Each planted line names the rule it must trip, after the code.
cat > "$TMP_DIR/planted.rb" <<'PLANTED'
schema = YAML.safe_load_file(path) # YAML.safe_load_file
data = YAML.unsafe_load(text) # YAML.unsafe_load
data = YAML.load_file(path, permitted_classes: [Date]) # permitted_classes on YAML.load/load_file
ids = rows.filter_map { |r| r["id"] } # Enumerable#filter_map
counts = classes.tally # Enumerable#tally
rest = opts.except(:actor) # Hash#except
shared = a.intersect?(b) # Array#intersect?
names = rows.map { _1["name"] } # numbered block parameter
def label = "gate" # endless method definition
def forward(...); target(...); end # argument forwarding (...)
PLANTED
rc=0; scan "$TMP_DIR/planted.rb" >"$TMP_DIR/planted.log" || rc=$?
[[ "$rc" -eq 1 ]] || fail "planted violations must exit 1, got $rc: $(cat "$TMP_DIR/planted.log")"
rules=0
while IFS= read -r rule; do
  rules=$((rules + 1))
  line_no="$(grep -nF "# $rule" "$TMP_DIR/planted.rb" | head -1 | cut -d: -f1)"
  [[ -n "$line_no" ]] || fail "rule '$rule' has no planted line"
  grep -qF "planted.rb:$line_no: $rule (" "$TMP_DIR/planted.log" || fail "rule '$rule' did not fire on line $line_no: $(cat "$TMP_DIR/planted.log")"
done < <(scan --rules)
[[ "$rules" -ge 10 ]] || fail "expected at least 10 rules, got $rules"
ok "all $rules rules fire on their planted lines"

echo "== Negative control: Ruby 2.6 code and shell are not flagged =="
cat > "$TMP_DIR/clean.sh" <<'CLEAN'
out="$(ruby -ryaml -e 'p YAML.safe_load(File.read(ARGV[0]), permitted_classes: [Date])' "$f")"
# YAML.safe_load_file and _1 are Ruby 3 only: a full-line comment may say so.
suite_1=ok; TASK_2="$(cat x)"; wait_for_it "$(...)"
CLEAN
cat > "$TMP_DIR/clean.rb" <<'CLEAN'
def value=(v)
  @value = v
end
def ==(other) other.is_a?(self.class) end
ids = rows.map { |r| r["id"] }.compact
rest = opts.reject { |k, _| k == :actor }
CLEAN
scan "$TMP_DIR/clean.sh" "$TMP_DIR/clean.rb" >"$TMP_DIR/clean.log" || fail "clean code was flagged: $(cat "$TMP_DIR/clean.log")"
ok "Ruby 2.6 idioms, setters, \$(...) and comments pass"

echo "== The office's Ruby and shell sources =="
files=()
while IFS= read -r f; do
  [[ "$f" == "$SELF" ]] || files+=("$f")
done < <(find "$ROOT" \( -name .git -o -name node_modules -o -path "$ROOT/runs" \) -prune -o -type f \( -name '*.rb' -o -name '*.sh' \) -print | sort)
# The file list must not be vacuous: known sources are in it.
for known in "$ROOT/validate-yaml.rb" "$ROOT/run-agent.sh" "$ROOT/scripts/update-completion-gate.rb" "$ROOT/tests/integration/workflow-learning.sh"; do
  printf '%s\n' "${files[@]}" | grep -qxF "$known" || fail "scan list misses $known"
done
scan "${files[@]}" >"$TMP_DIR/repo.log" || fail "Ruby 2.7+/3.x-only code found (the office runs on Ruby 2.6.10):
$(cat "$TMP_DIR/repo.log")"
ok "${#files[@]} files use no denylisted Ruby 2.7+/3.x API or syntax"

SUITE_DONE=1
echo "[PASS] ruby-2-6-compat: no Ruby 2.7+/3.x-only API or syntax in the office's sources"
