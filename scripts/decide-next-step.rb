#!/usr/bin/env ruby
# frozen_string_literal: true

# Which role comes next after a step: next_action (or the reviewer's verdict) from
# the step's output file, then a fallback by phase, then the terminal ("done")
# check. `decide(step, output_path) -> {next, terminal}` only reads files already
# on disk and starts nothing; the caller runs the role. The dashboard's task chain
# is that caller. Extracted from run-agent.sh's `auto` loop (issue #23 Phase 2),
# since retired: docs/run-agent-dispatch-retired.md.
#
# Usage:
#   ruby scripts/decide-next-step.rb <STEP> <STEP_OUTPUT_FILE> [STATUS_FILE]
#
# Prints one line: `next=<agent-or-empty> terminal=<true|false>` and always
# exits 0 (this is a pure decision, never a failure — an empty `next` simply
# means the loop ends here, exactly like the original heredoc's behavior).

require "yaml"
require "date"
require_relative "next-agent-from-output"
require_relative "completion-guard"

# Fallback phase map for when a role's own next_action.agent is absent —
# byte-for-byte the same table the auto loop's `case "$STEP"` implemented
# inline before this extraction.
FALLBACK_NEXT = {
  "pm" => "dev",
  "dev" => "reviewer",
  "dev-2" => "reviewer",
  "debugger" => "reviewer",
  "devops" => "reviewer",
  "reviewer" => "",
  "free-roam" => ""
}.freeze

step, output_path, status_path = ARGV
if step.nil? || output_path.nil?
  warn "Usage: decide-next-step.rb <STEP> <STEP_OUTPUT_FILE> [STATUS_FILE]"
  exit 2
end

next_agent = NextAgentFromOutput.compute(step, output_path).to_s
next_agent = FALLBACK_NEXT.fetch(step, "") if next_agent.empty?

terminal = (next_agent == "done")

# Issue #28: this decision reads only the role output, so on its own it would
# declare the task complete even when the status writer refused `done` because a
# declared completion gate is unresolved. When the caller supplies status.yaml,
# ask the same guard. Fail closed: an unreadable status is not terminal.
if terminal && status_path && File.exist?(status_path)
  begin
    status = YAML.safe_load(File.read(status_path), permitted_classes: [Date, Time], aliases: true) || {}
    verdict = CompletionGuard.can_transition_to_done_in(status, File.dirname(status_path))
    unless verdict.allowed
      warn CompletionGuard.blocked_message(verdict.unresolved)
      terminal = false
      next_agent = ""
    end
  rescue StandardError => e
    warn "decide-next-step: could not read #{status_path} to check completion gates: #{e.message}"
    terminal = false
    next_agent = ""
  end
end

puts "next=#{next_agent} terminal=#{terminal}"
