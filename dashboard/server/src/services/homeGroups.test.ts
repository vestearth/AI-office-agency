import test from 'node:test';
import assert from 'node:assert/strict';
import type { HomeGroup, HomeTask, ReachState, TaskReach } from '@shared/home';
import type { GateEntry, GateView, WaitsOnEntry } from '@shared/types';
import { HOME_GROUPS } from '../../../shared/home';
import { WAIT_KINDS } from '../../../shared/waitKinds';
import { APPENDIX_NOW, APPENDIX_PROJECTS, appendixFacts, appendixReach } from '../testing/homeAppendix';
import { TASK_ORDER, classifyOpenTasks, factsFromScan, isOpen, projectNameFor, type HomeFacts } from './homeGroups';
import { setOfficeTimeZone } from './officeTime';
import { buildReviewSummary, type ReviewScanRow } from './reviewModel';

const DAY_MS = 86_400_000;
const daysAgo = (n: number) => new Date(APPENDIX_NOW.getTime() - n * DAY_MS).toISOString();
/** An open task with nothing recorded but a long-past history row: rule 7 unless `over` says otherwise. */
const facts = (over: Partial<HomeFacts> = {}): HomeFacts => ({
  taskId: 'TASK-AL-1', title: 'Task 1', project: 'Alpha', phase: 'assigned', unreadable: false, waits: [], isTrain: false,
  blockedOn: [], hold: null, checkAfter: null, hasReviewerOutput: false, decisionPending: false, awaitingGrant: [],
  prodGrant: 'none', lastHistoryAt: daysAgo(30), question: null, answered: null, lastMove: null, ...over,
});
const reachOf = (state: ReachState): TaskReach => ({ state, destination: 'prod', repos: ['svc-a'], detail: '', fetchedAt: null, sources: { recorded: 1, pulls: 0, named: 0 } });
const one = (over: Partial<HomeFacts>, reach?: ReachState): HomeTask =>
  classifyOpenTasks([facts(over)], new Map(reach ? [['TASK-AL-1', reachOf(reach)]] : []), APPENDIX_NOW)[0];

const gate = (over: Partial<GateEntry>): GateEntry => ({
  name: 'deploy_production', status: 'pending', resolved: false, waitsOn: [], requiresAuthorization: 'deploy_production', grant: 'missing',
  grantValidUntil: null, requiresRecord: false, ran: null, passable: false, unresolvedReason: null, detail: '', ...over,
});
const view = (gates: GateEntry[]): GateView => ({
  readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
  summary: { total: gates.length, resolved: 0, passable: 0, byStatus: {} }, gates,
});
const scanRow = (status: Record<string, any>, over: Partial<ReviewScanRow> = {}, id = 'TASK-AL-1'): ReviewScanRow => ({
  summary: buildReviewSummary(id, status, null, null, null, over.gateView ?? null, over.statusProblem ?? null),
  status, statusProblem: null, gateView: null, hasReviewerOutput: false, ...over,
});

