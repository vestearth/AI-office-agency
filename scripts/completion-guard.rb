#!/usr/bin/env ruby
# frozen_string_literal: true

# Completion gates (issue #28, Phase 1A + 1B.1) — the one place that answers
# "may this task transition to `done` now?".
#
# A task opts in by declaring `completion_gates` in status.yaml. A gate that is
# present is REQUIRED (there is no `required:` flag). A gate is resolved only
# when its status is `pass` or `na` (with actor, reason and updated_at);
# `pending` — and anything the guard cannot read — blocks `done`. Tasks with no
# `completion_gates` key are unaffected.
#
# Phase 1B.1: a gate that carries the key `requires_authorization` is BOUND to
# an authorization. Such a gate is resolved only when
#   * `pass`: it cites `authorization_refs` that are grants in the task's
#     authorization ledger, matching the required action EXACTLY, and valid as
#     of the gate's own recorded (updated_at, authorization_through) — never
#     "now" and never the ledger's current tail (see
#     scripts/authorization-ledger.rb); or
#   * `na`: it carries no authorization refs (`na` is not a waiver).
# An ABSENT authorization.yaml is an empty ledger: a bound `pass` is then
# unresolved (no ref can resolve) and a bound `na` is unaffected. A ledger that
# cannot be loaded (unreadable, corrupt, integrity-violating, wrong root shape)
# — or `authorizations: nil` — leaves EVERY bound gate unresolved, `na`
# included (fail closed).
# Unbound gates never read the ledger.
#
# Every writer that can produce `done` calls can_transition_to_done_in, and the
# stored-state validator calls it too (defense in depth). Do not copy this
# logic into a writer.
#
# This file is a library: it has no CLI and is safe to `require`.

require "yaml"
require "date"
require "time"
require_relative "authorization-ledger"
require_relative "review-observations"

