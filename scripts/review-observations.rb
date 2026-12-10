#!/usr/bin/env ruby
# frozen_string_literal: true

# SPAR-98 Step 0D: structured review observations on status.yaml history.
#
# A library. The writer (update-completion-gate.rb record-review), the
# status validator, and the read-only learning collector all use this file
# so identity, dispositions, and supersession stay one rule. It does not
# read GitHub or Multica and it does not write.

require "yaml"
require "date"
require "time"

module ReviewObservations
  PHASE = "review_observations_recorded"
  RECORDING_ACTORS = %w[pm orchestrator].freeze
  DISPOSITIONS = %w[defects_found no_defect unknown].freeze
  ROW_KEYS = %w[phase agent reason at operator review_observations].freeze
  ENTRY_KEYS = %w[
    repository pr reviewed_revision verdict_ref verdict_at scope
    disposition findings unknown_reason supersedes
  ].freeze
  FINDING_KEYS = %w[id defect_class evidence_refs].freeze
  SUPERSEDES_KEYS = %w[reviewed_revision verdict_ref].freeze
  TIMESTAMP = /\A\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z\z/.freeze
  SHA = /\A[0-9a-f]{40}\z/.freeze
  REPO = %r{\A[^\s/]+(?:/[^\s/]+)+\z}.freeze
  GITHUB_REF = /\Agithub:(?:review|comment|review_comment):[1-9]\d*\z/.freeze
  MULTICA_REF = /\Amultica:comment:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\z/.freeze
  OFFICE_REF = /\Aoffice:evidence:ev-\d{3,}\z/.freeze
  GIT_REF = /\Agit:commit:[0-9a-f]{40}\z/.freeze
  FINDING_ID = /\A\S{1,120}\z/.freeze

  module_function

  def observation_row?(entry)
    entry.is_a?(Hash) && entry["phase"].to_s == PHASE
  end

  def defect_classes
    return @defect_classes if defined?(@defect_classes) && @defect_classes

    src = File.read(File.join(File.expand_path("..", __dir__), "validate-yaml.rb"), encoding: "UTF-8")
    match = src.match(/^DEFECT_CLASSES\s*=\s*%w\[([^\]]*)\]/m)
    raise "review-observations: DEFECT_CLASSES not found in validate-yaml.rb" unless match

    @defect_classes = match[1].split.freeze
  end

  def load_submission(path)
    raw = File.read(path, encoding: "UTF-8")
    data = YAML.safe_load(raw, permitted_classes: [Date, Time], aliases: false)
    list, errors = submission_list(data)
    [list, errors]
  rescue Errno::ENOENT
    [nil, ["review observations file not found: #{path}"]]
  rescue Psych::SyntaxError => e
    [nil, ["review observations file is not valid YAML: #{e.message}"]]
  end

  def submission_list(data)
    if data.is_a?(Array)
      return [nil, ["review observations file is empty"]] if data.empty?

      [data, []]
    elsif data.is_a?(Hash) && data.key?("review_observations")
      extra = data.keys - ["review_observations"]
      return [nil, ["review observations file has unexpected key(s): #{extra.join(', ')}"]] unless extra.empty?
      return [nil, ["review_observations must be a list"]] unless data["review_observations"].is_a?(Array)
      return [nil, ["review observations file is empty"]] if data["review_observations"].empty?

      [data["review_observations"], []]
    else
      [nil, ["review observations file must be a list"]]
    end
  end

  def known_evidence_ids(task_dir)
    path = File.join(task_dir, "evidence.yaml")
    return [] unless File.file?(path)

    ledger = YAML.safe_load(File.read(path, encoding: "UTF-8"), permitted_classes: [Date, Time], aliases: true)
    return nil unless ledger.is_a?(Hash)

    Array(ledger["evidence"]).map { |entry| entry["id"] if entry.is_a?(Hash) && entry["id"].is_a?(String) }.compact
  rescue Psych::Exception, ArgumentError, SystemCallError
    # Syntax errors, classes the safe loader rejects, and a file this process
    # cannot open are the same outcome: the ledger cannot be resolved.
    nil
  end

  # True when stored history or the incoming batch names an office evidence
  # id. The writer uses this to avoid opening evidence.yaml otherwise.
  def office_evidence_cited?(history, submission)
    raw = []
    Array(history).each do |row|
      next unless observation_row?(row)

      raw.concat(Array(row["review_observations"]))
    end
    raw.concat(Array(submission))
    raw.any? { |entry| raw_cites_office_evidence?(entry) }
  end

  def raw_cites_office_evidence?(entry)
    return false unless entry.is_a?(Hash)

    refs = [entry["verdict_ref"]]
    Array(entry["findings"]).each do |finding|
      next unless finding.is_a?(Hash)

      refs.concat(Array(finding["evidence_refs"]))
    end
    refs.any? { |ref| ref.is_a?(String) && ref.strip.downcase.start_with?("office:evidence:") }
  end

  # Returns a plan for the writer.
  # action: "append", "noop", or "reject"
  # exit_code: 0, 2 (caller payload), or 3 (existing history or local evidence)
  def plan_append(history, submission, now:, known_evidence:)
    unless history.nil? || history.is_a?(Array)
      return plan_reject(3, ["status.yaml history is not a list"])
    end

    classes = defect_classes
    existing = parse_rows(Array(history), classes, "status.yaml history")
    return plan_reject(3, existing[:errors]) unless existing[:errors].empty?

    incoming = parse_entries(submission, classes, "review_observations", now: now)
    return plan_reject(2, incoming[:errors]) unless incoming[:errors].empty?

    if known_evidence.nil?
      cited = (existing[:entries] + incoming[:entries]).any? { |entry| cites_office_evidence?(entry) }
      return plan_reject(3, ["evidence.yaml is unreadable"]) if cited

      known_evidence = []
    end

    evidence_errors = unresolved_evidence(existing[:entries] + incoming[:entries], known_evidence, "review_observations")
    return plan_reject(3, evidence_errors) unless evidence_errors.empty?

    fresh = []
    incoming[:entries].each_with_index do |entry, index|
      prior = existing[:by_key][entry[:key]]
      if prior.nil?
        fresh << entry
      elsif prior[:comparable] != entry[:comparable]
        return plan_reject(2, ["review_observations[#{index}] conflicts with an existing occurrence #{format_key(entry[:key])}"])
      end
    end

    combined_errors = cross_errors(existing[:entries] + fresh)
    return plan_reject(2, combined_errors) unless combined_errors.empty?
    return { "action" => "noop", "exit_code" => 0, "errors" => [], "entries" => [] } if fresh.empty?

    { "action" => "append", "exit_code" => 0, "errors" => [], "entries" => fresh.map { |entry| entry[:stored] } }
  end

  def history_errors(history, label, task_dir: nil, now: Time.now.utc)
    return ["#{label} must be a list"] unless history.is_a?(Array)

    classes = defect_classes
    parsed = parse_rows(history, classes, label, now: now)
    errors = parsed[:errors]
    # Same rule as the writer: a ledger that cannot be parsed matters only
    # when an observation cites office:evidence. Direct-source history, and a
    # legacy task with no observations, stay valid. Directory validation of
    # evidence.yaml itself is unchanged.
    cited = parsed[:entries].any? { |entry| cites_office_evidence?(entry) }
    if task_dir && cited
      known = known_evidence_ids(task_dir)
      if known.nil?
        errors << "#{label} evidence.yaml is unreadable"
      else
        errors.concat(unresolved_evidence(parsed[:entries], known, label))
      end
    end
    errors
  end

  # Read-only description. Does not resolve the local evidence ledger: a
  # moved checkout must not turn old source refs into invalid rows.
  def summarize(history, classes: nil)
    classes ||= defect_classes
    blank = {
      "occurrences" => { "observed" => 0, "effective" => 0, "superseded" => 0 },
      "dispositions" => { "defects_found" => 0, "no_defect" => 0, "unknown" => 0 },
      "findings" => { "distinct" => 0, "classified" => 0 },
      "possible_overlaps" => [],
      "invalid" => 0,
      "effective_classes" => []
    }
    return blank unless history.is_a?(Array)

    parsed = parse_rows(history, classes, "history")
    if parsed[:errors].any?
      blank["invalid"] = history.count { |row| row.is_a?(Hash) && (observation_row?(row) || row.key?("review_observations")) }
      blank["invalid"] = 1 if blank["invalid"].zero?
      return blank
    end

    entries = parsed[:entries]
    superseded = superseded_keys(entries)
    effective = entries.reject { |entry| superseded.include?(entry[:key]) }
    dispositions = { "defects_found" => 0, "no_defect" => 0, "unknown" => 0 }
    effective.each { |entry| dispositions[entry[:stored]["disposition"]] += 1 }

    distinct = {}
    classified = {}
    classes_out = []
    effective.each do |entry|
      entry[:stored].fetch("findings", []).each do |finding|
        key = [entry[:stored]["repository"], entry[:stored]["pr"], finding["id"]]
        distinct[key] = true
        if finding["defect_class"]
          classified[key] = true
          classes_out << finding["defect_class"]
        end
      end
    end

    blank["occurrences"] = {
      "observed" => entries.size,
      "effective" => effective.size,
      "superseded" => entries.size - effective.size
    }
    blank["dispositions"] = dispositions
    blank["findings"] = { "distinct" => distinct.size, "classified" => classified.size }
    blank["possible_overlaps"] = overlap_diagnostics(effective)
    blank["effective_classes"] = classes_out
    blank
  end

  def parse_rows(history, classes, label, now: nil)
    errors = []
    entries = []
    history.each_with_index do |row, index|
      next unless row.is_a?(Hash)
      if row.key?("review_observations") && !observation_row?(row)
        errors << "#{label}[#{index}].review_observations requires phase #{PHASE}"
        next
      end
      next unless observation_row?(row)

      row_label = "#{label}[#{index}]"
      extra = row.keys - ROW_KEYS
      errors << "#{row_label} has unexpected key(s): #{extra.join(', ')}" unless extra.empty?
      errors << "#{row_label}.agent must be pm or orchestrator" unless RECORDING_ACTORS.include?(row["agent"])
      errors << "#{row_label}.reason must be a non-empty string" unless row["reason"].is_a?(String) && !row["reason"].strip.empty?
      recorded_at = time_text(row["at"])
      errors << "#{row_label}.at must be a UTC timestamp" unless recorded_at
      unless row["review_observations"].is_a?(Array) && !row["review_observations"].empty?
        errors << "#{row_label}.review_observations must be a non-empty list"
        next
      end

      parsed = parse_entries(row["review_observations"], classes, "#{row_label}.review_observations", now: now, recorded_at: recorded_at)
      errors.concat(parsed[:errors])
      entries.concat(parsed[:entries]) if parsed[:errors].empty?
    end
    errors.concat(duplicate_key_errors(entries))
    errors.concat(cross_errors(entries)) if errors.empty?
    by_key = {}
    entries.each { |entry| by_key[entry[:key]] = entry } if errors.empty?
    { errors: errors, entries: errors.empty? ? entries : [], by_key: by_key }
  end

  def parse_entries(list, classes, label, now: nil, recorded_at: nil)
    errors = []
    entries = []
    unless list.is_a?(Array)
      return { errors: ["#{label} must be a list"], entries: [] }
    end

    list.each_with_index do |raw, index|
      stored, entry_errors = canonicalize(raw, classes, "#{label}[#{index}]", now: now, recorded_at: recorded_at)
      errors.concat(entry_errors)
      next unless entry_errors.empty?

      entries << {
        key: occurrence_key(stored),
        comparable: comparable(stored),
        stored: stored
      }
    end
    errors.concat(duplicate_key_errors(entries, label))
    { errors: errors, entries: errors.empty? ? entries : [] }
  end

  def canonicalize(raw, classes, label, now: nil, recorded_at: nil)
    return [nil, ["#{label} must be a map"]] unless raw.is_a?(Hash)

    errors = []
    extra = raw.keys - ENTRY_KEYS
    errors << "#{label} has unexpected key(s): #{extra.join(', ')}" unless extra.empty?

    repository = raw["repository"].is_a?(String) ? raw["repository"].strip.downcase : nil
    errors << "#{label}.repository must be owner/repo" unless repository&.match?(REPO)

    pr = raw["pr"]
    errors << "#{label}.pr must be a positive integer" unless pr.is_a?(Integer) && pr.positive?

    revision = raw["reviewed_revision"].is_a?(String) ? raw["reviewed_revision"].strip.downcase : nil
    errors << "#{label}.reviewed_revision must be a full lowercase commit SHA" unless revision&.match?(SHA)

    verdict_ref = normalize_ref(raw["verdict_ref"], verdict: true)
    errors << "#{label}.verdict_ref must be a github, multica, or office evidence id" unless verdict_ref

    verdict_at = time_text(raw["verdict_at"])
    if verdict_at.nil?
      errors << "#{label}.verdict_at must be a UTC timestamp string"
    else
      errors << "#{label}.verdict_at is in the future" if now && verdict_at > format_time(now)
      errors << "#{label}.verdict_at is later than the recording time" if recorded_at && verdict_at > recorded_at
    end

    scope = raw["scope"].is_a?(String) ? raw["scope"].strip : nil
    errors << "#{label}.scope must be a non-empty string" if scope.nil? || scope.empty?

    disposition = raw["disposition"]
    if disposition == "missing"
      errors << "#{label}.disposition rejects explicit missing; missing comes from the review inventory"
    elsif !DISPOSITIONS.include?(disposition)
      errors << "#{label}.disposition must be one of: #{DISPOSITIONS.join(', ')}"
    end

    unknown_reason = nil
    if raw.key?("unknown_reason")
      unknown_reason = raw["unknown_reason"].is_a?(String) ? raw["unknown_reason"].strip : nil
      errors << "#{label}.unknown_reason must be a non-empty string" if unknown_reason.nil? || unknown_reason.empty?
      errors << "#{label}.unknown_reason is only valid when disposition is unknown" if disposition && disposition != "unknown"
    elsif disposition == "unknown"
      errors << "#{label}.unknown_reason is required"
    end

    findings = []
    if raw.key?("findings")
      if raw["findings"].is_a?(Array)
        seen_ids = {}
        raw["findings"].each_with_index do |finding, finding_index|
          stored_finding, finding_errors = canonicalize_finding(finding, classes, "#{label}.findings[#{finding_index}]")
          errors.concat(finding_errors)
          next unless finding_errors.empty?

          if seen_ids[stored_finding["id"]]
            errors << "#{label}.findings[#{finding_index}].id duplicates #{stored_finding['id']}"
          end
          seen_ids[stored_finding["id"]] = true
          findings << stored_finding
        end
      else
        errors << "#{label}.findings must be a list"
      end
    end
    if disposition == "defects_found" && findings.empty?
      errors << "#{label}.findings must include a confirmed finding"
    elsif disposition && disposition != "defects_found" && !findings.empty?
      errors << "#{label}.findings are not valid when disposition is #{disposition}"
    end

    supersedes = nil
    if raw.key?("supersedes")
      supersedes, supersedes_errors = canonicalize_supersedes(raw["supersedes"], "#{label}.supersedes")
      errors.concat(supersedes_errors)
    end

    return [nil, errors] unless errors.empty?

    stored = {
      "repository" => repository,
      "pr" => pr,
      "reviewed_revision" => revision,
      "verdict_ref" => verdict_ref,
      "verdict_at" => verdict_at,
      "scope" => scope,
      "disposition" => disposition
    }
    stored["unknown_reason"] = unknown_reason if disposition == "unknown"
    stored["findings"] = findings.sort_by { |finding| finding["id"] } unless findings.empty?
    stored["supersedes"] = supersedes if supersedes
    [stored, []]
  end

  def canonicalize_finding(raw, classes, label)
    return [nil, ["#{label} must be a map"]] unless raw.is_a?(Hash)

    errors = []
    extra = raw.keys - FINDING_KEYS
    errors << "#{label} has unexpected key(s): #{extra.join(', ')}" unless extra.empty?
    id = raw["id"].is_a?(String) ? raw["id"].strip : nil
    errors << "#{label}.id must be a stable finding id" unless id&.match?(FINDING_ID)

    defect_class = nil
    if raw.key?("defect_class")
      defect_class = raw["defect_class"]
      errors << "#{label}.defect_class must be one of: #{classes.join(', ')}" unless classes.include?(defect_class)
    end

    refs = raw["evidence_refs"]
    stored_refs = []
    if refs.is_a?(Array) && !refs.empty?
      refs.each_with_index do |ref, index|
        normalized = normalize_ref(ref, verdict: false)
        if normalized
          stored_refs << normalized
        else
          errors << "#{label}.evidence_refs[#{index}] must be a typed source ref"
        end
      end
    else
      errors << "#{label}.evidence_refs must include a typed source ref"
    end
    return [nil, errors] unless errors.empty?

    stored = { "id" => id, "evidence_refs" => stored_refs.sort.uniq }
    stored["defect_class"] = defect_class if defect_class
    [stored, []]
  end

  def canonicalize_supersedes(raw, label)
    return [nil, ["#{label} must be a map"]] unless raw.is_a?(Hash)

    errors = []
    extra = raw.keys - SUPERSEDES_KEYS
    errors << "#{label} has unexpected key(s): #{extra.join(', ')}" unless extra.empty?
    revision = raw["reviewed_revision"].is_a?(String) ? raw["reviewed_revision"].strip.downcase : nil
    verdict_ref = normalize_ref(raw["verdict_ref"], verdict: true)
    errors << "#{label}.reviewed_revision must be a full commit SHA" unless revision&.match?(SHA)
    errors << "#{label}.verdict_ref must be a typed verdict id" unless verdict_ref
    return [nil, errors] unless errors.empty?

    [{ "reviewed_revision" => revision, "verdict_ref" => verdict_ref }, []]
  end

  def normalize_ref(value, verdict:)
    return nil unless value.is_a?(String)

    text = value.strip.downcase
    return text if text.match?(GITHUB_REF) || text.match?(MULTICA_REF) || text.match?(OFFICE_REF)
    return text if !verdict && text.match?(GIT_REF)

    nil
  end

  def time_text(value)
    return nil unless value.is_a?(String) && value.match?(TIMESTAMP)

    year, month, day, hour, minute, second = value.scan(/\d+/).map(&:to_i)
    parsed = Time.utc(year, month, day, hour, minute, second)
    format_time(parsed) == value ? value : nil
  rescue ArgumentError
    nil
  end

  def format_time(time)
    time.utc.strftime("%Y-%m-%dT%H:%M:%SZ")
  end

  def occurrence_key(stored)
    [stored["repository"], stored["pr"], stored["reviewed_revision"], stored["verdict_ref"]]
  end

  def comparable(stored)
    findings = Array(stored["findings"]).map do |finding|
      [finding["id"], finding["defect_class"], finding["evidence_refs"]]
    end
    supersedes = stored["supersedes"]
    [
      stored["repository"], stored["pr"], stored["reviewed_revision"], stored["verdict_ref"],
      stored["verdict_at"], stored["scope"], stored["disposition"], stored["unknown_reason"],
      findings,
      supersedes && [supersedes["reviewed_revision"], supersedes["verdict_ref"]]
    ]
  end

  def duplicate_key_errors(entries, label = nil)
    seen = {}
    errors = []
    entries.each do |entry|
      if seen[entry[:key]]
        prefix = label ? "#{label} " : ""
        errors << "#{prefix}duplicate occurrence key #{format_key(entry[:key])}"
      end
      seen[entry[:key]] = true
    end
    errors
  end

  def cross_errors(entries)
    errors = []
    by_key = {}
    entries.each { |entry| by_key[entry[:key]] = entry }
    superseded_by = Hash.new { |hash, key| hash[key] = [] }
    entries.each do |entry|
      supersedes = entry[:stored]["supersedes"]
      next unless supersedes

      predecessor = [entry[:stored]["repository"], entry[:stored]["pr"], supersedes["reviewed_revision"], supersedes["verdict_ref"]]
      if predecessor == entry[:key] || !by_key.key?(predecessor)
        errors << "missing supersession predecessor #{format_key(predecessor)}"
        next
      end
      if entry[:stored]["verdict_at"] < by_key[predecessor][:stored]["verdict_at"]
        errors << "supersession verdict_at is earlier than #{format_key(predecessor)}"
      end
      superseded_by[predecessor] << entry[:key]
    end
    superseded_by.each do |predecessor, replacements|
      next if replacements.size < 2

      errors << "forked supersession of #{format_key(predecessor)}"
    end
    errors.concat(supersession_cycle_errors(entries, by_key))

    superseded = superseded_keys(entries)
    classes_for = Hash.new { |hash, key| hash[key] = [] }
    entries.each do |entry|
      next if superseded.include?(entry[:key])

      Array(entry[:stored]["findings"]).each do |finding|
        next unless finding["defect_class"]

        classes_for[[entry[:stored]["repository"], entry[:stored]["pr"], finding["id"]]] << finding["defect_class"]
      end
    end
    classes_for.each do |key, values|
      next if values.uniq.size < 2

      errors << "conflicting defect class for #{key[0]}##{key[1]} finding #{key[2]}"
    end
    errors
  end

  # A correction chain is a tree. A cycle (A supersedes B and B supersedes A,
  # or a longer loop) would mark every occurrence superseded and drop its
  # findings. Reject the whole set instead. An equal verdict_at is still a
  # legal chain; only the loop is an error.
  def supersession_cycle_errors(entries, by_key)
    parent = {}
    entries.each do |entry|
      supersedes = entry[:stored]["supersedes"]
      next unless supersedes

      predecessor = [
        entry[:stored]["repository"], entry[:stored]["pr"],
        supersedes["reviewed_revision"], supersedes["verdict_ref"]
      ]
      next if predecessor == entry[:key] || !by_key.key?(predecessor)

      parent[entry[:key]] = predecessor
    end

    errors = []
    reported = {}
    parent.each_key do |start|
      next if reported[start]

      path = []
      index = {}
      node = start
      while parent.key?(node) && !reported[node]
        if index.key?(node)
          cycle = path[index[node]..-1]
          errors << "supersession cycle #{cycle.map { |key| format_key(key) }.sort.join('; ')}"
          cycle.each { |key| reported[key] = true }
          break
        end
        index[node] = path.length
        path << node
        node = parent[node]
      end
    end
    errors
  end

  def superseded_keys(entries)
    keys = {}
    by_key = {}
    entries.each { |entry| by_key[entry[:key]] = entry }
    entries.each do |entry|
      supersedes = entry[:stored]["supersedes"]
      next unless supersedes

      predecessor = [entry[:stored]["repository"], entry[:stored]["pr"], supersedes["reviewed_revision"], supersedes["verdict_ref"]]
      keys[predecessor] = true if by_key.key?(predecessor)
    end
    keys
  end

  def overlap_diagnostics(effective)
    groups = Hash.new { |hash, key| hash[key] = { "ids" => [], "keys" => [] } }
    effective.each do |entry|
      Array(entry[:stored]["findings"]).each do |finding|
        next unless finding["defect_class"]

        group = groups[[entry[:stored]["repository"], entry[:stored]["pr"], finding["defect_class"]]]
        group["ids"] << finding["id"] unless group["ids"].include?(finding["id"])
        group["keys"] << entry[:key] unless group["keys"].include?(entry[:key])
      end
    end
    groups.map do |(repository, pr, defect_class), group|
      next if group["ids"].size < 2 || group["keys"].size < 2

      {
        "repository" => repository,
        "pr" => pr,
        "defect_class" => defect_class,
        "finding_ids" => group["ids"].sort
      }
    end.compact
  end

  def cites_office_evidence?(entry)
    refs = [entry[:stored]["verdict_ref"]]
    Array(entry[:stored]["findings"]).each { |finding| refs.concat(finding["evidence_refs"]) }
    refs.any? { |ref| ref.start_with?("office:evidence:") }
  end

  def unresolved_evidence(entries, known_evidence, label)
    errors = []
    entries.each do |entry|
      refs = [entry[:stored]["verdict_ref"]]
      Array(entry[:stored]["findings"]).each { |finding| refs.concat(finding["evidence_refs"]) }
      refs.each do |ref|
        next unless ref.start_with?("office:evidence:")

        id = ref.sub("office:evidence:", "")
        next if known_evidence.include?(id)

        errors << "#{label} unresolved evidence id #{id}"
      end
    end
    errors.uniq
  end

  def format_key(key)
    "#{key[0]}##{key[1]}@#{key[2]} #{key[3]}"
  end

  def plan_reject(code, errors)
    { "action" => "reject", "exit_code" => code, "errors" => errors, "entries" => [] }
  end
end