const ids = (tasks: HomeTask[], group: HomeGroup) => tasks.filter((t) => t.group === group).map((t) => t.shortId).sort();
test('appendix A: the six groups of 26 Dec', () => {
  const tasks = classifyOpenTasks(appendixFacts(), appendixReach(), APPENDIX_NOW);
  assert.equal(tasks.length, 28);
  assert.deepEqual(ids(tasks, 'you'), ['AL-101', 'AL-103', 'AL-107', 'AL-108', 'AL-110', 'AL-111', 'BE-214']);
  assert.deepEqual(ids(tasks, 'work'), []);
  assert.deepEqual(ids(tasks, 'other'), ['AL-102', 'AL-104', 'AL-105', 'AL-106', 'AL-109', 'BE-201']);
  assert.deepEqual(ids(tasks, 'hold'), ['BE-215']);
  assert.deepEqual(ids(tasks, 'quiet'), ['AL-112', 'AL-113', 'BE-202']);
  assert.deepEqual(ids(tasks, 'close'), ['BE-203', 'BE-204', 'BE-205', 'BE-206', 'BE-207', 'BE-208', 'BE-209', 'BE-210', 'BE-211', 'BE-212', 'BE-213']);
  const by = new Map(tasks.map((t) => [t.shortId, t]));
  assert.deepEqual([by.get('AL-110')!.rule, by.get('AL-110')!.reason.code], [2, 'prod_round']);
  assert.deepEqual([by.get('AL-111')!.rule, by.get('AL-111')!.reason], [2, { code: 'operator', waitKind: 'operator_approval' }]);
  assert.deepEqual([by.get('BE-214')!.rule, by.get('BE-214')!.reason], [5, { code: 'grant', gate: 'deploy_staging' }]);
  assert.deepEqual(by.get('AL-106')!.reason, { code: 'review_wait' });
  assert.equal(by.get('AL-101')!.idleDays, 72);
  assert.equal(by.get('BE-208')!.idleDays, 1);
});
test('appendix A without the reach check: nothing waits to be closed', () => {
  const tasks = classifyOpenTasks(appendixFacts(), new Map(), APPENDIX_NOW);
  assert.deepEqual(ids(tasks, 'close'), []);
  assert.deepEqual(ids(tasks, 'you'), ['AL-101', 'AL-103', 'AL-107', 'AL-108', 'AL-110', 'AL-111', 'BE-204', 'BE-214']);
  assert.deepEqual(ids(tasks, 'work'), ['BE-208', 'BE-213']);
  assert.equal(ids(tasks, 'quiet').length, 11);
  assert.equal(tasks.length, 28);
});
test('a due check brings a task back as a question, held or not', () => {
  const later = new Date('2026-12-28T04:00:00Z');
  const tasks = classifyOpenTasks(appendixFacts(), appendixReach(), later);
  assert.deepEqual(tasks.find((t) => t.shortId === 'BE-207')!.reason, { code: 'check_due' });
  const held = classifyOpenTasks(appendixFacts(), appendixReach(), new Date('2027-01-25T00:00:00+07:00'));
  assert.equal(held.find((t) => t.shortId === 'BE-215')!.group, 'you');
});
test('a granted prod round waits on someone else', () => {
  const facts = appendixFacts().map((f) => (f.isTrain ? { ...f, prodGrant: 'granted' as const, awaitingGrant: [] } : f));
  const tasks = classifyOpenTasks(facts, appendixReach(), APPENDIX_NOW);
  for (const id of ['AL-101', 'AL-103', 'AL-107', 'AL-108']) assert.equal(tasks.find((t) => t.shortId === id)!.reason.code, 'prod_round_granted');
  assert.equal(tasks.find((t) => t.shortId === 'AL-110')!.reason.code, 'operator');   // its own approval still waits on the operator
});
test('every open task is in exactly one group whatever it combines', () => {
  const kinds: WaitsOnEntry[][] = [
    [],
    ...WAIT_KINDS.map((kind) => [{ kind }]),
    ...WAIT_KINDS.flatMap((a, i) => WAIT_KINDS.slice(i + 1).map((b) => [{ kind: a }, { kind: b }])),
  ];
  const axes: Partial<HomeFacts>[][] = [
    [null, { reason: 'set aside', by: 'operator', at: daysAgo(5) }].map((hold) => ({ hold })),
    [null, { at: daysAgo(-2), what: 'check' }, { at: daysAgo(2), what: 'check' }].map((checkAfter) => ({ checkAfter })),
    kinds.map((waits) => ({ waits })),
    [{ phase: 'assigned' }, { phase: 'in_review' }],
    [false, true].map((hasReviewerOutput) => ({ hasReviewerOutput })),
    [[], [{ gate: 'deploy_staging', action: 'deploy_staging', pendingReason: null }]].map((awaitingGrant) => ({ awaitingGrant })),
    [false, true].map((decisionPending) => ({ decisionPending })),
    [null, daysAgo(30), daysAgo(1)].map((lastHistoryAt) => ({ lastHistoryAt })),
    [false, true].map((unreadable) => ({ unreadable })),
  ];
  const combined = axes.reduce<Partial<HomeFacts>[]>((all, axis) => all.flatMap((a) => axis.map((b) => ({ ...a, ...b }))), [{}]);
  const reach = new Map<string, TaskReach>();
  const list = (['reached', 'not_reached', 'unknown'] as const).flatMap((state, s) => combined.map((over, i) => {
    const taskId = `TASK-AL-${s * combined.length + i + 1}`;
    reach.set(taskId, reachOf(state));
    return facts({ ...over, taskId });
  }));
  // The same tasks in a prod round without its grant, then with it.
  for (const prodGrant of ['missing', 'granted'] as const) {
    const all = [...list, facts({ taskId: 'TASK-AL-0', isTrain: true, waits: [{ kind: 'prod_run' }], prodGrant })];
    const tasks = classifyOpenTasks(all, reach, APPENDIX_NOW);
    assert.equal(tasks.length, all.length);
    assert.equal(new Set(tasks.map((t) => t.taskId)).size, all.length);
    assert.deepEqual([...new Set(tasks.map((t) => t.group))].sort(), [...HOME_GROUPS].sort(), 'each group is used, and no other');
    assert.ok(tasks.every((t) => !t.unreadable || t.group === 'quiet'));
  }
});
test('blocked_on counts only a task that is still open; an empty list counts for nothing', () => {
  const blocker = facts({ taskId: 'TASK-BE-7', project: 'Beta' });
  const classify = (blockedOn: string[]) =>
    classifyOpenTasks([facts({ blockedOn }), blocker], new Map(), APPENDIX_NOW).find((t) => t.taskId === 'TASK-AL-1')!;
  const blocked = classify(['TASK-BE-6', 'TASK-BE-7']);
  assert.deepEqual([blocked.group, blocked.rule, blocked.reason], ['other', 4, { code: 'blocked_on', ref: 'TASK-BE-7' }]);
  for (const list of [['TASK-BE-6'], []]) {
    const free = classify(list);
    assert.deepEqual([free.group, free.rule, free.reason], ['quiet', 7, { code: 'quiet' }]);
  }
  // A task's own id is not another open task.
  const own = classify(['TASK-AL-1']);
  assert.deepEqual([own.group, own.rule, own.reason], ['quiet', 7, { code: 'quiet' }]);
  assert.deepEqual(classify(['TASK-AL-1', 'TASK-BE-7']).reason, { code: 'blocked_on', ref: 'TASK-BE-7' });
});
test('idle days use the latest history row by time and never throw on a missing or Date-typed at', () => {
  const idle = (status: Record<string, any>) => {
    const f = factsFromScan(scanRow({ phase: 'assigned', ...status }), APPENDIX_PROJECTS);
    return [f.lastHistoryAt, classifyOpenTasks([f], new Map(), APPENDIX_NOW)[0].idleDays];
  };
  const latest = '2026-12-24T03:00:00.000Z';
  const others = [{ at: '2026-12-20T03:00:00Z' }, {}, { at: '2026-12-26' }, { at: 'Tuesday' }, { at: new Date(NaN) }, null, 'text'];
  assert.deepEqual(idle({ history: [{ at: '2026-12-24T03:00:00Z' }, ...others] }), [latest, 2]);
  assert.deepEqual(idle({ history: [{ at: new Date(latest) }, ...others] }), [latest, 2]);
  // No row gives a time: updated_at, then created_at, a bare date being office-local midnight.
  assert.deepEqual(idle({ history: [{}], updated_at: '2026-12-23', created_at: '2026-12-01' }), ['2026-12-22T17:00:00.000Z', 3]);
  assert.deepEqual(idle({ history: 'none', updated_at: 'soon', created_at: '2026-12-16' }), ['2026-12-15T17:00:00.000Z', 10]);
  assert.deepEqual(idle({}), [null, null]);
});
const REAL_ROW = { phase: 'pending -> assigned', agent: 'dev', at: daysAgo(86) };
/** The task as the rules place it when its status.yaml says this. */
const placed = (status: Record<string, any>): HomeTask =>
  classifyOpenTasks([factsFromScan(scanRow({ phase: 'assigned', ...status }), APPENDIX_PROJECTS)], new Map(), APPENDIX_NOW)[0];
