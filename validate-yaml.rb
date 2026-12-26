#!/usr/bin/env ruby
require "yaml"
require "digest"
require "time"
require_relative "scripts/review-gate"
require_relative "scripts/completion-guard"
require_relative "scripts/branch-projection"
require_relative "scripts/plan-revisions"
require_relative "scripts/failure-recovery"
require_relative "scripts/authorization-ledger"
require_relative "scripts/resolve-office-config"

OFFICE_DIR = File.expand_path(__dir__)
RUNS_DIR = File.join(OFFICE_DIR, "runs")
AGENTS = %w[pm dev dev-2 reviewer debugger devops free-roam done].freeze
STATUS_ACTORS = (AGENTS + %w[orchestrator]).freeze
PHASES = %w[
  pending blocked assigned assigned_parallel review in_review debugging
  debugging_complete devops_needed devops_complete escalated
  free_roam_complete validation_failed done aborted
].freeze
WORKSTREAMS = %w[frontend backend devops framework docs general].freeze
# What a waiting task waits on (status.yaml waits_on[].kind; scripts/update-waits-on.rb).
WAIT_KINDS = %w[prod_run aws_permission operator_decision operator_approval qa external].freeze
# status.yaml check_after.at (scripts/update-check-after.rb keeps the same rule):
# a date, or a timestamp with Z or an offset. A zoneless time is refused.
CHECK_AT_PATTERN = /\A\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?\z/.freeze
# Task ids: TASK-NNN (legacy/unprefixed) or TASK-<NS>-NNN where <NS> is an
# uppercase namespace — PKG for package tasks, or a per-user prefix from
# office.config.local.yaml (multi-user git mode). Keep in sync with
# run-agent.sh dir scans, schemas/*.yaml patterns, and dashboard runScanner.
TASK_ID_PATTERN = /^TASK(?:-[A-Z][A-Z0-9]*)?-\d+$/.freeze
TASK_ID_HINT = "TASK-NNN or TASK-<NS>-NNN (e.g. TASK-PKG-001, TASK-EA-001)".freeze
# Execution evidence (schemas/evidence.schema.yaml, docs/evidence-contract.md).
# Ids are ev-NNN, allocated by scripts/record-evidence.sh, unique per task.
EVIDENCE_TYPES = %w[command test build static_check artifact].freeze
EVIDENCE_ID_PATTERN = /^ev-\d{3,}$/.freeze
EVIDENCE_ID_HINT = "ev-NNN (e.g. ev-001)".freeze
# Portable repo identity from the origin remote (owner/repo, subgroups kept).
# Nullable: a repo with no origin has no identity to record.
REPO_ORIGIN_PATTERN = %r{^[^\s/]+(/[^\s/]+)+$}.freeze
REPO_ORIGIN_HINT = "owner/repo (e.g. SparqLab/missions), or null".freeze
# Risk-based review depth (docs/reviewer-policy.md). The reviewer MAY publish
# the level it reviewed at; the deterministic classifier owns the floor.
RISK_LEVELS = %w[high medium low].freeze
# Issue #58 (docs/workflow-learning.md): the primary class of a defect, set by
# the debugger (diagnosis.defect_class) and by a reviewer that does not
# approve (defect_class). Optional, so every earlier output keeps validating.
# Derived from the 25 debugger diagnoses on record (2026-10-19); the learning
# collector (scripts/learning-collector.rb) reads it from this file.
DEFECT_CLASSES = %w[
  missing_tests silent_fallback logic_error regression idempotency
  wrong_target contract_break stale_context data_migration
  config_or_environment other
].freeze

# Run identity (see docs/run-records.md). Records live in
# runs/<task-id>/run-records/<run_id>.yaml, one per agent execution.
# Grammar: run-<YYYYMMDDTHHMMSSZ>-<task-id>-<role>-<nonce>. Keep in sync with
# scripts/record-run.rb, schemas/run-record.schema.yaml and the docs.
RUN_ROLES = %w[pm dev dev-2 reviewer debugger devops free-roam].freeze
RUN_OUTCOME_STATUSES = %w[running completed failed].freeze
RUN_VALIDATION_RESULTS = %w[passed failed].freeze
RUN_TERMINATIONS = %w[completed operator_stop timeout runner_failure unknown].freeze
RUN_USAGE_KEYS = %w[input_tokens output_tokens cache_read cache_write tool_calls validation_rounds].freeze
RUN_ID_PATTERN = /
  ^run-\d{8}T\d{6}Z-
  (TASK(?:-[A-Z][A-Z0-9]*)?-\d+)-
  (pm|dev-2|dev|reviewer|debugger|devops|free-roam)-
  [0-9a-z]{6}$
/x.freeze
RUN_ID_HINT = "run-<YYYYMMDDTHHMMSSZ>-<task-id>-<role>-<6 char nonce>".freeze

# Policy preflight (see docs/policy-preflight.md). Decisions live in
# runs/<task-id>/preflight.yaml, one entry per gated request. Keep these enums
# in sync with scripts/preflight.rb and schemas/preflight.schema.yaml —
# tests/integration/schema-validator-parity.sh pins all three together.
SENSITIVITY_LEVELS = %w[normal sensitive critical].freeze
PREFLIGHT_ACTIONS = %w[read comment mutate_repo execute deploy].freeze
PREFLIGHT_OUTCOMES = %w[allow allow_with_deep_review require_human_approval deny].freeze
PREFLIGHT_TRUST = %w[trusted untrusted].freeze
PREFLIGHT_ID_PATTERN = /^pf-\d{3,}$/.freeze
PREFLIGHT_ID_HINT = "pf-NNN (e.g. pf-001)".freeze

def load_yaml(path)
  text = File.read(path)
  assert_unambiguous_yaml(text, path)
  YAML.safe_load(text, permitted_classes: [], permitted_symbols: [], aliases: false)
rescue Psych::SyntaxError => e
  raise "#{path}: YAML syntax error: #{e.message}"
end

# Ruby keeps the LAST value of a duplicated key and only the FIRST document of
# a stream, silently; the dashboard's js-yaml rejects both. Refuse them so a
# file that validates reads the same to every consumer.
def assert_unambiguous_yaml(text, path)
  stream = Psych.parse_stream(text)
  if stream.children.size > 1
    raise "#{path}: more than one YAML document (remove the extra '---' separator)"
  end
  stream.each do |node|
    next unless node.is_a?(Psych::Nodes::Mapping)
    seen = {}
    node.children.each_slice(2) do |key, _value|
      next unless key.is_a?(Psych::Nodes::Scalar)
      if seen.key?(key.value)
        raise "#{path}: duplicate key '#{key.value}' at line #{key.start_line + 1} " \
              "(first at line #{seen[key.value]}); Ruby would keep only the last one"
      end
      seen[key.value] = key.start_line + 1
    end
  end
end

def expect_hash(value, label, errors)
  errors << "#{label} must be a map" unless value.is_a?(Hash)
end

def expect_array(value, label, errors)
  errors << "#{label} must be a list" unless value.is_a?(Array)
end

def expect_string(value, label, errors)
  errors << "#{label} must be a string" unless value.is_a?(String) && !value.strip.empty?
end

def expect_boolean(value, label, errors)
  errors << "#{label} must be a boolean" unless value == true || value == false
end

def expect_string_array(value, label, errors)
  expect_array(value, label, errors)
  Array(value).each_with_index do |entry, index|
    expect_string(entry, "#{label}[#{index}]", errors)
  end
end

def expect_enum(value, allowed, label, errors)
  errors << "#{label} must be one of: #{allowed.join(', ')}" unless allowed.include?(value)
end

