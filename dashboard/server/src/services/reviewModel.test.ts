import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import yaml from 'js-yaml';
import { execFileSync } from 'node:child_process';
import { assessCheckDue, assessStaleness, assessSupersession, buildReviewSummary, gatesAwaitingGrant, ReviewModelService, supersededIds } from './reviewModel';
import { buildFlowInsights } from './flowInsights';
import { GateViewService } from './gateView';
import { DecisionStore } from './decisionStore';
import type { GateEntry, GateView } from '@shared/types';

test('approved + done: not in queue, no attention, not needsReview', () => {
  const r = buildReviewSummary('TASK-001', { phase: 'done', updated_at: '2026-06-01' }, { review_verdict: 'approved' });
  assert.equal(r.phase, 'done');
  assert.equal(r.verdict, 'approved');
  assert.equal(r.inReviewQueue, false);
  assert.equal(r.verdictNeedsAttention, false);
  assert.equal(r.needsReview, false);
  assert.equal(r.requiresAction, false);
  assert.equal(r.actionKind, null);
  assert.equal(r.lastReviewedAt, '2026-06-01');
});

test('in_review phase: in queue and needsReview, even without a verdict yet', () => {
  const r = buildReviewSummary('TASK-002', { phase: 'in_review' }, null);
  assert.equal(r.verdict, null);
  assert.equal(r.inReviewQueue, true);
  assert.equal(r.verdictNeedsAttention, false);
  assert.equal(r.needsReview, true);
  assert.equal(r.requiresAction, true);
  assert.equal(r.actionKind, 'awaiting_review');
  assert.equal(r.lastReviewedAt, null); // no reviewer-output yet
});

test('changes_requested verdict outside its remediation phase is artifact drift, not review', () => {
  const r = buildReviewSummary('TASK-003', { phase: 'debugging', updated_at: '2026-06-02' }, { review_verdict: 'changes_requested' });
  assert.equal(r.inReviewQueue, false);
  assert.equal(r.verdictNeedsAttention, true);
  assert.equal(r.needsReview, false);
  assert.equal(r.requiresAction, true);
  assert.equal(r.actionKind, 'artifact_drift');
});

test('escalate and infra_failure also need attention', () => {
  assert.equal(buildReviewSummary('T', { phase: 'escalated' }, { review_verdict: 'escalate' }).verdictNeedsAttention, true);
  assert.equal(buildReviewSummary('T', { phase: 'devops_needed' }, { review_verdict: 'infra_failure' }).verdictNeedsAttention, true);
  assert.equal(buildReviewSummary('T', { phase: 'escalated' }, { review_verdict: 'escalate' }).actionKind, 'workflow_exception');
  assert.equal(buildReviewSummary('T', { phase: 'devops_needed' }, { review_verdict: 'infra_failure' }).actionKind, 'workflow_exception');
});

test('done with an adverse historical verdict is classified as artifact drift', () => {
  const r = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'changes_requested' });
  assert.equal(r.needsReview, false);
  assert.equal(r.requiresAction, true);
  assert.equal(r.actionKind, 'artifact_drift');
  assert.match(r.actionReason ?? '', /Task is done/);
});

test('an aborted task with an adverse verdict needs nobody: the verdict no longer matters', () => {
  // 2026-10-16: aborting TASK-EAR-404 (verdict changes_requested) put it in Attention as drift.
  const r = buildReviewSummary('T', { phase: 'aborted' }, { review_verdict: 'changes_requested' });
  assert.equal(r.requiresAction, false);
  assert.equal(r.actionKind, null);
});

test('a newer human decision takes precedence as pending reconciliation', () => {
  const decision = { decision: 'approve' as const, actor: 'alice', decidedAt: '2026-06-05T00:00:00Z' };
  const r = buildReviewSummary('T', { phase: 'in_review' }, null, null, decision);
  assert.equal(r.needsReview, false);
  assert.equal(r.decisionPending, true);
  assert.equal(r.actionKind, 'decision_pending');
});

test('an applied human decision is not pending', () => {
  const decision = { decision: 'approve' as const, actor: 'alice', decidedAt: '2026-06-05T00:00:00Z' };
  const r = buildReviewSummary(
    'T',
    { phase: 'done', decision_applied_at: decision.decidedAt },
    { review_verdict: 'approved' },
    null,
    decision,
  );
  assert.equal(r.decisionPending, false);
  assert.equal(r.requiresAction, false);
});

test('blocked and off-contract phases are workflow exceptions', () => {
  assert.equal(buildReviewSummary('T', { phase: 'blocked' }, null).actionKind, 'workflow_exception');
  assert.equal(buildReviewSummary('T', { phase: 'in-review' }, null).actionKind, 'workflow_exception');
});

test('no status / no reviewer output degrades to a safe, empty summary', () => {
  const r = buildReviewSummary('TASK-004', {}, null);
  assert.equal(r.phase, null);
  assert.equal(r.verdict, null);
  assert.equal(r.inReviewQueue, false);
  assert.equal(r.verdictNeedsAttention, false);
  assert.equal(r.needsReview, false);
  assert.equal(r.requiresAction, false);
  assert.equal(r.lastReviewedAt, null);
});

test('unrecognized enum values are dropped to null and surfaced as an exception', () => {
  // A typo or future value must not leak through as a real signal.
  const r = buildReviewSummary('TASK-005', { phase: 'in-review' /* wrong: hyphen */ }, { review_verdict: 'APPROVED' /* wrong case */ });
  assert.equal(r.phase, null);
  assert.equal(r.verdict, null);
  assert.equal(r.needsReview, false);
  assert.equal(r.actionKind, 'workflow_exception');
});

test('lastReviewedAt is null when reviewer output exists but updated_at is absent', () => {
  const r = buildReviewSummary('TASK-006', { phase: 'done' }, { review_verdict: 'approved' });
  assert.equal(r.lastReviewedAt, null);
});

// --- Slice 3: confidence + risk (contract-backed, no prose) ---

test('confidence is projected from debugger diagnosis.confidence (exact enum)', () => {
  const r = buildReviewSummary('T', { phase: 'debugging' }, null, { diagnosis: { confidence: 'high' } });
  assert.equal(r.confidence, 'high');
});

test('confidence is null when no debugger output, and unknown values drop to null', () => {
  assert.equal(buildReviewSummary('T', { phase: 'done' }, null, null).confidence, null);
  assert.equal(buildReviewSummary('T', { phase: 'done' }, null, { diagnosis: { confidence: 'very-sure' } }).confidence, null);
});

test('riskLevel: error issue → high', () => {
  const reviewer = { review_verdict: 'changes_requested', artifacts: [{ issues: [{ severity: 'error', description: 'x' }] }] };
  const r = buildReviewSummary('T', { phase: 'debugging' }, reviewer);
  assert.deepEqual(r.issueCounts, { error: 1, warning: 0, suggestion: 0 });
  assert.equal(r.riskLevel, 'high');
});

test('riskLevel: only warnings → medium; reviewed & clean → low; not reviewed → none', () => {
  const warn = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved', artifacts: [{ issues: [{ severity: 'warning', description: 'x' }] }] });
  assert.equal(warn.riskLevel, 'medium');

  const clean = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved', artifacts: [] });
  assert.equal(clean.riskLevel, 'low');

  const unreviewed = buildReviewSummary('T', { phase: 'in_review' }, null);
  assert.equal(unreviewed.riskLevel, 'none');
  assert.deepEqual(unreviewed.issueCounts, { error: 0, warning: 0, suggestion: 0 });
});

// --- issue #12: reviewer-emitted risk_level is a real producer for riskLevel ---

test('riskLevel: producer risk_level wins when it is higher than the issue-derived level', () => {
  const clean = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved', risk_level: 'high', artifacts: [] });
  assert.equal(clean.riskLevel, 'high');
});

