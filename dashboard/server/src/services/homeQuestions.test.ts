import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APPENDIX_NOW, APPENDIX_PROJECTS, appendixFacts, appendixReach, appendixScanRows } from '../testing/homeAppendix';
import { classifyOpenTasks, factsFromScan, type HomeFacts } from './homeGroups';
import { buildQuestions } from './homeQuestions';

const NOW_ISO = APPENDIX_NOW.toISOString();

function questionsFor(facts: HomeFacts[], reached = true) {
  const tasks = classifyOpenTasks(facts, reached ? appendixReach() : new Map(), APPENDIX_NOW);
  return buildQuestions(tasks, new Map(facts.map((f) => [f.taskId, f])));
}

/** A small hand-made open task of the Alpha project; the overrides say what it waits on. */
function alpha(n: number, overrides: Partial<HomeFacts> = {}): HomeFacts {
  return {
    taskId: `TASK-AL-${n}`, title: `Task ${n}`, project: 'Alpha', phase: 'assigned', unreadable: false,
    waits: [], isTrain: false, blockedOn: [], hold: null, checkAfter: null, hasReviewerOutput: false,
    decisionPending: false, awaitingGrant: [], prodGrant: 'none', lastHistoryAt: NOW_ISO, question: null, answered: null, lastMove: null, ...overrides,
  };
}
const withFacts = (id: string, patch: Partial<HomeFacts>) => (f: HomeFacts) => (f.taskId === id ? { ...f, ...patch } : f);

test('appendix A: three questions, longest wait first', () => {
  const facts = appendixFacts();
  const tasks = classifyOpenTasks(facts, appendixReach(), APPENDIX_NOW);
  const questions = buildQuestions(tasks, new Map(facts.map((f) => [f.taskId, f])));
  assert.deepEqual(questions.map((q) => [q.id, q.kind, q.waitingDays]), [
    ['prod:Alpha', 'grant', 72], ['TASK-AL-111', 'general', 43], ['TASK-BE-214', 'grant', 4],
  ]);
  assert.deepEqual(questions[0].taskIds, ['TASK-AL-101', 'TASK-AL-103', 'TASK-AL-107', 'TASK-AL-108', 'TASK-AL-110']);
  assert.deepEqual(questions[0].grantTargets.map((g) => [g.taskId, g.gate]), [['TASK-AL-108', 'deploy_production'], ['TASK-AL-110', 'deploy_production']]);
  assert.deepEqual(questions[0].alsoWaits, [{ taskId: 'TASK-AL-110', kind: 'operator_approval' }]);
  assert.deepEqual(questions[2].grantTargets, [{ taskId: 'TASK-BE-214', gate: 'deploy_staging', action: 'deploy_staging', pendingReason: null }]);
  assert.equal(questions[1].text, null);
});

test('a prod round with no train that asks for the grant offers nothing to approve', () => {
  const facts = appendixFacts().map((f) => (f.taskId === 'TASK-AL-108' || f.taskId === 'TASK-AL-110' ? { ...f, awaitingGrant: [] } : f));
  const round = questionsFor(facts).find((q) => q.id === 'prod:Alpha')!;
  assert.equal(round.kind, 'prod_round_no_train');
  assert.deepEqual(round.grantTargets, []);
  assert.deepEqual(round.taskIds, ['TASK-AL-101', 'TASK-AL-103', 'TASK-AL-107', 'TASK-AL-108', 'TASK-AL-110']);
});

test('a grant awaited by a member that is not a train is not offered for the prod round', () => {
  const facts = appendixFacts().map(withFacts('TASK-AL-101', { awaitingGrant: [{ gate: 'deploy_production', action: 'deploy_production', pendingReason: null }] }))
    .map(withFacts('TASK-AL-108', { awaitingGrant: [] })).map(withFacts('TASK-AL-110', { awaitingGrant: [] }));
  const round = questionsFor(facts).find((q) => q.id === 'prod:Alpha')!;
  assert.equal(round.kind, 'prod_round_no_train');
  assert.deepEqual(round.grantTargets, []);
});

