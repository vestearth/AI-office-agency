#!/usr/bin/env bash
set -euo pipefail

# Issue #28 Phase 1B.2 — dispatch-time authorization check.
#
# scripts/authorization-dispatch-check.rb answers, for a dispatch of a configured
# role (default devops) on a task with a completion gate that is `pending` and
# carries `requires_authorization`, whether the ledger holds a grant of exactly
# that action valid NOW. The dashboard asks it before each step of a chain.
#
# Every case runs against a COPY of the office (the checker and the config
# resolver read their own office dir), with a temp runs dir.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
# EXIT trap: clean up, keep a failing status, and never let an abort pass as
# success. bash 3.2 can enter this trap with $?=0 after a set -u abort, so
# completion is proven by SUITE_DONE (set just before the final PASS line).
SUITE_DONE=  # an inherited value must never vouch for this run
finish() {
  local rc=$?
  chmod -R u+w "$WORK" 2>/dev/null || true; rm -rf "$WORK"
  [[ "$rc" -ne 0 || -n "${SUITE_DONE:-}" ]] || { echo "[FAIL] $(basename "$0") aborted before its final PASS line"; rc=1; }
  exit "$rc"
}
trap finish EXIT

unset AI_DEV_OFFICE_OWNERSHIP_EPOCH AI_DEV_OFFICE_RUN_ID AI_OFFICE_NOW OFFICE_PROFILE \
  AI_DEV_OFFICE_INPUT_SOURCE AI_DEV_OFFICE_GIT_SYNCED AI_DEV_OFFICE_CONFIG_DIR
export OFFICE_DEPENDENCY_GUARD_ENABLED=false OFFICE_CONTEXT_PROVIDER_ENABLED=false

OFFICE="$WORK/office"
RUNS="$WORK/runs"
mkdir -p "$OFFICE" "$RUNS"
export AI_OFFICE_RUNS_DIR="$RUNS"
# A fixed clock for every grant/expiry case (honored: RUNS is not the live runs/).
export AI_OFFICE_NOW="2026-10-01T12:00:00Z"

for f in validate-yaml.rb office.config.yaml office.team.yaml; do cp "$ROOT_DIR/$f" "$OFFICE/"; done
for d in agents scripts schemas workflows templates profiles; do cp -R "$ROOT_DIR/$d" "$OFFICE/"; done
CHECKER="$OFFICE/scripts/authorization-dispatch-check.rb"

# The shipped config with any authorization_dispatch block removed; each case
# appends its own raw block text (so malformed YAML forms can be written).
ruby -e '
  lines = File.readlines(ARGV[0]); out = []; skip = false
  lines.each do |line|
    if line.start_with?("authorization_dispatch:") then skip = true; next end
    skip = false if skip && !line.start_with?(" ", "\t", "#") && !line.strip.empty?
    out << line unless skip
  end
  File.write(ARGV[1], out.join)' "$OFFICE/office.config.yaml" "$WORK/base-config.yaml"

set_block() {  # <raw block text, empty = the whole block absent>
  { cat "$WORK/base-config.yaml"; printf '\n%s\n' "$1"; } > "$OFFICE/office.config.yaml"
}

fail() { echo "[FAIL] $1"; exit 1; }
ok() { echo "  ok: $1"; }
assert_eq() { [[ "$1" == "$2" ]] || fail "$3: expected '$1' got '$2'"; }

PENDING_DEPLOY='completion_gates:
  prod_deploy:
    status: pending
    requires_authorization: deploy_production'

# mk_task <task_id> [<extra top-level yaml>] [<current_agent>] — echoes the dir
mk_task() {
  local dir="$RUNS/$1" agent="${3:-devops}"
  rm -rf "$dir"; mkdir -p "$dir"
  cat > "$dir/status.yaml" <<YAML
task_id: $1
phase: assigned
state: assigned
iteration: 0
current_agent: $agent
assignment:
  primary: $agent
  parallel: false
ready: true
created_at: "2026-10-01"
updated_at: "2026-10-01"
history: []
${2:-}
YAML
  echo "$dir"
}