test('riskLevel: a lower producer risk_level never hides a found error', () => {
  const reviewer = { review_verdict: 'changes_requested', risk_level: 'low', artifacts: [{ issues: [{ severity: 'error', description: 'x' }] }] };
  assert.equal(buildReviewSummary('T', { phase: 'debugging' }, reviewer).riskLevel, 'high');
});

test('riskLevel: an absent or off-enum risk_level falls back to the issue-derived level', () => {
  assert.equal(buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved', artifacts: [] }).riskLevel, 'low');
  assert.equal(buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved', risk_level: 'catastrophic', artifacts: [] }).riskLevel, 'low');
});

test('unknown issue severities are ignored, never guessed', () => {
  const reviewer = { review_verdict: 'approved', artifacts: [{ issues: [{ severity: 'critical' }, { severity: 'error' }] }] };
  const r = buildReviewSummary('T', { phase: 'done' }, reviewer);
  assert.deepEqual(r.issueCounts, { error: 1, warning: 0, suggestion: 0 });
});

// --- Slice 4: human decision surfaced in the read model ---

test('latestDecision defaults to null and is passed through when present', () => {
  assert.equal(buildReviewSummary('T', { phase: 'done' }, null).latestDecision, null);

  const decision = { decision: 'approve' as const, actor: 'alice', decidedAt: '2026-06-05T00:00:00Z' };
  const r = buildReviewSummary('T', { phase: 'done' }, null, null, decision);
  assert.deepEqual(r.latestDecision, decision);
});

test('getReviewSummaries lists only strict TASK ids (parity with detail/decision endpoints)', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-filter-'));
  for (const name of ['TASK-001', 'TASK-PKG-002', 'TASKbad', 'TASK', 'TASK-001.bak', 'notes', '.hidden']) {
    await fs.mkdir(path.join(runsDir, name), { recursive: true });
    await fs.writeFile(path.join(runsDir, name, 'status.yaml'), yaml.dump({ phase: 'done' }));
  }
  const summaries = await new ReviewModelService(runsDir).getReviewSummaries();
  const ids = summaries.map((s) => s.taskId).sort();
  assert.deepEqual(ids, ['TASK-001', 'TASK-PKG-002']); // loose "TASK*" dirs excluded
});

test('getReviewSummaries surfaces an unreadable or missing status.yaml as a workflow exception', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-unreadable-'));
  await fs.mkdir(path.join(runsDir, 'TASK-001'));
  await fs.writeFile(path.join(runsDir, 'TASK-001', 'status.yaml'), 'phase: done\nhistory: []\nhistory: []\n');
  await fs.mkdir(path.join(runsDir, 'TASK-002'));
  await fs.writeFile(path.join(runsDir, 'TASK-002', 'meta.yaml'), 'task_id: TASK-002\n');
  await fs.mkdir(path.join(runsDir, 'TASK-003'));
  await fs.writeFile(path.join(runsDir, 'TASK-003', 'status.yaml'), yaml.dump({ phase: 'done' }));

  const summaries = await new ReviewModelService(runsDir).getReviewSummaries();
  const byId = Object.fromEntries(summaries.map((s) => [s.taskId, s]));
  assert.equal(byId['TASK-001'].actionKind, 'workflow_exception');
  assert.match(byId['TASK-001'].actionReason ?? '', /status\.yaml cannot be parsed: duplicated mapping key/);
  assert.equal(byId['TASK-002'].actionKind, 'workflow_exception');
  assert.match(byId['TASK-002'].actionReason ?? '', /status\.yaml is missing/);
  assert.equal(byId['TASK-003'].actionKind, null);
});

test('getReviewSummaries titles a task from task.md, then pm-output, when status.yaml has no task_label', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-title-'));
  await fs.mkdir(path.join(runsDir, 'TASK-001'));
  await fs.writeFile(path.join(runsDir, 'TASK-001', 'status.yaml'), yaml.dump({ phase: 'in_review' }));
  await fs.writeFile(path.join(runsDir, 'TASK-001', 'task.md'), '# TASK-001 — From task.md\n');
  await fs.mkdir(path.join(runsDir, 'TASK-002'));
  await fs.writeFile(path.join(runsDir, 'TASK-002', 'status.yaml'), yaml.dump({ phase: 'in_review' }));
  await fs.writeFile(path.join(runsDir, 'TASK-002', 'pm-output.yaml'), yaml.dump({ task: { title: 'From pm-output' } }));

  const summaries = await new ReviewModelService(runsDir).getReviewSummaries();
  const byId = Object.fromEntries(summaries.map((s) => [s.taskId, s.title]));
  assert.deepEqual(byId, { 'TASK-001': 'From task.md', 'TASK-002': 'From pm-output' });
});

// --- Issue #28 Phase 2F: completion gates in the Action Center ---

type GateFixture = Partial<GateEntry> & { name: string };
function gateView(entries: GateFixture[], extra: Partial<GateView> = {}): GateView {
  const gates: GateEntry[] = entries.map((entry) => ({
    status: 'pending', resolved: false, waitsOn: [], requiresAuthorization: null, grant: null, grantValidUntil: null,
    requiresRecord: false, ran: null, passable: true, unresolvedReason: null, detail: 'can pass now', ...entry,
  }));
  return {
    readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
    summary: {
      total: gates.length,
      resolved: gates.filter((gate) => gate.resolved).length,
      passable: gates.filter((gate) => gate.passable).length,
      byStatus: {},
    },
    gates,
    ...extra,
  };
}
const BOUND_MISSING: GateFixture = {
  name: 'deploy', requiresAuthorization: 'deploy_staging', grant: 'missing', passable: false,
  detail: 'waits for a deploy_staging grant',
};

test('a bound gate that only waits for a grant is authorization_required, with the grant command', () => {
  const r = buildReviewSummary('TASK-EAR-1', { phase: 'assigned' }, null, null, null, gateView([BOUND_MISSING]));
  assert.equal(r.actionKind, 'authorization_required');
  assert.equal(r.requiresAction, true);
  assert.equal(r.needsReview, false);
  assert.equal(r.actionReason, 'Gate deploy waits for a deploy_staging grant.');
  assert.equal(
    r.recommendedAction,
    'ruby scripts/record-authorization.rb TASK-EAR-1 grant --action deploy_staging --scope <scope> --actor <you> --via <channel> --reason "<why>"',
  );
  assert.deepEqual(r.gates, { readable: true, total: 1, resolved: 0, passable: 0, items: [{ name: 'deploy', status: 'pending', resolved: false }] });
});

test('several gates waiting for grants are all named', () => {
  const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, gateView([
    BOUND_MISSING,
    { ...BOUND_MISSING, name: 'backfill', requiresAuthorization: 'production_backfill' },
  ]));
  assert.equal(r.actionReason, 'Gate deploy waits for a deploy_staging grant; Gate backfill waits for a production_backfill grant.');
});

test('a bound gate still waiting on another gate is not flagged yet', () => {
  const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, gateView([
    { name: 'verify' },
    { ...BOUND_MISSING, waitsOn: ['verify (pending)'] },
  ]));
  assert.equal(r.actionKind, null);
});

test('a finished task gets no gate kind', () => {
  const view = gateView([{ ...BOUND_MISSING, detail: 'task is done' }], { finishedPhase: 'done' });
  const r = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved' }, null, null, view);
  assert.equal(r.actionKind, null);
});

test('an unreadable gate view is gates_unreadable, with the problem', () => {
  const view = gateView([], { readable: false, problem: 'completion_gates is not a map' });
  const r = buildReviewSummary('TASK-9', { phase: 'assigned' }, null, null, null, view);
  assert.equal(r.actionKind, 'gates_unreadable');
  assert.equal(r.actionReason, 'Gate state cannot be read: completion_gates is not a map.');
  assert.equal(r.recommendedAction, 'Run ./run-agent.sh status TASK-9 and repair status.yaml / authorization.yaml through their writers.');
  assert.deepEqual(r.gates, { readable: false, total: 0, resolved: 0, passable: 0, items: [] });
});

