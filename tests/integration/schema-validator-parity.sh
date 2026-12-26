#!/usr/bin/env bash
# S7(b): the schemas under schemas/ are NOT loaded at runtime — validate-yaml.rb
# hardcodes the rules. This test pins the two together on the enums most likely
# to drift, so a schema edit the validator doesn't mirror (or vice versa) fails
# CI instead of silently diverging. (The full json_schemer migration is S7(a).)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

ruby - <<'RUBY'
# encoding: utf-8
require "yaml"
require File.join(Dir.pwd, "scripts", "completion-guard")
require File.join(Dir.pwd, "scripts", "branch-projection")
require File.join(Dir.pwd, "scripts", "failure-recovery")
require File.join(Dir.pwd, "scripts", "authorization-ledger")
require File.join(Dir.pwd, "scripts", "plan-revisions")
# validate-yaml.rb contains UTF-8 (em-dashes in comments); read it as UTF-8 so
# the regex scans below don't raise "invalid byte sequence in US-ASCII" when the
# process runs under a US-ASCII default external encoding (e.g. LANG unset).
src = File.read("validate-yaml.rb", encoding: "UTF-8")
# The run-record WRITER hardcodes the same enums (it cannot require the
# validator — that file runs a CLI at load). Scrape it as a third party to the
# comparison so the writer can never emit a record the validator would reject.
writer = File.read("scripts/record-run.rb", encoding: "UTF-8")