# write_ledger <task_dir> <entries yaml, indented two spaces>
write_ledger() {
  printf 'task_id: %s\nauthorizations:\n%s\n' "$(basename "$1")" "$2" > "$1/authorization.yaml"
}

# grant_yaml <id> <action> [<expires_at>]
grant_yaml() {
  printf '  - id: %s\n    type: grant\n    action: %s\n    scope: "prod"\n    actor: alice\n    via: chat\n    reason: "approved"\n    at: "2026-09-01T00:00:00Z"\n' "$1" "$2"
  [[ -z "${3:-}" ]] || printf '    expires_at: "%s"\n' "$3"
}

revoke_yaml() {  # <id> <revokes>
  printf '  - id: %s\n    type: revoke\n    revokes: %s\n    actor: alice\n    via: chat\n    reason: "withdrawn"\n    at: "2026-09-02T00:00:00Z"\n' "$1" "$2"
}

# check <task_id> <role> — runs the checker; sets CK_OUT, CK_RC; stderr in $WORK/ck.err
check() {
  CK_RC=0
  CK_OUT="$(ruby "$CHECKER" decide "$1" --role "$2" 2>"$WORK/ck.err")" || CK_RC=$?
}

expect_check() {  # <task_id> <role> <expected line> <expected rc> <label>
  check "$1" "$2"
  assert_eq "$3" "$CK_OUT" "$5 (line)"
  assert_eq "$4" "$CK_RC" "$5 (exit code)"
}

echo "== L: ledger Index#any_valid_grant? =="
D="$(mk_task TASK-AD-000 "$PENDING_DEPLOY")"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production 2026-10-01T00:00:00Z; grant_yaml authz-002 deploy_production; revoke_yaml authz-003 authz-002; grant_yaml authz-1000 live_load)"
ruby - "$ROOT_DIR/scripts/authorization-ledger.rb" "$D" <<'RUBY' || fail "L: Index#any_valid_grant?"
require ARGV[0]
index = AuthorizationLedger.load(ARGV[1])
now = Time.utc(2026, 10, 1, 12)
expect = lambda do |label, got, want|
  abort "#{label}: expected #{want}, got #{got.inspect}" unless got == want
end
expect.call("expired + revoked -> none", index.any_valid_grant?(action: "deploy_production", at: now, through: "authz-1000"), false)
expect.call("a grant is valid below its revoke's id", index.any_valid_grant?(action: "deploy_production", at: now, through: "authz-002"), true)
expect.call("numeric snapshot past 999", index.any_valid_grant?(action: "live_load", at: now, through: "authz-1000"), true)
expect.call("a grant above the snapshot", index.any_valid_grant?(action: "live_load", at: now, through: "authz-003"), false)
expect.call("exact action only", index.any_valid_grant?(action: "deploy_staging", at: now, through: "authz-1000"), false)
expect.call("before expiry", index.any_valid_grant?(action: "deploy_production", at: Time.utc(2026, 9, 30), through: "authz-001"), true)
expect.call("timestamp string accepted", index.any_valid_grant?(action: "live_load", at: "2026-10-01T12:00:00Z", through: "authz-1000"), true)
empty = AuthorizationLedger::Index.new([])
expect.call("empty ledger", empty.any_valid_grant?(action: "live_load", at: now, through: "authz-001"), false)
RUBY
ok "L: any_valid_grant? reuses valid_grant? (numeric ids, append-order revoke, expiry, exact action)"
echo "== C: checker decide =="
set_block ""
NA="outcome=not_applicable mode=none actions="