test('an unreadable authorization ledger is gates_unreadable, whether the gate is pending, passed or unbound', () => {
  const pending = gateView([{ ...BOUND_MISSING, grant: 'unknown' }], { ledgerReadable: false });
  const passed = gateView([{ name: 'deploy', status: 'pass', passable: false, unresolvedReason: 'authorization ledger unreadable' }], { ledgerReadable: false });
  // #56: a corrupt ledger changes no unbound gate, but a grant recorded on it would be refused.
  const unbound = gateView([{ name: 'smoke' }], { ledgerReadable: false });
  for (const view of [pending, passed, unbound]) {
    const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, view);
    assert.equal(r.actionKind, 'gates_unreadable');
    assert.equal(r.actionReason, 'Gate state cannot be read: the authorization ledger cannot be read.');
  }
});

test('an approved review held by unresolved gates is completion_held, not awaiting_review', () => {
  const view = gateView([
    { name: 'verify', status: 'pass', resolved: true, passable: false, detail: '' },
    { name: 'smoke', detail: 'can pass now' },
    { name: 'publish', passable: false, waitsOn: ['smoke (pending)'], detail: 'waits on smoke (pending)' },
  ]);
  const r = buildReviewSummary('TASK-7', { phase: 'in_review' }, { review_verdict: 'approved' }, null, null, view);
  assert.equal(r.actionKind, 'completion_held');
  assert.equal(r.needsReview, false);
  assert.equal(r.inReviewQueue, true);
  assert.equal(r.actionReason, 'Review approved; the done guard holds the task until its gates resolve: smoke: can pass now; publish: waits on smoke (pending).');
  assert.equal(r.recommendedAction, 'Dispatch the role that owns the open gates; ./run-agent.sh status TASK-7 shows which can pass now.');
});

test('a review without an approval stays awaiting_review even with open gates', () => {
  const view = gateView([{ name: 'smoke' }]);
  assert.equal(buildReviewSummary('T', { phase: 'in_review' }, null, null, null, view).actionKind, 'awaiting_review');
  assert.equal(buildReviewSummary('T', { phase: 'review' }, { review_verdict: 'changes_requested' }, null, null, view).actionKind, 'awaiting_review');
});

test('gate kinds follow decision_pending, then unreadable, authorization, completion_held', () => {
  const decision = { decision: 'approve' as const, actor: 'alice', decidedAt: '2026-06-05T00:00:00Z' };
  const unreadable = gateView([], { readable: false, problem: 'x' });
  assert.equal(buildReviewSummary('T', { phase: 'in_review' }, null, null, decision, unreadable).actionKind, 'decision_pending');
  const ledgerAndGrant = gateView([{ ...BOUND_MISSING, grant: 'unknown' }, { ...BOUND_MISSING, name: 'other' }], { ledgerReadable: false });
  assert.equal(buildReviewSummary('T', { phase: 'assigned' }, null, null, null, ledgerAndGrant).actionKind, 'gates_unreadable');
  const approvedWithGrant = gateView([BOUND_MISSING]);
  assert.equal(buildReviewSummary('T', { phase: 'in_review' }, { review_verdict: 'approved' }, null, null, approvedWithGrant).actionKind, 'authorization_required');
  const blocked = gateView([BOUND_MISSING]);
  assert.equal(buildReviewSummary('T', { phase: 'blocked' }, null, null, null, blocked).actionKind, 'authorization_required');
});

test('without a gate view the summary has no gates key and the old classification', () => {
  const r = buildReviewSummary('T', { phase: 'in_review' }, { review_verdict: 'approved' });
  assert.equal(r.actionKind, 'awaiting_review');
  assert.equal(Object.prototype.hasOwnProperty.call(r, 'gates'), false);
});

test('getReviewSummaries loads a gate view only for tasks with completion_gates', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-gates-'));
  const statuses: Record<string, Record<string, unknown>> = {
    'TASK-001': { phase: 'assigned' },
    'TASK-002': { phase: 'assigned', completion_gates: { deploy: { status: 'pending' } } },
    'TASK-003': { phase: 'assigned', completion_gates: 'oops' },
  };
  for (const [taskId, status] of Object.entries(statuses)) {
    await fs.mkdir(path.join(runsDir, taskId), { recursive: true });
    await fs.writeFile(path.join(runsDir, taskId, 'status.yaml'), yaml.dump(status));
  }
  const loaded: string[] = [];
  const fake = { load: async (dir: string) => { loaded.push(path.basename(dir)); return gateView([BOUND_MISSING]); } };
  const summaries = await new ReviewModelService(runsDir, fake as unknown as GateViewService).getReviewSummaries();
  assert.deepEqual(loaded.sort(), ['TASK-002', 'TASK-003']);
  const byId = Object.fromEntries(summaries.map((s) => [s.taskId, s]));
  assert.equal(byId['TASK-001'].actionKind, null);
  assert.equal(Object.prototype.hasOwnProperty.call(byId['TASK-001'], 'gates'), false);
  assert.equal(byId['TASK-002'].actionKind, 'authorization_required');
});

test('concurrent review requests share one scan, a follow-up inside 1s reuses it, and a later one scans again', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-coalesce-'));
  const taskDir = path.join(runsDir, 'TASK-001');
  await fs.mkdir(taskDir);
  await fs.writeFile(path.join(taskDir, 'status.yaml'), yaml.dump({ phase: 'assigned', completion_gates: {} }));
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let scans = 0;
  let now = 1_700_000_000_000;
  const gateViews = { load: async () => { scans += 1; await held; return gateView([]); } };
  const service = new ReviewModelService(runsDir, gateViews as unknown as GateViewService, () => new Date(now));

  const first = service.getReviewSummaries();
  const second = service.getReviewSummaries();
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.equal(scans, 1);

  const reused = await service.getReviewSummaries();
  assert.equal(reused[0].taskId, a[0].taskId);
  assert.equal(scans, 1, 'a request inside the 1s window reuses the scan');

  now += 1000;
  await service.getReviewSummaries();
  assert.equal(scans, 2, 'once the window has passed, the next request scans again');
});

test('getScan returns the summary with the status data it was built from, in one scan', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-scan-'));
  await fs.mkdir(path.join(runsDir, 'TASK-AL-010'));
  await fs.writeFile(path.join(runsDir, 'TASK-AL-010', 'status.yaml'), yaml.dump({ phase: 'in_review' }));
  await fs.writeFile(path.join(runsDir, 'TASK-AL-010', 'reviewer-output.yaml'), yaml.dump({ review_verdict: 'approved' }));
  await fs.mkdir(path.join(runsDir, 'TASK-AL-011'));
  await fs.writeFile(path.join(runsDir, 'TASK-AL-011', 'status.yaml'), 'phase: done\nhistory: []\nhistory: []\n');
  const service = new ReviewModelService(runsDir);
  const rows = await service.getScan();
  const byId = new Map(rows.map((r) => [r.summary.taskId, r]));
  assert.equal(byId.get('TASK-AL-010')!.hasReviewerOutput, true);
  assert.equal(byId.get('TASK-AL-010')!.status.phase, 'in_review');
  assert.equal(byId.get('TASK-AL-011')!.statusProblem !== null, true);
  assert.deepEqual(byId.get('TASK-AL-011')!.status, {});
  assert.equal(byId.get('TASK-AL-011')!.hasReviewerOutput, false);
  assert.deepEqual((await service.getReviewSummaries()).map((s) => s.taskId).sort(), ['TASK-AL-010', 'TASK-AL-011']);
});

test('getScan and getReviewSummaries share one scan', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-scan-share-'));
  for (const taskId of ['TASK-AL-010', 'TASK-AL-011']) {
    await fs.mkdir(path.join(runsDir, taskId));
    await fs.writeFile(path.join(runsDir, taskId, 'status.yaml'), yaml.dump({ phase: 'assigned', completion_gates: {} }));
  }
  let reads = 0;
  const readGate = async () => { reads += 1; return gateView([]); };
  const service = new ReviewModelService(runsDir, undefined, () => new Date(1_700_000_000_000));
  await service.getScan(readGate);
  await service.getReviewSummaries(readGate);
  assert.equal(reads, 2, 'one gate read per task, not per call');
});