test('setting a task aside and taking it back leaves its idle days as they were', () => {
  const on = { phase: 'hold: on', agent: 'pm', at: daysAgo(0) };
  const back = placed({ history: [REAL_ROW, on, { ...on, phase: 'hold: off' }] });
  assert.deepEqual([back.group, back.rule, back.idleDays], ['quiet', 7, 86]);
  const held = placed({ history: [REAL_ROW, on], hold: { reason: 'set aside', by: 'operator', at: on.at } });
  assert.deepEqual([held.group, held.rule], ['hold', 1]);
});
test('a history row that only records a hold, a question, a check or a wait is not activity', () => {
  const idle = (phase: unknown) => placed({ history: [REAL_ROW, { phase, agent: 'pm', at: daysAgo(0) }] }).idleDays;
  for (const phase of [
    'hold: on', 'hold: off', 'question: set', 'question: cleared', 'check_after: 2099-01-01', 'check_after: cleared',
    'waits_on: +external', 'waits_on: -external', 'waits_on: +prod_run (TASK-AL-2)',
  ]) assert.equal(idle(phase), 86, phase);
  // Anything else counts, one of the words further in included.
  for (const phase of [
    'pending -> hold: review', 'gate independent_review: pending -> pass', 'gate question: pending -> pass', 'on hold', 'holding: on', undefined, 7,
  ]) assert.equal(idle(phase), 0, String(phase));
});
test('a task with bookkeeping rows only falls back to updated_at, then created_at', () => {
  const history = [{ phase: 'question: set', at: daysAgo(0) }, { phase: 'waits_on: +qa', at: daysAgo(1) }];
  assert.equal(placed({ history, updated_at: '2026-12-16', created_at: '2026-12-01' }).idleDays, 10);
  assert.equal(placed({ history, created_at: '2026-12-01' }).idleDays, 25);
  assert.equal(placed({ history }).idleDays, null);
});
test('a history row stamped on a later office day counts as today', () => {
  assert.deepEqual([one({ lastHistoryAt: daysAgo(-1) }).idleDays, one({ lastHistoryAt: daysAgo(-1) }).group], [0, 'work']);
});
test('an unreadable status.yaml is an open, quiet task', () => {
  const problem = 'status.yaml cannot be parsed: duplicated mapping key';
  const base = scanRow({}, { statusProblem: problem, hasReviewerOutput: true });
  const row = { ...base, summary: { ...base.summary, decisionPending: true } };
  assert.equal(isOpen(row), true);
  const f = factsFromScan(row, APPENDIX_PROJECTS);
  assert.deepEqual(f, { ...facts(), title: 'TASK-AL-1', phase: null, unreadable: true, lastHistoryAt: null });
  assert.deepEqual(classifyOpenTasks([f], new Map(), APPENDIX_NOW), [{
    taskId: 'TASK-AL-1', shortId: 'AL-1', title: 'TASK-AL-1', project: 'Alpha',
    group: 'quiet', rule: 7, reason: { code: 'quiet' }, idleDays: null, unreadable: true, busy: false, answered: null, lastMove: null,
  }]);
});