# C1: no pending bound gate -> not_applicable, and the ledger is never read (a
# corrupt ledger that WOULD warn on stderr if loaded stays silent).
D="$(mk_task TASK-AD-001)"; printf 'garbage: [\n' > "$D/authorization.yaml"
expect_check TASK-AD-001 devops "$NA" 0 "C1 no completion_gates"
[[ ! -s "$WORK/ck.err" ]] || fail "C1: the ledger must not be read without a pending bound gate: $(cat "$WORK/ck.err")"
D="$(mk_task TASK-AD-002 'completion_gates:
  smoke:
    status: pending')"; printf 'garbage: [\n' > "$D/authorization.yaml"
expect_check TASK-AD-002 devops "$NA" 0 "C1 only unbound pending gates"
[[ ! -s "$WORK/ck.err" ]] || fail "C1: unbound gates must not read the ledger"
D="$(mk_task TASK-AD-003 'completion_gates:
  prod_deploy:
    status: na
    requires_authorization: deploy_production
    actor: alice
    reason: "not deploying"
    updated_at: "2026-09-30T10:00:00Z"')"; printf 'garbage: [\n' > "$D/authorization.yaml"
expect_check TASK-AD-003 devops "$NA" 0 "C1 only resolved bound gates"
[[ ! -s "$WORK/ck.err" ]] || fail "C1: resolved bound gates must not read the ledger"
mkdir -p "$RUNS/TASK-AD-004"
expect_check TASK-AD-004 devops "$NA" 0 "C1 no status.yaml"
set_block 'authorization_dispatch:
  mode: of'
expect_check TASK-AD-001 devops "$NA" 0 "C1 a config typo without a pending bound gate (condition 3 first)"
# A syntactically broken office.config.yaml must not reach a task without a pending bound gate.
printf 'garbage: [\n' > "$OFFICE/office.config.yaml"
expect_check TASK-AD-001 devops "$NA" 0 "C1 a broken office.config.yaml without a pending bound gate"
set_block ""
ok "C1: no pending bound gate -> not_applicable, ledger unread, config unread"

# C2: grants, as of now (AI_OFFICE_NOW) and the current high-water id.
D="$(mk_task TASK-AD-010 "$PENDING_DEPLOY")"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 absent ledger"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production)"
expect_check TASK-AD-010 devops "outcome=authorized mode=warn_only actions=deploy_production" 0 "C2 valid grant"
write_ledger "$D" "$(grant_yaml authz-001 external_side_effect)"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 grant for another action"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production 2026-10-01T12:00:00Z)"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 expires_at == now is not valid"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production 2026-10-01T12:00:01Z)"
expect_check TASK-AD-010 devops "outcome=authorized mode=warn_only actions=deploy_production" 0 "C2 expires one second after now"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production; revoke_yaml authz-002 authz-001)"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 revoked before the check"
write_ledger "$D" "$(grant_yaml authz-999 live_load; grant_yaml authz-1000 deploy_production)"
expect_check TASK-AD-010 devops "outcome=authorized mode=warn_only actions=deploy_production" 0 "C2 numeric ids past 999"
printf 'task_id: TASK-AD-010\nauthorizations: [\n' > "$D/authorization.yaml"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 corrupt ledger"
grep -q "ledger unavailable" "$WORK/ck.err" || fail "C2: a corrupt ledger must be reported on stderr"
D="$(mk_task TASK-AD-011 'completion_gates:
  prod_deploy:
    status: pending
    requires_authorization: deploy_production
  backfill:
    status: pending
    requires_authorization: production_backfill')"
write_ledger "$D" "$(grant_yaml authz-001 production_backfill)"
expect_check TASK-AD-011 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 two gates, one satisfied"
write_ledger "$D" "$(grant_yaml authz-001 production_backfill; grant_yaml authz-002 deploy_production)"
expect_check TASK-AD-011 devops "outcome=authorized mode=warn_only actions=deploy_production,production_backfill" 0 "C2 two gates, both satisfied"
mk_task TASK-AD-012 'completion_gates:
  moon:
    status: pending
    requires_authorization: deploy_moon' >/dev/null
expect_check TASK-AD-012 devops "outcome=missing_authorization mode=warn_only actions=deploy_moon" 0 "C2 unknown action"
D="$(mk_task TASK-AD-013 'completion_gates:
  spaced:
    status: pending
    requires_authorization: "deploy production"
  commaed:
    status: pending
    requires_authorization: "deploy,production"')"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production)"
expect_check TASK-AD-013 devops "outcome=missing_authorization mode=warn_only actions=deploy_production,deploy_production" 0 "C2 a non-enum action that only LOOKS like a granted one is never satisfied"
# The check is as of NOW: a revoke appended after an authorized check is seen by the next check.
D="$RUNS/TASK-AD-010"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production)"
expect_check TASK-AD-010 devops "outcome=authorized mode=warn_only actions=deploy_production" 0 "C2 before the revoke"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production; revoke_yaml authz-002 authz-001)"
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C2 after the revoke"
ok "C2: exact action, expiry (now >= expires_at), append-order revoke, numeric ids, corrupt ledger, multi-gate"