test('gatesAwaitingGrant: pending, bound, grant missing, nothing to wait on, task not finished', () => {
  const gate = (over: Partial<GateEntry>): GateEntry => ({ name: 'deploy_staging', status: 'pending', resolved: false, waitsOn: [], requiresAuthorization: 'deploy_staging', grant: 'missing', grantValidUntil: null, requiresRecord: false, ran: null, passable: false, unresolvedReason: null, detail: '', ...over });
  const view = (gates: GateEntry[], finishedPhase: string | null = null): GateView => ({ readable: true, problem: null, finishedPhase, ledgerReadable: true, summary: { total: gates.length, resolved: 0, passable: 0, byStatus: {} }, gates });
  assert.deepEqual(gatesAwaitingGrant(view([gate({})])).map((g) => g.name), ['deploy_staging']);
  assert.deepEqual(gatesAwaitingGrant(view([gate({ grant: 'available' })])), []);
  assert.deepEqual(gatesAwaitingGrant(view([gate({ waitsOn: ['a (pending)'] })])), []);
  assert.deepEqual(gatesAwaitingGrant(view([gate({})], 'done')), []);
  assert.deepEqual(gatesAwaitingGrant(null), []);
});

test('review request after recording a decision sees the new decision', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-decision-fresh-'));
  const taskDir = path.join(runsDir, 'TASK-001');
  await fs.mkdir(taskDir);
  await fs.writeFile(path.join(taskDir, 'status.yaml'), yaml.dump({ phase: 'in_review' }));
  const service = new ReviewModelService(runsDir);
  assert.equal((await service.getReviewSummaries())[0].actionKind, 'awaiting_review');

  await new DecisionStore(runsDir).append('TASK-001', {
    decision: 'approve', actor: 'operator', decidedAt: '2026-10-23T00:00:00Z',
  });
  // routes/decisions.ts invalidates after a successful append. The service does not watch the file.
  service.invalidate();
  const after = (await service.getReviewSummaries())[0];
  assert.equal(after.actionKind, 'decision_pending');
});

test('a scan that started before invalidate does not refill the cache over newer data', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-cache-stale-'));
  const taskDir = path.join(runsDir, 'TASK-001');
  await fs.mkdir(taskDir);
  await fs.writeFile(path.join(taskDir, 'status.yaml'), yaml.dump({ phase: 'in_review', completion_gates: {} }));

  let now = 1_700_000_000_000;
  let firstEntered!: () => void;
  let secondEntered!: () => void;
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const firstSeen = new Promise<void>((resolve) => { firstEntered = resolve; });
  const secondSeen = new Promise<void>((resolve) => { secondEntered = resolve; });
  const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const secondHeld = new Promise<void>((resolve) => { releaseSecond = resolve; });
  let scans = 0;
  const gateViews = { load: async () => {
    const scan = ++scans;
    if (scan === 1) { firstEntered(); await firstHeld; }
    if (scan === 2) { secondEntered(); await secondHeld; }
    return gateView([]);
  } };
  const service = new ReviewModelService(runsDir, gateViews as unknown as GateViewService, () => new Date(now));

  const first = service.getReviewSummaries();
  await firstSeen;
  try {
    await new DecisionStore(runsDir).append('TASK-001', {
      decision: 'approve', actor: 'operator', decidedAt: '2026-10-23T00:00:00Z',
    });
    service.invalidate();
    const second = service.getReviewSummaries();
    await secondSeen;
    releaseSecond();
    assert.equal((await second)[0].actionKind, 'decision_pending');

    releaseFirst();
    await first;

    const scansAfterFresh = scans;
    const cached = await service.getReviewSummaries();
    assert.equal(cached[0].actionKind, 'decision_pending', 'the stale scan must not replace the fresh cache');
    assert.equal(scans, scansAfterFresh, 'the request inside the window is served from the post-invalidate cache');
  } finally {
    releaseFirst();
    releaseSecond();
  }
});

test('invalidating an in-flight review scan starts a fresh scan and keeps it pending', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-invalidate-'));
  const taskDir = path.join(runsDir, 'TASK-001');
  await fs.mkdir(taskDir);
  await fs.writeFile(path.join(taskDir, 'status.yaml'), yaml.dump({ phase: 'in_review', completion_gates: {} }));

  let firstEntered!: () => void;
  let secondEntered!: () => void;
  let releaseFirst!: () => void;
  let releaseSecond!: () => void;
  const firstSeen = new Promise<void>((resolve) => { firstEntered = resolve; });
  const secondSeen = new Promise<void>((resolve) => { secondEntered = resolve; });
  const firstHeld = new Promise<void>((resolve) => { releaseFirst = resolve; });
  const secondHeld = new Promise<void>((resolve) => { releaseSecond = resolve; });
  let scans = 0;
  const gateViews = { load: async () => {
    const scan = ++scans;
    if (scan === 1) { firstEntered(); await firstHeld; }
    if (scan === 2) { secondEntered(); await secondHeld; }
    return gateView([]);
  } };
  const service = new ReviewModelService(runsDir, gateViews as unknown as GateViewService);
  const first = service.getReviewSummaries();
  await firstSeen;

  try {
    await new DecisionStore(runsDir).append('TASK-001', {
      decision: 'approve', actor: 'operator', decidedAt: '2026-10-23T00:00:00Z',
    });
    service.invalidate();
    const second = service.getReviewSummaries();
    const started = await Promise.race([
      secondSeen.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
    ]);
    assert.equal(started, true, 'the second request must start a new scan before the first finishes');

    releaseFirst();
    assert.equal((await first)[0].actionKind, 'awaiting_review');
    const third = service.getReviewSummaries();
    assert.equal(third, second, 'the old scan must not clear the newer pending request');

    releaseSecond();
    assert.equal((await second)[0].actionKind, 'decision_pending');
    assert.equal(scans, 2);
  } finally {
    releaseFirst();
    releaseSecond();
  }
});

test('all gates resolved after an approval is no longer completion_held', () => {
  const view = gateView([{ name: 'smoke', status: 'pass', resolved: true, passable: false, detail: '' }]);
  const r = buildReviewSummary('T', { phase: 'in_review' }, { review_verdict: 'approved' }, null, null, view);
  assert.equal(r.actionKind, 'awaiting_review');
  assert.deepEqual(r.gates, { readable: true, total: 1, resolved: 1, passable: 0, items: [{ name: 'smoke', status: 'pass', resolved: true }] });
});

// Review Focus: the real script and the real writers, end to end.
const OFFICE_ROOT = path.resolve(__dirname, '../../../..');
const governedStatus = (taskId: string) => ({
  task_id: taskId, phase: 'assigned', state: 'assigned', iteration: 1, current_agent: 'dev', ready: true,
  blocked_on: [], waiting_for: [], assignment: { primary: 'dev', parallel: false }, updated_at: '2026-10-01', history: [],
});
function office(runsDir: string, script: string, ...args: string[]): void {
  const env: NodeJS.ProcessEnv = { ...process.env, AI_OFFICE_RUNS_DIR: runsDir };
  delete env.AI_OFFICE_NOW;
  execFileSync('ruby', [path.join(OFFICE_ROOT, 'scripts', script), ...args], { env, stdio: 'pipe' });
}

