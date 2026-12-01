#!/usr/bin/env ruby
# frozen_string_literal: true

# Phase 2F (issue #28): the gate view as JSON, for the dashboard. Prints
# CompletionGuard.gate_view for one task, adding to each gate its CLI text
# ("detail", from GateStatusText.suffix), so the dashboard shows the same words
# as `run-agent.sh status` and the prompt's COMPLETION GATES block.
#
# Usage: ruby scripts/gate-view-json.rb <task_dir>
#
# Read-only, and always exits 0. A view that cannot be built prints
# readable=false with the problem and no gates, never an empty "all clear".

require "json"
require "yaml"
require "date"
require_relative "completion-guard"
require_relative "gate-status-text"

module GateViewJson
  module_function

  ACCEPTANCE_GATES = %w[staging_acceptance authenticated_staging production_acceptance].freeze

  def unreadable(problem)
    {
      "readable" => false, "problem" => problem, "finished_phase" => nil, "ledger_readable" => nil,
      "summary" => { "total" => 0, "resolved" => 0, "passable" => 0, "by_status" => {} },
      "gates" => []
    }
  end

  def view(task_dir)
    status = YAML.safe_load(File.read(File.join(task_dir, "status.yaml")), permitted_classes: [Date, Time], aliases: true)
    view = CompletionGuard.gate_view(status, task_dir)
    return unreadable(view["problem"]) unless view["readable"]

    finished = view["finished_phase"]
    gates = view["gates"].map do |gate|
      entry = gate.merge("detail" => GateStatusText.suffix(gate, finished).sub(/\A — /, ""))
      if ACCEPTANCE_GATES.include?(gate["name"]) && %w[pass na].include?(gate["status"])
        record = status["completion_gates"].fetch(gate["name"])
        entry["record"] = {
          "actor" => record["actor"].is_a?(String) ? record["actor"].scrub : "",
          "reason" => record["reason"].is_a?(String) ? record["reason"].scrub : "",
          "evidence_refs" => Array(record["evidence_refs"]).grep(/\Aev-\d+\z/)
        }
      end
      entry
    end
    result = { "readable" => true, "problem" => nil, "finished_phase" => finished, "ledger_readable" => view["ledger_readable"],
               "summary" => view["summary"], "gates" => gates }
    approver = closure_approved_by(status, task_dir) if finished == "done"
    result["closure_approved_by"] = approver if approver
    result
  end

  # An applied timestamp alone could point to a superseded decision.
  def closure_approved_by(status, task_dir)
    applied_at = status["decision_applied_at"].to_s
    return nil if applied_at.empty?

    history = Array(status["history"]).reverse.find do |event|
      event.is_a?(Hash) && event["phase"].to_s.end_with?(" -> done")
    end
    return nil unless history

    doc = YAML.safe_load(File.read(File.join(task_dir, "decision.yaml")), permitted_classes: [Date, Time], aliases: true)
    return nil unless doc.is_a?(Hash)

    decision = Array(doc["decisions"]).reverse.find { |item| item.is_a?(Hash) && item["decided_at"].to_s == applied_at }
    return nil unless decision && decision["decision"] == "approve"

    actor = decision["actor"]
    actor.scrub if actor.is_a?(String) && !actor.strip.empty? && history["reason"] == "human decision: approve by #{actor}"
  rescue SystemCallError, Psych::Exception
    nil
  end
end

if $PROGRAM_NAME == __FILE__
  output = begin
    JSON.generate(GateViewJson.view(ARGV[0].to_s))
  rescue StandardError => e
    JSON.generate(GateViewJson.unreadable("gate view failed: #{e.class}"))
  end
  puts output
  exit 0
end