# C3: roles, modes, exit codes.
D="$RUNS/TASK-AD-010"; rm -f "$D/authorization.yaml"
expect_check TASK-AD-010 dev "outcome=not_applicable mode=warn_only actions=" 0 "C3 role outside the default roles"
set_block 'authorization_dispatch:
  mode: "off"
  roles: [devops]'
expect_check TASK-AD-010 devops "outcome=not_applicable mode=off actions=" 0 "C3 mode off"
for role in pm dev dev-2 reviewer debugger devops free-roam; do
  set_block "authorization_dispatch:
  mode: warn_only
  roles: [$role]"
  expect_check TASK-AD-010 "$role" "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "C3 $role configured"
done
set_block 'authorization_dispatch:
  mode: required
  roles: [devops]'
expect_check TASK-AD-010 devops "outcome=missing_authorization mode=required actions=deploy_production" 14 "C3 required refuses missing"
expect_check TASK-AD-010 dev "outcome=not_applicable mode=required actions=" 0 "C3 required, unconfigured role"
write_ledger "$D" "$(grant_yaml authz-001 deploy_production)"
expect_check TASK-AD-010 devops "outcome=authorized mode=required actions=deploy_production" 0 "C3 required, authorized"
rm -f "$D/authorization.yaml"
set_block ""
ok "C3: role list, off, every concrete role configurable, exit 0 vs 14"

# C4: normalization (section 4), on a task WITH a pending bound gate.
norm() {  # <raw block> <expected line> <expected rc> <label>
  set_block "$1"
  expect_check TASK-AD-010 devops "$2" "$3" "C4 $4"
}
CE_REQ="outcome=config_error mode=required actions=deploy_production"
norm "" "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "whole block absent -> defaults"
norm 'authorization_dispatch: 5' "$CE_REQ" 14 "non-mapping block"
norm 'authorization_dispatch:' "$CE_REQ" 14 "null block"
norm 'authorization_dispatch:
  roles: [devops]' "$CE_REQ" 14 "present block, mode missing"
for bad in '[warn_only]' '""' '' '{a: b}' '5' 'true' 'of' 'warn-only'; do
  norm "authorization_dispatch:
  mode: $bad
  roles: [devops]" "$CE_REQ" 14 "mode: $bad"
done
# YAML 1.1: an unquoted off/no/false is a BOOLEAN, not the string "off". It is
# untrustworthy like any non-string, so it fails closed instead of disabling.
for bad in 'off' 'no' 'false'; do
  norm "authorization_dispatch:
  mode: $bad
  roles: [devops]" "$CE_REQ" 14 "unquoted mode: $bad (a YAML boolean)"
done
norm 'authorization_dispatch:
  mode: "off"
  roles: 5' "outcome=not_applicable mode=off actions=" 0 "off with malformed roles"
norm 'authorization_dispatch:
  mode: "off"' "outcome=not_applicable mode=off actions=" 0 "off with roles missing"
