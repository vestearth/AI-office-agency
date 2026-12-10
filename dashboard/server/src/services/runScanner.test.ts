import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import path from 'path';
import yaml from 'js-yaml';
import { sortRunsByPriority, lastHandoffAt, asObject, RunScanner, mapPhaseToRunStatus, classifyActor, latestConductor, rowOperator, buildNextActionPreview, resolveRunTitle, normalizeFailureReason, parseWaitsOn, parseCarries, failureReasonFromStatus } from './runScanner';
import type { GateView, RunSummary } from '@shared/types';
import type { GateViewService } from './gateView';

test('sortRunsByPriority puts active work first, then newest task id', () => {
  const runs: RunSummary[] = [
    { id: 'TASK-001', title: 'old running', status: 'running', runPath: 'runs/TASK-001' },
    { id: 'TASK-099', title: 'completed latest id', status: 'completed', runPath: 'runs/TASK-099' },
    { id: 'TASK-040', title: 'blocked', status: 'blocked', runPath: 'runs/TASK-040' },
    { id: 'TASK-020', title: 'waiting', status: 'waiting_review', runPath: 'runs/TASK-020' },
    { id: 'TASK-050', title: 'failed', status: 'failed', runPath: 'runs/TASK-050' },
  ];

  assert.deepEqual(sortRunsByPriority(runs).map(run => run.id), [
    'TASK-001',
    'TASK-040',
    'TASK-020',
    'TASK-050',
    'TASK-099',
  ]);
});

test('within a status the most recently moved run comes first, across project prefixes', () => {
  // 2026-10-16: VS-032 (moved today) sat under EAR-384 (idle since 10-12) because
  // the order fell to the task number, and EAR numbers are in the 400s, VS in the 30s.
  const runs: RunSummary[] = [
    { id: 'TASK-EAR-384', title: '', status: 'running', runPath: '', updatedAt: '2026-10-12' },
    { id: 'TASK-VS-032', title: '', status: 'running', runPath: '', updatedAt: '2026-10-16', lastHandoffAt: '2026-10-16T07:09:00.000Z' },
    { id: 'TASK-VS-031', title: '', status: 'running', runPath: '', updatedAt: '2026-10-16', lastHandoffAt: '2026-10-15T21:31:00.000Z' },
    { id: 'TASK-EAR-406', title: '', status: 'running', runPath: '', updatedAt: '2026-10-15' },
    { id: 'TASK-EAR-401', title: '', status: 'running', runPath: '', updatedAt: '2026-10-12' },
  ];
  assert.deepEqual(sortRunsByPriority(runs).map((run) => run.id), ['TASK-VS-032', 'TASK-VS-031', 'TASK-EAR-406', 'TASK-EAR-401', 'TASK-EAR-384']);
});

test('a date-only updated_at sorts from midnight in the office time zone, as idle and Flow read it', () => {
  // HANDOFF moved at 03:00 ICT on 10-24; DATED records only 2026-10-24. Read as UTC midnight,
  // the date stood at 07:00 ICT and sorted above the later hand-off.
  const runs: RunSummary[] = [
    { id: 'TASK-DATED', title: '', status: 'running', runPath: '', updatedAt: '2026-10-24' },
    { id: 'TASK-HANDOFF', title: '', status: 'running', runPath: '', updatedAt: '2026-10-24', lastHandoffAt: '2026-10-23T20:00:00.000Z' },
  ];
  assert.deepEqual(sortRunsByPriority(runs).map((run) => run.id), ['TASK-HANDOFF', 'TASK-DATED']);
});