test('a grant recorded between two reads changes the kind once the watcher invalidates', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-grant-'));
  await fs.mkdir(path.join(runsDir, 'TASK-001'));
  await fs.writeFile(path.join(runsDir, 'TASK-001', 'status.yaml'), yaml.dump(governedStatus('TASK-001')));
  office(runsDir, 'update-completion-gate.rb', 'TASK-001', 'declare', 'deploy', '--actor', 'pm', '--reason', 'd', '--requires-authorization', 'deploy_staging');
  const service = new ReviewModelService(runsDir, new GateViewService(path.join(OFFICE_ROOT, 'scripts', 'gate-view-json.rb')));
  const before = (await service.getReviewSummaries())[0];
  assert.equal(before.actionKind, 'authorization_required', before.actionReason ?? '');
  office(runsDir, 'record-authorization.rb', 'TASK-001', 'grant', '--action', 'deploy_staging', '--scope', 'staging', '--actor', 'operator', '--via', 'chat', '--reason', 'ok');
  // The grant writes authorization.yaml. index.ts clears this cache from the watcher 'update'
  // event, and a grant expiring reaches that same event via GateViewService.onGrantExpiry.
  service.invalidate();
  const after = (await service.getReviewSummaries())[0];
  assert.equal(after.actionKind, null);
  assert.deepEqual(after.gates, { readable: true, total: 1, resolved: 0, passable: 1, items: [{ name: 'deploy', status: 'pending', resolved: false }] });
});

test('25 gated tasks read at once all come back readable', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-many-'));
  const gates = { smoke: { status: 'pending', actor: 'pm', reason: 's', updated_at: '2026-10-08T01:00:00Z' } };
  for (let i = 1; i <= 25; i += 1) {
    const taskId = `TASK-${String(i).padStart(3, '0')}`;
    await fs.mkdir(path.join(runsDir, taskId));
    await fs.writeFile(path.join(runsDir, taskId, 'status.yaml'), yaml.dump({ ...governedStatus(taskId), completion_gates: gates }));
  }
  const service = new ReviewModelService(runsDir, new GateViewService(path.join(OFFICE_ROOT, 'scripts', 'gate-view-json.rb')));
  const summaries = await service.getReviewSummaries();
  assert.equal(summaries.length, 25);
  for (const summary of summaries) {
    assert.deepEqual(summary.gates, { readable: true, total: 1, resolved: 0, passable: 1, items: [{ name: 'smoke', status: 'pending', resolved: false }] }, summary.taskId);
  }
});

test('a finished task is never flagged by gates, even when its gate state cannot be read', () => {
  const ledger = gateView([{ name: 'deploy', status: 'pass', passable: false, unresolvedReason: 'authorization ledger unreadable' }], { ledgerReadable: false });
  const done = buildReviewSummary('T', { phase: 'done' }, { review_verdict: 'approved' }, null, null, ledger);
  assert.equal(done.actionKind, null);
  assert.deepEqual(done.gates, { readable: true, total: 1, resolved: 0, passable: 0, items: [{ name: 'deploy', status: 'pass', resolved: false }] });
  const broken = gateView([], { readable: false, problem: 'completion_gates is not a map' });
  const aborted = buildReviewSummary('T', { phase: 'aborted' }, null, null, null, broken);
  assert.equal(aborted.actionKind, null);
  assert.deepEqual(aborted.gates, { readable: false, total: 0, resolved: 0, passable: 0, items: [] });
});

// --- Stale work: blocks whose blockers finished, and idle tasks ---

const NOW = new Date('2026-10-09T12:00:00Z');
const phases = (entries: Record<string, string>) => new Map(Object.entries(entries)) as Map<string, any>;

test('a blocked task whose every blocker is finished is stale work, naming blockers and waiting_for', () => {
  const status = {
    phase: 'blocked', updated_at: '2026-08-21',
    blocked_on: ['TASK-1', 'TASK-2'], waiting_for: ['staging access'],
  };
  const r = assessStaleness(buildReviewSummary('TASK-9', status, null), status, phases({ 'TASK-1': 'done', 'TASK-2': 'aborted' }), NOW);
  assert.equal(r.actionKind, 'stale_work');
  assert.equal(r.requiresAction, true);
  assert.match(r.actionReason ?? '', /all 2 blocked_on tasks are finished \(TASK-1 done, TASK-2 aborted\)/);
  assert.match(r.actionReason ?? '', /still waiting_for: staging access/);

  // waiting_for entries are often whole sentences; the reason must not end in '..'.
  const sentence = { ...status, waiting_for: ['Merged implementation and staging access.'] };
  const s = assessStaleness(buildReviewSummary('TASK-9', sentence, null), sentence, phases({ 'TASK-1': 'done', 'TASK-2': 'done' }), NOW);
  assert.match(s.actionReason ?? '', /still waiting_for: Merged implementation and staging access\.$/);
});

test('a block stays a workflow exception while any blocker is open or is not a known task', () => {
  const open = { phase: 'blocked', blocked_on: ['TASK-1', 'TASK-2'] };
  assert.equal(assessStaleness(buildReviewSummary('T', open, null), open, phases({ 'TASK-1': 'done', 'TASK-2': 'in_review' }), NOW).actionKind, 'workflow_exception');
  const prose = { phase: 'blocked', blocked_on: ['TASK-1', 'operator approval'] };
  assert.equal(assessStaleness(buildReviewSummary('T', prose, null), prose, phases({ 'TASK-1': 'done' }), NOW).actionKind, 'workflow_exception');
});

test('pending or active work idle past 14 days becomes stale work with its idle age', () => {
  const pending = { phase: 'pending', updated_at: '2026-09-21' };
  const r = assessStaleness(buildReviewSummary('T', pending, null), pending, phases({}), NOW);
  assert.equal(r.actionKind, 'stale_work');
  assert.deepEqual(r.idle, { days: 18, thresholdDays: 14 });
  assert.match(r.actionReason ?? '', /phase = pending; no status change for 18 days \(stale after 14\)/);

  const fresh = { phase: 'assigned', updated_at: '2026-10-01' };
  const f = assessStaleness(buildReviewSummary('T', fresh, null), fresh, phases({}), NOW);
  assert.equal(f.actionKind, null);
  assert.equal(f.idle, null);
});

test('a task already in the Action Center keeps its kind and only gains the idle marker', () => {
  const review = { phase: 'in_review', updated_at: '2026-09-21' };
  const r = assessStaleness(buildReviewSummary('T', review, null), review, phases({}), NOW);
  assert.equal(r.actionKind, 'awaiting_review');
  assert.deepEqual(r.idle, { days: 18, thresholdDays: 7 });
});

test('idle counts a date-only updated_at from midnight in the office time zone, as Flow\'s oldest wait does', () => {
  // 03:00 ICT on 10-24. From UTC midnight the 16th was 7.8 days ago, not over 7, while Flow counted 8
  // from Bangkok midnight: until 07:00 the Review room and the side panel's Oldest wait disagreed.
  const now = new Date('2026-10-23T20:00:00Z');
  const status = { phase: 'in_review', updated_at: '2026-10-16' };
  const r = assessStaleness(buildReviewSummary('TASK-1', status, null), status, phases({}), now);
  assert.deepEqual(r.idle, { days: 8, thresholdDays: 7 });
  const flow = buildFlowInsights({
    runs: [{ id: 'TASK-1', title: 'TASK-1', status: 'waiting_review', runPath: 'runs/TASK-1', updatedAt: '2026-10-16' }],
    reviews: [r], histories: new Map(), now, windowDays: 7,
  });
  assert.deepEqual(flow.waits, [{ phase: 'in_review', count: 1, oldestDays: 8 }]);

  // A value with a time keeps the instant it names.
  const stamped = { phase: 'in_review', updated_at: '2026-10-16T00:00:00Z' };
  assert.equal(assessStaleness(buildReviewSummary('TASK-1', stamped, null), stamped, phases({}), now).idle, null);
});

test('finished work and tasks without updated_at are never stale', () => {
  const done = { phase: 'done', updated_at: '2026-01-01' };
  assert.equal(assessStaleness(buildReviewSummary('T', done, null), done, phases({}), NOW).idle, null);
  const undated = { phase: 'pending' };
  assert.equal(assessStaleness(buildReviewSummary('T', undated, null), undated, phases({}), NOW).actionKind, null);
});