for bad in 'devops' '{devops: true}' '' '[devops, 5]' '[devops, nosuchrole]'; do
  norm "authorization_dispatch:
  mode: warn_only
  roles: $bad" "outcome=config_error mode=warn_only actions=deploy_production" 0 "warn_only roles: $bad"
  norm "authorization_dispatch:
  mode: required
  roles: $bad" "$CE_REQ" 14 "required roles: $bad"
done
norm 'authorization_dispatch:
  mode: warn_only' "outcome=config_error mode=warn_only actions=deploy_production" 0 "warn_only, roles missing"
norm 'authorization_dispatch:
  mode: required' "$CE_REQ" 14 "required, roles missing"
norm 'authorization_dispatch:
  mode: required
  roles: []' "outcome=not_applicable mode=required actions=" 0 "empty roles"
set_block ""
ok "C4: normalization table, including partial blocks (only a wholly absent block means defaults)"

# C5: cannot judge -> neither 0 nor 14.
D="$(mk_task TASK-AD-020)"; printf 'phase: [\n' > "$D/status.yaml"
check TASK-AD-020 devops; assert_eq 3 "$CK_RC" "C5 corrupt status.yaml"
mk_task TASK-AD-021 'completion_gates: [prod_deploy]' >/dev/null
check TASK-AD-021 devops; assert_eq 3 "$CK_RC" "C5 completion_gates not a map"
mk_task TASK-AD-022 'completion_gates:
  prod_deploy: pending' >/dev/null
check TASK-AD-022 devops; assert_eq 3 "$CK_RC" "C5 a gate that is not a map"
# AI_OFFICE_NOW is a test hook: against the live runs dir it is refused.
mkdir -p "$OFFICE/runs/TASK-AD-023"; cp "$RUNS/TASK-AD-010/status.yaml" "$OFFICE/runs/TASK-AD-023/status.yaml"
rc=0; AI_OFFICE_RUNS_DIR="$OFFICE/runs" ruby "$CHECKER" decide TASK-AD-023 --role devops >/dev/null 2>"$WORK/ck.err" || rc=$?
assert_eq 3 "$rc" "C5 AI_OFFICE_NOW against the live runs dir"
grep -q "test hook" "$WORK/ck.err" || fail "C5: the refusal must name the test hook"
rm -rf "$OFFICE/runs/TASK-AD-023"
for args in "" "decide" "verify TASK-AD-010 --role devops" "decide TASK-AD-010" "decide ../x --role devops" "decide TASK-AD-010 --role devops extra"; do
  rc=0
  # shellcheck disable=SC2086  # intentional word-split of the argument list
  ruby "$CHECKER" $args >/dev/null 2>&1 || rc=$?
  assert_eq 2 "$rc" "C5 usage: '$args'"
done
ok "C5: unjudgeable state exits 3, usage errors exit 2, AI_OFFICE_NOW refused against live runs"

# C6: the checker never writes.
D="$RUNS/TASK-AD-011"
before="$(cat "$D/status.yaml" "$D/authorization.yaml" | cksum)"
check TASK-AD-011 devops
[[ "$(cat "$D/status.yaml" "$D/authorization.yaml" | cksum)" == "$before" ]] || fail "C6: the checker modified status or ledger"
[[ ! -e "$D/meta.yaml" ]] || fail "C6: the checker must not write meta.yaml (the driver does)"
ok "C6: the checker never writes status.yaml, gates, the ledger or meta.yaml"
echo "== P: shipped config =="
# P1: the shipped block is valid, ships warn_only/[devops], and every key is protected.
ruby - "$ROOT_DIR" <<'RUBY' || fail "P1: shipped authorization_dispatch block"
root = ARGV[0]
require File.join(root, "scripts/authorization-dispatch-check.rb")
require "yaml"; require "date"
raw = YAML.safe_load(File.read(File.join(root, "office.config.yaml")), permitted_classes: [Date, Time], aliases: true)
block = raw["authorization_dispatch"]
abort "shipped config has no authorization_dispatch block" unless block.is_a?(Hash)
config = AuthorizationDispatchCheck.normalize(raw)
abort "shipped block must normalize to ok/warn_only/[devops], got #{config.to_a.inspect}" unless config.to_a == [:ok, "warn_only", ["devops"]]
resolver = OfficeConfigResolver.new(root)
block.each_key do |key|
  abort "authorization_dispatch.#{key} is not protected" unless resolver.send(:protected_path?, ["authorization_dispatch", key])
