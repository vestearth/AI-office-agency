#!/usr/bin/env ruby
# frozen_string_literal: true

# Governed answer writer. Records an operator's answer to a task's open question
# in status.yaml under one lock, with one history row (`answer: <answer>`).
#
# ruby scripts/record-answer.rb TASK-ID yes      --by NAME --reason TEXT
# ruby scripts/record-answer.rb TASK-ID not_yet  --by NAME --reason TEXT [--until YYYY-MM-DD]
# ruby scripts/record-answer.rb TASK-ID continue --by NAME --reason TEXT
# ruby scripts/record-answer.rb TASK-ID later    --by NAME --reason TEXT --until YYYY-MM-DD
# ruby scripts/record-answer.rb TASK-ID granted  --by NAME --reason TEXT
#
# Prints `answered:<answer>`, or `noop` when a `granted` finds nothing to clear.
# Exit 0 done, 2 refused, 3 no such task or unreadable, 9 another run owns the task.
# The answer changes hold, question, check_after and waits_on only. It does not
# touch updated_at, phase, current_agent, ready or any gate. It does not check
# that --until is in the future: the dashboard server knows the office time zone.

require "yaml"
require "date"
require "time"
require_relative "task-ownership"
require_relative "completion-guard"
require_relative "branch-projection"

TASK_ID = /\ATASK(?:-[A-Z][A-Z0-9]*)?-\d+\z/
UNTIL_DATE = /\A\d{4}-\d{2}-\d{2}\z/
ANSWERS = %w[yes not_yet continue later granted].freeze
OPERATOR_WAITS = %w[operator_decision operator_approval].freeze
MAX_BY = 80
MAX_REASON = 500

def refuse(message, code = 2)
  warn "record-answer: #{message}"
  exit code
end

def valid_date?(value)
  return false unless value.match?(UNTIL_DATE)

  Date.strptime(value, "%Y-%m-%d")
  true
rescue ArgumentError
  false
end

argv, not_utf8 = CompletionGuard.utf8_argv(ARGV)
refuse("argument #{not_utf8.scrub.inspect} is not valid UTF-8") if not_utf8
task_id, answer, *rest = argv
refuse("expected TASK_ID #{ANSWERS.join('|')} --by NAME --reason TEXT [--until YYYY-MM-DD]") unless task_id && answer
refuse("invalid task id #{task_id.inspect}") unless task_id.match?(TASK_ID)
refuse("unknown answer #{answer.inspect} (expected #{ANSWERS.join(', ')})") unless ANSWERS.include?(answer)

allowed = %w[--by --reason]
allowed << "--until" if %w[not_yet later].include?(answer)
opts = {}
until rest.empty?
  arg = rest.shift
  refuse("unexpected argument #{arg.inspect}") unless arg.start_with?("--")
  value = rest.shift
  refuse("#{arg} needs a value") if value.nil?
  refuse("unknown flag #{arg.inspect} for #{answer}") unless allowed.include?(arg)
  refuse("duplicate #{arg}") if opts.key?(arg)
  opts[arg] = value.strip
end
required = %w[--by --reason]
required << "--until" if answer == "later"
missing = required.select { |flag| opts[flag].to_s.empty? }
refuse("#{missing.join(' and ')} required") unless missing.empty?
opts.each { |flag, value| refuse("#{flag} must be a single line") if value.match?(/[\r\n]/) }
refuse("--by must be at most #{MAX_BY} characters (got #{opts['--by'].length})") if opts["--by"].length > MAX_BY
refuse("--reason must be at most #{MAX_REASON} characters (got #{opts['--reason'].length})") if opts["--reason"].length > MAX_REASON
refuse("--until must be a real date like 2027-01-15 (got #{opts['--until'].inspect})") if opts.key?("--until") && !valid_date?(opts["--until"])
by = opts["--by"]
reason = opts["--reason"]
until_date = opts["--until"]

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
refuse("an answer requires a non-terminal task (got #{phase.inspect})") unless BranchProjection::UPDATABLE_PHASES.include?(phase)

now = Time.now.utc.strftime("%FT%TZ")
has_hold = status.key?("hold")
has_check = status.key?("check_after")
check_what = status["check_after"].is_a?(Hash) ? status["check_after"]["what"] : nil

case answer
when "yes"
  waits = status["waits_on"].is_a?(Array) ? status["waits_on"] : []
  kept = waits.reject { |w| w.is_a?(Hash) && OPERATOR_WAITS.include?(w["kind"]) }
  refuse("#{task_id} has no operator wait to answer (no operator wait in waits_on)") if kept.size == waits.size
  if kept.empty?
    status.delete("waits_on")
  else
    status["waits_on"] = kept
  end
  %w[question hold check_after].each { |key| status.delete(key) }
when "not_yet"
  refuse("#{task_id} is already on hold") if has_hold && until_date.nil?
  unless has_hold
    status["hold"] = { "reason" => reason, "by" => by, "at" => now }
  end
  if until_date
    refuse("#{task_id} is already on hold with check_after #{until_date}; nothing to change") if has_hold && status["check_after"].is_a?(Hash) && status["check_after"]["at"].to_s == until_date
    status["check_after"] = { "at" => until_date, "what" => reason }
  end
when "continue"
  refuse("#{task_id} has no hold or check_after; nothing to continue") unless has_hold || has_check
  %w[hold check_after question].each { |key| status.delete(key) }
when "later"
  refuse("#{task_id} has no hold or check_after; nothing to move") unless has_hold || has_check
  current = status["check_after"].is_a?(Hash) ? status["check_after"]["at"].to_s : nil
  refuse("#{task_id} already checks after #{until_date}; nothing to move") if current == until_date
  what = check_what.is_a?(String) && !check_what.strip.empty? ? check_what : reason
  status["check_after"] = { "at" => until_date, "what" => what }
when "granted"
  present = %w[question hold check_after].select { |key| status.key?(key) }
  if present.empty?
    puts "noop"
    exit 0
  end
  present.each { |key| status.delete(key) }
end

# updated_at is not touched: an answer is not progress on the task, and the
# review model's idle clock reads updated_at.
status["history"] = [] unless status["history"].is_a?(Array)
# No "a -> b" in this row: it is an answer, not a phase transition.
status["history"] << CompletionGuard.with_operator({
  "phase" => "answer: #{answer}",
  "agent" => by,
  "reason" => reason,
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
CompletionGuard.append_meta_event!(task_dir, type: "answer_recorded", agent: CompletionGuard.event_agent(by),
                                   details: "answered #{answer}")
puts "answered:#{answer}"