test('waits that name the same task are one question; waits with no ref never merge', () => {
  const same = questionsFor([
    alpha(1, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }] }),
    alpha(2, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }] }),
  ]);
  assert.deepEqual(same.map((q) => [q.id, q.kind, q.taskIds]), [['ref:TASK-AL-300', 'general', ['TASK-AL-1', 'TASK-AL-2']]]);

  const noRef = questionsFor([
    alpha(1, { waits: [{ kind: 'operator_decision' }] }),
    alpha(2, { waits: [{ kind: 'operator_decision' }] }),
  ]);
  assert.deepEqual(noRef.map((q) => q.id), ['TASK-AL-1', 'TASK-AL-2']);

  const mixed = questionsFor([
    alpha(1, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }] }),
    alpha(2, { waits: [{ kind: 'operator_approval', ref: 'TASK-AL-300' }] }),
  ]);
  assert.deepEqual(mixed.map((q) => [q.id, q.taskIds]), [['ref:TASK-AL-300', ['TASK-AL-1', 'TASK-AL-2']]]);
});

test('ids compare as numbers: task 9 comes before task 10', () => {
  const questions = questionsFor([
    alpha(10, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }] }),
    alpha(9, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }] }),
    alpha(20, { waits: [{ kind: 'operator_decision' }] }),
    alpha(3, { waits: [{ kind: 'operator_decision' }] }),
  ]);
  assert.deepEqual(questions.map((q) => q.id), ['ref:TASK-AL-300', 'TASK-AL-3', 'TASK-AL-20']);
  assert.deepEqual(questions[0].taskIds, ['TASK-AL-9', 'TASK-AL-10']);
});

test('the question text comes from the longest-waiting train, then the longest-waiting task', () => {
  const facts = appendixFacts()
    .map(withFacts('TASK-AL-101', { question: { text: 'from 101', detail: null } }))
    .map(withFacts('TASK-AL-108', { question: { text: 'from 108', detail: 'why' } }));
  const round = questionsFor(facts).find((q) => q.id === 'prod:Alpha')!;
  assert.deepEqual([round.text, round.detail, round.textFrom], ['from 108', 'why', 'TASK-AL-108']);

  // Without a train that recorded one, the longest-waiting task that did.
  const noTrain = appendixFacts()
    .map(withFacts('TASK-AL-101', { question: { text: 'from 101', detail: null } }))
    .map(withFacts('TASK-AL-107', { question: { text: 'from 107', detail: null } }));
  const round2 = questionsFor(noTrain).find((q) => q.id === 'prod:Alpha')!;
  assert.deepEqual([round2.text, round2.textFrom], ['from 101', 'TASK-AL-101']);
});

test('a recorded question on a task outside the you group is never used', () => {
  const facts = appendixFacts().map(withFacts('TASK-BE-203', { question: { text: 'closed task asks', detail: 'x' } }));
  const tasks = classifyOpenTasks(facts, appendixReach(), APPENDIX_NOW);
  assert.equal(tasks.find((t) => t.taskId === 'TASK-BE-203')!.group, 'close');
  const questions = buildQuestions(tasks, new Map(facts.map((f) => [f.taskId, f])));
  assert.equal(questions.length, 3);
  assert.ok(questions.every((q) => q.text === null && q.textFrom === null && !q.taskIds.includes('TASK-BE-203')));
});

test('a task missing from the facts map is treated as having nothing recorded', () => {
  const facts = appendixFacts();
  const tasks = classifyOpenTasks(facts, appendixReach(), APPENDIX_NOW);
  const questions = buildQuestions(tasks, new Map());
  assert.equal(questions.length, 3);
  assert.deepEqual(questions.map((q) => [q.id, q.kind]), [['prod:Alpha', 'prod_round_no_train'], ['TASK-AL-111', 'general'], ['TASK-BE-214', 'general']]);
});