test('lastHandoffAt takes the latest timed phase change, skipping same-phase notes, gate rows and bare dates', () => {
  assert.equal(lastHandoffAt([
    { phase: 'created -> assigned', at: '2026-10-15T19:56:29Z' },
    { phase: 'assigned -> in_review', at: '2026-10-16T07:14:04Z' },
    { phase: 'in_review -> in_review', at: '2026-10-16T08:00:00Z' },
    { phase: 'gate deploy_staging: pending -> pass', at: '2026-10-16T09:00:00Z' },
    { phase: 'review_observations_recorded', at: '2026-10-16T18:00:00Z', agent: 'pm', reason: 'Record product-code verdicts' },
    { phase: 'in_review -> done', at: '2026-10-17' },
  ]), '2026-10-16T07:14:04.000Z');
  assert.equal(lastHandoffAt(undefined), undefined);
});

test('review observation rows do not change conductor attribution or the failure reason', () => {
  const history = [
    { phase: 'assigned -> in_review', agent: 'dev', operator: 'claude', reason: 'implementation ready' },
    { phase: 'review_observations_recorded', agent: 'pm', operator: 'cursor', reason: 'Record product-code verdicts' },
  ];
  assert.equal(latestConductor(history), 'claude');
  assert.equal(failureReasonFromStatus({ history }), 'implementation ready');
  assert.equal(failureReasonFromStatus({ error_reason: 'boom', history }), 'boom');
  assert.equal(failureReasonFromStatus({ history: [history[1]] }), 'unknown');
});

test('mapPhaseToRunStatus maps phases by exact enum (no substring guessing)', () => {
  // Phases that the old fuzzy matcher wrongly dropped to "unknown".
  assert.equal(mapPhaseToRunStatus('assigned'), 'running');
  assert.equal(mapPhaseToRunStatus('assigned_parallel'), 'running');
  assert.equal(mapPhaseToRunStatus('debugging'), 'running');
  assert.equal(mapPhaseToRunStatus('devops_needed'), 'running');
  assert.equal(mapPhaseToRunStatus('escalated'), 'blocked');
  assert.equal(mapPhaseToRunStatus('aborted'), 'cancelled');
  // Already-correct mappings still hold.
  assert.equal(mapPhaseToRunStatus('in_review'), 'waiting_review');
  assert.equal(mapPhaseToRunStatus('validation_failed'), 'failed');
  assert.equal(mapPhaseToRunStatus('done'), 'completed');
  assert.equal(mapPhaseToRunStatus('pending'), 'queued');
  // Off-contract / empty -> unknown, never guessed.
  assert.equal(mapPhaseToRunStatus('in-review'), 'unknown'); // wrong separator
  assert.equal(mapPhaseToRunStatus('RUNNING'), 'unknown');   // not an enum value
  assert.equal(mapPhaseToRunStatus(undefined), 'unknown');
  assert.equal(mapPhaseToRunStatus(''), 'unknown');
});

test('buildNextActionPreview prefers a complete status.yaml next_action', () => {
  assert.deepEqual(buildNextActionPreview({
    phase: 'assigned', current_agent: 'dev',
    next_action: { agent: 'reviewer', description: 'Implementation is ready for review.' },
  }), {
    previewOnly: true,
    source: 'status-next-action',
    targetRole: 'reviewer',
    reason: 'Implementation is ready for review.',
  });
});

test('buildNextActionPreview maps exact workflow phases without guessing unknown values', () => {
  assert.equal(buildNextActionPreview({ phase: 'review' }).targetRole, 'reviewer');
  assert.equal(buildNextActionPreview({ phase: 'escalated' }).targetRole, 'free-roam');
  assert.equal(buildNextActionPreview({ phase: 'assigned', current_agent: 'dev-2' }).targetRole, 'dev-2');
  assert.equal(buildNextActionPreview({ phase: 'validation_failed' }).source, 'unavailable');
  assert.equal(buildNextActionPreview({ phase: 'in-review', current_agent: 'dev' }).source, 'unavailable');
  assert.equal(buildNextActionPreview({}).source, 'unavailable');
});

test('asObject passes through a real object', () => {
  assert.deepEqual(asObject({ state: 'running', history: [] }), { state: 'running', history: [] });
});

