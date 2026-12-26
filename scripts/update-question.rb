#!/usr/bin/env ruby
# frozen_string_literal: true

# Governed operator-question writer. A task that waits on the operator records
# the one question it asks in status.yaml `question` {text, detail?, at}. The
# dashboard reads it to show what the operator is asked. Asking changes no phase
# and closes no gate; the reconcile scripts clear it where the wait ends.
#
# ruby scripts/update-question.rb TASK-VS-054 set --text TEXT [--detail TEXT] --actor ROLE --reason TEXT
# ruby scripts/update-question.rb TASK-VS-054 clear --actor ROLE --reason TEXT
#
# `at` is stamped by the script (UTC). `set` replaces the whole field.

require "yaml"
require "date"
require "time"
require_relative "task-ownership"
require_relative "completion-guard"
require_relative "branch-projection"

TASK_ID = /\ATASK(?:-[A-Z][A-Z0-9]*)?-\d+\z/
MAX_TEXT = 160
MAX_DETAIL = 320
MAX_REASON = 500

def refuse(message, code = 2)
  warn "update-question: #{message}"
  exit code
end

argv, not_utf8 = CompletionGuard.utf8_argv(ARGV)
refuse("argument #{not_utf8.scrub.inspect} is not valid UTF-8") if not_utf8
task_id, action, *rest = argv
refuse("expected TASK_ID set --text TEXT [--detail TEXT] --actor ROLE --reason TEXT | clear --actor ROLE --reason TEXT") unless task_id && action
refuse("invalid task id #{task_id.inspect}") unless task_id.match?(TASK_ID)
refuse("unknown action #{action.inspect}") unless %w[set clear].include?(action)

allowed = action == "set" ? %w[--text --detail --actor --reason] : %w[--actor --reason]
required = action == "set" ? %w[--text --actor --reason] : %w[--actor --reason]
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
refuse("--detail must not be empty") if opts.key?("--detail") && opts["--detail"].empty?
opts.each { |flag, value| refuse("#{flag} must be a single line") if value.match?(/[\r\n]/) }
{ "--text" => MAX_TEXT, "--detail" => MAX_DETAIL, "--reason" => MAX_REASON }.each do |flag, max|
  next unless opts.key?(flag)

  refuse("#{flag} must be at most #{max} characters (got #{opts[flag].length})") if opts[flag].length > max
end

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
refuse("a question requires a non-terminal task (got #{phase.inspect})") unless BranchProjection::UPDATABLE_PHASES.include?(phase)
refuse("#{task_id} has no question to clear") if action == "clear" && !status.key?("question")

now = Time.now.utc.strftime("%FT%TZ")
if action == "set"
  question = { "text" => opts["--text"] }
  question["detail"] = opts["--detail"] if opts.key?("--detail")
  question["at"] = now
  status["question"] = question
else
  status.delete("question")
end
# updated_at is not touched: a question is not progress on the task, and the
# review model's idle clock reads updated_at.
status["history"] = [] unless status["history"].is_a?(Array)
# No "a -> b" in this row: it is a question change, not a phase transition.
status["history"] << CompletionGuard.with_operator({
  "phase" => action == "set" ? "question: set" : "question: cleared",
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
CompletionGuard.append_meta_event!(task_dir, type: "question_updated", agent: CompletionGuard.event_agent(opts["--actor"]),
                                   details: action == "set" ? "set" : "cleared")
puts action == "set" ? "#{task_id} question set: #{opts['--text']}" : "#{task_id} question cleared"