module CompletionGuard
  GATE_STATUSES = %w[pending pass na].freeze
  GATE_NAME_PATTERN = /\A[a-z][a-z0-9_]*\z/.freeze
  RESOLVED_STATUSES = %w[pass na].freeze
  # A pass/na gate must carry these (non-empty strings) to count as resolved.
  # validate-yaml.rb reads the same constant; schemas/status.schema.yaml pins it.
  RESOLUTION_METADATA_KEYS = %w[actor reason updated_at].freeze
  # Phase 1C: a declared branch is complete only at done/na. Branch state is
  # independent of task phase; one blocked branch never blocks a ready sibling.
  BRANCH_STATES = %w[ready blocked done na].freeze
  BRANCH_TERMINAL_STATES = %w[done na].freeze
  BRANCH_NAME_PATTERN = GATE_NAME_PATTERN
  # Phase 2C: the keys of a gate's `ran` record and the shape of its url.
  RAN_KEYS = %w[by ref url].freeze
  RAN_URL_PATTERN = %r{\Ahttps://\S+\z}.freeze
  # Slice 0B: the only history rows that may carry `defect_class`, a passing
  # independent_review transition (the gate_history_row phase). validate-yaml.rb
  # and learning-collector.rb both read it (docs/workflow-learning.md).
  CLASSIFIED_REVIEW_PHASE = /\Agate independent_review: (?:pending|na|pass) -> pass\z/.freeze
  # Exit code a status writer uses when the guard refuses `done`. Distinct from
  # 3 (malformed output -> validation_failed) on purpose: a legitimate wait for
  # runtime acceptance is not a validation defect.
  COMPLETION_BLOCKED = 5
  # Mirrors validate-yaml.rb STATUS_ACTORS (meta.yaml event `agent` enum).
  STATUS_ACTORS = %w[pm dev dev-2 reviewer debugger devops free-roam done orchestrator].freeze
  # history[].operator: the AI tool whose work wrote a history row (ADR-0003
  # operator axis; the role stays in `agent`). validate-yaml.rb reads the same
  # constant; schemas/status.schema.yaml pins it.
  HISTORY_OPERATORS = %w[claude codex cursor antigravity copilot].freeze
  # Runner names (office.config.yaml runner_selector) that are not operator names.
  OPERATOR_ALIASES = { "cursor-agent" => "cursor" }.freeze
  # The marker each harness sets on the shells it spawns. A child inherits its
  # parent's markers, so the innermost harness is checked first: conductors
  # (Claude, Codex) delegate to Cursor, and Claude to Codex (the codex plugin).
  OPERATOR_MARKERS = [%w[CURSOR_AGENT cursor], %w[CODEX_THREAD_ID codex], %w[CLAUDECODE claude]].freeze

  Verdict = Struct.new(:allowed, :unresolved)

  module_function

  # status is the parsed status.yaml Hash; `authorizations` is an
  # AuthorizationLedger::Index or nil. Returns a Verdict; `unresolved` is a
  # sorted Array of gate names and branch:<name> labels (or the malformed key
  # itself — fail closed). With no bound gate, `authorizations` is ignored.
  def can_transition_to_done(status, authorizations: nil)
    return Verdict.new(true, []) unless status.is_a?(Hash)

    unresolved = []
    if status.key?("completion_gates")
      gates = status["completion_gates"]
      unresolved.concat(gates.is_a?(Hash) ? gates.reject { |_name, gate| gate_resolved?(gate, authorizations) }.keys.map(&:to_s) : ["completion_gates"])
    end
    unresolved.concat(unresolved_branches(status))
    unresolved.sort!
    Verdict.new(unresolved.empty?, unresolved)
  end

  def unresolved_branches(status)
    return [] unless status.key?("branches")

    branches = status["branches"]
    return ["branches"] unless branches.is_a?(Hash) && !branches.empty?

    branches.reject { |name, branch| branch_resolved?(name, branch) }.keys.map { |name| "branch:#{name}" }
  end

  def branch_resolved?(name, branch)
    name.is_a?(String) && name.match?(BRANCH_NAME_PATTERN) && branch.is_a?(Hash) &&
      BRANCH_TERMINAL_STATES.include?(branch["state"]) && !branch.key?("waiting_for") &&
      RESOLUTION_METADATA_KEYS.all? { |key| branch[key].is_a?(String) && !branch[key].strip.empty? }
  end

  # The wrapper every writer and the validator use: loads the task's ledger only
  # when some gate is bound to an authorization, so tasks that do not use the
  # feature never read authorization.yaml. A load failure is reported on stderr
  # and yields nil (every bound gate then fails closed); an absent file is an
  # empty ledger, not a failure.
  def can_transition_to_done_in(status, task_dir)
    index = nil
    if ledger_needed?(status)
      begin
        index = AuthorizationLedger.load(task_dir)
      rescue StandardError => e
        warn "completion-guard: #{e.message}"
      end
    end
    can_transition_to_done(status, authorizations: index)
  end

  def ledger_needed?(status)
    return false unless status.is_a?(Hash) && status["completion_gates"].is_a?(Hash)

    status["completion_gates"].values.any? { |gate| gate.is_a?(Hash) && gate.key?("requires_authorization") }
  end

  # Phase 1A metadata rules only (status pass/na with non-empty actor, reason,
  # updated_at). Bound gates additionally need authorization_satisfied?.
  def resolved?(gate)
    return false unless gate.is_a?(Hash) && RESOLVED_STATUSES.include?(gate["status"].to_s)
    return false if missing_run_record?(gate)

    RESOLUTION_METADATA_KEYS.all? { |key| gate[key].is_a?(String) && !gate[key].strip.empty? }
  end

  def gate_resolved?(gate, authorizations)
    return false unless resolved?(gate)
    return true unless gate.key?("requires_authorization")

    authorization_satisfied?(gate, authorizations)
  end

  # A bound gate. Every comparison of authz ids is numeric (AuthorizationLedger).
  def authorization_satisfied?(gate, index)
    required = gate["requires_authorization"]
    return false unless AuthorizationLedger::ACTIONS.include?(required)

    # nil = the ledger could not be loaded: every bound gate is unresolved,
    # `na` included. (An ABSENT ledger file is an empty Index, not nil.)
    return false if index.nil?

    if gate["status"] == "na"
      return !gate.key?("authorization_refs") && !gate.key?("authorization_through")
    end

    refs = gate["authorization_refs"]
    return false unless refs.is_a?(Array) && !refs.empty? && refs.all? { |ref| ref.is_a?(String) }

    through = gate["authorization_through"]
    through_number = AuthorizationLedger.id_number(through)
    return false if through_number.nil? || !index.entry?(through)

    at = AuthorizationLedger.parse_time(gate["updated_at"])
    return false if at.nil?

    refs.all? do |ref|
      ref_number = AuthorizationLedger.id_number(ref)
      !ref_number.nil? && ref_number <= through_number &&
        index.valid_grant?(ref, action: required, at: at, through: through)
    end
  end

  def blocked_message(unresolved)
    branches = unresolved.select { |name| name == "branches" || name.start_with?("branch:") }
    gates = unresolved - branches
    unless branches.empty?
      return "Completion blocked: unresolved branch(es): #{branches.join(', ')}. " \
             "Resolve each with scripts/update-task-branch.rb (done|na)." if gates.empty?

      return "Completion blocked: unresolved completion gate(s): #{gates.join(', ')}; " \
             "unresolved branch(es): #{branches.join(', ')}."
    end
    "Completion blocked: unresolved completion gate(s): #{unresolved.join(', ')}. " \
      "Resolve each with scripts/update-completion-gate.rb (pass|na) before the task can be marked done. " \
      "A pass/na gate must also carry actor, reason and updated_at. " \
      "A gate bound to an authorization also needs authorization_refs to valid grants in authorization.yaml. " \
      "A gate that requires a record also needs a ran record (--ran-by plus --ran-ref/--ran-url)."
  end

  # SPAR-98 Step 0D. Readers that derive workflow state from history skip these
  # metadata rows. The recording actor is pm or orchestrator; the reviewer is
  # the verdict_ref, not this row.
  def observation_row?(entry)
    ReviewObservations.observation_row?(entry)
  end

  # meta.yaml event `agent` must be a STATUS_ACTORS value. `actor` on a gate is
  # free text (Phase 1A does not verify identity), so anything else is recorded
  # as `orchestrator` on the event and kept verbatim in `details`.
  def event_agent(actor)
    STATUS_ACTORS.include?(actor.to_s) ? actor.to_s : "orchestrator"
  end

  # The operator to record on a new history row, or nil. AI_DEV_OFFICE_HISTORY_OPERATOR
  # wins (run-agent.sh sets it to the runner that succeeded); an unknown value
  # records nothing rather than falling back to a marker. Otherwise the
  # innermost harness marker of the shell this writer runs in.
  def history_operator(env = ENV)
    explicit = env["AI_DEV_OFFICE_HISTORY_OPERATOR"].to_s.strip.downcase
    unless explicit.empty?
      name = OPERATOR_ALIASES.fetch(explicit, explicit)
      return name if HISTORY_OPERATORS.include?(name)
      warn "Ignoring AI_DEV_OFFICE_HISTORY_OPERATOR=#{explicit.inspect}: not one of #{HISTORY_OPERATORS.join(' ')}"
      return nil
    end
    OPERATOR_MARKERS.each { |var, name| return name unless env[var].to_s.empty? }
    nil
  end

  # Every status.yaml history writer passes its new row through here.
  def with_operator(row, env = ENV)
    operator = history_operator(env)
    operator ? row.merge("operator" => operator) : row
  end

  # With no locale (LANG unset) Ruby tags ARGV as ASCII-8BIT, and YAML.dump
  # then stores non-ASCII free text (a Thai --reason) as `!binary`. Governed
  # writers read their arguments as UTF-8. Returns [args, first_invalid]:
  # first_invalid is the first argument that is not valid UTF-8, or nil.
  def utf8_argv(argv)
    args = argv.map { |arg| arg.dup.force_encoding(Encoding::UTF_8) }
    [args, args.find { |arg| !arg.valid_encoding? }]
  end

  # Phase 2A: the one construction of a gate record, shared by
  # update-completion-gate.rb and revise-task-plan.rb. Key order is part of the
  # stored bytes (pinned by tests/integration/plan-revisions.sh section W).
  def gate_record(status:, actor:, reason:, updated_at:, evidence_refs: nil, requires_authorization: nil,
                  authorization_refs: nil, authorization_through: nil, after: nil, requires_record: nil, ran: nil)
    record = { "status" => status, "actor" => actor }
    record["reason"] = reason unless reason.to_s.empty?
    record["updated_at"] = updated_at
    record["evidence_refs"] = Array(evidence_refs)
    record["requires_authorization"] = requires_authorization unless requires_authorization.nil?
    unless authorization_refs.nil?
      record["authorization_refs"] = authorization_refs
      record["authorization_through"] = authorization_through
    end
    record["after"] = after unless after.nil?
    record["requires_record"] = true if requires_record
    record["ran"] = ran unless ran.nil?
    record
  end

  # Phase 2B gate ordering: the gates a gate waits on ([] when it declares none).
  def gate_after(gate)
    gate.is_a?(Hash) && gate["after"].is_a?(Array) ? gate["after"] : []
  end

  # True when `target` is reachable from `start` by following `after` edges.
  def gate_reaches?(gates, start, target)
    seen = {}
    stack = [start]
    until stack.empty?
      current = stack.pop
      return true if current == target
      next if seen[current]

      seen[current] = true
      stack.concat(gate_after(gates[current]))
    end
    false
  end

  # Problems with the stored orderings (shape, names, self-reference, cycles),
  # shared by update-completion-gate.rb (exit 3) and validate-yaml.rb.
  def ordering_errors(gates)
    errors = []
    gates.each do |name, gate|
      next unless gate.is_a?(Hash) && gate.key?("after")

      after = gate["after"]
      unless after.is_a?(Array) && !after.empty? && after.all? { |dep| dep.is_a?(String) && dep.match?(GATE_NAME_PATTERN) }
        errors << "completion_gates.#{name}.after must be a non-empty list of gate names"
        next
      end
      errors << "completion_gates.#{name}.after lists a gate twice" unless after.uniq.size == after.size
      errors << "completion_gates.#{name}.after names the gate itself" if after.include?(name)
      missing = after.reject { |dep| dep == name || gates.key?(dep) }
      errors << "completion_gates.#{name}.after names #{missing.join(', ')}, which is not a declared gate" unless missing.empty?
      malformed = after.select { |dep| dep != name && gates.key?(dep) && !gates[dep].is_a?(Hash) }
      errors << "completion_gates.#{name}.after names #{malformed.join(', ')}, whose gate record is not a map" unless malformed.empty?
    end
    return errors unless errors.empty?

    gates.each do |name, gate|
      gate_after(gate).each do |dep|
        return ["completion_gates.#{name}.after creates a cycle through #{dep}"] if gate_reaches?(gates, dep, name)
      end
    end
    errors
  end

  # The gates in `gate`'s after list that are not resolved. With an
  # authorization index this is the done guard's definition (gate_resolved?);
  # with nil, the Phase 1A status rule only.
  def unresolved_dependencies(gates, gate, authorizations)
    gate_after(gate).reject do |dep|
      authorizations ? gate_resolved?(gates[dep], authorizations) : resolved?(gates[dep])
    end
  end

  # Phase 2C run records. Problems with a `ran` record ([] when well formed):
  # `by` plus `ref` and/or an https `url`, and nothing else.
  def ran_errors(ran)
    return ["ran must be a map with by and ref and/or url"] unless ran.is_a?(Hash)

    errors = []
    unknown = ran.keys - RAN_KEYS
    errors << "ran has unknown field(s): #{unknown.join(', ')}" unless unknown.empty?
    errors << "ran.by must be a non-empty string" unless ran["by"].is_a?(String) && !ran["by"].strip.empty?
    errors << "ran needs ref or url" unless ran.key?("ref") || ran.key?("url")
    if ran.key?("ref") && !(ran["ref"].is_a?(String) && !ran["ref"].strip.empty?)
      errors << "ran.ref must be a non-empty string"
    end
    if ran.key?("url") && !(ran["url"].is_a?(String) && ran["url"].match?(RAN_URL_PATTERN))
      errors << "ran.url must start with https://"
    end
    errors
  end

  # A pass of a gate that requires a record but has no well-formed `ran`.
  # resolved? treats it as unresolved, so done and 2B dependants stay blocked.
  def missing_run_record?(gate)
    gate.is_a?(Hash) && gate["requires_record"] == true && gate["status"].to_s == "pass" &&
      !ran_errors(gate["ran"]).empty?
  end

  # Malformed stored run-record state, shared by update-completion-gate.rb
  # (exit 3) and validate-yaml.rb. A missing record on a required pass is not
  # malformed: it is an unresolved gate.
  def run_record_errors(gates)
    gates.each_with_object([]) do |(name, gate), errors|
      next unless gate.is_a?(Hash)

      if gate.key?("requires_record") && gate["requires_record"] != true
        errors << "completion_gates.#{name}.requires_record must be true"
      end
      next unless gate.key?("ran")

      errors.concat(ran_errors(gate["ran"]).map { |message| "completion_gates.#{name}.#{message}" })
      errors << "completion_gates.#{name}.ran is only valid on a pass" unless gate["status"] == "pass"
    end
  end

  # The label a waiting gate shows for one unresolved dependency. Shared by the
  # ordered-pass refusal in update-completion-gate.rb and gate_view, so the
  # wording cannot drift between the writer and the status surfaces.
  def dependency_label(gates, dep)
    state = gates[dep].is_a?(Hash) ? gates[dep]["status"].to_s : ""
    if missing_run_record?(gates[dep]) then "#{dep} (#{state}, missing ran record)"
    elsif resolved?(gates[dep]) then "#{dep} (#{state}, authorization not satisfied)"
    else "#{dep} (#{state})"
    end
  end

  # Phase 2E: the history row and meta-event details for each gate change.
  # Shared by update-completion-gate.rb and the PM gate-plan sync, so both
  # record a change with the same bytes.
  def gate_after_change(gate_name, added, actor:, reason:, at:)
    [
      with_operator({ "phase" => "gate #{gate_name}: after += #{added.join(',')}", "agent" => event_agent(actor), "reason" => reason, "at" => at }),
      "gate=#{gate_name} after+=#{added.join(',')} actor=#{actor}"
    ]
  end

  def gate_requires_record_change(gate_name, actor:, reason:, at:)
    [
      with_operator({ "phase" => "gate #{gate_name}: requires_record", "agent" => event_agent(actor), "reason" => reason, "at" => at }),
      "gate=#{gate_name} requires_record actor=#{actor}"
    ]
  end

  def gate_transition_details(gate_name, old_status, new_status, actor)
    "gate=#{gate_name} #{old_status}->#{new_status} actor=#{actor}"
  end

  PLAN_GATE_KEYS = %w[name reason after requires_authorization requires_record].freeze

  # Phase 2E: shape problems with a PM gate plan (pm-output completion_gates),
  # shared by validate-yaml.rb and the sync. Whether an `after` name exists is a
  # sync-time question (it may name a gate already in status.yaml).
  def plan_gate_errors(plan)
    return ["completion_gates must be a list of gate plans"] unless plan.is_a?(Array)

    errors = []
    seen = {}
    plan.each_with_index do |item, index|
      label = "completion_gates[#{index}]"
      unless item.is_a?(Hash)
        errors << "#{label} must be a map"
        next
      end
      unknown = item.keys - PLAN_GATE_KEYS
      errors << "#{label} has unknown field(s): #{unknown.join(', ')}" unless unknown.empty?
      name = item["name"]
      if name.is_a?(String) && name.match?(GATE_NAME_PATTERN)
        errors << "completion_gates lists gate #{name} twice" if seen[name]
        seen[name] = true
      else
        errors << "#{label}.name must match #{GATE_NAME_PATTERN.inspect}"
      end
      errors << "#{label}.reason must be a non-empty string" unless item["reason"].is_a?(String) && !item["reason"].strip.empty?
      if item.key?("after")
        after = item["after"]
        if !(after.is_a?(Array) && !after.empty? && after.all? { |dep| dep.is_a?(String) && dep.match?(GATE_NAME_PATTERN) })
          errors << "#{label}.after must be a non-empty list of gate names"
        elsif after.uniq.size != after.size
          errors << "#{label}.after lists a gate twice"
        elsif after.include?(name)
          errors << "#{label}.after names the gate itself"
        end
      end
      if item.key?("requires_authorization") && !AuthorizationLedger::ACTIONS.include?(item["requires_authorization"])
        errors << "#{label}.requires_authorization must be one of #{AuthorizationLedger::ACTIONS.join(', ')}"
      end
      errors << "#{label}.requires_record must be true" if item.key?("requires_record") && item["requires_record"] != true
    end
    return errors unless errors.empty?

    # A cycle among the listed gates (names outside the plan are checked at sync).
    listed = plan.each_with_object({}) do |item, gates|
      inner = Array(item["after"]) & plan.map { |other| other["name"] }
      gates[item["name"]] = inner.empty? ? {} : { "after" => inner }
    end
    ordering_errors(listed)
  end

  # Phase 2E: reconcile a valid PM gate plan with the stored gates, add-only.
  # Returns [gates, changes, conflict]: the updated gate map (a copy; the input
  # is never mutated), the [history_row, meta_details] pairs to record, and the
  # first conflict message (nil when the plan applies). A gate the plan does not
  # list is left as it is.
  def reconcile_gate_plan(gates, plan, actor:, at:)
    result = Marshal.load(Marshal.dump(gates))
    changes = []
    plan.each do |item|
      name = item["name"]
      reason = item["reason"]
      wanted_after = Array(item["after"])
      wanted_binding = item["requires_authorization"]
      wanted_record = item["requires_record"] == true
      existing = result[name]
      if existing.nil?
        result[name] = gate_record(status: "pending", actor: actor, reason: reason, updated_at: at,
                                   requires_authorization: wanted_binding, after: wanted_after.empty? ? nil : wanted_after,
                                   requires_record: wanted_record ? true : nil)
        changes << [gate_history_row(name, "absent", "pending", actor: actor, reason: reason, at: at),
                    gate_transition_details(name, "absent", "pending", actor)]
        next
      end
      return [gates, [], "gate #{name} is not a map"] unless existing.is_a?(Hash)

      if existing["requires_authorization"] != wanted_binding
        return [gates, [], "gate #{name}: the plan changes requires_authorization (#{existing['requires_authorization'].inspect} -> #{wanted_binding.inspect})"]
      end
      have_after = gate_after(existing)
      removed = have_after - wanted_after
      return [gates, [], "gate #{name}: the plan drops after #{removed.join(', ')}"] unless removed.empty?
      return [gates, [], "gate #{name}: the plan drops requires_record"] if existing["requires_record"] == true && !wanted_record

      added = wanted_after - have_after
      add_record = wanted_record && existing["requires_record"] != true
      next if added.empty? && !add_record
      return [gates, [], "gate #{name}: the plan adds to a gate that is #{existing['status']}"] unless existing["status"] == "pending"

      unless added.empty?
        existing["after"] = have_after + added
        changes << gate_after_change(name, added, actor: actor, reason: reason, at: at)
      end
      if add_record
        existing["requires_record"] = true
        changes << gate_requires_record_change(name, actor: actor, reason: reason, at: at)
      end
    end
    problems = ordering_errors(result)
    return [gates, [], problems.first] unless problems.empty?

    [result, changes, nil]
  end

  # Phase 2D: a read-only view of a task's gates for status surfaces, derived
  # from the same rules the guard enforces. Never raises for state problems:
  # malformed gates give readable=false with the first problem; an unreadable
  # authorization ledger gives grant "unknown" and status-only judgement.
  def gate_view(status, task_dir, now: nil)
    view = {
      "readable" => true, "problem" => nil, "gates" => [], "ledger_readable" => nil,
      "summary" => { "total" => 0, "resolved" => 0, "passable" => 0, "by_status" => {} },
      "revisions" => revision_summary(status)
    }
    return view.merge("readable" => false, "problem" => "status.yaml is not a map") unless status.is_a?(Hash)

    gates = status["completion_gates"]
    if status.key?("completion_gates") && !gates.is_a?(Hash)
      return view.merge("readable" => false, "problem" => "completion_gates is not a map")
    end
    gates ||= {}
    bad = gates.find { |_name, gate| !gate.is_a?(Hash) }
    return view.merge("readable" => false, "problem" => "completion_gates.#{bad.first} is not a map") if bad

    problems = ordering_errors(gates) + run_record_errors(gates) + view_render_errors(gates)
    return view.merge("readable" => false, "problem" => problems.first) unless problems.empty?

    # Like the done guard, an authorization ledger that cannot be read fails
    # closed: the index stays nil, so gate_resolved? leaves every bound gate
    # unresolved (na included), and pending bound gates show grant "unknown".
    # An ABSENT ledger file is an empty index (AuthorizationLedger.load), not nil.
    # ledger_readable reports the ledger even when no gate is bound to it: such a
    # task's gates do not change, but a grant recorded on it would be refused.
    ledger = begin
      raise AuthorizationLedger::Error, "no task directory" unless task_dir

      AuthorizationLedger.load(task_dir)
    rescue AuthorizationLedger::Error
      nil
    end
    bound = gates.values.any? { |gate| gate.key?("requires_authorization") }
    index = bound ? ledger : nil
    ledger_unreadable = bound && ledger.nil?
    finished_phase = %w[done aborted].include?(status["phase"].to_s.strip) ? status["phase"].to_s.strip : nil
    now ||= begin
      AuthorizationLedger.now_utc
    rescue AuthorizationLedger::Error
      Time.now.utc
    end

    entries = gates.map { |name, gate| gate_view_entry(gates, name, gate, index, ledger_unreadable, now, finished_phase) }
    by_status = entries.each_with_object({}) { |entry, counts| counts[entry["status"]] = counts.fetch(entry["status"], 0) + 1 }
    view.merge(
      "finished_phase" => finished_phase,
      "ledger_readable" => !ledger.nil?,
      "gates" => entries,
      "summary" => {
        "total" => entries.size,
        "resolved" => entries.count { |entry| entry["resolved"] },
        "passable" => entries.count { |entry| entry["passable"] },
        "by_status" => by_status
      }
    )
  end

  # State the stored-gate rules accept but a status surface cannot present
  # truthfully: a PRESENT binding that is not a known action (the writer exits 3
  # on it; an absent key stays unbound), and run-record text that is not UTF-8
  # (it cannot be rendered next to UTF-8 text or emitted as JSON). Such a view
  # is unreadable rather than wrong; the stored record is left as it is.
  def view_render_errors(gates)
    gates.each_with_object([]) do |(name, gate), errors|
      if gate.key?("requires_authorization") && !AuthorizationLedger::ACTIONS.include?(gate["requires_authorization"])
        errors << "completion_gates.#{name}.requires_authorization is not a known authorization action"
      end
      next unless gate["ran"].is_a?(Hash)

      gate["ran"].each do |key, value|
        next unless value.is_a?(String)
        next if value.valid_encoding? && (value.ascii_only? || value.encoding == Encoding::UTF_8)

        errors << "completion_gates.#{name}.ran.#{key} is not UTF-8 text"
      end
    end
  end

  def gate_view_entry(gates, name, gate, index, ledger_unreadable, now, finished_phase = nil)
    state = gate["status"].to_s
    # gate_resolved? with a nil index is the guard's fail-closed rule; it equals
    # resolved? for gates that are not bound. (unresolved_dependencies would judge
    # bound dependencies status-only when the index is nil.)
    resolved = gate_resolved?(gate, index)
    waits_on = gate_after(gate).reject { |dep| gate_resolved?(gates[dep], index) }.map { |dep| dependency_label(gates, dep) }
    action = gate["requires_authorization"]
    grant = nil
    if action && state == "pending"
      grant = if ledger_unreadable then "unknown"
              elsif index.any_valid_grant?(action: action, at: now, through: index.high_water_id) then "available"
              else "missing"
              end
    end
    valid_until = grant == "available" ? index.valid_grant_until(action: action, at: now, through: index.high_water_id) : nil
    unresolved_reason = nil
    if %w[pass na].include?(state) && !resolved
      unresolved_reason = if missing_run_record?(gate) then "missing ran record"
                          elsif ledger_unreadable && action && resolved?(gate) then "authorization ledger unreadable"
                          elsif resolved?(gate) then "authorization not satisfied"
                          else "missing actor/reason/updated_at"
                          end
    end
    {
      "name" => name,
      "status" => state,
      "resolved" => resolved,
      "waits_on" => waits_on,
      "requires_authorization" => action,
      "grant" => grant,
      # When an available grant stops covering this gate; nil when it never expires.
      "grant_valid_until" => valid_until && AuthorizationLedger.format_time(valid_until),
      "requires_record" => gate["requires_record"] == true,
      "ran" => state == "pass" && gate["ran"].is_a?(Hash) ? gate["ran"] : nil,
      # The writer refuses every edit on a finished task, so nothing there can pass.
      "passable" => finished_phase.nil? && state == "pending" && waits_on.empty? && (action.nil? || grant == "available"),
      "unresolved_reason" => unresolved_reason
    }
  end

  def revision_summary(status)
    revisions = status.is_a?(Hash) && status["revisions"].is_a?(Array) ? status["revisions"] : []
    last = revisions.last
    latest = last.is_a?(Hash) ? { "id" => last["id"], "kind" => last["kind"], "at" => last["at"] } : nil
    { "count" => revisions.size, "latest" => latest }
  end

  def gate_history_row(gate_name, old_status, new_status, actor:, reason:, at:)
    with_operator({
      "phase" => "gate #{gate_name}: #{old_status} -> #{new_status}",
      "agent" => event_agent(actor),
      "reason" => reason.to_s.empty? ? "completion gate declared" : reason,
      "at" => at
    })
  end

  # Phase 2A: the one construction of a branch record and its history row,
  # shared by update-task-branch.rb and revise-task-plan.rb.
  def branch_record(state:, actor:, reason:, updated_at:, waiting_for: [])
    record = { "state" => state, "actor" => actor, "reason" => reason, "updated_at" => updated_at }
    record["waiting_for"] = waiting_for if state == "blocked"
    record
  end

  def branch_history_row(name, from:, to:, old_phase:, new_phase:, actor:, reason:, at:)
    with_operator({
      "phase" => "#{old_phase} -> #{new_phase}",
      "agent" => event_agent(actor),
      "reason" => "Branch #{name}: #{from} -> #{to}; #{reason}",
      "at" => at
    })
  end

  # The stored-branch-state checks a branch writer must pass before it builds
  # on status.yaml. Returns the first problem (the writers exit 3 on it) or nil.
  def branch_state_error(status)
    return "status.yaml branches must be a map" if status.key?("branches") && !status["branches"].is_a?(Hash)

    (status["branches"] || {}).each do |id, branch|
      valid = id.is_a?(String) && id.match?(BRANCH_NAME_PATTERN) && branch.is_a?(Hash) &&
              BRANCH_STATES.include?(branch["state"]) &&
              RESOLUTION_METADATA_KEYS.all? { |key| branch[key].is_a?(String) && !branch[key].strip.empty? } &&
              (branch.keys - %w[state actor reason updated_at waiting_for]).empty? &&
              (branch["state"] == "blocked" ?
                branch["waiting_for"].is_a?(Array) && !branch["waiting_for"].empty? &&
                  branch["waiting_for"].all? { |item| item.is_a?(String) && !item.strip.empty? } :
                !branch.key?("waiting_for"))
      return "malformed existing branch #{id.inspect}" unless valid
    end
    return "status.yaml waiting_for must be a list" if status.key?("waiting_for") && !status["waiting_for"].is_a?(Array)
    return "status.yaml blocked_on must be a list" if status.key?("blocked_on") && !status["blocked_on"].is_a?(Array)
    if Array(status["waiting_for"]).any? { |item| !item.is_a?(String) || item.strip.empty? }
      return "status.yaml waiting_for must contain reasons"
    end

    nil
  end

  # Appends one event to runs/<task>/meta.yaml. The CALLER MUST ALREADY HOLD the
  # task `.lock` — status writers do; this method deliberately does not lock
  # (a second flock on the same file from the same process would deadlock).
  # Observability must never turn a refusal into a crash, so I/O and YAML
  # problems are reported on stderr and swallowed.
  def append_meta_event!(task_dir, type:, agent:, details:, dedupe: false)
    meta_path = File.join(task_dir, "meta.yaml")
    meta = if File.exist?(meta_path)
             YAML.safe_load(File.read(meta_path), permitted_classes: [Date, Time], aliases: true) || {}
           else
             {}
           end
    meta["task_id"] ||= File.basename(task_dir)
    meta["events"] = [] unless meta["events"].is_a?(Array)

    if dedupe
      last = meta["events"].last
      return false if last.is_a?(Hash) && last["type"] == type && last["agent"] == agent && last["details"] == details
    end

    timestamp = Time.now.utc.strftime("%FT%TZ")
    event = { "type" => type, "agent" => agent, "details" => details, "timestamp" => timestamp }
    run_id = ENV["AI_DEV_OFFICE_RUN_ID"].to_s
    event["run_id"] = run_id unless run_id.empty?
    meta["events"] << event
    meta["updated_at"] = timestamp

    tmp_path = "#{meta_path}.tmp.#{$$}"
    begin
      File.write(tmp_path, YAML.dump(meta))
      File.rename(tmp_path, meta_path)
    rescue StandardError
      File.delete(tmp_path) if File.exist?(tmp_path)
      raise
    end
    true
  rescue StandardError => e
    warn "completion-guard: could not record #{type} event in #{meta_path}: #{e.message}"
    false
  end

  # The event written whenever the guard refuses a transition to done.
  def record_blocked!(task_dir, attempted:, actor:, unresolved:)
    append_meta_event!(
      task_dir,
      type: "completion_blocked",
      agent: event_agent(actor),
      details: "attempted=#{attempted} unresolved=#{unresolved.join(',')}",
      dedupe: true
    )
  end
end