test('asObject coerces half-written YAML (scalar/array/null) to an empty object', () => {
  // A status.yaml caught mid-write can parse to any of these.
  assert.deepEqual(asObject(yaml.load('running')), {});        // bare scalar
  assert.deepEqual(asObject(yaml.load('- a\n- b')), {});         // array
  assert.deepEqual(asObject(yaml.load('')), {});                // empty -> undefined
  assert.deepEqual(asObject(null), {});
  assert.deepEqual(asObject(undefined), {});
  // The key safety property: property access never throws afterwards.
  assert.equal(asObject(yaml.load('running')).history, undefined);
});

test('invalidate() clears the cache so the next listRuns re-scans', async () => {
  const scanner = new RunScanner();
  // Populate the cache from the real runs dir (returns an array regardless of contents).
  const first = await scanner.listRuns();
  assert.ok(Array.isArray(first));
  // Should not throw and should still return an array after invalidation.
  scanner.invalidate();
  const second = await scanner.listRuns();
  assert.ok(Array.isArray(second));
});

test('listRuns exposes task workstream from pm-output metadata', async () => {
  const taskId = `TASK-${Date.now()}-WORKSTREAM`;
  const runDir = path.resolve(__dirname, '../../../..', 'runs', taskId);

  try {
    await fs.mkdir(runDir, { recursive: true });
    await fs.writeFile(path.join(runDir, 'status.yaml'), yaml.dump({
      task_id: taskId,
      phase: 'assigned',
      state: 'assigned',
      iteration: 1,
      current_agent: 'dev',
      task_label: 'Workstream test task',
      updated_at: '2026-06-10',
    }));
    await fs.writeFile(path.join(runDir, 'pm-output.yaml'), yaml.dump({
      task: {
        id: taskId,
        title: 'Workstream test task',
        short_name: 'workstream-test',
        type: 'feature',
        workstream: 'frontend',
        priority: 'medium',
        created_at: '2026-06-10',
      },
    }));

    const scanner = new RunScanner();
    const runs = await scanner.listRuns(true);
    const run = runs.find((candidate) => candidate.id === taskId);

    assert.equal(run?.workstream, 'frontend');
  } finally {
    await fs.rm(runDir, { recursive: true, force: true });
  }
});

test('resolveRunTitle prefers task_label, then the task.md H1, then the PM title', () => {
  assert.equal(resolveRunTitle('TASK-EAR-1', { taskLabel: 'Label', taskMd: '# TASK-EAR-1: From md', pmTitle: 'From pm' }), 'Label');
  assert.equal(resolveRunTitle('TASK-EAR-1', { taskMd: '# TASK-EAR-1: From md', pmTitle: 'From pm' }), 'From md');
  assert.equal(resolveRunTitle('TASK-EAR-1', { pmTitle: 'From pm' }), 'From pm');
  assert.equal(resolveRunTitle('TASK-EAR-1', {}), 'TASK-EAR-1');
});

test('resolveRunTitle strips the task id prefix in both H1 styles and finds a later H1', () => {
  assert.equal(resolveRunTitle('TASK-EAR-385', { taskMd: '# TASK-EAR-385: Player Game Favorites\n\n## Context' }), 'Player Game Favorites');
  assert.equal(resolveRunTitle('TASK-EAR-363', { taskMd: '# TASK-EAR-363 — Prod release train 2026-09-17\n' }), 'Prod release train 2026-09-17');
  assert.equal(resolveRunTitle('TASK-EAR-9', { taskMd: '> **ABORTED — do not implement.**\n\n# TASK-EAR-9: Late heading' }), 'Late heading');
  // An H1 that is only the id carries no title; fall through to the PM title.
  assert.equal(resolveRunTitle('TASK-EAR-9', { taskMd: '# TASK-EAR-9\n', pmTitle: 'From pm' }), 'From pm');
  // A heading without the id prefix is used as-is.
  assert.equal(resolveRunTitle('TASK-9', { taskMd: '# Plain heading' }), 'Plain heading');
});

