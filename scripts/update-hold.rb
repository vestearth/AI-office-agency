#!/usr/bin/env ruby
# frozen_string_literal: true

# Governed hold writer. A task that is parked on purpose (waiting for a customer,
# a decision, a person) records it in status.yaml `hold` {reason, by, at}. The
# dashboard reads it to show the task as held. Holding a task does not change
# its phase and closes no gate; to be reminded on a date use update-check-after.rb.
#
# ruby scripts/update-hold.rb TASK-VS-054 set --reason TEXT --actor ROLE [--by NAME]
# ruby scripts/update-hold.rb TASK-VS-054 clear --actor ROLE --reason TEXT
#
# --by defaults to --actor. `at` is stamped by the script (UTC).

require "yaml"
require "date"
require "time"
require_relative "task-ownership"
require_relative "completion-guard"
require_relative "branch-projection"

TASK_ID = /\ATASK(?:-[A-Z][A-Z0-9]*)?-\d+\z/
MAX_REASON = 500

def refuse(message, code = 2)
  warn "update-hold: #{message}"
  exit code
end

argv, not_utf8 = CompletionGuard.utf8_argv(ARGV)
refuse("argument #{not_utf8.scrub.inspect} is not valid UTF-8") if not_utf8
task_id, action, *rest = argv
refuse("expected TASK_ID set --reason TEXT --actor ROLE [--by NAME] | clear --actor ROLE --reason TEXT") unless task_id && action
refuse("invalid task id #{task_id.inspect}") unless task_id.match?(TASK_ID)
refuse("unknown action #{action.inspect}") unless %w[set clear].include?(action)

allowed = action == "set" ? %w[--reason --actor --by] : %w[--actor --reason]
required = %w[--reason --actor]
opts = {}
until rest.empty?
  arg = rest.shift
  refuse("unexpected argument #{arg.inspect}") unless arg.start_with?("--")
  value = rest.shift
  refuse("#{arg} needs a value") if value.nil?
  refuse("unknown flag #{arg.inspect} for #{action}") unless allowed.include?(arg)
  refuse("duplicate #{arg}") if opts.key?(arg)
  opts[arg] = value.strip
end
missing = required.select { |flag| opts[flag].to_s.empty? }
refuse("#{missing.join(' and ')} required") unless missing.empty?
opts["--by"] = opts["--actor"] if action == "set" && opts["--by"].to_s.empty?
opts.each { |flag, value| refuse("#{flag} must be a single line") if value.match?(/[\r\n]/) }
refuse("--reason must be at most #{MAX_REASON} characters (got #{opts['--reason'].length})") if opts["--reason"].length > MAX_REASON

runs_dir = ENV["AI_OFFICE_RUNS_DIR"].to_s.empty? ? File.expand_path("../runs", __dir__) : ENV["AI_OFFICE_RUNS_DIR"]
task_dir = File.join(runs_dir, task_id)
status_path = File.join(task_dir, "status.yaml")
refuse("missing #{status_path}", 3) unless File.file?(status_path)

lock = File.open(File.join(task_dir, ".lock"), File::RDWR | File::CREAT, 0o644)
lock.flock(File::LOCK_EX)
TaskOwnership.fence!(task_dir)

status = begin
  YAML.safe_load(File.read(status_path), permitted_classes: [Date, Time], aliases: true)
rescue StandardError => e
  refuse("cannot read status.yaml: #{e.message}", 3)
end
refuse("status.yaml must be a map for #{task_id}", 3) unless status.is_a?(Hash) && status["task_id"] == task_id
phase = status["phase"]
refuse("a hold requires a non-terminal task (got #{phase.inspect})") unless BranchProjection::UPDATABLE_PHASES.include?(phase)
refuse("#{task_id} has no hold to clear") if action == "clear" && !status.key?("hold")

now = Time.now.utc.strftime("%FT%TZ")
if action == "set"
  status["hold"] = { "reason" => opts["--reason"], "by" => opts["--by"], "at" => now }
else
  status.delete("hold")
end
# updated_at is not touched: a hold is not progress on the task, and the review
# model's idle clock reads updated_at.
status["history"] = [] unless status["history"].is_a?(Array)
# No "a -> b" in this row: it is a hold change, not a phase transition.
status["history"] << CompletionGuard.with_operator({
  "phase" => action == "set" ? "hold: on" : "hold: off",
  "agent" => opts["--actor"],
  "reason" => opts["--reason"],
  "at" => now
})

tmp = "#{status_path}.tmp.#{$$}"
begin
  File.write(tmp, YAML.dump(status))
  File.rename(tmp, status_path)
rescue StandardError => e
  File.delete(tmp) if File.exist?(tmp)
  refuse("cannot save status.yaml: #{e.message}", 3)
end
CompletionGuard.append_meta_event!(task_dir, type: "hold_updated", agent: CompletionGuard.event_agent(opts["--actor"]),
                                   details: action == "set" ? "held" : "cleared")
puts action == "set" ? "#{task_id} held: #{opts['--reason']}" : "#{task_id} hold cleared"