// --- Scheduled checks: status.yaml check_after (scripts/update-check-after.rb) ---

test('an open task whose check_after has passed is a due check naming what to check', () => {
  const status = { phase: 'assigned', updated_at: '2026-10-28', check_after: { at: '2026-10-29T01:00:00Z', what: 'daily digest sent' } };
  const r = assessCheckDue(buildReviewSummary('TASK-VS-054', status, null), status, new Date('2026-10-30T09:00:00Z'));
  assert.equal(r.actionKind, 'check_due');
  assert.equal(r.requiresAction, true);
  assert.deepEqual(r.checkDue, { at: '2026-10-29T01:00:00Z', what: 'daily digest sent' });
  assert.match(r.actionReason ?? '', /Check due since 2026-10-29T01:00:00Z: daily digest sent\./);
  assert.match(r.recommendedAction ?? '', /scripts\/update-check-after\.rb TASK-VS-054 clear/);

  const early = assessCheckDue(buildReviewSummary('TASK-VS-054', status, null), status, new Date('2026-10-29T00:59:00Z'));
  assert.equal(early.actionKind, null);
  assert.equal(early.checkDue ?? null, null);
});

test('a date-only check_after is due from midnight in the office time zone', () => {
  const status = { phase: 'assigned', check_after: { at: '2026-10-29', what: 'w' } };
  const due = (now: string) => assessCheckDue(buildReviewSummary('T', status, null), status, new Date(now)).actionKind;
  assert.equal(due('2026-10-28T16:59:00Z'), null);
  assert.equal(due('2026-10-28T17:00:00Z'), 'check_due');
});

test('a due check outranks stale work but leaves other kinds in place, adding itself to the reason', () => {
  const check = { at: '2026-10-01', what: 'transfers 5xx flat' };
  const idle = { phase: 'assigned', updated_at: '2026-09-01', check_after: check };
  const stale = assessCheckDue(assessStaleness(buildReviewSummary('T', idle, null), idle, phases({}), NOW), idle, NOW);
  assert.equal(stale.actionKind, 'check_due');
  assert.deepEqual(stale.idle, { days: 38, thresholdDays: 14 });

  const review = { phase: 'in_review', check_after: check };
  const r = assessCheckDue(buildReviewSummary('T', review, null), review, NOW);
  assert.equal(r.actionKind, 'awaiting_review');
  assert.deepEqual(r.checkDue, check);
  assert.match(r.actionReason ?? '', /a reviewer decision is required\. Also: check due since 2026-10-01: transfers 5xx flat\.$/);
});

test('finished tasks and unreadable check_after values never raise a due check', () => {
  const past = { at: '2026-10-01', what: 'w' };
  for (const status of [
    { phase: 'done', check_after: past },
    { phase: 'aborted', check_after: past },
    { phase: 'assigned', check_after: { at: '2026-10-01' } },
    { phase: 'assigned', check_after: { at: 'soon', what: 'w' } },
    { phase: 'assigned', check_after: '2026-10-01' },
  ]) {
    const r = assessCheckDue(buildReviewSummary('T', status, null), status, NOW);
    assert.equal(r.actionKind, null, JSON.stringify(status));
    assert.equal(r.checkDue ?? null, null, JSON.stringify(status));
  }
});

test('getReviewSummaries resolves blockers across tasks', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-stale-'));
  const write = async (id: string, status: object) => {
    await fs.mkdir(path.join(runsDir, id));
    await fs.writeFile(path.join(runsDir, id, 'status.yaml'), yaml.dump(status));
  };
  await write('TASK-001', { phase: 'done', updated_at: '2026-10-01' });
  await write('TASK-002', { phase: 'blocked', updated_at: '2026-10-08', blocked_on: ['TASK-001'], waiting_for: [] });
  await write('TASK-003', { phase: 'assigned', updated_at: '2026-10-08', check_after: { at: '2026-10-09T08:00:00Z', what: 'prod logs clean' } });

  const summaries = await new ReviewModelService(runsDir, undefined, () => NOW).getReviewSummaries();
  const blocked = summaries.find((s) => s.taskId === 'TASK-002');
  assert.equal(blocked?.actionKind, 'stale_work');
  assert.equal(summaries.find((s) => s.taskId === 'TASK-003')?.actionKind, 'check_due');
});

test('an updated_at that is not a calendar date gets no idle age and does not hide the other tasks', async () => {
  // 2026-13-01 made the office-time parse throw, so one such status.yaml emptied the whole review list.
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-bad-date-'));
  const write = async (id: string, status: object) => {
    await fs.mkdir(path.join(runsDir, id));
    await fs.writeFile(path.join(runsDir, id, 'status.yaml'), yaml.dump(status));
  };
  await write('TASK-001', { phase: 'in_review', updated_at: '2026-13-01' });
  await write('TASK-002', { phase: 'in_review', updated_at: '2026-02-30' });
  await write('TASK-003', { phase: 'in_review', updated_at: '2026-09-21' });

  const summaries = await new ReviewModelService(runsDir, undefined, () => NOW).getReviewSummaries();
  const idle = new Map(summaries.map((s) => [s.taskId, s.idle]));
  assert.deepEqual([...idle.keys()].sort(), ['TASK-001', 'TASK-002', 'TASK-003']);
  assert.equal(idle.get('TASK-001'), null);
  assert.equal(idle.get('TASK-002'), null);
  assert.deepEqual(idle.get('TASK-003'), { days: 18, thresholdDays: 7 });
});

// --- Why here: an exception names what the task is actually waiting on ---

test('a blocked task explains itself with its own waiting_for, not a generic line', () => {
  const r = buildReviewSummary('T', {
    phase: 'blocked',
    waiting_for: ['Operator to confirm the trusted proxy hop.', 'AWS secretsmanager authority'],
  }, null);
  assert.equal(r.actionKind, 'workflow_exception');
  assert.equal(r.actionReason, 'Blocked; waiting for: Operator to confirm the trusted proxy hop; AWS secretsmanager authority.');
});

test('a blocked task names the tasks it is blocked on, alongside waiting_for', () => {
  const r = buildReviewSummary('T', { phase: 'blocked', blocked_on: ['TASK-EAR-1', 'TASK-EAR-2'], waiting_for: ['staging access'] }, null);
  assert.equal(r.actionReason, 'Blocked on TASK-EAR-1, TASK-EAR-2; waiting for: staging access.');
});

test('an exception with nothing recorded keeps the generic reason', () => {
  assert.equal(
    buildReviewSummary('T', { phase: 'blocked', blocked_on: [], waiting_for: [] }, null).actionReason,
    'status.yaml phase = blocked; operator intervention is required.',
  );
  assert.equal(
    buildReviewSummary('T', { phase: 'escalated', waiting_for: ['the security lead'] }, null).actionReason,
    'Escalated; waiting for: the security lead.',
  );
});

test('lastTransition is the latest history phase transition, skipping gate updates', () => {
  const r = buildReviewSummary('TASK-VS-25', {
    phase: 'in_review',
    history: [
      { phase: 'created -> assigned', agent: 'pm', reason: 'opened', at: '2026-10-14T09:17:44Z' },
      { phase: 'assigned -> in_review', agent: 'dev', reason: 'slip-api#65 adds migration 058', at: '2026-10-14T09:23:03Z' },
      { phase: 'gate implementation_verification: pending -> pass', agent: 'reviewer', reason: 'reviewed 4d4fafc', at: '2026-10-14T10:01:38Z' },
    ],
  }, null);
  assert.deepEqual(r.lastTransition, {
    agent: 'dev', phase: 'assigned -> in_review', reason: 'slip-api#65 adds migration 058', at: '2026-10-14T09:23:03Z',
  });
});