def validate_base_output(data, label, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  %w[summary artifacts next_action blockers].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  expect_string(data["summary"], "#{label}.summary", errors) if data.key?("summary")

  if data.key?("artifacts")
    expect_array(data["artifacts"], "#{label}.artifacts", errors)
    Array(data["artifacts"]).each_with_index do |artifact, i|
      expect_hash(artifact, "#{label}.artifacts[#{i}]", errors)
      next unless artifact.is_a?(Hash)

      expect_string(artifact["path"], "#{label}.artifacts[#{i}].path", errors)
      if artifact.key?("action")
        expect_enum(artifact["action"], %w[created modified deleted unchanged], "#{label}.artifacts[#{i}].action", errors)
      end
      expect_string(artifact["description"], "#{label}.artifacts[#{i}].description", errors) if artifact.key?("description")

      next unless artifact.key?("issues")
      expect_array(artifact["issues"], "#{label}.artifacts[#{i}].issues", errors)
      Array(artifact["issues"]).each_with_index do |issue, j|
        expect_hash(issue, "#{label}.artifacts[#{i}].issues[#{j}]", errors)
        next unless issue.is_a?(Hash)
        expect_enum(issue["severity"], %w[error warning suggestion], "#{label}.artifacts[#{i}].issues[#{j}].severity", errors)
        expect_string(issue["description"], "#{label}.artifacts[#{i}].issues[#{j}].description", errors)
      end
    end
  end

  if data.key?("next_action")
    expect_hash(data["next_action"], "#{label}.next_action", errors)
    if data["next_action"].is_a?(Hash)
      expect_enum(data["next_action"]["agent"], AGENTS, "#{label}.next_action.agent", errors)
      expect_string(data["next_action"]["reason"], "#{label}.next_action.reason", errors)
    end
  end

  if data.key?("blockers")
    expect_array(data["blockers"], "#{label}.blockers", errors)
  end

  validate_context_sources(data["context_sources"], "#{label}.context_sources", errors) if data.key?("context_sources")

  # Optional — existing outputs carry no evidence_refs and must keep validating.
  # Shape only here; the ids are resolved against evidence.yaml in
  # validate_output_file, which knows the task dir.
  validate_evidence_ref_shape(data["evidence_refs"], "#{label}.evidence_refs", errors) if data.key?("evidence_refs")

  return unless data.key?("claims")
  expect_array(data["claims"], "#{label}.claims", errors)
  Array(data["claims"]).each_with_index do |claim, i|
    expect_hash(claim, "#{label}.claims[#{i}]", errors)
    next unless claim.is_a?(Hash) && claim.key?("evidence_refs")
    validate_evidence_ref_shape(claim["evidence_refs"], "#{label}.claims[#{i}].evidence_refs", errors)
  end
end

def validate_evidence_ref_shape(value, label, errors)
  expect_string_array(value, label, errors)
  Array(value).each_with_index do |ref, index|
    next unless ref.is_a?(String)
    errors << "#{label}[#{index}] must match #{EVIDENCE_ID_HINT}" unless ref.match?(EVIDENCE_ID_PATTERN)
  end
end

# Every evidence_refs entry (top level or per claim) must resolve to an id in
# THIS task's evidence.yaml — a ref to a missing or foreign task's evidence is a
# fabricated citation and fails validation.
def validate_evidence_refs_resolve(data, label, task_dir, errors)
  return unless data.is_a?(Hash)

  refs = Array(data["evidence_refs"]).select { |r| r.is_a?(String) }
  Array(data["claims"]).each do |claim|
    refs.concat(Array(claim["evidence_refs"]).select { |r| r.is_a?(String) }) if claim.is_a?(Hash)
  end
  return if refs.empty?

  evidence_path = File.join(task_dir, "evidence.yaml")
  unless File.exist?(evidence_path)
    errors << "#{label}.evidence_refs references evidence but #{evidence_path} does not exist"
    return
  end

  ledger = load_yaml(evidence_path)
  known = (ledger.is_a?(Hash) ? Array(ledger["evidence"]) : []).map { |e| e["id"] if e.is_a?(Hash) }.compact
  refs.uniq.each do |ref|
    errors << "#{label}.evidence_refs: unknown evidence id '#{ref}' (not in evidence.yaml)" unless known.include?(ref)
  end
end

# runs/<task>/evidence.yaml — see schemas/evidence.schema.yaml. The hash of every
# artifact is RECOMPUTED here: that is what makes a fabricated or edited log fail
# instead of being taken on trust.
def validate_evidence(data, label, task_dir, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end

  unless data["evidence"].is_a?(Array)
    errors << "#{label}.evidence must be a list"
    return
  end

  strict_sha = ENV["EVIDENCE_STRICT_SHA"] == "1"
  seen = {}

  data["evidence"].each_with_index do |entry, i|
    entry_label = "#{label}.evidence[#{i}]"
    expect_hash(entry, entry_label, errors)
    next unless entry.is_a?(Hash)

    %w[id type command exit_code repo repo_origin repo_sha working_tree_dirty executed_at artifact_path artifact_sha256].each do |key|
      errors << "#{entry_label}.#{key} is required" unless entry.key?(key)
    end

    if entry.key?("id")
      if entry["id"].is_a?(String) && entry["id"].match?(EVIDENCE_ID_PATTERN)
        errors << "#{entry_label}.id '#{entry['id']}' is duplicated (ids must be unique within a task)" if seen.key?(entry["id"])
        seen[entry["id"]] = true
      else
        errors << "#{entry_label}.id must match #{EVIDENCE_ID_HINT}"
      end
    end

    # Foreign key into this task's run-records/. Optional and nullable: records
    # written before the join carry no key, and a wrapper invoked outside a
    # dispatch records null — both keep validating. A non-null id must resolve to
    # a real record of THIS task, exactly as a dangling evidence_refs id fails.
    # The store not existing is not an excuse: it is only tolerated while nothing
    # points into it (a legacy task predating run records).
    if entry.key?("run_id") && !entry["run_id"].nil?
      if entry["run_id"].is_a?(String) && entry["run_id"].match?(RUN_ID_PATTERN)
        record_path = File.join(task_dir, "run-records", "#{entry['run_id']}.yaml")
        unless File.file?(record_path)
          errors << "#{entry_label}.run_id: unknown run id '#{entry['run_id']}' (no #{record_path})"
        end
      else
        errors << "#{entry_label}.run_id must match #{RUN_ID_HINT}, or be null"
      end
    end

    expect_enum(entry["type"], EVIDENCE_TYPES, "#{entry_label}.type", errors) if entry.key?("type")
    expect_string(entry["command"], "#{entry_label}.command", errors) if entry.key?("command")
    errors << "#{entry_label}.exit_code must be an integer" if entry.key?("exit_code") && !entry["exit_code"].is_a?(Integer)
    expect_string(entry["repo"], "#{entry_label}.repo", errors) if entry.key?("repo")
    if entry.key?("repo_origin") && !entry["repo_origin"].nil?
      unless entry["repo_origin"].is_a?(String) && entry["repo_origin"].match?(REPO_ORIGIN_PATTERN)
        errors << "#{entry_label}.repo_origin must be #{REPO_ORIGIN_HINT}"
      end
    end
    expect_string(entry["repo_sha"], "#{entry_label}.repo_sha", errors) if entry.key?("repo_sha")
    expect_boolean(entry["working_tree_dirty"], "#{entry_label}.working_tree_dirty", errors) if entry.key?("working_tree_dirty")

    if entry.key?("executed_at")
      begin
        Time.iso8601(entry["executed_at"].to_s)
      rescue ArgumentError, TypeError
        errors << "#{entry_label}.executed_at must be an ISO-8601 timestamp (e.g. 2026-08-15T04:05:06Z)"
      end
    end

    if entry["artifact_path"].is_a?(String) && !entry["artifact_path"].strip.empty?
      artifact = File.expand_path(entry["artifact_path"], task_dir)
      if File.file?(artifact)
        actual = Digest::SHA256.file(artifact).hexdigest
        if entry["artifact_sha256"] != actual
          errors << "#{entry_label}.artifact_sha256 does not match #{entry['artifact_path']} " \
                    "(recorded #{entry['artifact_sha256']}, actual #{actual}) — the artifact was " \
                    "modified or the record was fabricated"
        end
      else
        errors << "#{entry_label}.artifact_path not found: #{entry['artifact_path']}"
      end
    elsif entry.key?("artifact_path")
      expect_string(entry["artifact_path"], "#{entry_label}.artifact_path", errors)
    end

    # Staleness is provenance drift, not corruption: checked only under the
    # strict flag so re-validating a finished task later never starts failing.
    next unless strict_sha
    # An empty repo already emits its own error; without this guard `git -C ""`
    # resolves against the validator's cwd and reports an unrelated repo's sha.
    next unless entry["repo"].is_a?(String) && !entry["repo"].strip.empty?
    next unless entry["repo_sha"].is_a?(String)
    next if entry["repo_sha"] == "unknown"
    head = begin
      IO.popen(["git", "-C", entry["repo"], "rev-parse", "HEAD"], err: File::NULL, &:read).to_s.strip
    rescue SystemCallError
      ""
    end
    next if head.empty?
    if head != entry["repo_sha"]
      errors << "#{entry_label}.repo_sha #{entry['repo_sha']} is stale (HEAD of #{entry['repo']} is #{head}) [EVIDENCE_STRICT_SHA=1]"
    end
  end
end

def validate_context_sources(value, label, errors)
  expect_hash(value, label, errors)
  return unless value.is_a?(Hash)

  if value.key?("github")
    expect_hash(value["github"], "#{label}.github", errors)
    if value["github"].is_a?(Hash)
      expect_string(value["github"]["branch"], "#{label}.github.branch", errors) if value["github"].key?("branch") && !value["github"]["branch"].to_s.empty?
      expect_string(value["github"]["pr"], "#{label}.github.pr", errors) if value["github"].key?("pr") && !value["github"]["pr"].to_s.empty?
    end
  end

  return unless value.key?("socraticode")

  expect_hash(value["socraticode"], "#{label}.socraticode", errors)
  return unless value["socraticode"].is_a?(Hash)

  expect_enum(value["socraticode"]["status"], %w[used unavailable failed fallback skipped], "#{label}.socraticode.status", errors) if value["socraticode"].key?("status")
  expect_string_array(value["socraticode"]["queries"], "#{label}.socraticode.queries", errors) if value["socraticode"].key?("queries")
  expect_string_array(value["socraticode"]["relevant_symbols"], "#{label}.socraticode.relevant_symbols", errors) if value["socraticode"].key?("relevant_symbols")
  expect_string(value["socraticode"]["notes"], "#{label}.socraticode.notes", errors) if value["socraticode"].key?("notes") && !value["socraticode"]["notes"].to_s.empty?
end

# Completion gates (issue #28, Phase 1A). Structural rules only: the validator
# checks shape, audit metadata and that cited evidence ids resolve. It does NOT
# judge whether evidence proves acceptance — that judgment is the recorded
# `reason` by the actor that marked the gate pass/na.
def validate_completion_gates(data, label, errors, task_dir = nil)
  if data.key?("completion_gates")
    gates = data["completion_gates"]
    if gates.is_a?(Hash)
      gates.each do |name, gate|
        glabel = "#{label}.completion_gates.#{name}"
        unless name.to_s.match?(CompletionGuard::GATE_NAME_PATTERN)
          errors << "#{glabel}: gate name must match #{CompletionGuard::GATE_NAME_PATTERN.inspect}"
        end
        unless gate.is_a?(Hash)
          errors << "#{glabel} must be a map"
          next
        end
        expect_enum(gate["status"], CompletionGuard::GATE_STATUSES, "#{glabel}.status", errors)
        if CompletionGuard::RESOLVED_STATUSES.include?(gate["status"])
          CompletionGuard::RESOLUTION_METADATA_KEYS.each do |key|
            unless gate[key].is_a?(String) && !gate[key].strip.empty?
              errors << "#{glabel}.#{key} is required (non-empty) when status is #{gate['status']}"
            end
          end
        end
        validate_evidence_ref_shape(gate["evidence_refs"], "#{glabel}.evidence_refs", errors) if gate.key?("evidence_refs")
        validate_gate_authorization_fields(gate, glabel, errors)
      end
      validate_gate_ordering(gates, label, errors, task_dir)
      validate_gate_records(gates, label, errors)
    else
      errors << "#{label}.completion_gates must be a map of gate name -> gate record"
    end
  end

  # Defense in depth for the transition guard: an already-stored impossible
  # state (done while a declared gate is unresolved) is a validation error. With
  # a task directory the guard also checks authorization-bound gates against the
  # task's ledger; without one, bound gates are (correctly) unresolved.
  if [data["phase"], data["state"]].include?("done")
    verdict = task_dir ? CompletionGuard.can_transition_to_done_in(data, task_dir) : CompletionGuard.can_transition_to_done(data)
    unless verdict.allowed
      branches, gates = verdict.unresolved.partition { |item| item == "branches" || item.start_with?("branch:") }
      unless gates.empty?
        errors << "#{label}: phase/state 'done' with unresolved completion gate(s): #{gates.join(', ')} " \
                  "(resolve each gate to pass or na through scripts/update-completion-gate.rb; a gate bound to an " \
                  "authorization also needs valid authorization_refs; a gate that requires a record also needs ran)"
      end
      unless branches.empty?
        errors << "#{label}: phase/state 'done' with unresolved branch(es): #{branches.join(', ')} " \
                  "(resolve each declared branch to done or na through scripts/update-task-branch.rb)"
      end
    end
  end
end

# Phase 2B (issue #28): the `after` orderings are well formed and acyclic, and
# a passed gate's `after` gates are resolved, judged as the done guard judges
# them (ledger-aware with a task directory). na and pending gates are not
# checked against their ordering.
def validate_gate_ordering(gates, label, errors, task_dir)
  problems = CompletionGuard.ordering_errors(gates)
  problems.each { |message| errors << "#{label}.#{message}" }
  return unless problems.empty?

  passed = gates.select { |_name, gate| gate.is_a?(Hash) && gate["status"] == "pass" && !CompletionGuard.gate_after(gate).empty? }
  return if passed.empty?

  index = nil
  bound_dependency = passed.values.flat_map { |gate| CompletionGuard.gate_after(gate) }.any? do |dep|
    gates[dep].is_a?(Hash) && gates[dep].key?("requires_authorization")
  end
  if task_dir && bound_dependency
    begin
      index = AuthorizationLedger.load(task_dir)
    rescue AuthorizationLedger::Error => e
      errors << "#{label}.completion_gates: cannot check gate ordering: #{e.message}"
      return
    end
  end
  passed.each do |name, gate|
    waiting = CompletionGuard.unresolved_dependencies(gates, gate, index)
    next if waiting.empty?

    errors << "#{label}.completion_gates.#{name}: status pass but after gate(s) unresolved: #{waiting.join(', ')}"
  end
end

# Phase 2C (issue #28): run records are well formed (`requires_record` is
# true, `ran` has the right shape and sits only on a pass), and a pass that
# requires a record carries one. The missing record also leaves the gate
# unresolved (CompletionGuard.resolved?), which the done and ordering checks
# report in their own terms.
def validate_gate_records(gates, label, errors)
  CompletionGuard.run_record_errors(gates).each { |message| errors << "#{label}.#{message}" }
  gates.each do |name, gate|
    next unless CompletionGuard.missing_run_record?(gate)

    errors << "#{label}.completion_gates.#{name}: requires_record but ran is missing or malformed"
  end
end

# Structured waits (scripts/update-waits-on.rb): what the task waits on, beside
# the prose waiting_for. kind from WAIT_KINDS; ref = the task that unblocks it.
def validate_waits_on(data, label, errors)
  return unless data.key?("waits_on")

  waits = data["waits_on"]
  unless waits.is_a?(Array) && !waits.empty?
    errors << "#{label}.waits_on must be a non-empty list of {kind, ref?}"
    return
  end
  waits.each_with_index do |wait, index|
    item = "#{label}.waits_on[#{index}]"
    unless wait.is_a?(Hash)
      errors << "#{item} must be a map with kind and optional ref"
      next
    end
    extra = wait.keys - %w[kind ref]
    errors << "#{item} has unknown key(s): #{extra.join(', ')}" unless extra.empty?
    errors << "#{item}.kind must be one of #{WAIT_KINDS.join(', ')}" unless WAIT_KINDS.include?(wait["kind"])
    next unless wait.key?("ref")

    if !wait["ref"].is_a?(String) || !wait["ref"].match?(TASK_ID_PATTERN)
      errors << "#{item}.ref must match #{TASK_ID_HINT}"
    elsif wait["ref"] == data["task_id"]
      errors << "#{item}.ref is the task itself"
    end
  end
  pairs = waits.select { |w| w.is_a?(Hash) }.map { |w| [w["kind"], w["ref"]] }
  errors << "#{label}.waits_on must not repeat a kind/ref pair" unless pairs.uniq.size == pairs.size
end

# Release-train membership (scripts/update-train-carries.rb): the tasks this
# train promotes. A non-empty list of distinct task ids, never the train itself.
def validate_carries(data, label, errors)
  return unless data.key?("carries")

  carries = data["carries"]
  unless carries.is_a?(Array) && !carries.empty?
    errors << "#{label}.carries must be a non-empty list of task ids"
    return
  end
  carries.each_with_index do |task_id, index|
    unless task_id.is_a?(String) && task_id.match?(TASK_ID_PATTERN)
      errors << "#{label}.carries[#{index}] must match #{TASK_ID_HINT}"
      next
    end
    errors << "#{label}.carries[#{index}] is the train itself" if task_id == data["task_id"]
  end
  errors << "#{label}.carries must not repeat a task id" unless carries.uniq.size == carries.size
end

# Scheduled follow-up (scripts/update-check-after.rb): {at, what}, both strings.
def validate_check_after(data, label, errors)
  return unless data.key?("check_after")

  check = data["check_after"]
  unless check.is_a?(Hash)
    errors << "#{label}.check_after must be a map with at and what"
    return
  end
  extra = check.keys - %w[at what]
  errors << "#{label}.check_after has unknown key(s): #{extra.join(', ')}" unless extra.empty?
  at = check["at"]
  valid_at = at.is_a?(String) && at.match?(CHECK_AT_PATTERN) && begin
    at.length == 10 ? Date.strptime(at, "%Y-%m-%d") : Time.iso8601(at)
    true
  rescue ArgumentError
    false
  end
  errors << "#{label}.check_after.at must be a quoted date or a timestamp with Z or an offset" unless valid_at
  what = check["what"]
  errors << "#{label}.check_after.what must be non-empty text" unless what.is_a?(String) && !what.strip.empty?
end

# Task hold (scripts/update-hold.rb): {reason, by, at}, all strings; at is a UTC timestamp.
HOLD_AT_PATTERN = /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/.freeze

def validate_hold(data, label, errors)
  return unless data.key?("hold")

  hold = data["hold"]
  unless hold.is_a?(Hash)
    errors << "#{label}.hold must be a map with reason, by and at"
    return
  end
  extra = hold.keys - %w[reason by at]
  errors << "#{label}.hold has unknown key(s): #{extra.join(', ')}" unless extra.empty?
  %w[reason by].each do |key|
    errors << "#{label}.hold.#{key} must be non-empty text" unless hold[key].is_a?(String) && !hold[key].strip.empty?
  end
  at = hold["at"]
  valid_at = at.is_a?(String) && at.match?(HOLD_AT_PATTERN) && begin
    Time.iso8601(at)
    true
  rescue ArgumentError
    false
  end
  errors << "#{label}.hold.at must be a quoted UTC timestamp like 2026-12-26T01:02:03Z" unless valid_at
end

QUESTION_TEXT_MAX = 160
QUESTION_DETAIL_MAX = 320

def validate_question(data, label, errors)
  return unless data.key?("question")

  question = data["question"]
  unless question.is_a?(Hash)
    errors << "#{label}.question must be a map with text, optional detail and at"
    return
  end
  extra = question.keys - %w[text detail at]
  errors << "#{label}.question has unknown key(s): #{extra.join(', ')}" unless extra.empty?
  { "text" => QUESTION_TEXT_MAX, "detail" => QUESTION_DETAIL_MAX }.each do |key, max|
    next if key == "detail" && !question.key?("detail")

    value = question[key]
    if !value.is_a?(String) || value.strip.empty? || value.match?(/[\r\n]/)
      errors << "#{label}.question.#{key} must be non-empty single-line text"
    elsif value.length > max
      errors << "#{label}.question.#{key} must be at most #{max} characters"
    end
  end
  at = question["at"]
  valid_at = at.is_a?(String) && at.match?(HOLD_AT_PATTERN) && begin
    Time.iso8601(at)
    true
  rescue ArgumentError
    false
  end
  errors << "#{label}.question.at must be a quoted UTC timestamp like 2026-12-26T01:02:03Z" unless valid_at
end

def validate_branches(data, label, errors)
  return unless data.key?("branches")

  branches = data["branches"]
  unless branches.is_a?(Hash) && !branches.empty?
    errors << "#{label}.branches must be a non-empty map of branch name -> branch record"
    return
  end

  branches.each do |name, branch|
    branch_label = "#{label}.branches.#{name}"
    errors << "#{branch_label}: branch name must match #{CompletionGuard::BRANCH_NAME_PATTERN.inspect}" unless name.is_a?(String) && name.match?(CompletionGuard::BRANCH_NAME_PATTERN)
    unless branch.is_a?(Hash)
      errors << "#{branch_label} must be a map"
      next
    end
    expect_enum(branch["state"], CompletionGuard::BRANCH_STATES, "#{branch_label}.state", errors)
    CompletionGuard::RESOLUTION_METADATA_KEYS.each do |key|
      errors << "#{branch_label}.#{key} must be a non-empty string" unless branch[key].is_a?(String) && !branch[key].strip.empty?
    end
    if branch["state"] == "blocked"
      waits = branch["waiting_for"]
      unless waits.is_a?(Array) && !waits.empty? && waits.all? { |item| item.is_a?(String) && !item.strip.empty? }
        errors << "#{branch_label}.waiting_for must be a non-empty list of reasons when blocked"
      end
    elsif branch.key?("waiting_for")
      errors << "#{branch_label}.waiting_for is only valid when blocked"
    end
    unknown = branch.keys - %w[state actor reason updated_at waiting_for]
    errors << "#{branch_label} has unknown field(s): #{unknown.join(', ')}" unless unknown.empty?
  end

  expected_waits = BranchProjection.branch_waits(data)
  actual_waits = Array(data["waiting_for"]).select { |wait| wait.is_a?(String) && wait.start_with?(BranchProjection::WAIT_PREFIX) }
  errors << "#{label}.waiting_for must contain the current branch waits" unless actual_waits.sort == expected_waits.sort

  if BranchProjection.only_blocked?(data) && !BranchProjection::OVERRIDE_PHASES.include?(data["phase"])
    errors << "#{label}: only blocked branches remain, so task phase must be blocked" unless data["phase"] == "blocked"
    errors << "#{label}.ready must be false while only blocked branches remain" if data["ready"] == true
  elsif data["phase"] == "blocked" && BranchProjection.can_resume?(data)
    errors << "#{label}: blocked task has no remaining branch or task-level wait"
  end
end

# Shape rules for the Phase 1B.1 gate fields (issue #28). Cross-file checks
# against authorization.yaml are in validate_completion_gate_authorizations.
def validate_gate_authorization_fields(gate, glabel, errors)
  bound = gate.key?("requires_authorization")
  if bound
    unless AuthorizationLedger::ACTIONS.include?(gate["requires_authorization"])
      errors << "#{glabel}.requires_authorization must be one of #{AuthorizationLedger::ACTIONS.join(', ')}"
    end
  end

  if gate.key?("authorization_refs")
    refs = gate["authorization_refs"]
    unless refs.is_a?(Array) && refs.all? { |ref| AuthorizationLedger.id_number(ref) }
      errors << "#{glabel}.authorization_refs must be a list of authz-NNN ids"
    end
  end
  if gate.key?("authorization_through") && AuthorizationLedger.id_number(gate["authorization_through"]).nil?
    errors << "#{glabel}.authorization_through must be an authz-NNN id"
  end

  unless bound
    %w[authorization_refs authorization_through].each do |key|
      errors << "#{glabel}.#{key} is only valid on a gate that declares requires_authorization" if gate.key?(key)
    end
    return
  end

  case gate["status"]
  when "na"
    %w[authorization_refs authorization_through].each do |key|
      errors << "#{glabel}.#{key} must be absent when status is na (na is not an authorization waiver)" if gate.key?(key)
    end
  when "pass"
    unless gate["authorization_refs"].is_a?(Array) && !gate["authorization_refs"].empty?
      errors << "#{glabel}.authorization_refs is required (non-empty) when a gate that requires authorization is pass"
    end
    errors << "#{glabel}.authorization_through is required when a gate that requires authorization is pass" unless gate.key?("authorization_through")
  end
end

# Every authorization ref on a bound `pass` gate must resolve in THIS task's
# ledger, match the required action exactly, sit at or below authorization_through
# (numerically), and be valid as of (updated_at, authorization_through).
def validate_completion_gate_authorizations(status, task_dir, errors)
  return unless status.is_a?(Hash) && status["completion_gates"].is_a?(Hash)

  bound = status["completion_gates"].select do |_name, gate|
    gate.is_a?(Hash) && gate.key?("requires_authorization") && gate["status"] == "pass" &&
      AuthorizationLedger::ACTIONS.include?(gate["requires_authorization"]) &&
      gate["authorization_refs"].is_a?(Array) && gate.key?("authorization_through")
  end
  return if bound.empty?

  index = begin
    AuthorizationLedger.load(task_dir)
  rescue AuthorizationLedger::Error => e
    errors << "status.yaml.completion_gates: cannot check authorization refs: #{e.message}"
    return
  end

  bound.each do |name, gate|
    label = "status.yaml.completion_gates.#{name}"
    through = gate["authorization_through"]
    through_number = AuthorizationLedger.id_number(through)
    unless through_number && index.entry?(through)
      errors << "#{label}.authorization_through #{through.inspect} is not an entry in authorization.yaml"
      next
    end
    at = AuthorizationLedger.parse_time(gate["updated_at"])
    gate["authorization_refs"].each do |ref|
      ref_number = AuthorizationLedger.id_number(ref)
      next if ref_number.nil? # shape error already reported

      if ref_number > through_number
        errors << "#{label}.authorization_refs: #{ref} is later than authorization_through #{through}"
      elsif !index.entry?(ref)
        errors << "#{label}.authorization_refs: unknown authorization id '#{ref}' (not in authorization.yaml)"
      elsif at.nil? || !index.valid_grant?(ref, action: gate["requires_authorization"], at: at, through: through)
        errors << "#{label}.authorization_refs: #{ref} is not a valid '#{gate['requires_authorization']}' grant as of " \
                  "#{gate['updated_at']} / #{through} (wrong action, expired, revoked in the snapshot, or not yet granted)"
      end
    end
  end
end

# runs/<task>/authorization.yaml — every integrity rule lives in
# AuthorizationLedger.validate_entries; this only adapts it to the validator.
def validate_authorization(data, label, errors, task_dir = nil)
  unless data.is_a?(Hash)
    errors << "#{label} must be a map"
    return
  end
  %w[task_id authorizations].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end
  if data.key?("task_id")
    if !(data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN))
      errors << "#{label}.task_id must match #{TASK_ID_HINT}"
    elsif task_dir && data["task_id"] != File.basename(File.expand_path(task_dir))
      errors << "#{label}.task_id #{data['task_id']} does not match its directory #{File.basename(File.expand_path(task_dir))}"
    end
  end
  AuthorizationLedger.validate_entries(data.key?("authorizations") ? data["authorizations"] : []).each do |message|
    errors << "#{label}: #{message}"
  end
end

# Every evidence id cited by a gate must resolve in THIS task's evidence.yaml,
# exactly like evidence_refs on role outputs (reuses that resolver).
def validate_completion_gate_evidence(status, task_dir, errors)
  return unless status.is_a?(Hash) && status["completion_gates"].is_a?(Hash)

  refs = status["completion_gates"].values.flat_map do |gate|
    gate.is_a?(Hash) ? Array(gate["evidence_refs"]).select { |ref| ref.is_a?(String) } : []
  end
  return if refs.empty?

  validate_evidence_refs_resolve({ "evidence_refs" => refs.uniq }, "status.yaml.completion_gates", task_dir, errors)
end

def validate_status(data, label, errors, task_dir: nil)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  %w[task_id phase iteration current_agent].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end
  expect_enum(data["phase"], PHASES, "#{label}.phase", errors) if data["phase"]
  expect_enum(data["state"], PHASES, "#{label}.state", errors) if data.key?("state")
  errors << "#{label}.iteration must be a non-negative integer" unless data["iteration"].is_a?(Integer) && data["iteration"] >= 0

  if data.key?("current_agent") && !data["current_agent"].nil?
    expect_enum(data["current_agent"], AGENTS, "#{label}.current_agent", errors)
  end

  expect_string(data["created_at"], "#{label}.created_at", errors) if data.key?("created_at")
  expect_string(data["updated_at"], "#{label}.updated_at", errors) if data.key?("updated_at")
  expect_string(data["decision_applied_at"], "#{label}.decision_applied_at", errors) if data.key?("decision_applied_at")
  expect_boolean(data["ready"], "#{label}.ready", errors) if data.key?("ready")

  if data.key?("blocked_on")
    expect_string_array(data["blocked_on"], "#{label}.blocked_on", errors)
    Array(data["blocked_on"]).each_with_index do |task_id, index|
      next unless task_id.is_a?(String) && !task_id.strip.empty?
      unless task_id.match?(TASK_ID_PATTERN)
        errors << "#{label}.blocked_on[#{index}] must match #{TASK_ID_HINT}"
      end
    end
  end

  expect_string_array(data["waiting_for"], "#{label}.waiting_for", errors) if data.key?("waiting_for")
  validate_carries(data, label, errors)
  validate_waits_on(data, label, errors)
  validate_check_after(data, label, errors)
  validate_hold(data, label, errors)
  validate_question(data, label, errors)
  validate_branches(data, label, errors)
  validate_completion_gates(data, label, errors, task_dir)
  errors.concat(PlanRevisions.stored_errors(data, label))

  # N4: history is the only place transitions are recorded — validate its shape.
  if data.key?("history")
    expect_array(data["history"], "#{label}.history", errors)
    Array(data["history"]).each_with_index do |entry, index|
      if entry.is_a?(Hash)
        %w[phase agent reason].each do |key|
          expect_string(entry[key], "#{label}.history[#{index}].#{key}", errors)
        end
        if entry.key?("defect_class")
          field = "#{label}.history[#{index}].defect_class"
          expect_enum(entry["defect_class"], DEFECT_CLASSES, field, errors)
          unless entry["phase"].to_s.match?(CompletionGuard::CLASSIFIED_REVIEW_PHASE)
            errors << "#{field} requires a passing independent_review transition"
          end
        end
        # Optional: the AI tool that wrote the row; never a role (ADR-0003).
        if entry.key?("operator")
          expect_enum(entry["operator"], CompletionGuard::HISTORY_OPERATORS, "#{label}.history[#{index}].operator", errors)
        end
      else
        errors << "#{label}.history[#{index}] must be a map"
      end
    end
    errors.concat(ReviewObservations.history_errors(data["history"], "#{label}.history", task_dir: task_dir)) if data["history"].is_a?(Array)
  end

  if data.key?("handoff")
    expect_hash(data["handoff"], "#{label}.handoff", errors)
    if data["handoff"].is_a?(Hash)
      expect_enum(data["handoff"]["from"], STATUS_ACTORS, "#{label}.handoff.from", errors)
      expect_enum(data["handoff"]["to"], AGENTS, "#{label}.handoff.to", errors)
      expect_string(data["handoff"]["artifact"], "#{label}.handoff.artifact", errors)
    end
  end

  return unless data.key?("assignment")
  expect_hash(data["assignment"], "#{label}.assignment", errors)
  return unless data["assignment"].is_a?(Hash)

  expect_enum(data["assignment"]["primary"], AGENTS - ["done"], "#{label}.assignment.primary", errors)
  expect_boolean(data["assignment"]["parallel"], "#{label}.assignment.parallel", errors)
end

def validate_meta(data, label, errors, task_dir = nil)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  %w[task_id events].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
    if task_dir && data["task_id"] != File.basename(task_dir)
      errors << "#{label}.task_id must match its task directory"
    end
  end

  expect_string(data["updated_at"], "#{label}.updated_at", errors) if data.key?("updated_at")

  expect_array(data["events"], "#{label}.events", errors) if data.key?("events")
  Array(data["events"]).each_with_index do |event, index|
    expect_hash(event, "#{label}.events[#{index}]", errors)
    next unless event.is_a?(Hash)

    expect_string(event["type"], "#{label}.events[#{index}].type", errors)
    expect_enum(event["agent"], STATUS_ACTORS, "#{label}.events[#{index}].agent", errors)
    expect_string(event["details"], "#{label}.events[#{index}].details", errors)
    expect_string(event["timestamp"], "#{label}.events[#{index}].timestamp", errors)

    event_label = "#{label}.events[#{index}]"
    failure_fields = %w[classification source_history_index evidence_refs invalidates waiting_for recovery]
    if event["type"] == "failure_classified"
      expect_enum(event["classification"], FailureRecovery::CLASSES, "#{event_label}.classification", errors)
      source_index = event["source_history_index"]
      refs = event["evidence_refs"]
      unless (source_index.is_a?(Integer) && source_index >= 0) || (refs.is_a?(Array) && !refs.empty?)
        errors << "#{event_label} needs a source_history_index or evidence_refs"
      end
      if event.key?("source_history_index")
        errors << "#{event_label}.source_history_index must be a non-negative integer" unless source_index.is_a?(Integer) && source_index >= 0
        if task_dir && source_index.is_a?(Integer) && source_index >= 0
          source_path = File.join(task_dir, "status.yaml")
          source_status = begin
            load_yaml(source_path) if File.file?(source_path)
          rescue StandardError => e
            errors << "#{event_label}.source_history_index cannot read status.yaml: #{e.message}"
            nil
          end
          history_entry = Array(source_status.is_a?(Hash) ? source_status["history"] : nil)[source_index]
          unless history_entry.is_a?(Hash) && history_entry["reason"].is_a?(String) && !history_entry["reason"].strip.empty?
            errors << "#{event_label}.source_history_index does not resolve to a status history reason"
          end
        end
      end
      if event.key?("evidence_refs")
        expect_string_array(refs, "#{event_label}.evidence_refs", errors)
        errors << "#{event_label}.evidence_refs must be non-empty" if refs.is_a?(Array) && refs.empty?
        if refs.is_a?(Array)
          errors << "#{event_label}.evidence_refs must be unique" unless refs.uniq == refs
          refs.each_with_index do |ref, ref_index|
            errors << "#{event_label}.evidence_refs[#{ref_index}] must match #{EVIDENCE_ID_HINT}" unless ref.is_a?(String) && ref.match?(EVIDENCE_ID_PATTERN)
          end
        end
        validate_evidence_refs_resolve(event, event_label, task_dir, errors) if task_dir
      end
      recovery = event["recovery"]
      expect_hash(recovery, "#{event_label}.recovery", errors)
      if recovery.is_a?(Hash)
        expected = FailureRecovery.route(event["classification"], recovery["to_agent"])
        errors << "#{event_label}.recovery agent is not allowed for this classification" unless expected
        errors << "#{event_label}.recovery.action must match the classification" if expected && recovery["action"] != expected["action"]
        expect_enum(recovery["from_phase"], PHASES, "#{event_label}.recovery.from_phase", errors)
        expect_enum(recovery["to_phase"], PHASES, "#{event_label}.recovery.to_phase", errors)
        if expected && ![expected["phase"], "blocked"].include?(recovery["to_phase"])
          errors << "#{event_label}.recovery.to_phase is not an allowed route"
        end
        unknown = recovery.keys - %w[action from_phase to_phase to_agent]
        errors << "#{event_label}.recovery has unknown fields: #{unknown.join(', ')}" unless unknown.empty?
      end
      if event["classification"] == "invalid_assumption"
        expect_string_array(event["invalidates"], "#{event_label}.invalidates", errors)
        errors << "#{event_label}.invalidates must be non-empty" if event["invalidates"].is_a?(Array) && event["invalidates"].empty?
      elsif event.key?("invalidates")
        errors << "#{event_label}.invalidates is only valid for invalid_assumption"
      end
      if event["classification"] == "permission_authority"
        expect_string_array(event["waiting_for"], "#{event_label}.waiting_for", errors)
        errors << "#{event_label}.waiting_for must be non-empty" if event["waiting_for"].is_a?(Array) && event["waiting_for"].empty?
      elsif event.key?("waiting_for")
        errors << "#{event_label}.waiting_for is only valid for permission_authority"
      end
      unknown = event.keys - (%w[type agent details timestamp run_id] + failure_fields)
      errors << "#{event_label} has unknown fields: #{unknown.join(', ')}" unless unknown.empty?
    else
      unexpected = event.keys & failure_fields
      errors << "#{event_label} has failure-only fields: #{unexpected.join(', ')}" unless unexpected.empty?
    end

    # Attribution to the run that emitted the event. Absent on events logged
    # outside a dispatch (and on every event predating run identity).
    next unless event.key?("run_id") && !event["run_id"].nil?
    unless event["run_id"].is_a?(String) && event["run_id"].match?(RUN_ID_PATTERN)
      errors << "#{label}.events[#{index}].run_id must match #{RUN_ID_HINT}"
    end
  end
end

# One canonical record per agent execution: runs/<task-id>/run-records/<id>.yaml.
# Identity fields are required but nullable — the harness records what it can
# observe and leaves the rest null rather than guessing. `usage` is optional
# because the Codex/Cursor CLIs do not report token telemetry; a missing usage
# block is a normal run, never an error.
def validate_run_record(data, label, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  (%w[run_id task_id role started_at outcome] + %w[
    completed_at client model_requested model_observed harness_version
    skill_version instruction_sha repo_sha mcp_profile
  ]).each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  match = data["run_id"].is_a?(String) ? RUN_ID_PATTERN.match(data["run_id"]) : nil
  if match.nil?
    errors << "#{label}.run_id must match #{RUN_ID_HINT}"
  else
    errors << "#{label}.run_id must embed task_id (#{data['task_id']})" if data["task_id"] != match[1]
    errors << "#{label}.run_id must embed role (#{data['role']})" if data["role"] != match[2]
  end

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end
  expect_enum(data["role"], RUN_ROLES, "#{label}.role", errors) if data.key?("role")
  expect_string(data["started_at"], "#{label}.started_at", errors) if data.key?("started_at")

  # Nullable identity fields: present-and-null is the contract for "not observable".
  (%w[completed_at] + %w[
    client model_requested model_observed harness_version skill_version
    instruction_sha repo_sha mcp_profile
  ]).each do |key|
    next unless data.key?(key) && !data[key].nil?
    expect_string(data[key], "#{label}.#{key}", errors)
  end

  if data.key?("outcome")
    expect_hash(data["outcome"], "#{label}.outcome", errors)
    if data["outcome"].is_a?(Hash)
      expect_enum(data["outcome"]["status"], RUN_OUTCOME_STATUSES, "#{label}.outcome.status", errors)
      if !data["outcome"]["exit_code"].nil? && !data["outcome"]["exit_code"].is_a?(Integer)
        errors << "#{label}.outcome.exit_code must be an integer or null"
      end
      unless data["outcome"]["validation"].nil?
        expect_enum(data["outcome"]["validation"], RUN_VALIDATION_RESULTS, "#{label}.outcome.validation", errors)
      end
      if data["outcome"].key?("termination")
        expect_enum(data["outcome"]["termination"], RUN_TERMINATIONS, "#{label}.outcome.termination", errors)
        if data["completed_at"].nil? || data["outcome"]["status"] == "running"
          errors << "#{label}.outcome.termination is only valid on a finished run"
        end
      end
    end
  end

  return unless data.key?("usage")

  expect_hash(data["usage"], "#{label}.usage", errors)
  return unless data["usage"].is_a?(Hash)

  data["usage"].each do |key, value|
    unless RUN_USAGE_KEYS.include?(key)
      errors << "#{label}.usage.#{key} is not a known usage field (#{RUN_USAGE_KEYS.join(', ')})"
      next
    end
    next if value.nil?
    errors << "#{label}.usage.#{key} must be a non-negative integer" unless value.is_a?(Integer) && value >= 0
  end
end

# One entry per gated request: runs/<task-id>/preflight.yaml. The invariants
# checked here are the ones that make a record trustworthy AT REST, so a
# hand-edited or fabricated entry cannot claim an outcome its own fields
# contradict: a faulted decision must be a deny, `approval.required` must agree
# with the outcome, and an approval can only ever appear on the released path.
def validate_preflight(data, label, task_dir, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end

  unless data["preflight"].is_a?(Array)
    errors << "#{label}.preflight must be a list"
    return
  end

  seen = {}
  data["preflight"].each_with_index do |entry, i|
    entry_label = "#{label}.preflight[#{i}]"
    expect_hash(entry, entry_label, errors)
    next unless entry.is_a?(Hash)

    %w[id decided_at policy_sha256 input request sensitivity outcome rationale faults approval].each do |key|
      errors << "#{entry_label}.#{key} is required" unless entry.key?(key)
    end

    if entry["id"].is_a?(String) && entry["id"].match?(PREFLIGHT_ID_PATTERN)
      errors << "#{entry_label}.id '#{entry['id']}' is duplicated (ids must be unique within a task)" if seen.key?(entry["id"])
      seen[entry["id"]] = true
    else
      errors << "#{entry_label}.id must match #{PREFLIGHT_ID_HINT}"
    end

    expect_string(entry["decided_at"], "#{entry_label}.decided_at", errors) if entry.key?("decided_at")
    # Shape only. `policy_sha256` is PROVENANCE — it identifies which policy
    # produced the decision so it can be replayed or diffed — and is deliberately
    # NOT recomputed here: the policy legitimately changes after a decision is
    # taken, so a mismatch is history, not corruption. (Contrast evidence
    # artifact_sha256, which IS recomputed, because its artifact must not move.)
    if entry.key?("policy_sha256") && !entry["policy_sha256"].to_s.match?(/\Asha256:[0-9a-f]{64}\z/)
      errors << "#{entry_label}.policy_sha256 must be 'sha256:<64 hex chars>'"
    end
    expect_string(entry["rationale"], "#{entry_label}.rationale", errors) if entry.key?("rationale")
    expect_enum(entry["outcome"], PREFLIGHT_OUTCOMES, "#{entry_label}.outcome", errors) if entry.key?("outcome")

    # Same nullable FK into this task's run-records/ that evidence.yaml carries.
    if entry.key?("run_id") && !entry["run_id"].nil?
      if entry["run_id"].is_a?(String) && entry["run_id"].match?(RUN_ID_PATTERN)
        record_path = File.join(task_dir, "run-records", "#{entry['run_id']}.yaml")
        errors << "#{entry_label}.run_id: unknown run id '#{entry['run_id']}' (no #{record_path})" unless File.file?(record_path)
      else
        errors << "#{entry_label}.run_id must match #{RUN_ID_HINT}, or be null"
      end
    end

    if entry.key?("input")
      expect_hash(entry["input"], "#{entry_label}.input", errors)
      if entry["input"].is_a?(Hash)
        # The untrusted marking is an explicit recorded field, never inferred by
        # a reader from the source name — that is acceptance criterion 1.
        expect_enum(entry["input"]["trust"], PREFLIGHT_TRUST, "#{entry_label}.input.trust", errors)
        expect_string(entry["input"]["source"], "#{entry_label}.input.source", errors)
        expect_string_array(entry["input"]["injection_signals"], "#{entry_label}.input.injection_signals", errors) if entry["input"].key?("injection_signals")
      end
    end

    if entry.key?("request")
      expect_hash(entry["request"], "#{entry_label}.request", errors)
      if entry["request"].is_a?(Hash)
        expect_string(entry["request"]["role"], "#{entry_label}.request.role", errors)
        # Null only on a denied request whose action could not be resolved.
        expect_enum(entry["request"]["action"], PREFLIGHT_ACTIONS, "#{entry_label}.request.action", errors) unless entry["request"]["action"].nil?
        expect_string_array(entry["request"]["paths"], "#{entry_label}.request.paths", errors) if entry["request"].key?("paths")
        expect_boolean(entry["request"]["scope_declared"], "#{entry_label}.request.scope_declared", errors) if entry["request"].key?("scope_declared")
      end
    end

    if entry.key?("sensitivity")
      expect_hash(entry["sensitivity"], "#{entry_label}.sensitivity", errors)
      expect_enum(entry["sensitivity"]["level"], SENSITIVITY_LEVELS, "#{entry_label}.sensitivity.level", errors) if entry["sensitivity"].is_a?(Hash)
    end

    faults = entry["faults"]
    if entry.key?("faults")
      expect_string_array(faults, "#{entry_label}.faults", errors)
      if faults.is_a?(Array) && !faults.empty? && entry["outcome"] != "deny"
        errors << "#{entry_label}: outcome '#{entry['outcome']}' with a non-empty faults list — a decision the gate could not resolve must be 'deny' (fail closed)"
      end
    end

    next unless entry.key?("approval")

    expect_hash(entry["approval"], "#{entry_label}.approval", errors)
    next unless entry["approval"].is_a?(Hash)

    expect_boolean(entry["approval"]["required"], "#{entry_label}.approval.required", errors)
    if entry["approval"]["required"] != (entry["outcome"] == "require_human_approval")
      errors << "#{entry_label}.approval.required must be true exactly when outcome is 'require_human_approval'"
    end
    next if entry["approval"]["granted_by"].nil?

    expect_string(entry["approval"]["granted_by"], "#{entry_label}.approval.granted_by", errors)
    unless entry["outcome"] == "allow_with_deep_review"
      errors << "#{entry_label}.approval.granted_by is only valid on an outcome of 'allow_with_deep_review' " \
                "(an operator approval releases require_human_approval into deep review; it never softens a deny)"
    end
  end
end

# --- GATEWAY EVENTS (issue #19) ----------------------------------------------
# runs/<task>/gateway-events.yaml — the per-task mirror of the gateway's global
# idempotency ledger (runs/_gateway/ledger.yaml, not tracked/validated here: it
# is operational store, not a task artifact). Written by scripts/event-gateway.rb
# ONLY for a delivery that resolved to this task and reached a TERMINAL stage
# (dispatched / dispatch_failed / rejected_preflight) — see docs/event-gateway.md.
GATEWAY_OUTCOMES = %w[dispatched dispatch_failed duplicate rejected_command
                       rejected_identity rejected_preflight rejected_malformed in_progress].freeze
GATEWAY_STAGES = %w[intake command resolve dispatch].freeze
GATEWAY_STAGE_OUTCOMES = %w[accepted rejected resolved pending_mint minted dry_run dispatched failed refused].freeze

def validate_gateway_events(data, label, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end

  unless data["events"].is_a?(Array)
    errors << "#{label}.events must be a list"
    return
  end

  seen = {}
  data["events"].each_with_index do |entry, i|
    entry_label = "#{label}.events[#{i}]"
    expect_hash(entry, entry_label, errors)
    next unless entry.is_a?(Hash)

    %w[delivery_id source received_at outcome stages].each do |key|
      errors << "#{entry_label}.#{key} is required" unless entry.key?(key)
    end

    if entry["delivery_id"].is_a?(String) && !entry["delivery_id"].strip.empty?
      errors << "#{entry_label}.delivery_id is duplicated within this task's ledger mirror" if seen.key?(entry["delivery_id"])
      seen[entry["delivery_id"]] = true
    else
      errors << "#{entry_label}.delivery_id must be a non-empty string"
    end

    expect_string(entry["source"], "#{entry_label}.source", errors) if entry.key?("source")
    expect_enum(entry["outcome"], GATEWAY_OUTCOMES, "#{entry_label}.outcome", errors) if entry.key?("outcome")

    # A mirror entry is only ever written for a TERMINAL outcome — see the
    # header comment. `in_progress` and the pre-task-resolution rejections
    # (rejected_command / rejected_identity / rejected_malformed / duplicate)
    # never reach a task dir, because either no task_id was known yet or the
    # delivery was refused before resolving one.
    if entry.key?("outcome") && !%w[dispatched dispatch_failed rejected_preflight].include?(entry["outcome"])
      errors << "#{entry_label}.outcome '#{entry['outcome']}' must not appear in a per-task mirror " \
                "(only dispatched, dispatch_failed, or rejected_preflight reach runs/<task>/gateway-events.yaml)"
    end

    next unless entry.key?("stages")

    unless entry["stages"].is_a?(Array)
      errors << "#{entry_label}.stages must be a list"
      next
    end

    entry["stages"].each_with_index do |stage, j|
      stage_label = "#{entry_label}.stages[#{j}]"
      expect_hash(stage, stage_label, errors)
      next unless stage.is_a?(Hash)

      expect_enum(stage["stage"], GATEWAY_STAGES, "#{stage_label}.stage", errors) if stage.key?("stage")
      expect_enum(stage["outcome"], GATEWAY_STAGE_OUTCOMES, "#{stage_label}.outcome", errors) if stage.key?("outcome")
      expect_string(stage["at"], "#{stage_label}.at", errors) if stage.key?("at")
    end
  end
end
# --- END GATEWAY EVENTS -------------------------------------------------------

def validate_pm_output(data, label, errors)
  validate_base_output(data, label, errors)
  %w[task scope description acceptance_criteria plan assignment].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  if data["task"].is_a?(Hash)
    expect_string(data["task"]["id"], "#{label}.task.id", errors)
    expect_string(data["task"]["title"], "#{label}.task.title", errors)
    expect_string(data["task"]["short_name"], "#{label}.task.short_name", errors) if data["task"].key?("short_name")
    if data["task"].key?("parent")
      expect_string(data["task"]["parent"], "#{label}.task.parent", errors)
      unless data["task"]["parent"].to_s.match?(TASK_ID_PATTERN)
        errors << "#{label}.task.parent must match #{TASK_ID_HINT}"
      end
    end
    expect_string(data["task"]["epic"], "#{label}.task.epic", errors) if data["task"].key?("epic")
    expect_enum(data["task"]["type"], %w[feature bugfix refactor investigation devops], "#{label}.task.type", errors)
    expect_enum(data["task"]["workstream"], WORKSTREAMS, "#{label}.task.workstream", errors) if data["task"].key?("workstream")
    expect_enum(data["task"]["priority"], %w[low medium high critical], "#{label}.task.priority", errors)
  else
    errors << "#{label}.task must be a map"
  end

  if data["assignment"].is_a?(Hash)
    expect_enum(data["assignment"]["primary"], %w[dev dev-2], "#{label}.assignment.primary", errors)
    expect_boolean(data["assignment"]["parallel"], "#{label}.assignment.parallel", errors)
    expect_string(data["assignment"]["reason"], "#{label}.assignment.reason", errors)
  else
    errors << "#{label}.assignment must be a map"
  end

  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[dev dev-2 free-roam], "#{label}.next_action.agent", errors)
  end

  # Issue #28 Phase 2E: the PM's gate plan (applied by the sync, add-only).
  if data.key?("completion_gates")
    CompletionGuard.plan_gate_errors(data["completion_gates"]).each { |message| errors << "#{label}.#{message}" }
  end
end

def validate_dev_output(data, label, errors)
  validate_base_output(data, label, errors)
  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[reviewer dev-2 free-roam], "#{label}.next_action.agent", errors)
  end
end

def validate_dev_2_output(data, label, errors)
  validate_base_output(data, label, errors)
  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[reviewer free-roam], "#{label}.next_action.agent", errors)
  end
end

def validate_reviewer_output(data, label, errors)
  if data.is_a?(Hash) && data.key?("checks") && !data.key?("build_check")
    errors << "#{label} uses a legacy reviewer format; expected build_check and artifacts per reviewer-output.schema.yaml"
    return
  end

  validate_base_output(data, label, errors)
  expect_enum(data["review_verdict"], %w[approved changes_requested escalate infra_failure], "#{label}.review_verdict", errors)

  if data["build_check"].is_a?(Hash)
    expect_enum(data["build_check"]["compile"], %w[pass fail skipped], "#{label}.build_check.compile", errors)
    expect_enum(data["build_check"]["tests"], %w[pass fail skipped], "#{label}.build_check.tests", errors)
    expect_string(data["build_check"]["details"], "#{label}.build_check.details", errors)
  else
    errors << "#{label}.build_check must be a map"
  end

  if data.key?("transition")
    if data["transition"].is_a?(Hash)
      expect_enum(data["transition"]["from_phase"], %w[review in_review], "#{label}.transition.from_phase", errors)
      expect_enum(data["transition"]["to_phase"], %w[done debugging escalated devops_needed], "#{label}.transition.to_phase", errors)
    else
      errors << "#{label}.transition must be a map"
    end
  end

  # --- issue #12: independent review + risk depth. Both fields are OPTIONAL so
  # every reviewer output written before this contract keeps validating; when
  # present they are shape-checked. The risk FLOOR is enforced against the
  # deterministic classifier in validate_reviewer_policy (it needs the task dir).
  expect_enum(data["risk_level"], RISK_LEVELS, "#{label}.risk_level", errors) if data.key?("risk_level")
  expect_enum(data["defect_class"], DEFECT_CLASSES, "#{label}.defect_class", errors) if data.key?("defect_class")

  return unless data.key?("independent_review")
  if data["independent_review"].is_a?(Hash)
    ir = data["independent_review"]
    expect_string(ir["preliminary_assessment"], "#{label}.independent_review.preliminary_assessment", errors)
    expect_boolean(ir["rationale_reviewed_after"], "#{label}.independent_review.rationale_reviewed_after", errors) if ir.key?("rationale_reviewed_after")
    expect_boolean(ir["assessment_changed"], "#{label}.independent_review.assessment_changed", errors) if ir.key?("assessment_changed")
  else
    errors << "#{label}.independent_review must be a map"
  end
end

# --- issue #12: reviewer evidence policy + risk depth ------------------------
# EVERY rule lives in scripts/review-gate.rb, which the driver also runs — so
# meta.yaml records exactly the set this function blocks on, with no rule that
# exists on only one side. Here the gate's result only becomes ERRORS, and only
# when the gate says `blocking`: under `reviewer.evidence_policy.mode: required`
# on an `approved` verdict (what makes `approved` unreachable without evidence),
# or on a malformed `reviewer:` config in any mode (a gate that cannot classify
# must fail closed, never silently pass).
# Under the default `warn_only` with a valid config this function is silent, so
# the validator's output for every pre-existing run stays byte-identical.
def office_config
  @office_config ||= begin
    profile = ENV["OFFICE_PROFILE"].to_s.strip
    OfficeConfigResolver.new(OFFICE_DIR, profile: profile.empty? ? nil : profile).merged_config
  end
end

def validate_reviewer_policy(data, label, task_dir, errors)
  return unless data.is_a?(Hash)

  result = ReviewGate.evaluate(office_config, task_dir, data)
  result["config_errors"].each do |config_error|
    errors << "office.config.yaml: #{config_error} — the reviewer gate is disabled; fix the config"
  end

  return unless result["blocking"]
  result["gaps"].each do |gap|
    errors << "#{label}: #{gap} [reviewer.evidence_policy.mode=required blocks 'approved']"
  end
end

def validate_debugger_output(data, label, errors)
  validate_base_output(data, label, errors)

  if data["diagnosis"].is_a?(Hash)
    expect_string(data["diagnosis"]["root_cause"], "#{label}.diagnosis.root_cause", errors)
    expect_enum(data["diagnosis"]["confidence"], %w[high medium low], "#{label}.diagnosis.confidence", errors)
    expect_array(data["diagnosis"]["affected_files"], "#{label}.diagnosis.affected_files", errors)
    if data["diagnosis"].key?("defect_class")
      expect_enum(data["diagnosis"]["defect_class"], DEFECT_CLASSES, "#{label}.diagnosis.defect_class", errors)
    end
  else
    errors << "#{label}.diagnosis must be a map"
  end

  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[dev reviewer free-roam], "#{label}.next_action.agent", errors)
  end
