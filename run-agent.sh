#!/usr/bin/env bash
set -euo pipefail

# Operator helpers for AI Dev Office task runs: open, intake, status, verify,
# cleanup, scaffold. This script does not run agents. Its dispatcher was retired
# (docs/run-agent-dispatch-retired.md); the old dispatch commands are refused
# below with what to do instead.

# The helpers need only the standard library (tests/integration/
# driver-ruby-no-gems.sh pins that), and loading RubyGems is most of each launch
# (~50ms with it, ~14ms without).
ruby() { command ruby --disable-gems "$@"; }

OFFICE_DIR="$(cd "$(dirname "$0")" && pwd)"
export AI_DEV_OFFICE_HOME="$OFFICE_DIR"
# Overridable so tests can point at a temp dir instead of the live runs/ —
# matches scripts/record-evidence.sh and scripts/enforce-output-contract.rb.
RUNS_DIR="${AI_OFFICE_RUNS_DIR:-$OFFICE_DIR/runs}"
CONFIG_RESOLVER="$OFFICE_DIR/scripts/resolve-office-config.rb"
GIT_SYNC="$OFFICE_DIR/scripts/office-git-sync.sh"
OFFICE_PROFILE="${OFFICE_PROFILE:-}"

parse_global_args() {
  REMAINING_ARGS=()
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --profile)
        OFFICE_PROFILE="${2:-}"
        shift 2
        ;;
      --profile=*)
        OFFICE_PROFILE="${1#--profile=}"
        shift
        ;;
      *)
        REMAINING_ARGS+=("$1")
        shift
        ;;
    esac
  done
}
export OFFICE_PROFILE
parse_global_args "$@"
set -- ${REMAINING_ARGS[@]+"${REMAINING_ARGS[@]}"}

usage() {
  cat <<EOF
Usage: ./run-agent.sh [--profile <name>] open <TASK_ID> --title "<title>" (--preset <name> | --gate <name>:<reason> | --no-gates "<reason>")
       ./run-agent.sh [--profile <name>] intake [--prefix <PREFIX>] "<request>"
       ./run-agent.sh [--profile <name>] status [TASK_ID]
       ./run-agent.sh [--profile <name>] verify <TASK_ID>
       ./run-agent.sh [--profile <name>] cleanup
       ./run-agent.sh [--profile <name>] <TASK_ID> scaffold <dev|dev-2|reviewer> [--force]

  TASK_ID   Task identifier (e.g. TASK-003)

This script does not run agents. A conductor does the role's work in its own
session (agents/<role>.md), or the dashboard's Start task runs a step unattended.
See docs/run-agent-dispatch-retired.md.

Examples:
  ./run-agent.sh intake "Fix wallet callback failure"
  ./run-agent.sh intake --prefix VS "Fix the slip quota rule"   # another namespace this machine mints in
  ./run-agent.sh open TASK-EAR-012 --title "Fix wallet callback" --agent dev --preset staging
  ./run-agent.sh status            # summarize all task runs
  ./run-agent.sh status TASK-011   # summarize one task run
  ./run-agent.sh verify TASK-011
  ./run-agent.sh cleanup

Scaffold mode:
  scaffold  Create a starter <agent>-output.yaml for manual completion.
  --force   Overwrite an existing scaffold target file.
  ./run-agent.sh TASK-011 scaffold dev
  ./run-agent.sh TASK-011 scaffold reviewer --force

Task namespaces (docs/multi-user-git.md):
  New ids are TASK-<PREFIX>-NNN. intake uses office.task_prefix; --prefix picks one
  of office.extra_task_prefixes (both in office.config.local.yaml). open accepts an
  id in either. Once office.team.yaml lists prefixes, each must be registered there;
  PKG and GW are reserved. OFFICE_TASK_PREFIX=<PREFIX> replaces both keys for one
  command and names exactly that namespace.
EOF
  exit 1
}