test('each rule gives its reason, and the earlier rule wins', () => {
  const said = (over: Partial<HomeFacts>, reach?: ReachState) => { const t = one(over, reach); return [t.rule, t.group, t.reason]; };
  const later = { at: '2026-12-27', what: 'check' };
  const passed = { at: '2026-12-26', what: 'check' };
  const hold = { reason: 'set aside', by: 'operator', at: daysAgo(5) };
  const operator: WaitsOnEntry = { kind: 'operator_decision', ref: 'TASK-AL-9' };
  assert.deepEqual(said({ hold, checkAfter: later, waits: [operator] }), [1, 'hold', { code: 'hold' }]);
  assert.deepEqual(said({ hold, checkAfter: passed }), [2, 'you', { code: 'check_due' }]);
  assert.deepEqual(said({ waits: [operator, { kind: 'operator_approval' }], checkAfter: passed }, 'reached'),
    [2, 'you', { code: 'operator', waitKind: 'operator_decision', ref: 'TASK-AL-9' }]);
  assert.deepEqual(said({ waits: [{ kind: 'qa' }] }, 'reached'), [3, 'close', { code: 'reached' }]);
  assert.deepEqual(said({ waits: [{ kind: 'external', ref: 'TASK-AL-9' }, { kind: 'qa' }] }), [4, 'other', { code: 'wait', waitKind: 'qa' }]);
  assert.deepEqual(said({ phase: 'review' }), [4, 'other', { code: 'review_wait' }]);
  assert.deepEqual(said({ decisionPending: true, phase: 'review', hasReviewerOutput: true }), [4, 'other', { code: 'answer_recorded' }]);
  assert.deepEqual(said({ phase: 'review', hasReviewerOutput: true }), [5, 'you', { code: 'review_ready' }]);
  assert.deepEqual(said({ lastHistoryAt: daysAgo(3) }, 'not_reached'), [6, 'work', { code: 'active' }]);
  assert.deepEqual(said({ lastHistoryAt: daysAgo(4) }, 'unknown'), [7, 'quiet', { code: 'quiet' }]);
});
test('a prod round belongs to one project and leaves out a held train', () => {
  const wait: WaitsOnEntry[] = [{ kind: 'prod_run' }];
  const train = facts({ taskId: 'TASK-AL-2', isTrain: true, waits: wait, prodGrant: 'granted' });
  const codes = (list: HomeFacts[]) =>
    Object.fromEntries(classifyOpenTasks(list, new Map(), APPENDIX_NOW).map((t) => [t.shortId, t.reason.code]));
  const beta = facts({ taskId: 'TASK-BE-1', project: 'Beta', waits: wait });
  assert.deepEqual(codes([facts({ waits: wait }), train, beta]), { 'AL-1': 'prod_round_granted', 'AL-2': 'prod_round_granted', 'BE-1': 'prod_round' });
  const second = facts({ taskId: 'TASK-AL-3', isTrain: true, waits: wait, prodGrant: 'missing' });
  assert.equal(codes([facts({ waits: wait }), train, second])['AL-1'], 'prod_round');
  const hold = { reason: 'set aside', by: 'operator', at: daysAgo(5) };
  assert.equal(codes([facts({ waits: wait }), train, { ...second, hold }])['AL-1'], 'prod_round_granted');
  assert.equal(codes([facts({ waits: wait }), { ...train, hold }])['AL-1'], 'prod_round');
});
test('hold, check and reach are on a task only when it has them; the list is ordered by group, longest idle, id', () => {
  const hold = { reason: 'set aside', by: 'operator', at: daysAgo(5) };
  const held = one({ hold, checkAfter: { at: '2026-12-27', what: 'check' } }, 'unknown');
  assert.deepEqual([held.hold, held.checkAfter, held.reach], [hold, { at: '2026-12-27', what: 'check', due: false }, reachOf('unknown')]);
  assert.equal(one({ checkAfter: { at: '2026-12-26', what: 'check' } }).checkAfter!.due, true);
  assert.deepEqual(Object.keys(one({})).filter((k) => ['hold', 'checkAfter', 'reach'].includes(k)), []);
  const order = classifyOpenTasks([
    facts({ taskId: 'TASK-AL-5', lastHistoryAt: null }), facts({ taskId: 'TASK-AL-10' }), facts({ taskId: 'TASK-AL-9' }),
    facts({ taskId: 'TASK-AL-4', lastHistoryAt: daysAgo(40) }), facts({ taskId: 'TASK-AL-3', phase: 'review', hasReviewerOutput: true }),
  ], new Map(), APPENDIX_NOW).map((t) => t.shortId);
  assert.deepEqual(order, ['AL-3', 'AL-4', 'AL-9', 'AL-10', 'AL-5']);
});
test('factsFromScan reads every fact from the scan row and leaves the row as it was', () => {
  const status = {
    task_label: 'Ship it', phase: 'blocked', waits_on: [{ kind: 'prod_run', ref: 'TASK-AL-2' }], carries: ['TASK-AL-3'],
    blocked_on: ['TASK-AL-4', 7, ''], hold: { reason: 'set aside', by: 'operator', at: '2026-12-20T00:00:00Z' },
    check_after: { at: '2026-12-28', what: 'read the logs' }, question: { text: 'Ship today?', at: '2026-12-20T00:00:00Z' },
    history: [{ at: '2026-12-20T00:00:00Z' }],
  };
  const gateView = view([gate({ pendingReason: 'needs a window' }), gate({ name: 'deploy_staging', requiresAuthorization: 'deploy_staging', waitsOn: ['qa (pending)'] })]);
  const row = scanRow(status, { gateView, hasReviewerOutput: true });
  const before = structuredClone(row);
  assert.deepEqual(factsFromScan(row, APPENDIX_PROJECTS), {
    taskId: 'TASK-AL-1', title: 'Ship it', project: 'Alpha', phase: 'blocked', unreadable: false,
    waits: [{ kind: 'prod_run', ref: 'TASK-AL-2' }], isTrain: true, blockedOn: ['TASK-AL-4'],
    hold: { reason: 'set aside', by: 'operator', at: '2026-12-20T00:00:00Z' }, checkAfter: { at: '2026-12-28', what: 'read the logs' },
    hasReviewerOutput: true, decisionPending: false,
    awaitingGrant: [{ gate: 'deploy_production', action: 'deploy_production', pendingReason: 'needs a window' }],
    prodGrant: 'missing', lastHistoryAt: '2026-12-20T00:00:00.000Z', question: { text: 'Ship today?', detail: null }, answered: null, lastMove: null,
  });
  assert.deepEqual(row, before);
  const partial = factsFromScan(scanRow({ hold: { reason: ' ', by: 'operator', at: 'x' }, check_after: { at: '2026-12-28' }, question: { detail: 'why' } }), []);
  assert.deepEqual([partial.hold, partial.checkAfter, partial.question], [null, null, null]);
});
test('prodGrant: none without a deploy_production gate, granted only when each one is resolved or has a grant', () => {
  const grant = (gateView: GateView | null) => factsFromScan(scanRow({}, { gateView }), []).prodGrant;
  assert.equal(grant(null), 'none');
  assert.equal(grant(view([gate({ requiresAuthorization: 'deploy_staging' }), gate({ requiresAuthorization: null })])), 'none');
  assert.equal(grant(view([gate({ status: 'pass', resolved: true, grant: null }), gate({ grant: 'available' })])), 'granted');
  assert.equal(grant(view([gate({ grant: 'available' }), gate({})])), 'missing');
  assert.equal(grant(view([gate({ grant: 'unknown' })])), 'missing');
});
test('projectNameFor and isOpen', () => {
  assert.deepEqual(['TASK-AL-1', 'TASK-ZZ-1', 'TASK-1'].map((id) => projectNameFor(id, APPENDIX_PROJECTS)), ['Alpha', 'ZZ', 'TASK']);
  assert.deepEqual(['assigned', 'no-such-phase', 'done', 'aborted'].map((phase) => isOpen(scanRow({ phase }))), [true, true, false, false]);
});