end

def validate_devops_output(data, label, errors)
  validate_base_output(data, label, errors)
  expect_array(data["infra_checks"], "#{label}.infra_checks", errors)
  Array(data["infra_checks"]).each_with_index do |check, i|
    expect_hash(check, "#{label}.infra_checks[#{i}]", errors)
    next unless check.is_a?(Hash)
    expect_string(check["check"], "#{label}.infra_checks[#{i}].check", errors)
    expect_enum(check["result"], %w[pass fail], "#{label}.infra_checks[#{i}].result", errors)
    expect_string(check["details"], "#{label}.infra_checks[#{i}].details", errors)
  end

  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[reviewer done free-roam], "#{label}.next_action.agent", errors)
  end
end

def validate_free_roam_output(data, label, errors)
  validate_base_output(data, label, errors)

  if data["decision"].is_a?(Hash)
    expect_enum(data["decision"]["action"], %w[fix split reroute abort], "#{label}.decision.action", errors)
    expect_string(data["decision"]["details"], "#{label}.decision.details", errors)
    if data["decision"].key?("sub_tasks")
      expect_array(data["decision"]["sub_tasks"], "#{label}.decision.sub_tasks", errors)
      Array(data["decision"]["sub_tasks"]).each_with_index do |sub_task, i|
        expect_hash(sub_task, "#{label}.decision.sub_tasks[#{i}]", errors)
        next unless sub_task.is_a?(Hash)
        expect_string(sub_task["id"], "#{label}.decision.sub_tasks[#{i}].id", errors)
        expect_string(sub_task["title"], "#{label}.decision.sub_tasks[#{i}].title", errors)
        expect_enum(sub_task["assigned_agent"], %w[dev dev-2], "#{label}.decision.sub_tasks[#{i}].assigned_agent", errors)
      end
    end
  else
    errors << "#{label}.decision must be a map"
  end

  if data["next_action"].is_a?(Hash)
    expect_enum(data["next_action"]["agent"], %w[dev dev-2 reviewer debugger devops pm done], "#{label}.next_action.agent", errors)
  end