# The retired dispatch commands. Refuse before anything is read or written: a
# script or a habit that still calls them must fail, not look like it worked.
RETIRED_EXIT=2
refuse_dispatch() {
  local task_id="$1" role="$2"
  {
    echo "[ERROR] ./run-agent.sh no longer runs agents; '$task_id $role' did nothing."
    if [[ "$role" == "auto" ]]; then
      echo "  Do each role's work in this session (agents/<role>.md), or use Start task in the dashboard."
    else
      echo "  Do the $role work in this session: read agents/$role.md, runs/$task_id/task.md and runs/$task_id/status.yaml."
      echo "  For an unattended step, use Start task in the dashboard."
    fi
    echo "  New task: ./run-agent.sh intake \"<request>\", then ./run-agent.sh open <TASK_ID> ..."
    echo "  Details: docs/run-agent-dispatch-retired.md"
  } >&2
  exit "$RETIRED_EXIT"
}

show_office_status() {
  local task_filter="${1:-}"

  ruby - "$OFFICE_DIR" "$RUNS_DIR" "$task_filter" <<'RUBY'
require "yaml"
require "date"
require "open3"

office_dir, runs_dir, task_filter = ARGV
require File.join(office_dir, "scripts", "completion-guard")

# Phase 2D/2E: the Gates/Revisions text lives in scripts/gate-status-text.rb,
# shared with other readers of the gate view.
require File.join(office_dir, "scripts", "gate-status-text")
validator = File.join(office_dir, "validate-yaml.rb")

def load_yaml(path)
  return {} unless File.exist?(path)

  YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
rescue Psych::SyntaxError
  {}
end

def list_value(value)
  Array(value).map(&:to_s).map(&:strip).reject(&:empty?)
end

def validation_status(validator, task_id)
  _stdout, _stderr, status = Open3.capture3("ruby", validator, task_id)
  status.success? ? "pass" : "fail"
end

def next_step(status)
  phase = status["phase"].to_s
  state = status["state"].to_s
  current_agent = status["current_agent"].to_s

  return "done" if current_agent == "done" || phase == "done" || state == "done"
  return "blocked" if phase == "blocked" || state == "blocked"
  return "none" if current_agent.empty?

  # The role that owns the next step; its contract is agents/<role>.md.
  current_agent
end

def task_ids(runs_dir)
  Dir.children(runs_dir)
     .select { |entry| entry.match?(/\ATASK(?:-[A-Z][A-Z0-9]*)?-\d+\z/) && File.directory?(File.join(runs_dir, entry)) }
     .sort_by { |entry| [entry.include?("PKG") ? 1 : 0, entry[/\d+/].to_i, entry] }
end

if task_filter && !task_filter.empty?
  task_dir = File.join(runs_dir, task_filter)
  unless File.directory?(task_dir)
    warn "Task not found: #{task_filter}"
    exit 1
  end

  status = load_yaml(File.join(task_dir, "status.yaml"))
  phase = status["phase"].to_s.empty? ? "unknown" : status["phase"].to_s
  state = status["state"].to_s.empty? ? phase : status["state"].to_s
  current_agent = status["current_agent"].to_s.empty? ? "unknown" : status["current_agent"].to_s
  ready = status.key?("ready") ? status["ready"].to_s : "unknown"
  iteration = status.key?("iteration") ? status["iteration"].to_s : "unknown"
  blocked_on = list_value(status["blocked_on"])
  waiting_for = list_value(status["waiting_for"])

  puts "Task: #{task_filter}"
  puts "Phase: #{phase}"
  puts "State: #{state}"
  puts "Current agent: #{current_agent}"
  puts "Ready: #{ready}"
  puts "Iteration: #{iteration}"
  puts "Blocked on: #{blocked_on.empty? ? 'none' : blocked_on.join(', ')}"
  puts "Waiting for: #{waiting_for.empty? ? 'none' : waiting_for.join(', ')}"
  waits_on = status["waits_on"].is_a?(Array) ? status["waits_on"].select { |w| w.is_a?(Hash) } : []
  puts "Waits on: #{waits_on.map { |w| w['ref'] ? "#{w['kind']} (#{w['ref']})" : w['kind'].to_s }.join(', ')}" unless waits_on.empty?
  if status["branches"].is_a?(Hash)
    puts "Branches:"
    status["branches"].each do |id, branch|
      next unless branch.is_a?(Hash)

      waits = list_value(branch["waiting_for"])
      puts "  #{id}: #{branch['state']}#{waits.empty? ? '' : " (waiting for #{waits.join('; ')})"}"
    end
  end
  GateStatusText.lines(status, File.join(runs_dir, task_filter)).each { |line| puts line }
  puts "Validation: #{validation_status(validator, task_filter)}"
  puts "Next: #{next_step(status)}"
  # N5: show the most recent transitions so `status` answers "why", not just "where".
  # Metadata rows stay in the raw history. This window skips them so a run of
  # review observations cannot hide the latest transition.
  recent = Array(status["history"]).select { |h|
    h.is_a?(Hash) && !CompletionGuard.observation_row?(h)
  }.last(3)
  unless recent.empty?
    puts "Recent:"
    recent.each do |h|
      stamp = h["at"].to_s.empty? ? "" : " @#{h['at']}"
      puts "  #{h['phase']} [#{h['agent']}]#{stamp}: #{h['reason']}"
    end
  end
  exit 0
end

ids = task_ids(runs_dir)
if ids.empty?
  puts "No task runs found in #{runs_dir}"
  exit 0
end

puts "AI Dev Office status"
ids.each do |task_id|
  status = load_yaml(File.join(runs_dir, task_id, "status.yaml"))
  phase = status["phase"].to_s.empty? ? "unknown" : status["phase"].to_s
  current_agent = status["current_agent"].to_s.empty? ? "unknown" : status["current_agent"].to_s
  ready = status.key?("ready") ? status["ready"].to_s : "unknown"
  iteration = status.key?("iteration") ? status["iteration"].to_s : "unknown"
  blocked_on = list_value(status["blocked_on"])
  validation = validation_status(validator, task_id)
  parts = [
    task_id,
    "phase=#{phase}",
    "agent=#{current_agent}",
    "ready=#{ready}",
    "iteration=#{iteration}",
    "validation=#{validation}",
    "next=#{next_step(status)}"
  ]
  parts << "blocked_on=#{blocked_on.join(',')}" unless blocked_on.empty?
  if status["branches"].is_a?(Hash)
    counts = status["branches"].values.select { |branch| branch.is_a?(Hash) }.group_by { |branch| branch["state"] }
    parts << "branches=#{counts.map { |state, rows| "#{state}:#{rows.size}" }.join(',')}"
  end
  gates_part = GateStatusText.part(status, File.join(runs_dir, task_id))
  parts << gates_part if gates_part
  puts parts.join(" | ")
end
RUBY
}

if [[ "${1:-}" == "status" ]]; then
  show_office_status "${2:-}"
  exit $?
fi

show_intake_preview() {
  local request="$1"
  local requested_prefix="${2:-}"
  # Multi-user git mode: each user allocates ids in their own TASK-<PREFIX>-NNN
  # namespace so concurrent intakes on different machines never collide.
  # Prefix comes from OFFICE_TASK_PREFIX or office.task_prefix in
  # office.config.local.yaml; empty prefix keeps the legacy shared TASK-NNN pool.
  # --prefix picks another namespace this machine mints in, listed in
  # office.extra_task_prefixes; OFFICE_TASK_PREFIX names exactly one namespace.
  local task_prefix="${OFFICE_TASK_PREFIX:-}"
  local extra_prefixes="" env_prefix=0
  if [[ -n "$task_prefix" ]]; then
    env_prefix=1
  else
    # Let the resolver's own '[ERROR] invalid YAML in ...' through and fail
    # closed: swallowing it would mis-report a broken config as "no prefix set"
    # and send the user to fix the very file they just edited.
    if ! task_prefix="$(ruby "$CONFIG_RESOLVER" get "$OFFICE_DIR" office.task_prefix "")" ||
       ! extra_prefixes="$(ruby "$CONFIG_RESOLVER" list "$OFFICE_DIR" office.extra_task_prefixes "")"; then
      echo "[ERROR] could not read office config (see message above); fix it before intake" >&2
      return 1
    fi
  fi

  ruby - "$RUNS_DIR" "$OFFICE_DIR/tasks" "$request" "$task_prefix" "$OFFICE_DIR/office.team.yaml" \
    "$requested_prefix" "$extra_prefixes" "$env_prefix" <<'RUBY'
# encoding: utf-8
require "yaml"

runs_dir, tasks_dir, request, default_prefix, registry_path, requested_prefix, raw_extras, env_prefix = ARGV
requested = !requested_prefix.to_s.strip.empty?
raw_prefix = requested ? requested_prefix : default_prefix

prefix = raw_prefix.to_s.strip.upcase
unless prefix.empty? || prefix.match?(/\A[A-Z][A-Z0-9]*\z/)
  warn "[ERROR] task prefix #{raw_prefix.inspect} must be letters/digits starting with a letter (e.g. EA, BOB)"
  exit 1
end
if prefix == "PKG"
  warn "[ERROR] task prefix PKG is reserved for package tasks - pick a personal prefix"
  exit 1
end
if prefix == "GW"
  warn "[ERROR] task prefix GW is reserved for the event gateway's minted TASK-GW-N ids - pick a personal prefix"
  exit 1
end

# Team prefix registry (office.team.yaml, committed). Once anyone registers,
# intake requires a registered prefix - this is what turns prefix uniqueness
# from a team agreement into an enforced rule. Parsing fails CLOSED: an
# unparseable or mis-shaped registry (a git conflict in this exact file is the
# feature's own collision event) must halt intake, never silently revert to the
# raced TASK-NNN pool the registry exists to close. Genuinely empty states
# (file absent, comments-only, `prefixes:` absent/empty) stay solo/legacy.
registry = {}
if registry_path && File.exist?(registry_path)
  begin
    data = YAML.safe_load(File.read(registry_path))
  rescue StandardError => e
    warn "[ERROR] office.team.yaml exists but cannot be parsed (#{e.class}: #{e.message.lines.first&.strip})"
    warn "  fix it (unresolved git conflict markers? a tab in the indentation?) before intake -"
    warn "  refusing to silently disable prefix enforcement."
    exit 1
  end
  unless data.nil?
    unless data.is_a?(Hash)
      warn "[ERROR] office.team.yaml must be a map with a 'prefixes:' entry (got #{data.class})"
      exit 1
    end
    raw = data["prefixes"]
    unless raw.nil?
      unless raw.is_a?(Hash)
        warn "[ERROR] office.team.yaml 'prefixes:' must be a map of PREFIX: Name (got #{raw.class})"
        exit 1
      end
      registry = raw.each_with_object({}) { |(k, v), h| h[k.to_s.strip.upcase] = v.to_s }
    end
  end
end

prefix_owner = registry[prefix]
if registry.any?
  if prefix.empty?
    warn "[ERROR] the team prefix registry is active (office.team.yaml) - unprefixed TASK-NNN intake races across machines."
    warn "  Set your prefix first (office.config.local.yaml):"
    warn "    office:"
    warn "      task_prefix: <PREFIX>"
    warn "  or enter your name in the dashboard - it registers and configures one for you."
    exit 1
  end
  unless prefix_owner
    warn "[ERROR] prefix #{prefix} is not registered in office.team.yaml - claim it first:"
    warn "  add this line under prefixes:, then commit and push:"
    warn "    #{prefix}: <Your Name>"
    exit 1
  end
  # Registration alone grants nothing: --prefix must name a namespace this
  # machine mints in, or two machines would race max+1 in the same one.
  if requested
    default = default_prefix.to_s.strip.upcase
    if env_prefix == "1"
      if prefix != default
        warn "[ERROR] --prefix #{prefix} is not OFFICE_TASK_PREFIX=#{default}, which names the only namespace for this command; unset it to use office.extra_task_prefixes"
        exit 1
      end
    else
      mine = ([default] + raw_extras.to_s.split(/[\s,]+/)).map { |p| p.strip.upcase }.reject(&:empty?)
      unless mine.include?(prefix)
        warn "[ERROR] prefix #{prefix} is registered to #{prefix_owner}, but this machine does not mint in it; if this machine owns #{prefix}, add it to office.extra_task_prefixes in office.config.local.yaml"
        exit 1
      end
    end
  end
end

id_stem = prefix.empty? ? "TASK" : "TASK-#{prefix}"
id_pattern = /\A#{Regexp.escape(id_stem)}-(\d+)\z/

def task_ids_from(path, id_pattern)
  return [] unless Dir.exist?(path)

  Dir.children(path).map { |entry| entry[id_pattern, 1] }.compact.map(&:to_i)
end

def slug(text)
  value = text.downcase.gsub(/[^a-z0-9]+/, "-").gsub(/^-+|-+$/, "").gsub(/-+/, "-")
  value.empty? ? "new-task" : value.split("-").first(5).join("-")
end

lower = request.downcase
max_id = (task_ids_from(runs_dir, id_pattern) + task_ids_from(tasks_dir, id_pattern)).max || 0
next_task_id = format("%s-%03d", id_stem, max_id + 1)

type =
  if lower.match?(/\b(bug|fix|fail|failure|error|broken|outage|crash)\b/)
    "bugfix"
  elsif lower.match?(/\b(docker|ci|deploy|pipeline|infra|environment)\b/)
    "devops"
  elsif lower.match?(/\b(refactor|cleanup|rename)\b/)
    "refactor"
  elsif lower.match?(/\b(investigate|research|diagnose|unknown)\b/)
    "investigation"
  else
    "feature"
  end

priority =
  if lower.match?(/\b(critical|outage|security|data loss|production down|p0)\b/)
    "critical"
  elsif lower.match?(/\b(blocked|blocking|fail|failure|urgent|p1)\b/)
    "high"
  else
    "medium"
  end

known_services = %w[
  Games-Labs-Auth Games-Labs-Game Games-Labs-Logs Games-Labs-Missions
  Games-Labs-Order Games-Labs-Provider Games-Labs-User Games-Labs-Wallet
  api-gateway shared-lib
]
services = known_services.select { |service| lower.include?(service.downcase) }

unknowns = []
unknowns << "acceptance criteria" unless lower.match?(/\b(should|must|when|then|acceptance|expected)\b/)
unknowns << "affected files" unless lower.match?(/\b(\.go|\.proto|dockerfile|workflow|yaml|yml|readme|docs?)\b/)
unknowns << "target service" if services.empty?

puts "Intake preview"
puts "Task ID: #{next_task_id}"
puts "Prefix owner: #{prefix_owner}" if prefix_owner && !prefix_owner.empty?
puts "Short name: #{slug(request)}"
puts "Type: #{type}"
puts "Priority: #{priority}"
puts "Services: #{services.empty? ? 'unknown' : services.join(', ')}"
puts "Known scope: #{request}"
puts "Unknowns: #{unknowns.empty? ? 'none' : unknowns.join(', ')}"
puts "Question: #{unknowns.empty? ? 'none' : "Please clarify #{unknowns.first}."}"
puts "Next: ./run-agent.sh open #{next_task_id} --title \"...\" (--preset <name> | --no-gates \"<reason>\")"
RUBY
}

show_verify_plan() {
  local task_id="$1"

  ruby - "$OFFICE_DIR" "$RUNS_DIR" "$task_id" <<'RUBY'
require "yaml"
require "date"

office_dir, runs_dir, task_id = ARGV
task_dir = File.join(runs_dir, task_id)

unless File.directory?(task_dir)
  warn "Task not found: #{task_id}"
  exit 1
end

def load_yaml(path)
  return {} unless File.exist?(path)

  YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
rescue Psych::SyntaxError
  {}
end

def artifact_paths(data)
  Array(data["artifacts"]).map do |artifact|
    artifact.is_a?(Hash) ? artifact["path"].to_s : nil
  end.compact.reject(&:empty?)
end

texts = []
%w[task.md pm-output.yaml dev-output.yaml dev-2-output.yaml debugger-output.yaml devops-output.yaml free-roam-output.yaml reviewer-output.yaml].each do |name|
  path = File.join(task_dir, name)
  texts << File.read(path) if File.exist?(path)
end
combined = texts.join("\n")

paths = []
%w[pm-output.yaml dev-output.yaml dev-2-output.yaml debugger-output.yaml devops-output.yaml free-roam-output.yaml reviewer-output.yaml].each do |name|
  data = load_yaml(File.join(task_dir, name))
  paths.concat(artifact_paths(data))
  scope_files = data.dig("scope", "affected_files")
  paths.concat(Array(scope_files).map { |entry| entry.is_a?(Hash) ? entry["path"].to_s : nil }.compact)
end
paths = paths.uniq

commands = []
commands << "ruby validate-yaml.rb #{task_id}"

services = paths.map { |path| path.split("/").first if path.start_with?("Games-Labs-") || path.start_with?("api-gateway") }.compact.uniq
services.each do |service|
  commands << "go test ./#{service}/..." if service.start_with?("Games-Labs-") || service == "api-gateway"
end

if paths.any? { |path| path.end_with?(".proto") } || combined.downcase.include?("proto")
  commands << "make proto"
end

if paths.any? { |path| path.downcase.include?("dockerfile") || path.start_with?(".github/") || path.end_with?("go.mod") } ||
   combined.downcase.match?(/\b(ci|docker|shared-lib|dependency)\b/)
  commands << "scripts/check-service-dependencies.sh"
end

if commands.length == 1 && combined.downcase.match?(/\b(readme|docs|documentation)\b/)
  commands << "ruby validate-yaml.rb #{task_id}"
end

puts "Verification plan: #{task_id}"
puts "Artifacts: #{paths.empty? ? 'none listed' : paths.join(', ')}"
puts "Commands:"
commands.uniq.each { |command| puts "  - #{command}" }
RUBY
}

show_cleanup_report() {
  ruby - "$OFFICE_DIR" "$RUNS_DIR" <<'RUBY'
require "yaml"
require "date"
require "open3"

office_dir, runs_dir = ARGV
validator = File.join(office_dir, "validate-yaml.rb")

def load_yaml(path)
  return {} unless File.exist?(path)

  YAML.safe_load(File.read(path), permitted_classes: [Date, Time], aliases: true) || {}
rescue Psych::SyntaxError
  {}
end

def validation_pass?(validator, task_id)
  _stdout, _stderr, status = Open3.capture3("ruby", validator, task_id)
  status.success?
end

def expected_agents_for_phase(phase)
  # S9: every PHASES enum value must appear here. An unmapped phase returns nil
  # (surfaced as unmapped_phase) so a new phase can't silently bypass the check.
  {
    "pending" => %w[pm],
    "assigned" => %w[dev dev-2],
    "assigned_parallel" => %w[dev dev-2],
    "review" => %w[reviewer],
    "in_review" => %w[reviewer],
    "debugging" => %w[debugger],
    "debugging_complete" => %w[dev dev-2],
    "devops_needed" => %w[devops],
    "devops_complete" => %w[dev dev-2 reviewer],
    "escalated" => %w[free-roam],
    "free_roam_complete" => %w[dev dev-2 reviewer],
    "validation_failed" => %w[free-roam],
    "blocked" => %w[pm dev dev-2 reviewer debugger devops free-roam],
    "done" => %w[done],
    "aborted" => %w[done]
  }[phase]
end

ids = Dir.children(runs_dir)
         .select { |entry| entry.match?(/\ATASK(?:-[A-Z][A-Z0-9]*)?-\d+\z/) && File.directory?(File.join(runs_dir, entry)) }
         .sort_by { |entry| [entry.include?("PKG") ? 1 : 0, entry[/\d+/].to_i, entry] }

puts "Office cleanup report"
issues = 0

ids.each do |task_id|
  task_dir = File.join(runs_dir, task_id)
  status = load_yaml(File.join(task_dir, "status.yaml"))
  phase = status["phase"].to_s
  current_agent = status["current_agent"].to_s

  unless validation_pass?(validator, task_id)
    puts "#{task_id} validation=fail"
    issues += 1
  end

  unless phase.empty?
    expected = expected_agents_for_phase(phase)
    if expected.nil?
      puts "#{task_id} unmapped_phase=#{phase} (no route-mismatch check; add it to expected_agents_for_phase)"
      issues += 1
    elsif !expected.empty? && !current_agent.empty? && !expected.include?(current_agent)
      puts "#{task_id} route_mismatch phase=#{phase} current_agent=#{current_agent} expected=#{expected.join(',')}"
      issues += 1
    end
  end

  next unless phase == "blocked"

  Array(status["blocked_on"]).map(&:to_s).reject(&:empty?).each do |dep_id|
    dep_path = File.join(runs_dir, dep_id, "status.yaml")
    unless File.exist?(dep_path)
      puts "#{task_id} blocked_dependency_missing=#{dep_id}"
      issues += 1
      next
    end

    dep_status = load_yaml(dep_path)
    dep_phase = dep_status["phase"].to_s
    if dep_phase == "done"
      puts "#{task_id} blocked_dependency_done=#{dep_id}"
      issues += 1
    end
  end
end

puts "No cleanup issues found." if issues.zero?
RUBY
}

scaffold_output_template() {
  local task_id="$1"
  local scaffold_agent="$2"
  local pm_output_file="$3"
  local reviewer_queue_phase="${4:-in_review}"

  ruby - "$task_id" "$scaffold_agent" "$pm_output_file" "$reviewer_queue_phase" <<'RUBY'
# encoding: utf-8
# This template embeds an em-dash literal (summary_suffix below); the magic
# comment keeps it parseable under a US-ASCII default external encoding.
require "yaml"
require "date"

task_id, scaffold_agent, pm_output_path, reviewer_queue_phase = ARGV
pm_output = if File.exist?(pm_output_path)
  YAML.safe_load(File.read(pm_output_path), permitted_classes: [Date, Time], aliases: true) || {}
else
  {}
end

task = pm_output["task"].is_a?(Hash) ? pm_output["task"] : {}
title = task["title"].to_s.strip
summary_suffix = title.empty? ? task_id : "#{task_id} — #{title}"

payload =
  case scaffold_agent
  when "dev", "dev-2"
    {
      "summary" => "#{summary_suffix}\n\nDescribe what was implemented and why.",
      "artifacts" => [
        {
          "path" => "path/to/changed-file",
          "action" => "modified"
        }
      ],
      "next_action" => {
        "agent" => "reviewer",
        "reason" => "Implementation is ready for review."
      },
      "context_sources" => {
        "github" => {
          "branch" => "",
          "pr" => ""
        },
        "socraticode" => {
          "status" => "skipped",
          "queries" => [],
          "relevant_symbols" => [],
          "notes" => "Scaffolded output; replace with concise context-provider usage."
        }
      },
      "blockers" => []
    }
  when "reviewer"
    {
      "summary" => "#{summary_suffix}\n\nRecord the review verdict, key observations, and verification results.",
      "review_verdict" => "approved",
      "build_check" => {
        "compile" => "pass",
        "tests" => "pass",
        "details" => "Document the exact build/test commands and outcomes."
      },
      "artifacts" => [
        {
          "path" => "path/to/reviewed-file",
          "issues" => []
        }
      ],
      "next_action" => {
        "agent" => "done",
        "reason" => "All acceptance criteria are met and validation passed."
      },
      "context_sources" => {
        "github" => {
          "branch" => "",
          "pr" => ""
        },
        "socraticode" => {
          "status" => "skipped",
          "queries" => [],
          "relevant_symbols" => [],
          "notes" => "Scaffolded output; replace with concise context-provider usage."
        }
      },
      "transition" => {
        "from_phase" => reviewer_queue_phase,
        "to_phase" => "done"
      },
      "blockers" => []
    }
  else
    warn "Unsupported scaffold agent: #{scaffold_agent}"
    exit 1
  end

puts YAML.dump(payload).sub(/\A---\s*\n/, "")
RUBY
}

write_scaffold_output() {
  local task_id="$1"
  local scaffold_agent="$2"
  local output_file="$3"
  local pm_output_file="$4"
  local force_flag="$5"

  if [[ -f "$output_file" && "$force_flag" != "--force" ]]; then
    echo "Scaffold target already exists: $output_file"
    echo "Re-run with --force to overwrite it."
    exit 1
  fi

  scaffold_output_template "$task_id" "$scaffold_agent" "$pm_output_file" "$REVIEWER_QUEUE_PHASE" > "$output_file"
  echo "Scaffolded $scaffold_agent output: $output_file"
}

if [[ "${1:-}" == "intake" ]]; then
  shift
  INTAKE_REQUEST=""
  INTAKE_PREFIX=""
  INTAKE_HAVE_REQUEST=0
  while [[ $# -gt 0 ]]; do
    if [[ "$1" == "--prefix" ]]; then
      [[ $# -ge 2 && -n "$2" ]] || usage
      INTAKE_PREFIX="$2"
      shift 2
    else
      [[ "$INTAKE_HAVE_REQUEST" -eq 0 ]] || usage
      INTAKE_REQUEST="$1"
      INTAKE_HAVE_REQUEST=1
      shift
    fi
  done
  [[ "$INTAKE_HAVE_REQUEST" -eq 1 ]] || usage
  # Multi-user git mode: see the latest team state (allocated ids, prefix
  # registry) before previewing a new task id. No-op unless git_sync is on.
  bash "$GIT_SYNC" pull || true
  show_intake_preview "$INTAKE_REQUEST" "$INTAKE_PREFIX"
  exit $?
fi

# Issue #55: a conductor opens a task with a completion-gate decision.
if [[ "${1:-}" == "open" ]]; then
  [[ $# -ge 2 ]] || usage
  shift
  exec ruby "$OFFICE_DIR/scripts/open-task.rb" "$@"
fi

if [[ "${1:-}" == "verify" ]]; then
  [[ $# -ge 2 ]] || usage
  show_verify_plan "$2"
  exit $?
fi

if [[ "${1:-}" == "cleanup" ]]; then
  show_cleanup_report
  exit $?
fi

[[ $# -lt 2 ]] && usage
TASK_ID="$1"

case "$2" in
  scaffold) ;;
  pm|dev|dev-2|reviewer|debugger|devops|free-roam|auto) refuse_dispatch "$TASK_ID" "$2" ;;
  *) usage ;;
esac

TASK_DIR="$RUNS_DIR/$TASK_ID"
SCAFFOLD_AGENT="${3:-}"
FORCE_FLAG="${4:-}"

if [[ -z "$SCAFFOLD_AGENT" ]]; then
  echo "Error: scaffold requires a target agent: dev | dev-2 | reviewer"
  usage
fi

if [[ "$SCAFFOLD_AGENT" != "dev" && "$SCAFFOLD_AGENT" != "dev-2" && "$SCAFFOLD_AGENT" != "reviewer" ]]; then
  echo "Error: unsupported scaffold target '$SCAFFOLD_AGENT'"
  echo "Supported scaffold targets: dev | dev-2 | reviewer"
  exit 1
fi

if [[ ! -d "$TASK_DIR" ]]; then
  echo "Error: Task directory not found: $TASK_DIR"
  echo "Open it first: ./run-agent.sh open $TASK_ID --title \"...\" (--preset <name> | --no-gates \"<reason>\")"
  exit 1
fi

REVIEWER_QUEUE_PHASE="$(ruby "$CONFIG_RESOLVER" get "$OFFICE_DIR" state_model.reviewer_queue_phase in_review)"
write_scaffold_output "$TASK_ID" "$SCAFFOLD_AGENT" "$TASK_DIR/${SCAFFOLD_AGENT}-output.yaml" "$TASK_DIR/pm-output.yaml" "$FORCE_FLAG"