test('listRuns titles a run from its task.md H1 when status.yaml has no task_label', async () => {
  const taskId = `TASK-${Date.now()}-TITLE`;
  const runDir = path.resolve(__dirname, '../../../..', 'runs', taskId);

  try {
    await fs.mkdir(runDir, { recursive: true });
    await fs.writeFile(path.join(runDir, 'status.yaml'), yaml.dump({
      task_id: taskId, phase: 'assigned', state: 'assigned', current_agent: 'dev', updated_at: '2026-10-09',
    }));
    await fs.writeFile(path.join(runDir, 'task.md'), `# ${taskId}: Titled from task.md\n\n## Context\n`);

    const runs = await new RunScanner().listRuns(true);
    assert.equal(runs.find((candidate) => candidate.id === taskId)?.title, 'Titled from task.md');
  } finally {
    await fs.rm(runDir, { recursive: true, force: true });
  }
});

// Operator model (ADR-0003): history[].agent may be a role, an operator
// (conductor/subagent), or an actor — classifyActor must not collapse the
// operator/actor cases to 'unknown'.

test('classifyActor: workflow roles are kind=role', () => {
  for (const r of ['pm', 'dev', 'dev-2', 'reviewer', 'debugger', 'devops', 'free-roam']) {
    assert.deepEqual(classifyActor(r), { name: r, kind: 'role' }, r);
  }
});

test('classifyActor: done/orchestrator/user are kind=actor', () => {
  for (const a of ['done', 'orchestrator', 'user']) {
    assert.deepEqual(classifyActor(a), { name: a, kind: 'actor' }, a);
  }
});

test('classifyActor: claude/codex/cursor/gemini are kind=operator', () => {
  for (const o of ['claude', 'codex', 'cursor', 'gemini']) {
    assert.deepEqual(classifyActor(o), { name: o, kind: 'operator' }, o);
  }
});

test('classifyActor: free-text agents that start with an operator name count as that operator', () => {
  assert.deepEqual(classifyActor('Claude (advisory lane, operator Earth)'), { name: 'claude', kind: 'operator' });
  assert.deepEqual(classifyActor('claude-conductor'), { name: 'claude', kind: 'operator' });
  assert.deepEqual(classifyActor('Codex subagent'), { name: 'codex', kind: 'operator' });
  assert.deepEqual(classifyActor('claudette'), { name: 'unknown', kind: 'unknown' });
  assert.deepEqual(classifyActor('the operator'), { name: 'unknown', kind: 'unknown' });
});

test('classifyActor: "operator" (the human conducting) is an actor, not unknown', () => {
  assert.deepEqual(classifyActor('operator'), { name: 'operator', kind: 'actor' });
});

test('classifyActor: case-insensitive', () => {
  assert.deepEqual(classifyActor('Codex'), { name: 'codex', kind: 'operator' });
  assert.deepEqual(classifyActor('REVIEWER'), { name: 'reviewer', kind: 'role' });
});

test('classifyActor: empty/undefined/unrecognized are kind=unknown', () => {
  for (const x of ['', undefined, 'mystery', 'gpt']) {
    assert.deepEqual(classifyActor(x as string | undefined), { name: 'unknown', kind: 'unknown' }, String(x));
  }
});

// latestConductor: who is conducting = the operator of the most recent history
// transition. Derived only; undefined when no operator was ever logged.

test('latestConductor: picks the most recent operator', () => {
  const history = [
    { agent: 'codex', phase: 'pending -> assigned' },
    { agent: 'reviewer', phase: 'assigned -> in_review' },
    { agent: 'gemini', phase: 'in_review -> blocked' },
    { agent: 'user', phase: 'blocked -> pending' },
  ];
  assert.equal(latestConductor(history), 'gemini');
});