end

def validate_output_file(path, errors)
  data = load_yaml(path)
  label = File.basename(path)
  case label
  when "pm-output.yaml"
    validate_pm_output(data, label, errors)
  when "dev-output.yaml"
    validate_dev_output(data, label, errors)
  when "dev-2-output.yaml"
    validate_dev_2_output(data, label, errors)
  when "reviewer-output.yaml"
    validate_reviewer_output(data, label, errors)
  when "debugger-output.yaml"
    validate_debugger_output(data, label, errors)
  when "devops-output.yaml"
    validate_devops_output(data, label, errors)
  when "free-roam-output.yaml"
    validate_free_roam_output(data, label, errors)
  when "knowledge-capture-output.yaml"
    validate_knowledge_capture(data, label, errors)
    validate_knowledge_provenance(data, label, File.dirname(path), errors)
  else
    validate_base_output(data, label, errors)
  end

  validate_evidence_refs_resolve(data, label, File.dirname(path), errors)
  # issue #12: reviewer-only gate; needs the task dir, so it runs here.
  validate_reviewer_policy(data, label, File.dirname(path), errors) if label == "reviewer-output.yaml"
rescue => e
  errors << e.message
end

DECISION_ACTIONS = %w[approve request_changes escalate reject].freeze
DECISION_VERDICTS = %w[approved changes_requested escalate infra_failure].freeze