end
abort "the block itself must be protected" unless resolver.send(:protected_path?, ["authorization_dispatch"])
RUBY
# P2: a local overlay setting mode off is ignored by the merged config.
cp "$ROOT_DIR/office.config.yaml" "$WORK/office/office.config.yaml"
printf 'authorization_dispatch:\n  mode: "off"\n' > "$OFFICE/office.config.local.yaml"
merged_mode="$(ruby "$OFFICE/scripts/resolve-office-config.rb" dump "$OFFICE" | ruby -ryaml -rdate -e 'puts YAML.safe_load(STDIN.read, permitted_classes: [Date, Time], aliases: true)["authorization_dispatch"]["mode"]')"
assert_eq "warn_only" "$merged_mode" "P2 local overlay cannot set mode off"
rm -f "$OFFICE/office.config.local.yaml"
ok "P: the shipped block is valid, warn_only/[devops], fully protected; overlays cannot weaken it"

# P3: the checker itself, with a local overlay AND a profile that both try to
# switch the block off.
set_block $'authorization_dispatch:\n  mode: warn_only\n  roles: [devops]'
printf 'authorization_dispatch:\n  mode: "off"\n  roles: []\n' > "$OFFICE/office.config.local.yaml"
mkdir -p "$OFFICE/profiles"
printf 'authorization_dispatch:\n  mode: "off"\nloop_guard:\n  max_iterations: 97\n' > "$OFFICE/profiles/authz-test.yaml"
mk_task TASK-AD-603 "$PENDING_DEPLOY" >/dev/null
export OFFICE_PROFILE=authz-test
expect_check TASK-AD-603 devops "outcome=missing_authorization mode=warn_only actions=deploy_production" 0 "P3 overlays ignored"
ruby "$OFFICE/scripts/resolve-office-config.rb" dump "$OFFICE" | grep -q "max_iterations: 97" \
  || fail "P3: the profile must really be loaded (non-protected override missing)"
unset OFFICE_PROFILE
rm -f "$OFFICE/office.config.local.yaml" "$OFFICE/profiles/authz-test.yaml"
ok "P3: a local overlay and a profile cannot change the block the checker reads"

# R3: pin — the checker's concrete-role list agrees with agents/manifest.yaml.
manifest="$(ruby -ryaml -e 'puts YAML.safe_load(File.read(ARGV[0]))["agents"].keys.sort.join(" ")' "$ROOT_DIR/agents/manifest.yaml")"
checker_roles="$(ruby -e 'require ARGV[0]; puts AuthorizationDispatchCheck::CONCRETE_ROLES.sort.join(" ")' "$ROOT_DIR/scripts/authorization-dispatch-check.rb")"
assert_eq "$manifest" "$checker_roles" "R3 checker CONCRETE_ROLES == agents/manifest.yaml"
ok "R3: concrete roles pinned to agents/manifest.yaml"

# R4: lint — the checker never uses the lossy get/list helpers.
if grep -nE '"(get|list|contains)"' "$ROOT_DIR/scripts/authorization-dispatch-check.rb"; then
  fail "R4: the checker must not use the resolver's get/list/contains"
fi
ok "R4: no lossy config helper on this path"

SUITE_DONE=1
echo "[PASS] authorization-dispatch: dispatch-time authorization check (#28 Phase 1B.2)"