test('latestConductor: role/actor-only history has no conductor', () => {
  const history = [
    { agent: 'pm', phase: 'pending -> assigned' },
    { agent: 'dev-2', phase: 'assigned -> in_review' },
    { agent: 'user', phase: 'in_review -> blocked' },
  ];
  assert.equal(latestConductor(history), undefined);
});

test('latestConductor: empty/missing/non-array is undefined', () => {
  assert.equal(latestConductor([]), undefined);
  assert.equal(latestConductor(undefined), undefined);
  assert.equal(latestConductor('nope'), undefined);
  assert.equal(latestConductor([{ phase: 'x -> y' }]), undefined); // entry without agent
});

test('latestConductor: case-insensitive operator match', () => {
  assert.equal(latestConductor([{ agent: 'Codex' }]), 'codex');
});

// history[].operator (2026-10-21): the writers record the operator beside the
// role, so a role row still names who ran it.

test('latestConductor: reads the operator field of a role row', () => {
  const history = [
    { agent: 'pm', phase: 'created -> assigned', operator: 'claude' },
    { agent: 'reviewer', phase: 'in_review -> done', operator: 'codex' },
    { agent: 'orchestrator', phase: 'done -> done' },
  ];
  assert.equal(latestConductor(history), 'codex');
});

test('latestConductor: a newer operator field outranks older free text', () => {
  assert.equal(latestConductor([{ agent: 'Codex conductor' }, { agent: 'dev', operator: 'cursor' }]), 'cursor');
});

test('latestConductor: an unknown operator value is ignored, free text in agent still counts', () => {
  assert.equal(latestConductor([{ agent: 'claude-conductor', operator: 'dev' }]), 'claude');
  assert.equal(latestConductor([{ agent: 'dev', operator: 42 }]), undefined);
});

test('rowOperator: the operator field first, then the operator named in agent', () => {
  assert.equal(rowOperator({ agent: 'reviewer', operator: 'Copilot' }), 'copilot');
  assert.equal(rowOperator({ agent: 'reviewer', operator: 'antigravity' }), 'antigravity');
  assert.equal(rowOperator({ agent: 'codex subagent' }), 'codex');
  assert.equal(rowOperator({ agent: 'reviewer' }), undefined);
  assert.equal(rowOperator(null), undefined);
});

test('getRunDetail adds the gate view only for a task with completion_gates (#28 Phase 2F)', async () => {
  const base = `TASK-${Date.now()}`;
  const gatedId = `${base}-GATES`;
  const plainId = `${base}-PLAIN`;
  const runsRoot = path.resolve(__dirname, '../../../..', 'runs');
  const view: GateView = {
    readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
    summary: { total: 1, resolved: 0, passable: 1, byStatus: { pending: 1 } },
    gates: [{
      name: 'smoke', status: 'pending', resolved: false, waitsOn: [], requiresAuthorization: null, grant: null, grantValidUntil: null,
      requiresRecord: false, ran: null, passable: true, unresolvedReason: null, detail: 'can pass now',
    }],
  };
  const loaded: string[] = [];
  const fake = { load: async (dir: string) => { loaded.push(path.basename(dir)); return view; } };
  try {
    for (const [id, extra] of [[gatedId, { completion_gates: { smoke: { status: 'pending' } } }], [plainId, {}]] as const) {
      await fs.mkdir(path.join(runsRoot, id), { recursive: true });
      await fs.writeFile(path.join(runsRoot, id, 'status.yaml'), yaml.dump({ task_id: id, phase: 'assigned', ...extra }));
    }
    const scanner = new RunScanner(fake as unknown as GateViewService);
    const gated = await scanner.getRunDetail(gatedId);
    const plain = await scanner.getRunDetail(plainId);
    assert.deepEqual(gated?.gates, view);
    assert.ok(plain);
    assert.equal(Object.prototype.hasOwnProperty.call(plain, 'gates'), false);
    assert.deepEqual(loaded, [gatedId]);
  } finally {
    await fs.rm(path.join(runsRoot, gatedId), { recursive: true, force: true });
    await fs.rm(path.join(runsRoot, plainId), { recursive: true, force: true });
  }
});