const REAL_10 = { phase: 'pending -> assigned', agent: 'dev', at: daysAgo(10) };
test('carries rows and gate bookkeeping rows are not activity', () => {
  const idle = (phase: string) => { const t = placed({ history: [REAL_10, { phase, agent: 'pm', at: daysAgo(0) }] }); return [t.idleDays, t.group]; };
  for (const phase of ['carries: +TASK-AL-9', 'gate review: after += qa', 'gate review: requires_record']) {
    assert.deepEqual(idle(phase), [10, 'quiet'], phase);
  }
  assert.deepEqual(idle('gate review: pending -> passed'), [0, 'work']);
});
test('an answer row is not activity', () => {
  const t = placed({ history: [REAL_10, { phase: 'answer: later', agent: 'Dana', at: daysAgo(0) }] });
  assert.deepEqual([t.idleDays, t.group], [10, 'quiet']);
});
test('a task you answered waits on someone else', () => {
  const at = daysAgo(0);
  const answer = { phase: 'answer: yes', agent: 'Dana', at };
  const t = placed({ history: [REAL_10, answer] });
  assert.deepEqual([t.group, t.rule, t.reason, t.idleDays], ['other', 4, { code: 'answered' }, 10]);
  assert.deepEqual(t.answered, { answer: 'yes', by: 'Dana', at });
  // Real work after the answer ends the wait: the task goes back to the rules it had.
  const after = placed({ history: [REAL_10, { ...answer, at: daysAgo(5) }, { phase: 'assigned -> in_review', agent: 'dev', at: daysAgo(2) }] });
  assert.equal(after.answered, null);
  assert.deepEqual([after.group, after.rule, after.reason], ['work', 6, { code: 'active' }]);
  // The latest answer wins.
  const later = placed({ history: [REAL_10, { ...answer, phase: 'answer: continue', at: daysAgo(4) }, { ...answer, phase: 'answer: granted', agent: 'Lee', at: daysAgo(1) }] });
  assert.deepEqual(later.answered, { answer: 'granted', by: 'Lee', at: daysAgo(1) });
});
test('an answered task that has a new question for you stays with you', () => {
  const gateView = view([gate({ name: 'deploy_staging', requiresAuthorization: 'deploy_staging' })]);
  const status = { phase: 'assigned', history: [REAL_10, { phase: 'answer: granted', agent: 'Dana', at: daysAgo(1) }] };
  const t = classifyOpenTasks([factsFromScan(scanRow(status, { gateView }), APPENDIX_PROJECTS)], new Map(), APPENDIX_NOW)[0];
  assert.deepEqual([t.group, t.rule, t.reason], ['you', 5, { code: 'grant', gate: 'deploy_staging' }]);
  // A review with its verdict in is ready for you, answered or not.
  const reviewRow = scanRow({ phase: 'in_review', history: [REAL_10, { phase: 'answer: yes', agent: 'Dana', at: daysAgo(1) }] }, { hasReviewerOutput: true });
  const review = classifyOpenTasks([factsFromScan(reviewRow, APPENDIX_PROJECTS)], new Map(), APPENDIX_NOW)[0];
  assert.deepEqual([review.group, review.rule], ['you', 5]);
});
test('answer: not_yet and answer: later never count as answered', () => {
  for (const answer of ['not_yet', 'later']) {
    const t = placed({ history: [REAL_10, { phase: `answer: ${answer}`, agent: 'Dana', at: daysAgo(0) }] });
    assert.deepEqual([t.answered, t.group, t.rule], [null, 'quiet', 7], answer);
  }
});
test('a busy task keeps its group and says it is busy', () => {
  const all = [facts({ taskId: 'TASK-AL-1' }), facts({ taskId: 'TASK-AL-2' })];
  const plain = classifyOpenTasks(all, new Map(), APPENDIX_NOW);
  const busy = classifyOpenTasks(all, new Map(), APPENDIX_NOW, new Set(['TASK-AL-1']));
  assert.deepEqual(busy.map((t) => [t.taskId, t.busy]), [['TASK-AL-1', true], ['TASK-AL-2', false]]);
  assert.deepEqual(plain.map((t) => t.busy), [false, false]);
  assert.deepEqual(busy.map(({ busy: _busy, ...rest }) => rest), plain.map(({ busy: _busy, ...rest }) => rest));
});
test('updated_at typed as a date gives the same idle days as the same text', (t) => {
  t.after(() => setOfficeTimeZone(null));
  // js-yaml reads 2026-12-23 as 2026-12-23T00:00:00Z; in a zone west of UTC that is the evening before.
  setOfficeTimeZone('America/Los_Angeles');
  const idle = (updated_at: unknown) => {
    const f = factsFromScan(scanRow({ phase: 'assigned', history: [], updated_at }), APPENDIX_PROJECTS);
    return [f.lastHistoryAt, classifyOpenTasks([f], new Map(), APPENDIX_NOW)[0].idleDays];
  };
  assert.deepEqual(idle(new Date('2026-12-23T00:00:00Z')), idle('2026-12-23'));
  assert.equal(idle('2026-12-23')[1], 2);
  // A timestamp keeps its instant.
  assert.deepEqual(idle(new Date('2026-12-23T10:30:00Z')), ['2026-12-23T10:30:00.000Z', 2]);
});
test("sorting ignores the machine's locale", () => {
  assert.ok(TASK_ORDER.compare('TASK-AL-99', 'TASK-AL-101') < 0);
  assert.equal(TASK_ORDER.resolvedOptions().locale, 'en');
  const order = classifyOpenTasks([facts({ taskId: 'TASK-AL-101' }), facts({ taskId: 'TASK-AL-99' })], new Map(), APPENDIX_NOW).map((t) => t.shortId);
  assert.deepEqual(order, ['AL-99', 'AL-101']);
});