def named(src, name)
  m = src.match(/^#{name}\s*=\s*%w\[([^\]]*)\]/m) or abort "validator: const #{name} not found"
  m[1].split.sort
end

def inline(src, anchor)
  m = src.match(/#{anchor},\s*%w\[([^\]]*)\]/m) or abort "validator: inline enum for #{anchor} not found"
  m[1].split.sort
end

def schema_enum(path, *keys)
  node = YAML.load_file(path)
  keys.each { |k| node = node.fetch(k) { abort "schema #{path}: missing #{keys.inspect}" } }
  node.sort
end

# current_agent in status.schema is anyOf [null, {string, enum}].
ca = YAML.load_file("schemas/status.schema.yaml")["properties"]["current_agent"]["anyOf"]
            .map { |x| x["enum"] }.compact.first.sort

# ev-id grammar: the validator regex and the schema patterns are written in
# different dialects, so compare them by behavior over a fixed sample set.
def pattern_at(path, *keys)
  node = YAML.load_file(path)
  keys.each { |k| node = node.fetch(k) { abort "schema #{path}: missing #{keys.inspect}" } }
  node
end

ev_re = Regexp.new(src.match(/^EVIDENCE_ID_PATTERN\s*=\s*\/(.+?)\/\.freeze/)[1])
ev_samples = %w[ev-001 ev-0001 ev-01 ev-1 ev- ev-abc EV-001 ev-001x]
ev_validator = ev_samples.map { |s| ev_re.match?(s) }

# run-id grammar: evidence.run_id is a foreign key into the run store, so its
# pattern must behave exactly like the validator's and like run-record's own.
run_id_re = Regexp.new(src.match(%r{^RUN_ID_PATTERN\s*=\s*/(.+?)/x\.freeze}m)[1], Regexp::EXTENDED)
run_id_samples = [
  "run-20260815T101500Z-TASK-EAR-259-dev-k3f9a2",
  "run-20260815T101500Z-TASK-902-dev-2-abc123",
  "run-20260815T101500Z-TASK-902-reviewer-abc123",
  "run-20260815T101500Z-TASK-902-done-abc123",
  "run-20260815T1015Z-TASK-902-dev-abc123",
  "run-20260815T101500Z-TASK-902-dev-ABC123",
  "TASK-902-dev-abc123",
  ""
]
run_id_validator = run_id_samples.map { |s| run_id_re.match?(s) }

origin_re = Regexp.new(src.match(/^REPO_ORIGIN_PATTERN\s*=\s*%r\{(.+?)\}\.freeze/)[1])
origin_samples = ["SparqLab/missions", "group/sub/repo", "missions", "", "owner/", "/repo", "owner /repo"]
origin_validator = origin_samples.map { |s| origin_re.match?(s) }

checks = [
  ["evidence.type", named(src, "EVIDENCE_TYPES"),
   schema_enum("schemas/evidence.schema.yaml", "properties", "evidence", "items", "properties", "type", "enum")],
  ["evidence.id grammar (evidence.schema)", ev_validator,
   ev_samples.map { |s| Regexp.new(pattern_at("schemas/evidence.schema.yaml", "properties", "evidence", "items", "properties", "id", "pattern")).match?(s) }],
  ["evidence.repo_origin grammar", origin_validator,
   origin_samples.map { |s| Regexp.new(pattern_at("schemas/evidence.schema.yaml", "properties", "evidence", "items", "properties", "repo_origin", "pattern")).match?(s) }],
  ["evidence.run_id grammar (evidence.schema)", run_id_validator,
   run_id_samples.map { |s| Regexp.new(pattern_at("schemas/evidence.schema.yaml", "properties", "evidence", "items", "properties", "run_id", "pattern")).match?(s) }],
  ["evidence.run_id grammar (run-record.schema)", run_id_validator,
   run_id_samples.map { |s| Regexp.new(pattern_at("schemas/run-record.schema.yaml", "properties", "run_id", "pattern")).match?(s) }],
  ["evidence_refs grammar (agent-output.schema)", ev_validator,
   ev_samples.map { |s| Regexp.new(pattern_at("schemas/agent-output.schema.yaml", "properties", "evidence_refs", "items", "pattern")).match?(s) }],
  ["status.phase",          named(src, "PHASES"), schema_enum("schemas/status.schema.yaml", "properties", "phase", "enum")],
  ["status.state",          named(src, "PHASES"), schema_enum("schemas/status.schema.yaml", "properties", "state", "enum")],
  ["status.current_agent",  named(src, "AGENTS"), ca],
  ["status.waits_on.kind",  named(src, "WAIT_KINDS"),
   schema_enum("schemas/status.schema.yaml", "properties", "waits_on", "items", "properties", "kind", "enum")],
  ["status.completion_gates.status", CompletionGuard::GATE_STATUSES.sort,
   schema_enum("schemas/status.schema.yaml", "properties", "completion_gates", "additionalProperties", "properties", "status", "enum")],
  ["status.branches.state", CompletionGuard::BRANCH_STATES.sort,
   schema_enum("schemas/status.schema.yaml", "properties", "branches", "additionalProperties", "properties", "state", "enum")],
  ["status.history.operator", CompletionGuard::HISTORY_OPERATORS.sort,
   schema_enum("schemas/status.schema.yaml", "properties", "history", "items", "properties", "operator", "enum")],
  ["status.history.review_observations.disposition", ReviewObservations::DISPOSITIONS.sort,
   schema_enum("schemas/status.schema.yaml", "properties", "history", "items", "properties", "review_observations", "items", "properties", "disposition", "enum")],
  ["status.branches.updatable phases", BranchProjection::UPDATABLE_PHASES.sort,
   named(src, "PHASES") - %w[done aborted]],
  ["meta.failure_classification", FailureRecovery::CLASSES.sort,
   schema_enum("schemas/meta.schema.yaml", "properties", "events", "items", "properties", "classification", "enum")],
  ["meta.failure_recovery.action", FailureRecovery::ACTIONS.sort,
   schema_enum("schemas/meta.schema.yaml", "properties", "events", "items", "properties", "recovery", "properties", "action", "enum")],
  ["status.branches.name grammar", ["a", "wave_1", "Bad", "1a", "a-b", ""].map { |s| CompletionGuard::BRANCH_NAME_PATTERN.match?(s) },
   ["a", "wave_1", "Bad", "1a", "a-b", ""].map { |s| Regexp.new(pattern_at("schemas/status.schema.yaml", "properties", "branches", "propertyNames", "pattern")).match?(s) }],
  ["status.completion_gates.name grammar", ["a", "authenticated_runtime", "Bad", "1a", "a-b", ""].map { |s| CompletionGuard::GATE_NAME_PATTERN.match?(s) },
   ["a", "authenticated_runtime", "Bad", "1a", "a-b", ""].map { |s| Regexp.new(pattern_at("schemas/status.schema.yaml", "properties", "completion_gates", "propertyNames", "pattern")).match?(s) }],
  ["task.workstream",      named(src, "WORKSTREAMS"), schema_enum("schemas/task.schema.yaml", "properties", "task", "properties", "workstream", "enum")],
  ["reviewer.review_verdict", inline(src, 'data\["review_verdict"\]'), schema_enum("schemas/reviewer-output.schema.yaml", "properties", "review_verdict", "enum")],
  ["reviewer.from_phase",   inline(src, 'data\["transition"\]\["from_phase"\]'), schema_enum("schemas/reviewer-output.schema.yaml", "properties", "transition", "properties", "from_phase", "enum")],
  ["run-record.role",              named(src, "RUN_ROLES"), schema_enum("schemas/run-record.schema.yaml", "properties", "role", "enum")],
  ["run-record.outcome.status",    named(src, "RUN_OUTCOME_STATUSES"), schema_enum("schemas/run-record.schema.yaml", "properties", "outcome", "properties", "status", "enum")],
  ["run-record.outcome.termination", named(src, "RUN_TERMINATIONS"), schema_enum("schemas/run-record.schema.yaml", "properties", "outcome", "properties", "termination", "enum")],
  ["run-record.outcome.validation", named(src, "RUN_VALIDATION_RESULTS"),
   YAML.load_file("schemas/run-record.schema.yaml")["properties"]["outcome"]["properties"]["validation"]["oneOf"]
       .map { |x| x["enum"] }.compact.first.sort],
  ["run-record.usage keys",        named(src, "RUN_USAGE_KEYS"),
   YAML.load_file("schemas/run-record.schema.yaml")["properties"]["usage"]["properties"].keys.sort],
  # issue #12: risk depth. The validator constant, the reviewer schema, and the
  # office.config.yaml rules must all name the same levels.
  ["reviewer.risk_level",   named(src, "RISK_LEVELS"), schema_enum("schemas/reviewer-output.schema.yaml", "properties", "risk_level", "enum")],
  ["reviewer.risk_depth keys", named(src, "RISK_LEVELS"),
   YAML.load_file("office.config.yaml")["reviewer"]["risk_depth"].keys.sort],
  # issue #58: one defect_class vocabulary for both roles.
  ["debugger.diagnosis.defect_class", named(src, "DEFECT_CLASSES"),
   schema_enum("schemas/debugger-output.schema.yaml", "properties", "diagnosis", "properties", "defect_class", "enum")],
  ["reviewer.defect_class", named(src, "DEFECT_CLASSES"),
   schema_enum("schemas/reviewer-output.schema.yaml", "properties", "defect_class", "enum")],
]

# --- knowledge provenance & evidence freshness (issue #15) -------------------
# The freshness vocabulary is canonical for the WHOLE workspace (defined in
# knowledge-base "Knowledge Base/Provenance And Freshness.md"), so drift here
# would fork it. Pin the validator against both schemas that restate it.
checks << ["provenance.freshness", named(src, "FRESHNESS_STATES"),
           schema_enum("schemas/knowledge-capture-output.schema.json",
                       "properties", "provenance", "properties", "freshness", "enum")]
checks << ["provenance.confidence", named(src, "FRESHNESS_CONFIDENCE"),
           schema_enum("schemas/knowledge-capture-output.schema.json",
                       "properties", "provenance", "properties", "confidence", "enum")]
checks << ["provenance field set", named(src, "PROVENANCE_KEYS"),
           YAML.load_file("schemas/knowledge-capture-output.schema.json")["properties"]["provenance"]["properties"].keys.sort]
checks << ["evidence-freshness.marks[].state", named(src, "FRESHNESS_MARK_STATES"),
           schema_enum("schemas/evidence-freshness.schema.yaml",
                       "properties", "marks", "items", "properties", "state", "enum")]
# The mark writer hardcodes the same three states (it cannot require the
# validator — that file runs a CLI at load), so scrape it as a third party.
checks << ["mark-evidence-stale.rb MARK_STATES", named(src, "FRESHNESS_MARK_STATES"),
           named(File.read("scripts/mark-evidence-stale.rb", encoding: "UTF-8"), "MARK_STATES")]
# The REPORTER is the third consumer of the same subset. It once filtered on the
# full six-state vocabulary, so a hand-appended `current` mark overwrote a real
# degrading one (last-write-wins) and emptied --degraded while the validator
# still blocked. Pin it here so writer, validator and reporter cannot diverge.
checks << ["knowledge-freshness.rb MARK_STATES", named(src, "FRESHNESS_MARK_STATES"),
           named(File.read("scripts/knowledge-freshness.rb", encoding: "UTF-8"), "MARK_STATES")]
# ev-NNN and run-id grammars restated in the freshness schema must behave
# identically to the validator's, same sample-set comparison as above.
checks << ["evidence-freshness.evidence_id grammar", ev_validator,
           ev_samples.map { |s| Regexp.new(pattern_at("schemas/evidence-freshness.schema.yaml", "properties", "marks", "items", "properties", "evidence_id", "pattern")).match?(s) }]
checks << ["evidence-freshness.run_id grammar", run_id_validator,
           run_id_samples.map { |s| Regexp.new(pattern_at("schemas/evidence-freshness.schema.yaml", "properties", "marks", "items", "properties", "run_id", "pattern")).match?(s) }]
checks << ["provenance.evidence_refs grammar", ev_validator,
           ev_samples.map { |s| Regexp.new(pattern_at("schemas/knowledge-capture-output.schema.json", "properties", "provenance", "properties", "evidence_refs", "items", "pattern")).match?(s) }]
checks << ["provenance.run_id grammar", run_id_validator,
           run_id_samples.map { |s| Regexp.new(pattern_at("schemas/knowledge-capture-output.schema.json", "properties", "provenance", "properties", "run_id", "pattern")).match?(s) }]
checks << ["provenance.repo_origin grammar", origin_validator,
           origin_samples.map { |s| Regexp.new(pattern_at("schemas/knowledge-capture-output.schema.json", "properties", "provenance", "properties", "repo_origin", "pattern")).match?(s) }]
# --- end issue #15 block -----------------------------------------------------

# Writer vs validator: same constant names, so a rename or an added value on
# either side fails here instead of at runtime.
%w[RUN_ROLES RUN_OUTCOME_STATUSES RUN_VALIDATION_RESULTS RUN_TERMINATIONS RUN_USAGE_KEYS].each do |const|
  checks << ["record-run.rb #{const}", named(src, const), named(writer, const)]
end

# ── Policy preflight (#17) ───────────────────────────────────────────────────
# Three-way: validate-yaml.rb, schemas/preflight.schema.yaml, and the gate that
# writes the records. A safety gate whose enums drift from its validator would
# fail closed at runtime on a record it just wrote — pin all three here instead.
gate = File.read("scripts/preflight.rb", encoding: "UTF-8")
pf_action_enum = YAML.load_file("schemas/preflight.schema.yaml")["properties"]["preflight"]["items"]["properties"]["request"]["properties"]["action"]["oneOf"]
                     .map { |x| x["enum"] }.compact.first.sort
checks.concat([
  ["preflight.outcome", named(src, "PREFLIGHT_OUTCOMES"),
   schema_enum("schemas/preflight.schema.yaml", "properties", "preflight", "items", "properties", "outcome", "enum")],
  ["preflight.input.trust", named(src, "PREFLIGHT_TRUST"),
   schema_enum("schemas/preflight.schema.yaml", "properties", "preflight", "items", "properties", "input", "properties", "trust", "enum")],
  ["preflight.sensitivity.level", named(src, "SENSITIVITY_LEVELS"),
   schema_enum("schemas/preflight.schema.yaml", "properties", "preflight", "items", "properties", "sensitivity", "properties", "level", "enum")],
  ["preflight.request.action", named(src, "PREFLIGHT_ACTIONS"), pf_action_enum]
])
%w[SENSITIVITY_LEVELS PREFLIGHT_ACTIONS PREFLIGHT_OUTCOMES PREFLIGHT_TRUST].each do |const|
  checks << ["preflight.rb #{const}", named(src, const), named(gate, const)]
end
# The gate's exit codes are the driver's contract, so the outcome vocabulary and
# the exit map must cover exactly the same set.
checks << ["preflight.rb EXIT_BY_OUTCOME keys", named(src, "PREFLIGHT_OUTCOMES"),
           gate[/EXIT_BY_OUTCOME\s*=\s*\{(.+?)\}\.freeze/m, 1].scan(/"([a-z_]+)"\s*=>/).flatten.sort]

# --- completion gates: pass/na metadata + meta actor parity (PR #29 review) ---
# allOf is a list, so fetch the node directly instead of using schema_enum.
gate_rule = YAML.load_file("schemas/status.schema.yaml")["properties"]["completion_gates"]["additionalProperties"]["allOf"][0]
checks << ["completion_gates pass/na required metadata", CompletionGuard::RESOLUTION_METADATA_KEYS.sort,
           gate_rule.fetch("then").fetch("required").sort]
checks << ["completion_gates resolved statuses", CompletionGuard::RESOLVED_STATUSES.sort,
           gate_rule.fetch("if").fetch("properties").fetch("status").fetch("enum").sort]
validator_actors = (named(src, "AGENTS") + ["orchestrator"]).sort
checks << ["meta.events[].agent (validator STATUS_ACTORS)", validator_actors,
           schema_enum("schemas/meta.schema.yaml", "properties", "events", "items", "properties", "agent", "enum")]
checks << ["CompletionGuard::STATUS_ACTORS mirror", validator_actors, CompletionGuard::STATUS_ACTORS.sort]
# --- authorization ledger (issue #28, Phase 1B.1) ------------------------------
auth_schema = YAML.load_file("schemas/authorization.schema.yaml")
auth_item = auth_schema["properties"]["authorizations"]["items"]
checks << ["authorization.grant.action (AuthorizationLedger::ACTIONS)", AuthorizationLedger::ACTIONS.sort,
           auth_item["properties"]["action"]["enum"].sort]
checks << ["authorization.type", AuthorizationLedger::TYPES.sort, auth_item["properties"]["type"]["enum"].sort]
checks << ["authorization common required keys", AuthorizationLedger::COMMON_REQUIRED_KEYS.sort, auth_item["required"].sort]
gate_props = YAML.load_file("schemas/status.schema.yaml")["properties"]["completion_gates"]["additionalProperties"]["properties"]
checks << ["status.completion_gates.requires_authorization (ACTIONS)", AuthorizationLedger::ACTIONS.sort,
           gate_props["requires_authorization"]["enum"].sort]
authz_samples = %w[authz-001 authz-999 authz-1000 authz-01 authz-abc AUTHZ-001 authz-0001 authz-]
authz_validator = authz_samples.map { |s| AuthorizationLedger::ID_PATTERN.match?(s) }
checks << ["authorization.id grammar", authz_validator,
           authz_samples.map { |s| Regexp.new(auth_item["properties"]["id"]["pattern"]).match?(s) }]
checks << ["authorization.revokes grammar", authz_validator,
           authz_samples.map { |s| Regexp.new(auth_item["properties"]["revokes"]["pattern"]).match?(s) }]
checks << ["status gate authorization_refs grammar", authz_validator,
           authz_samples.map { |s| Regexp.new(gate_props["authorization_refs"]["items"]["pattern"]).match?(s) }]
checks << ["status gate authorization_through grammar", authz_validator,
           authz_samples.map { |s| Regexp.new(gate_props["authorization_through"]["pattern"]).match?(s) }]
ts_samples = ["2026-09-30T10:00:00Z", "2026-09-30 10:00:00", "2026-09-30T10:00:00+07:00", "2026-09-30T10:00Z", ""]
ts_validator = ts_samples.map { |s| AuthorizationLedger::TIMESTAMP_PATTERN.match?(s) }
checks << ["authorization.at grammar", ts_validator,
           ts_samples.map { |s| Regexp.new(auth_item["properties"]["at"]["pattern"]).match?(s) }]
checks << ["authorization.expires_at grammar", ts_validator,
           ts_samples.map { |s| Regexp.new(auth_item["properties"]["expires_at"]["pattern"]).match?(s) }]
# --- end authorization ledger block ---------------------------------------------
# --- end completion gates block ----------------------------------------------

# --- plan revisions (issue #28 Phase 2A) ----------------------------------------
rev_item = YAML.load_file("schemas/status.schema.yaml")["properties"]["revisions"]["items"]
checks << ["status.revisions.kind", PlanRevisions::KINDS.sort, rev_item["properties"]["kind"]["enum"].sort]
rev_samples = %w[rev-001 rev-0001 rev-1000 rev-01 rev-1 rev-abc REV-001 rev-001x]
checks << ["status.revisions.id grammar", rev_samples.map { |s| !PlanRevisions.id_number(s).nil? },
           rev_samples.map { |s| Regexp.new(rev_item["properties"]["id"]["pattern"]).match?(s) }]
checks << ["status.revisions.at grammar", ts_validator,
           ts_samples.map { |s| Regexp.new(rev_item["properties"]["at"]["pattern"]).match?(s) }]
checks << ["status.revisions effect names", ["a", "wave_1", "Bad", "1a", "a-b", ""].map { |s| CompletionGuard::GATE_NAME_PATTERN.match?(s) },
           ["a", "wave_1", "Bad", "1a", "a-b", ""].map { |s| Regexp.new(rev_item["properties"]["effects"]["properties"]["gates_declared"]["items"]["pattern"]).match?(s) }]
# --- end plan revisions block ---------------------------------------------------

# --- gate ordering (issue #28 Phase 2B) -----------------------------------------
after_samples = ["a", "wave_1", "Bad", "1a", "a-b", ""]
checks << ["status.completion_gates.after item grammar", after_samples.map { |s| CompletionGuard::GATE_NAME_PATTERN.match?(s) },
           after_samples.map { |s| Regexp.new(pattern_at("schemas/status.schema.yaml", "properties", "completion_gates", "additionalProperties", "properties", "after", "items", "pattern")).match?(s) }]
# --- end gate ordering block ----------------------------------------------------

# --- gate run records (issue #28 Phase 2C) --------------------------------------
gate_props = YAML.load_file("schemas/status.schema.yaml")["properties"]["completion_gates"]["additionalProperties"]["properties"]
checks << ["status.completion_gates.ran keys", CompletionGuard::RAN_KEYS.sort, gate_props.fetch("ran")["properties"].keys.sort]
url_samples = ["https://github.com/x/y/pull/1", "http://x", "https://", "https://a b", "ftp://x", ""]
checks << ["status.completion_gates.ran.url grammar", url_samples.map { |s| CompletionGuard::RAN_URL_PATTERN.match?(s) },
           url_samples.map { |s| Regexp.new(gate_props.fetch("ran")["properties"]["url"]["pattern"]).match?(s) }]
checks << ["status.completion_gates.requires_record", [true], [gate_props.fetch("requires_record")["const"]]]
# --- hold / question timestamps -------------------------------------------------
# validate_hold and validate_question share HOLD_AT_PATTERN (UTC, Z only); both
# schema fields must behave the same. A missing schema pattern is a failing
# check (matches nothing), not a crash.
hold_at_re = Regexp.new(src.match(/^HOLD_AT_PATTERN\s*=\s*\/(.+?)\/\.freeze/)[1])
hold_at_samples = ["2026-12-26T01:02:03Z", "2026-12-26T01:02:03+07:00", "2026-12-26", "2026-12-26 01:02:03", "2026-12-26T01:02Z", "2026-12-26T01:02:03.5Z", ""]
hold_at_validator = hold_at_samples.map { |s| hold_at_re.match?(s) }
status_props = YAML.load_file("schemas/status.schema.yaml")["properties"]
%w[hold question].each do |field|
  pat = status_props.dig(field, "properties", "at", "pattern")
  checks << ["status.#{field}.at grammar", hold_at_validator,
             hold_at_samples.map { |s| pat ? Regexp.new(pat).match?(s) : :no_schema_pattern }]
end
# --- end hold / question timestamps block ---------------------------------------

# --- end gate run records block -------------------------------------------------

# --- PM gate plan (issue #28 Phase 2E) ------------------------------------------
plan_item = YAML.load_file("schemas/task.schema.yaml")["properties"].fetch("completion_gates")["items"]
checks << ["task.completion_gates item keys", CompletionGuard::PLAN_GATE_KEYS.sort, plan_item["properties"].keys.sort]
checks << ["task.completion_gates.requires_authorization", AuthorizationLedger::ACTIONS.sort,
           plan_item["properties"]["requires_authorization"]["enum"].sort]
# --- end PM gate plan block -----------------------------------------------------

failed = false
checks.each do |label, validator_enum, schema_enum|
  if validator_enum == schema_enum
    puts "  ok: #{label} (#{validator_enum.size} values agree)"
  else
    failed = true
    puts "[FAIL] #{label} DRIFT from validate-yaml.rb:"
    puts "    validate-yaml.rb: #{validator_enum.inspect}"
    puts "    counterpart:      #{schema_enum.inspect}"
  end
end
abort "[FAIL] schema/validator drift detected" if failed
puts "[PASS] schema-validator-parity: validator and schemas agree on all checked enums"
RUBY