test('lastTransition is the latest by time when history rows were written out of order (TASK-EAR-402)', () => {
  const r = buildReviewSummary('TASK-EAR-402', { phase: 'blocked', history: [
    { phase: 'blocked -> blocked', agent: 'devops', reason: 'newest', at: '2026-10-14T07:00:52Z' },
    { phase: 'assigned -> blocked', agent: 'devops', reason: 'middle', at: '2026-10-12T07:15:25Z' },
    { phase: 'created -> assigned', agent: 'pm', reason: 'oldest', at: '2026-10-12T07:08:22Z' },
    { phase: 'waits_on: +prod_run', agent: 'pm', reason: 'metadata', at: '2026-10-15T01:24:24Z' },
  ] }, null);
  assert.equal(r.lastTransition?.reason, 'newest');
});

test('lastTransition keeps operators, tolerates a missing timestamp, and is null without history', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'blocked', history: [{ phase: 'assigned -> blocked', agent: 'claude', reason: 'waiting on prod' }] }, null);
  assert.deepEqual(r.lastTransition, { agent: 'claude', phase: 'assigned -> blocked', reason: 'waiting on prod', at: null });
  assert.equal(buildReviewSummary('TASK-2', { phase: 'assigned' }, null).lastTransition, null);
});

test('debugRounds is 0 and debugEntry null for a task that never entered debugging', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'in_review', history: [
    { phase: 'created -> assigned', agent: 'pm', reason: 'opened', at: '2026-10-14T09:17:44Z' },
    { phase: 'assigned -> in_review', agent: 'dev', reason: 'ready', at: '2026-10-14T09:23:03Z' },
  ] }, null);
  assert.equal(r.debugRounds, 0);
  assert.equal(r.debugEntry, null);
  const none = buildReviewSummary('TASK-2', { phase: 'debugging' }, null);
  assert.equal(none.debugRounds, 0);
  assert.equal(none.debugEntry, null);
});

test('debugRounds counts one entry into debugging, and debugEntry is that row', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'debugging', history: [
    { phase: 'assigned -> in_review', agent: 'dev', reason: 'ready', at: '2026-10-14T09:23:03Z' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'the COUNT query is unbounded', at: '2026-10-14T10:01:38Z' },
  ] }, null);
  assert.equal(r.debugRounds, 1);
  assert.deepEqual(r.debugEntry, {
    agent: 'reviewer', phase: 'in_review -> debugging', reason: 'the COUNT query is unbounded', at: '2026-10-14T10:01:38Z',
  });
});

test('debugRounds counts every entry from another phase (TASK-EAR-110: blocked and in_review, 4 rounds)', () => {
  const r = buildReviewSummary('TASK-EAR-110', { phase: 'in_review', history: [
    { phase: 'debugging -> in_review', agent: 'debugger', reason: 'a', at: '2026-07-13' },
    { phase: 'blocked -> debugging', agent: 'pm', reason: 'round 1', at: '2026-07-13' },
    { phase: 'debugging -> blocked', agent: 'debugger', reason: 'b', at: '2026-07-13' },
    { phase: 'debugging -> in_review', agent: 'debugger', reason: 'c', at: '2026-07-13' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'round 2', at: '2026-07-13' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'round 3', at: '2026-07-13' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'round 4', at: '2026-07-13' },
    { phase: 'debugging -> in_review', agent: 'debugger', reason: 'd', at: '2026-07-13' },
  ] }, null);
  assert.equal(r.debugRounds, 4);
  // Equal (date-only) times fall back to the later row in the file, as lastTransition does.
  assert.equal(r.debugEntry?.reason, 'round 4');
});

test('debugEntry is the latest entry by time when history rows were written out of order', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'debugging', history: [
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'newest', at: '2026-10-15T04:12:56Z' },
    { phase: 'debugging -> in_review', agent: 'debugger', reason: 'fixed', at: '2026-10-14T11:00:00Z' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'oldest', at: '2026-10-14T10:00:00Z' },
  ] }, null);
  assert.equal(r.debugRounds, 2);
  assert.equal(r.debugEntry?.reason, 'newest');
});

test('debugRounds skips gate rows and debugging -> debugging rows; a later debugging -> debugging row leaves debugEntry as it was (TASK-VS-026)', () => {
  const r = buildReviewSummary('TASK-VS-026', { phase: 'debugging', history: [
    { phase: 'assigned -> in_review', agent: 'dev', reason: 'ready', at: '2026-10-15T04:00:00Z' },
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'The admin-list COUNT finding needs a fix', at: '2026-10-15T04:42:57Z' },
    { phase: 'debugging -> debugging', agent: 'debugger', reason: 'Branch bank_flow_transfers: blocked -> ready', at: '2026-10-15T04:47:42Z' },
    { phase: 'gate review: in_review -> debugging', agent: 'reviewer', reason: 'not a hand-off', at: '2026-10-15T04:50:00Z' },
  ] }, null);
  assert.equal(r.debugRounds, 1);
  assert.deepEqual(r.debugEntry, {
    agent: 'reviewer', phase: 'in_review -> debugging', reason: 'The admin-list COUNT finding needs a fix', at: '2026-10-15T04:42:57Z',
  });
  // lastTransition still reports the bookkeeping row: debugEntry is what keeps the finding.
  assert.equal(r.lastTransition?.phase, 'debugging -> debugging');
});

test('debugEntry classifies the agent like lastTransition and keeps the Changes decision row as written', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'debugging', history: [
    { phase: 'in_review -> debugging', agent: 'orchestrator', reason: 'human decision: request_changes by earth', at: '2026-10-24T01:00:00Z' },
  ] }, null);
  assert.deepEqual(r.debugEntry, {
    agent: 'orchestrator', phase: 'in_review -> debugging', reason: 'human decision: request_changes by earth', at: '2026-10-24T01:00:00Z',
  });
  const untimed = buildReviewSummary('TASK-2', { phase: 'debugging', history: [
    { phase: 'in_review -> debugging', agent: 'claude', reason: null },
  ] }, null);
  assert.equal(untimed.debugRounds, 1);
  assert.deepEqual(untimed.debugEntry, { agent: 'claude', phase: 'in_review -> debugging', reason: null, at: null });
});

test('debugging_complete is not an entry into debugging', () => {
  const r = buildReviewSummary('TASK-1', { phase: 'debugging_complete', history: [
    { phase: 'in_review -> debugging', agent: 'reviewer', reason: 'round 1', at: '2026-10-14T10:00:00Z' },
    { phase: 'debugging -> debugging_complete', agent: 'debugger', reason: 'over to dev', at: '2026-10-14T11:00:00Z' },
  ] }, null);
  assert.equal(r.debugRounds, 1);
  assert.equal(r.debugEntry?.reason, 'round 1');
});

test('awaiting review points at recording a decision, not the retired Task Command Center', () => {
  const r = buildReviewSummary('TASK-3', { phase: 'in_review' }, null);
  assert.equal(r.actionKind, 'awaiting_review');
  assert.equal(r.recommendedAction, 'Review the evidence and record a decision.');
  const escalated = buildReviewSummary('TASK-4', { phase: 'escalated' }, null);
  assert.equal(escalated.recommendedAction, 'Open the run in Monitor and resolve the escalation.');
});

test('waitsOn projects status.yaml waits_on: known kinds only, ref kept when it is a task id', () => {
  const r = buildReviewSummary('TASK-EAR-391', {
    phase: 'blocked',
    waits_on: [{ kind: 'prod_run', ref: 'TASK-EAR-402' }, { kind: 'qa' }, { kind: 'coffee' }, { kind: 'external', ref: 'not-a-task' }, 'prod_run'],
  }, null);
  assert.deepEqual(r.waitsOn, [{ kind: 'prod_run', ref: 'TASK-EAR-402' }, { kind: 'qa' }, { kind: 'external' }]);
  assert.deepEqual(buildReviewSummary('TASK-1', { phase: 'assigned' }, null).waitsOn, []);
});

// --- Supersession (operator decision 2026-10-17): an open task another task.md supersedes ---