test('parseWaitsOn / parseCarries keep only contracted values', () => {
  assert.deepEqual(parseWaitsOn([{ kind: 'prod_run', ref: 'TASK-EAR-402' }, { kind: 'operator_approval', ref: 'not a task' }, { kind: 'vibes' }, 'x']),
    [{ kind: 'prod_run', ref: 'TASK-EAR-402' }, { kind: 'operator_approval' }]);
  assert.deepEqual(parseWaitsOn(undefined), []);
  assert.deepEqual(parseCarries(['TASK-EAR-396', ' TASK-EAR-389 ', 'nope', 7]), ['TASK-EAR-396', 'TASK-EAR-389']);
  assert.deepEqual(parseCarries(null), []);
});

test('getRunDetail exposes waits_on and carries, hides dotfiles, and lists folders as folders (Monitor, 2026-10-15)', async () => {
  const id = `TASK-${Date.now()}-REL`;
  const runsRoot = path.resolve(__dirname, '../../../..', 'runs');
  try {
    await fs.mkdir(path.join(runsRoot, id), { recursive: true });
    await fs.writeFile(path.join(runsRoot, id, 'status.yaml'), yaml.dump({
      task_id: id, phase: 'assigned', waits_on: [{ kind: 'prod_run', ref: 'TASK-EAR-402' }], carries: ['TASK-EAR-396'],
    }));
    await fs.writeFile(path.join(runsRoot, id, 'task.md'), '# t');
    await fs.writeFile(path.join(runsRoot, id, '.lock'), '');
    await fs.mkdir(path.join(runsRoot, id, 'evidence'));
    await fs.writeFile(path.join(runsRoot, id, 'evidence', 'ev-001.log'), 'x');
    await fs.writeFile(path.join(runsRoot, id, 'evidence', 'ev-002.log'), 'y');
    const detail = await new RunScanner().getRunDetail(id);
    assert.deepEqual(detail?.waitsOn, [{ kind: 'prod_run', ref: 'TASK-EAR-402' }]);
    assert.deepEqual(detail?.carries, ['TASK-EAR-396']);
    assert.deepEqual(detail?.artifacts.map((a) => a.name).sort(), ['evidence', 'status.yaml', 'task.md']);
    // A folder is listed as one, with its size, so the UI never tries to open it as a file.
    assert.deepEqual(detail?.artifacts.find((a) => a.name === 'evidence'), { name: 'evidence', path: path.join('runs', id, 'evidence'), type: 'directory', count: 2 });
  } finally {
    await fs.rm(path.join(runsRoot, id), { recursive: true, force: true });
  }
});

// Moved from analytics.test.ts when the analytics service was replaced by Flow:
// RunSummary.normalizedReason still comes from this normalizer.
test('normalizeFailureReason groups only safe formatting variants', () => {
  assert.equal(normalizeFailureReason('Missing ENV.'), 'missing env');
  assert.equal(normalizeFailureReason('missing env'), 'missing env');
  assert.equal(normalizeFailureReason('missing   env'), 'missing env');
  assert.equal(normalizeFailureReason(' missing env '), 'missing env');
  assert.equal(normalizeFailureReason(''), 'unknown');
});

test('normalizeFailureReason does not over-group distinct phrases', () => {
  assert.notEqual(normalizeFailureReason('missing env'), normalizeFailureReason('missing test'));
  assert.notEqual(normalizeFailureReason('missing env'), normalizeFailureReason('missing payload'));
  assert.notEqual(normalizeFailureReason('missing test'), normalizeFailureReason('missing test evidence'));
});