CAPTURE_TYPES = %w[decision lesson concept flow project_note inbox].freeze
CAPTURE_ACTIONS = %w[create_note update_note add_to_inbox skip].freeze

# Suggest-only knowledge-base capture proposal produced by the knowledge-capturer
# agent / knowledge-capture workflow. Mirrors
# schemas/knowledge-capture-output.schema.json; kept as a shape check (no JSON
# Schema gem) to match the rest of this validator. The two invariants that keep
# the contract honest are enforced explicitly: at least one source, and
# requires_human_review must stay true (no auto-write path).
def validate_knowledge_capture(data, label, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  %w[task_id capture_type target_repo target_note summary sources recommended_action requires_human_review note_patch].each do |key|
    errors << "#{label}.#{key} is required" unless data.key?(key)
  end

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end
  expect_enum(data["capture_type"], CAPTURE_TYPES, "#{label}.capture_type", errors) if data.key?("capture_type")
  if data.key?("target_repo") && data["target_repo"] != "knowledge-base"
    errors << "#{label}.target_repo must be \"knowledge-base\""
  end
  expect_string(data["target_note"], "#{label}.target_note", errors) if data.key?("target_note")
  expect_string(data["summary"], "#{label}.summary", errors) if data.key?("summary")
  if data.key?("sources")
    expect_string_array(data["sources"], "#{label}.sources", errors)
    errors << "#{label}.sources must list at least one source" if data["sources"].is_a?(Array) && data["sources"].empty?
  end
  expect_enum(data["recommended_action"], CAPTURE_ACTIONS, "#{label}.recommended_action", errors) if data.key?("recommended_action")
  if data.key?("requires_human_review") && data["requires_human_review"] != true
    errors << "#{label}.requires_human_review must be true (capture output is suggest-only)"
  end
  # note_patch may be an empty string (e.g. a recorded skip), so allow "" but require a string.
  if data.key?("note_patch") && !data["note_patch"].is_a?(String)
    errors << "#{label}.note_patch must be a string"
  end
end

# --- knowledge provenance & stale-evidence invalidation (issue #15) ---------
#
# Two additions, both OPTIONAL and both inert on every run that predates them:
#
#   1. knowledge-capture-output.yaml may carry a `provenance:` block naming the
#      task / run / evidence the captured claim rests on. Field names and the
#      freshness vocabulary are consumed VERBATIM from the canonical vault
#      contract (knowledge-base "Knowledge Base/Provenance And Freshness.md") so
#      the block survives promotion into a note's frontmatter untransformed.
#      No provenance block at all reads as `unknown`, never as a rejection.
#
#   2. runs/<task-id>/evidence-freshness.yaml is an append-only ledger of
#      operator marks that degrade a piece of evidence. It is the ONLY thing
#      that can move evidence out of the unmarked default — there is no clock
#      and no HEAD comparison here. `repo_sha` stays provenance, not liveness
#      (see docs/evidence-contract.md); EVIDENCE_STRICT_SHA=1 remains the only
#      opt-in sha check and this feature does not touch it.
#
# The one enforcement: a capture output may not declare `freshness: current`
# while citing evidence a mark has degraded. Everything else about the record is
# left alone — degraded knowledge is surfaced, never deleted or hidden.
# Docs: docs/knowledge-provenance.md   Schema: schemas/evidence-freshness.schema.yaml
FRESHNESS_STATES = %w[current unknown maybe_stale stale invalid historical].freeze
FRESHNESS_MARK_STATES = %w[maybe_stale stale invalid].freeze
FRESHNESS_CONFIDENCE = %w[high medium low].freeze
PROVENANCE_KEYS = %w[freshness verified_at task_id run_id evidence_refs repo_origin repo_sha confidence].freeze
VERIFIED_AT_PATTERN = /^\d{4}-\d{2}-\d{2}$/.freeze
PROV_REPO_SHA_PATTERN = /^(?:[0-9a-f]{40}|unknown)$/.freeze

# runs/<task-id>/evidence-freshness.yaml — written only by
# scripts/mark-evidence-stale.rb. Absent on every task that never marked
# anything, which is the overwhelming majority; absence is not an error.
def validate_evidence_freshness(data, label, task_dir, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  if data["task_id"]
    errors << "#{label}.task_id must match #{TASK_ID_HINT}" unless data["task_id"].is_a?(String) && data["task_id"].match?(TASK_ID_PATTERN)
  end

  unless data["marks"].is_a?(Array)
    errors << "#{label}.marks must be a list"
    return
  end

  known = known_evidence_ids(task_dir)

  data["marks"].each_with_index do |mark, i|
    mark_label = "#{label}.marks[#{i}]"
    expect_hash(mark, mark_label, errors)
    next unless mark.is_a?(Hash)

    %w[evidence_id state marked_at marked_by reason].each do |key|
      errors << "#{mark_label}.#{key} is required" unless mark.key?(key)
    end

    # A mark names evidence of THIS task — ev-NNN ids are task-scoped, so a
    # dangling id fails exactly as a dangling evidence_refs id does.
    if mark.key?("evidence_id")
      if mark["evidence_id"].is_a?(String) && mark["evidence_id"].match?(EVIDENCE_ID_PATTERN)
        unless known.include?(mark["evidence_id"])
          errors << "#{mark_label}.evidence_id: unknown evidence id '#{mark['evidence_id']}' (not in evidence.yaml)"
        end
      else
        errors << "#{mark_label}.evidence_id must match #{EVIDENCE_ID_HINT}"
      end
    end

    # Only degrading states are markable. There is deliberately no `current`
    # mark: re-verification produces a NEW evidence record, it does not rewrite
    # the standing of an old one.
    expect_enum(mark["state"], FRESHNESS_MARK_STATES, "#{mark_label}.state", errors) if mark.key?("state")
    expect_string(mark["marked_at"], "#{mark_label}.marked_at", errors) if mark.key?("marked_at")
    expect_string(mark["marked_by"], "#{mark_label}.marked_by", errors) if mark.key?("marked_by")
    if mark.key?("reason")
      expect_string(mark["reason"], "#{mark_label}.reason", errors)
      errors << "#{mark_label}.reason must say why (a mark with no reason is not reviewable)" if mark["reason"].is_a?(String) && mark["reason"].strip.empty?
    end

    next unless mark.key?("run_id") && !mark["run_id"].nil?

    if mark["run_id"].is_a?(String) && mark["run_id"].match?(RUN_ID_PATTERN)
      record_path = File.join(task_dir, "run-records", "#{mark['run_id']}.yaml")
      errors << "#{mark_label}.run_id: unknown run id '#{mark['run_id']}' (no #{record_path})" unless File.file?(record_path)
    else
      errors << "#{mark_label}.run_id must match #{RUN_ID_HINT}, or be null"
    end
  end
end

def known_evidence_ids(task_dir)
  path = File.join(task_dir, "evidence.yaml")
  return [] unless File.exist?(path)

  ledger = load_yaml(path)
  (ledger.is_a?(Hash) ? Array(ledger["evidence"]) : []).map { |e| e["id"] if e.is_a?(Hash) }.compact
rescue StandardError
  []
end

# The mark that is in force for each evidence id: last write wins, because the
# ledger is append-only history and a later operator judgment supersedes an
# earlier one. Pure function of the file — no repo I/O, no clock.
def evidence_freshness_marks(task_dir)
  path = File.join(task_dir, "evidence-freshness.yaml")
  return {} unless File.exist?(path)

  doc = load_yaml(path)
  return {} unless doc.is_a?(Hash) && doc["marks"].is_a?(Array)

  doc["marks"].each_with_object({}) do |mark, acc|
    next unless mark.is_a?(Hash) && mark["evidence_id"].is_a?(String)
    next unless FRESHNESS_MARK_STATES.include?(mark["state"])
    acc[mark["evidence_id"]] = mark
  end
rescue StandardError
  {}
end

def validate_knowledge_provenance(data, label, task_dir, errors)
  return unless data.is_a?(Hash) && data.key?("provenance")

  prov = data["provenance"]
  expect_hash(prov, "#{label}.provenance", errors)
  return unless prov.is_a?(Hash)

  (prov.keys - PROVENANCE_KEYS).each do |key|
    errors << "#{label}.provenance.#{key} is not a provenance field (allowed: #{PROVENANCE_KEYS.join(', ')})"
  end

  expect_enum(prov["freshness"], FRESHNESS_STATES, "#{label}.provenance.freshness", errors) if prov.key?("freshness")

  if prov.key?("verified_at")
    unless prov["verified_at"].to_s.match?(VERIFIED_AT_PATTERN)
      errors << "#{label}.provenance.verified_at must be YYYY-MM-DD (the day the claim was actually re-checked)"
    end
  end

  # The block mirrors the vault's, which repeats task_id so a promoted note is
  # self-contained. Here the output already carries one, so the two must agree.
  if prov.key?("task_id") && prov["task_id"] != data["task_id"]
    errors << "#{label}.provenance.task_id '#{prov['task_id']}' must equal #{label}.task_id '#{data['task_id']}'"
  end
  effective_task = prov["task_id"] || data["task_id"]

  if prov.key?("run_id") && !prov["run_id"].nil?
    if prov["run_id"].is_a?(String) && (m = RUN_ID_PATTERN.match(prov["run_id"]))
      if effective_task.is_a?(String) && m[1] != effective_task
        errors << "#{label}.provenance.run_id embeds task '#{m[1]}' but the output is for '#{effective_task}'"
      end
    else
      errors << "#{label}.provenance.run_id must match #{RUN_ID_HINT}, or be null"
    end
  end

  refs = []
  if prov.key?("evidence_refs")
    expect_string_array(prov["evidence_refs"], "#{label}.provenance.evidence_refs", errors)
    if prov["evidence_refs"].is_a?(Array)
      known = known_evidence_ids(task_dir)
      prov["evidence_refs"].each_with_index do |ref, i|
        next unless ref.is_a?(String)
        if ref.match?(EVIDENCE_ID_PATTERN)
          refs << ref
          errors << "#{label}.provenance.evidence_refs: unknown evidence id '#{ref}' (not in evidence.yaml)" unless known.include?(ref)
        else
          errors << "#{label}.provenance.evidence_refs[#{i}] must match #{EVIDENCE_ID_HINT}"
        end
      end
    end
  end

  if prov.key?("repo_origin") && !prov["repo_origin"].nil?
    unless prov["repo_origin"].is_a?(String) && prov["repo_origin"].match?(REPO_ORIGIN_PATTERN)
      errors << "#{label}.provenance.repo_origin must be #{REPO_ORIGIN_HINT}"
    end
  end

  if prov.key?("repo_sha") && !prov["repo_sha"].to_s.match?(PROV_REPO_SHA_PATTERN)
    errors << "#{label}.provenance.repo_sha must be a 40-hex commit sha, or \"unknown\""
  end

  if prov.key?("confidence")
    expect_enum(prov["confidence"], FRESHNESS_CONFIDENCE, "#{label}.provenance.confidence", errors)
    # Vault rule, verbatim: confidence describes the check, so it may only be
    # recorded when there IS a check behind it.
    earned = prov["verified_at"] && (prov["run_id"] || (prov["evidence_refs"].is_a?(Array) && !prov["evidence_refs"].empty?))
    unless earned
      errors << "#{label}.provenance.confidence requires verified_at plus run_id or evidence_refs (omit it when no check backs the claim)"
    end
  end

  # The invalidation rule. Conservative by design and deliberately narrow: a
  # degraded source makes the claim POTENTIALLY stale, so only the positive
  # assertion `current` is refused. `unknown` (including an absent freshness
  # key), `maybe_stale`, `stale` and `invalid` all pass, and `historical` is
  # exempt because a note that records the past on purpose never goes stale.
  return unless prov["freshness"] == "current"

  marks = evidence_freshness_marks(task_dir)
  degraded = refs.map { |ref| marks[ref] }.compact
  return if degraded.empty?

  cited = degraded.map { |m| "#{m['evidence_id']} (#{m['state']})" }.join(", ")
  errors << "#{label}.provenance.freshness is 'current' but it cites evidence marked in " \
            "evidence-freshness.yaml: #{cited}. Declare maybe_stale (or stale/invalid) until the " \
            "claim is re-checked. Do not delete the capture — degraded knowledge stays discoverable."
end

def validate_decision(data, label, errors)
  expect_hash(data, label, errors)
  return unless data.is_a?(Hash)

  expect_string(data["task_id"], "#{label}.task_id", errors)
  expect_array(data["decisions"], "#{label}.decisions", errors)
  Array(data["decisions"]).each_with_index do |entry, i|
    expect_hash(entry, "#{label}.decisions[#{i}]", errors)
    next unless entry.is_a?(Hash)
    expect_enum(entry["decision"], DECISION_ACTIONS, "#{label}.decisions[#{i}].decision", errors)
    expect_string(entry["actor"], "#{label}.decisions[#{i}].actor", errors)
    expect_string(entry["decided_at"], "#{label}.decisions[#{i}].decided_at", errors)
    if entry.key?("against_verdict") && !entry["against_verdict"].nil?
      expect_enum(entry["against_verdict"], DECISION_VERDICTS, "#{label}.decisions[#{i}].against_verdict", errors)
    end
  end
end

# --- OWNERSHIP (docs/task-ownership.md) --------------------------------------
# runs/<task-id>/ownership.yaml is ADDITIVE: absent means the task is
# ungoverned and validates exactly as it always did. Present means it must be
# coherent — an unreadable ownership record refuses status writes at runtime,
# so a malformed one is a wedged task, not a cosmetic problem.
OWNERSHIP_MODES = %w[exclusive shared].freeze
OWNERSHIP_END_REASONS = %w[released reclaimed superseded].freeze

def validate_ownership(data, label, errors)
  return errors << "#{label}: must be a mapping" unless data.is_a?(Hash)

  expect_string(data["task_id"], "#{label}.task_id", errors)
  unless data["epoch"].is_a?(Integer) && data["epoch"] >= 0
    errors << "#{label}.epoch must be a non-negative integer (the fencing token)"
  end

  holder = data["holder"]
  if holder && !holder.is_a?(Hash)
    errors << "#{label}.holder must be a mapping or null"
  elsif holder
    expect_string(holder["run_id"], "#{label}.holder.run_id", errors)
    expect_enum(holder["mode"], OWNERSHIP_MODES, "#{label}.holder.mode", errors)
    %w[acquired_at renewed_at lease_expires_at].each do |key|
      value = holder[key].to_s
      unless value.match?(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/)
        errors << "#{label}.holder.#{key} must be ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ)"
      end
    end
  end

  return unless data.key?("history")

  return errors << "#{label}.history must be an array" unless data["history"].is_a?(Array)

  data["history"].each_with_index do |entry, index|
    next errors << "#{label}.history[#{index}] must be a mapping" unless entry.is_a?(Hash)

    expect_string(entry["run_id"], "#{label}.history[#{index}].run_id", errors)
    expect_enum(entry["ended_by"], OWNERSHIP_END_REASONS, "#{label}.history[#{index}].ended_by", errors)
  end
end
# --- END OWNERSHIP -----------------------------------------------------------

# --- TASK INPUT INTEGRITY (docs/task-input-integrity.md, issue #22) ----------
# runs/<task-id>/task-input-integrity.yaml is ADDITIVE, same as ownership.yaml:
# absent means no dispatch has recorded a tampering check yet (feature
# disabled, or no runner subprocess has completed since it was added) and the
# task validates exactly as before. Present means every recorded check must be
# structurally coherent — schemas/task-input-integrity.schema.yaml documents
# the same shape.
TII_VERDICTS = %w[ok tampered].freeze
TII_MISMATCH_KINDS = %w[deleted appeared modified unreadable truncated rewritten malformed].freeze

def validate_task_input_integrity(data, label, errors)
  return errors << "#{label}: must be a mapping" unless data.is_a?(Hash)

  expect_string(data["task_id"], "#{label}.task_id", errors)
  return errors << "#{label}.checks must be an array" unless data["checks"].is_a?(Array)

  data["checks"].each_with_index do |entry, index|
    next errors << "#{label}.checks[#{index}] must be a mapping" unless entry.is_a?(Hash)

    prefix = "#{label}.checks[#{index}]"
    expect_enum(entry["agent"], AGENTS, "#{prefix}.agent", errors)
    expect_enum(entry["verdict"], TII_VERDICTS, "#{prefix}.verdict", errors)
    unless [true, false].include?(entry["enabled"])
      errors << "#{prefix}.enabled must be true or false"
    end
    unless entry["mismatches"].is_a?(Array)
      errors << "#{prefix}.mismatches must be an array (empty when verdict is ok)"
      next
    end
    if entry["verdict"] == "ok" && !entry["mismatches"].empty?
      errors << "#{prefix}: verdict is 'ok' but mismatches is non-empty"
    end
    if entry["verdict"] == "tampered" && entry["mismatches"].empty?
      errors << "#{prefix}: verdict is 'tampered' but mismatches is empty"
    end
    entry["mismatches"].each_with_index do |m, m_index|
      next errors << "#{prefix}.mismatches[#{m_index}] must be a mapping" unless m.is_a?(Hash)

      expect_string(m["path"], "#{prefix}.mismatches[#{m_index}].path", errors)
      expect_enum(m["kind"], TII_MISMATCH_KINDS, "#{prefix}.mismatches[#{m_index}].kind", errors)
    end
  end
end
# --- END TASK INPUT INTEGRITY -------------------------------------------------

def validate_task_dir(task_dir, errors)
  status_file = File.join(task_dir, "status.yaml")
  if File.exist?(status_file)
    status_data = load_yaml(status_file)
    validate_status(status_data, "status.yaml", errors, task_dir: task_dir)
    validate_completion_gate_evidence(status_data, task_dir, errors)
    validate_completion_gate_authorizations(status_data, task_dir, errors)
  else
    errors << "#{task_dir}: missing status.yaml"
  end

  meta_file = File.join(task_dir, "meta.yaml")
  validate_meta(load_yaml(meta_file), "meta.yaml", errors, task_dir) if File.exist?(meta_file)

  Dir.glob(File.join(task_dir, "*-output.yaml")).sort.each do |path|
    validate_output_file(path, errors)
  end

  Dir.glob(File.join(task_dir, "run-records", "*.yaml")).sort.each do |path|
    label = File.join("run-records", File.basename(path))
    record = load_yaml(path)
    validate_run_record(record, label, errors)
    if record.is_a?(Hash) && record["run_id"].is_a?(String) && record["run_id"] != File.basename(path, ".yaml")
      errors << "#{label}: filename must be <run_id>.yaml"
    end
  end

  ownership_file = File.join(task_dir, "ownership.yaml")
  validate_ownership(load_yaml(ownership_file), "ownership.yaml", errors) if File.exist?(ownership_file)

  decision_file = File.join(task_dir, "decision.yaml")
  validate_decision(load_yaml(decision_file), "decision.yaml", errors) if File.exist?(decision_file)

  preflight_file = File.join(task_dir, "preflight.yaml")
  validate_preflight(load_yaml(preflight_file), "preflight.yaml", task_dir, errors) if File.exist?(preflight_file)

  gateway_events_file = File.join(task_dir, "gateway-events.yaml")
  validate_gateway_events(load_yaml(gateway_events_file), "gateway-events.yaml", errors) if File.exist?(gateway_events_file)

  authorization_file = File.join(task_dir, AuthorizationLedger::FILENAME)
  if File.exist?(authorization_file)
    begin
      validate_authorization(load_yaml(authorization_file), "authorization.yaml", errors, task_dir)
    rescue StandardError => e
      errors << "authorization.yaml: #{e.message}"
    end
  end

  evidence_file = File.join(task_dir, "evidence.yaml")
  if File.exist?(evidence_file)
    begin
      validate_evidence(load_yaml(evidence_file), "evidence.yaml", task_dir, errors)
    rescue => e
      errors << e.message
    end
  end

  # issue #22 — absent on every task that never completed a runner dispatch
  # with the feature enabled; absence is normal.
  tii_file = File.join(task_dir, "task-input-integrity.yaml")
  validate_task_input_integrity(load_yaml(tii_file), "task-input-integrity.yaml", errors) if File.exist?(tii_file)

  # issue #15 — absent on every task that never marked evidence; absence is normal.
  freshness_file = File.join(task_dir, "evidence-freshness.yaml")
  if File.exist?(freshness_file)
    begin
      validate_evidence_freshness(load_yaml(freshness_file), "evidence-freshness.yaml", task_dir, errors)
    rescue => e
      errors << e.message
    end
  end

  return unless File.exist?(status_file)

  status = load_yaml(status_file)
  if status.is_a?(Hash) && status["state"] && status["phase"] && status["state"] != status["phase"]
    errors << "status.yaml.state must match status.yaml.phase when both are present"
  end

  # A `blocked` task must say WHAT it is waiting on, otherwise the phase is
  # incoherent (blocked on nothing). This also stops finished work from sitting
  # in `blocked`: completed work awaiting a human merge/review is `in_review`
  # (then `done` once merged), and `blocked` is reserved for genuinely stuck /
  # dependency-gated tasks. The message carries the convention so any runner
  # agent — regardless of which AI executes it — learns it on the spot.
  if status.is_a?(Hash) && [status["phase"], status["state"]].include?("blocked")
    blocked_on = Array(status["blocked_on"]).reject { |x| x.to_s.strip.empty? }
    waiting_for = Array(status["waiting_for"]).reject { |x| x.to_s.strip.empty? }
    if blocked_on.empty? && waiting_for.empty?
      errors << "status.yaml: phase/state 'blocked' requires a non-empty blocked_on or " \
                "waiting_for (blocked must name what it is waiting on). Finished work " \
                "awaiting a human merge/review is 'in_review' (then 'done' once merged), " \
                "not 'blocked'."
    end
  end
end

target = ARGV[0]
if target.nil? || target.strip.empty?
  warn "Usage: ruby ai-dev-office/validate-yaml.rb <TASK_ID | path-to-task-dir | path-to-yaml>"
  exit 1
end

# Pre-schema runs (2026-06) that predate current_agent and the output
# contracts. Frozen by operator decision 2026-10-18: these ids are never
# reused, so whole-dir validation skips them. Never add a live task here.
LEGACY_UNVALIDATED_TASKS = %w[
  TASK-001 TASK-002 TASK-003 TASK-004 TASK-005 TASK-006 TASK-007 TASK-008 TASK-009
  TASK-PKG-001 TASK-PKG-002 TASK-PKG-003
].freeze
legacy_id = File.basename(File.expand_path(target))
if LEGACY_UNVALIDATED_TASKS.include?(legacy_id) &&
   (!File.exist?(target) || File.directory?(target))
  puts "Validation skipped: #{legacy_id} (legacy pre-schema run)"
  exit 0
end

target_path =
  if File.exist?(target)
    File.expand_path(target)
  else
    File.expand_path(File.join(RUNS_DIR, target))
  end

errors = []

if File.directory?(target_path)
  validate_task_dir(target_path, errors)
elsif File.file?(target_path)
  basename = File.basename(target_path)
  if basename == "status.yaml"
    status_dir = File.dirname(target_path)
    status_data = load_yaml(target_path)
    validate_status(status_data, basename, errors, task_dir: status_dir)
    validate_completion_gate_evidence(status_data, status_dir, errors)
    validate_completion_gate_authorizations(status_data, status_dir, errors)
    # A bound gate of any status (na/pending included) also validates the
    # sibling ledger, so by-file and by-directory verdicts agree.
    gates = status_data.is_a?(Hash) ? status_data["completion_gates"] : nil
    sibling_ledger = File.join(status_dir, AuthorizationLedger::FILENAME)
    if gates.is_a?(Hash) && gates.values.any? { |g| g.is_a?(Hash) && g.key?("requires_authorization") } &&
       File.exist?(sibling_ledger)
      begin
        validate_authorization(load_yaml(sibling_ledger), "authorization.yaml", errors, status_dir)
      rescue StandardError => e
        errors << "authorization.yaml: #{e.message}"
      end
    end
  elsif basename == AuthorizationLedger::FILENAME
    begin
      validate_authorization(load_yaml(target_path), basename, errors, File.dirname(target_path))
    rescue StandardError => e
      errors << "#{basename}: #{e.message}"
    end
  elsif basename == "meta.yaml"
    validate_meta(load_yaml(target_path), basename, errors, File.dirname(target_path))
  elsif basename == "decision.yaml"
    validate_decision(load_yaml(target_path), basename, errors)
  elsif basename == "ownership.yaml"
    validate_ownership(load_yaml(target_path), basename, errors)
  elsif basename == "task-input-integrity.yaml" # issue #22
    validate_task_input_integrity(load_yaml(target_path), basename, errors)
  elsif basename == "evidence.yaml"
    validate_evidence(load_yaml(target_path), basename, File.dirname(target_path), errors)
  elsif basename == "evidence-freshness.yaml" # issue #15
    validate_evidence_freshness(load_yaml(target_path), basename, File.dirname(target_path), errors)
  elsif basename == "preflight.yaml"
    validate_preflight(load_yaml(target_path), basename, File.dirname(target_path), errors)
  elsif basename == "gateway-events.yaml" # issue #19
    validate_gateway_events(load_yaml(target_path), basename, errors)
  elsif File.basename(File.dirname(target_path)) == "run-records"
    validate_run_record(load_yaml(target_path), basename, errors)
  else
    validate_output_file(target_path, errors)
  end
else
  warn "Target not found: #{target}"
  exit 1
end

if errors.empty?
  puts "Validation passed: #{target}"
  exit 0
end

warn "Validation failed: #{target}"
errors.each { |error| warn " - #{error}" }
exit 1