test('supersededIds reads the real "Supersedes TASK-…" phrasings and ignores the rest', () => {
  // Real lines from runs/*/task.md (rg -i supersed, 2026-10-17).
  assert.deepEqual(supersededIds('- Supersedes TASK-VS-030 (opened 2026-10-16, never implemented, run dir never committed): its whole', 'TASK-VS-040'), ['TASK-VS-030']);
  assert.deepEqual(supersededIds('# TASK-EAR-402 — Prod release train 2026-10-12 (supersedes TASK-EAR-363)', 'TASK-EAR-402'), ['TASK-EAR-363']);
  assert.deepEqual(supersededIds('game_category). **Supersedes TASK-EAR-141** (interim zero-game guard).', 'TASK-EAR-150'), ['TASK-EAR-141']);
  // "Supersedes:" and several ids on the line.
  assert.deepEqual(supersededIds('Supersedes: TASK-VS-1, TASK-VS-2 and `TASK-VS-3`.', 'TASK-VS-9'), ['TASK-VS-1', 'TASK-VS-2', 'TASK-VS-3']);
  // Not a task supersession: the id is not what "supersedes" names, or there is no id.
  assert.deepEqual(supersededIds('This slice supersedes the prior dependency on all of TASK-EAR-284. The remaining', 'TASK-EAR-285'), []);
  assert.deepEqual(supersededIds('- Sibling: TASK-EAR-089 (built the interim MissionGamePickerModal this supersedes)', 'TASK-EAR-091'), []);
  assert.deepEqual(supersededIds('Status: Superseded by PM split on 2026-04-24', 'TASK-029'), []);
  assert.deepEqual(supersededIds('Close TASK-EAR-141 as superseded once this ships (or keep 141 as an interim', 'TASK-EAR-150'), []);
  // Never itself.
  assert.deepEqual(supersededIds('Supersedes TASK-EAR-145 (an earlier draft of this run)', 'TASK-EAR-145'), []);
});

test('assessSupersession flags an open task as artifact drift, with the superseder\'s status and the close-out step', () => {
  const assigned = buildReviewSummary('TASK-VS-030', { phase: 'assigned' }, null);
  const flagged = assessSupersession(assigned, [{ id: 'TASK-VS-040', phase: 'in_review' }]);
  assert.equal(flagged.actionKind, 'artifact_drift');
  assert.equal(flagged.requiresAction, true);
  assert.equal(flagged.actionReason, 'Superseded by TASK-VS-040 (in_review), still assigned.');
  assert.match(flagged.recommendedAction ?? '', /close TASK-VS-030 as aborted \(superseded by TASK-VS-040\) through the office scripts/);
  assert.match(flagged.recommendedAction ?? '', /nothing is closed automatically/i);

  // A task already in the Action Center keeps what it had as detail.
  const blocked = buildReviewSummary('TASK-VS-030', { phase: 'blocked', blocked_on: ['TASK-VS-029'] }, null);
  const both = assessSupersession(blocked, [{ id: 'TASK-VS-040', phase: 'done' }, { id: 'TASK-VS-041', phase: 'assigned' }]);
  assert.equal(both.actionKind, 'artifact_drift');
  assert.equal(both.actionReason, 'Superseded by TASK-VS-040 (done), TASK-VS-041 (assigned), still blocked. Also: Blocked on TASK-VS-029.');

  // A recorded human decision comes first (it may be the close itself); finished or unreadable tasks are not flagged.
  const pending = buildReviewSummary('TASK-VS-030', { phase: 'assigned' }, null, null, { decision: 'reject', actor: 'op', decidedAt: '2026-10-17T00:00:00Z' });
  assert.equal(assessSupersession(pending, [{ id: 'TASK-VS-040', phase: 'done' }]).actionKind, 'decision_pending');
  for (const phase of ['done', 'aborted']) {
    assert.equal(assessSupersession(buildReviewSummary('TASK-VS-030', { phase }, null), [{ id: 'TASK-VS-040', phase: 'done' }]).actionKind, null);
  }
  const unreadable = buildReviewSummary('TASK-VS-030', {}, null, null, null, null, 'status.yaml is missing');
  assert.equal(assessSupersession(unreadable, [{ id: 'TASK-VS-040', phase: 'done' }]).actionReason, 'status.yaml is missing; the task\'s real state cannot be read.');
  assert.equal(assessSupersession(assigned, []), assigned);
});

test('getReviewSummaries flags a still-open task another run\'s task.md supersedes; an aborted one is not flagged', async () => {
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'review-supersedes-'));
  const write = async (id: string, status: Record<string, unknown>, taskMd?: string) => {
    await fs.mkdir(path.join(runsDir, id));
    await fs.writeFile(path.join(runsDir, id, 'status.yaml'), yaml.dump(status));
    if (taskMd) await fs.writeFile(path.join(runsDir, id, 'task.md'), taskMd);
  };
  // TASK-VS-040's real wording; VS-030 stayed assigned until the operator noticed (2026-10-17).
  await write('TASK-VS-040', { phase: 'in_review', updated_at: '2026-10-17' },
    '# TASK-VS-040\n\n- Supersedes TASK-VS-030 (opened 2026-10-16, never implemented): its whole\n  scope. VS-030 should be closed as superseded by the conductor/operator.\n');
  await write('TASK-VS-030', { phase: 'assigned', updated_at: '2026-10-16' }, '# TASK-VS-030\n');
  await write('TASK-EAR-402', { phase: 'blocked', updated_at: '2026-10-17' }, '# TASK-EAR-402 — Prod release train 2026-10-12 (supersedes TASK-EAR-363)\n');
  await write('TASK-EAR-363', { phase: 'aborted', updated_at: '2026-10-12' });
  await write('TASK-EAR-150', { phase: 'done', updated_at: '2026-09-01' }, '**Supersedes TASK-EAR-999** (no such run)\n');

  const service = new ReviewModelService(runsDir, undefined, () => new Date('2026-10-17T12:00:00Z'));
  const byId = Object.fromEntries((await service.getReviewSummaries()).map((s) => [s.taskId, s]));
  assert.equal(byId['TASK-VS-030'].actionKind, 'artifact_drift');
  assert.equal(byId['TASK-VS-030'].actionReason, 'Superseded by TASK-VS-040 (in_review), still assigned.');
  assert.equal(byId['TASK-EAR-363'].actionKind, null, 'already aborted');
  assert.equal(byId['TASK-VS-040'].actionKind, 'awaiting_review', 'the superseding task is untouched');
  assert.equal(byId['TASK-EAR-999'], undefined);
  await fs.rm(runsDir, { recursive: true, force: true });
});

test('gates.items follows the completion_gates order, with status and resolved as the done guard derives them', () => {
  const view = gateView([
    { name: 'implementation_verification', status: 'pass', resolved: true, passable: false },
    { name: 'deploy_staging', status: 'na', resolved: true, passable: false },
    { name: 'knowledge_closeout', status: 'pending', resolved: false },
    { name: 'deploy_production', status: 'pending', resolved: false },
  ]);
  const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, view);
  assert.deepEqual(r.gates?.items, [
    { name: 'implementation_verification', status: 'pass', resolved: true },
    { name: 'deploy_staging', status: 'na', resolved: true },
    { name: 'knowledge_closeout', status: 'pending', resolved: false },
    { name: 'deploy_production', status: 'pending', resolved: false },
  ]);
});

test('gates.items carries only name, status and resolved', () => {
  const view = gateView([{ name: 'smoke', status: 'pending', requiresAuthorization: 'deploy_staging', detail: 'x' }]);
  const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, view);
  assert.deepEqual(Object.keys(r.gates?.items[0] ?? {}).sort(), ['name', 'resolved', 'status']);
});

test('an unreadable gate view keeps items as an empty list', () => {
  const view = gateView([], { readable: false, problem: 'completion_gates is not a map' });
  const r = buildReviewSummary('T', { phase: 'assigned' }, null, null, null, view);
  assert.deepEqual(r.gates?.items, []);
});