test('kinds in order: grant, then review, then check_due, then general', () => {
  const past = '2026-12-01T00:00:00Z';
  const questions = questionsFor([
    alpha(1, { awaitingGrant: [{ gate: 'g', action: 'deploy_staging', pendingReason: 'why' }] }),
    alpha(2, { phase: 'in_review', hasReviewerOutput: true }),
    alpha(3, { checkAfter: { at: past, what: 'check' } }),
    alpha(4, { waits: [{ kind: 'operator_decision' }] }),
    // A grant outranks a review that is also ready; a ready review outranks a due check.
    alpha(5, { phase: 'in_review', hasReviewerOutput: true, awaitingGrant: [{ gate: 'g', action: 'deploy_staging', pendingReason: null }] }),
    alpha(6, { phase: 'in_review', hasReviewerOutput: true, checkAfter: { at: past, what: 'check' } }),
  ]);
  const kinds = new Map(questions.map((q) => [q.id, q.kind]));
  assert.deepEqual([1, 2, 3, 4, 5, 6].map((n) => kinds.get(`TASK-AL-${n}`)), ['grant', 'review', 'check_due', 'general', 'grant', 'review']);
  assert.deepEqual(questions.find((q) => q.id === 'TASK-AL-1')!.grantTargets, [{ taskId: 'TASK-AL-1', gate: 'g', action: 'deploy_staging', pendingReason: 'why' }]);
  assert.deepEqual(questions.find((q) => q.id === 'TASK-AL-2')!.grantTargets, []);
  assert.ok(questions.every((q) => q.alsoWaits.length === 0));
});

test('a merged question is a grant when any member awaits one, with every member gate as target', () => {
  const questions = questionsFor([
    alpha(1, { waits: [{ kind: 'operator_decision', ref: 'TASK-AL-300' }], awaitingGrant: [{ gate: 'g1', action: 'a1', pendingReason: null }] }),
    alpha(2, { waits: [{ kind: 'operator_approval', ref: 'TASK-AL-300' }], awaitingGrant: [{ gate: 'g2', action: 'a2', pendingReason: null }] }),
  ]);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].kind, 'grant');
  assert.deepEqual(questions[0].grantTargets.map((g) => [g.taskId, g.gate]), [['TASK-AL-1', 'g1'], ['TASK-AL-2', 'g2']]);
});

test('waitingDays is null when no member records a time, and such questions come last', () => {
  const questions = questionsFor([
    alpha(1, { waits: [{ kind: 'operator_decision' }], lastHistoryAt: null }),
    alpha(2, { waits: [{ kind: 'operator_decision' }], lastHistoryAt: '2026-12-20T00:00:00Z' }),
  ]);
  assert.deepEqual(questions.map((q) => [q.id, q.waitingDays]), [['TASK-AL-2', 6], ['TASK-AL-1', null]]);
});

test('writing the question down does not restart the days it has waited', () => {
  const row = appendixScanRows().find((r) => r.summary.taskId === 'TASK-AL-111')!;
  const [question] = questionsFor([factsFromScan({ ...row, status: {
    ...row.status,
    question: { text: 'Ship it?', at: NOW_ISO },
    history: [
      { agent: 'dev', phase: 'created -> pending', at: '2026-10-01T05:00:00Z' },
      { agent: 'pm', phase: 'question: set', at: NOW_ISO },
    ],
  } }, APPENDIX_PROJECTS)]);
  assert.deepEqual([question.id, question.text, question.waitingDays], ['TASK-AL-111', 'Ship it?', 86]);
});

test('a held task whose date is due while a gate awaits a grant asks the gate question and carries the due date', () => {
  const hold = { reason: 'set aside', by: 'operator', at: NOW_ISO };
  const checkAfter = { at: '2026-12-25', what: 'read the logs' };
  const grant = { gate: 'deploy_staging', action: 'deploy_staging', pendingReason: null };
  const [question] = questionsFor([alpha(1, { hold, checkAfter, awaitingGrant: [grant] })]);
  assert.equal(question.kind, 'grant');
  assert.deepEqual(question.due, { at: '2026-12-25', what: 'read the logs' });
  assert.equal(question.grantTargets.length, 1);
});
test('a check_due question carries no separate due', () => {
  const [question] = questionsFor([alpha(1, { checkAfter: { at: '2026-12-25', what: 'read the logs' } })]);
  assert.deepEqual([question.kind, question.due], ['check_due', null]);
});
test('a question on a task with no check date has due null', () => {
  const [question] = questionsFor([alpha(1, { waits: [{ kind: 'operator_decision' }] }), alpha(2, { checkAfter: { at: '2027-01-02', what: 'later' } })]);
  assert.deepEqual([question.id, question.kind, question.due], ['TASK-AL-1', 'general', null]);
});
