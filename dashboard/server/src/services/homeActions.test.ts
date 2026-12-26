import test from 'node:test';
import assert from 'node:assert/strict';
import { HomeActions, cleanReason, type HomeActionDeps } from './homeActions';
import { answerRows, homeView, OFFICE_ROOT, operatorWait, question, scratchRuns, type ScratchRuns } from '../testing/homeActionsFixture';
import type { HomeResponse } from '../../../shared/home';

// The home write service against the real office scripts and a temporary runs/ folder.

const TODAY = '2026-12-26';

function make(runs: ScratchRuns, home: HomeResponse, over: Partial<HomeActionDeps> = {}) {
  const deps: HomeActionDeps = {
    officeRoot: OFFICE_ROOT, runsDir: runs.runsDir, busy: () => new Set(), home: async () => home, today: () => TODAY, by: () => 'Dana', ...over,
  };
  return new HomeActions(deps);
}

const general = (home = ['TASK-AL-1', 'TASK-AL-2']) => question('ref:TASK-AL-1', 'general', home, { text: 'Ship the Alpha change?' });

test('yes on a general question removes the operator waits of every task in it', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()], question: { text: 'Ship the Alpha change?' } });
  const out = await make(runs, homeView([general()])).answer({ questionId: 'ref:TASK-AL-1', answer: 'yes' });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results.map((r) => [r.taskId, r.outcome]), [['TASK-AL-1', 'done'], ['TASK-AL-2', 'done']]);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) {
    const status = runs.read(id);
    assert.equal(status.waits_on, undefined);
    assert.equal(status.question, undefined);
    assert.deepEqual(answerRows(status), ['answer: yes']);
    assert.equal(status.updated_at, '2026-12-01');
  }
});

test('the answer is refused whole when the question is gone', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const before = runs.bytes();
  const out = await make(runs, homeView([general(['TASK-AL-1'])])).answer({ questionId: 'ref:TASK-AL-9', answer: 'yes' });
  assert.deepEqual(out, { ok: false, status: 409, body: { error: 'This question is no longer open', code: 'gone' } });
  assert.deepEqual(runs.bytes(), before);
});

test("an answer that does not fit the question's kind is refused", async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const home = homeView([
    question('a', 'general', ['TASK-AL-1']), question('b', 'check_due', ['TASK-AL-1']), question('c', 'grant', ['TASK-AL-1']),
    question('d', 'review', ['TASK-AL-1']), question('e', 'prod_round_no_train', ['TASK-AL-1']),
  ]);
  const before = runs.bytes();
  const service = make(runs, home);
  const cases: Array<[string, 'yes' | 'not_yet' | 'continue' | 'later']> = [
    ['b', 'yes'], ['a', 'continue'], ['a', 'later'], ['c', 'later'], ['c', 'yes'], ['d', 'yes'], ['d', 'continue'], ['e', 'not_yet'],
  ];
  for (const [id, answer] of cases) {
    const out = await service.answer({ questionId: id, answer, until: '2027-01-15', reason: 'Waiting' });
    assert.deepEqual(out.ok ? null : [out.status, out.body.code], [400, 'not_allowed'], `${id} ${answer}`);
  }
  assert.deepEqual(runs.bytes(), before);
});

test('a busy task is skipped and the others are written', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const busyBefore = runs.bytes()['TASK-AL-1'];
  const out = await make(runs, homeView([general()]), { busy: () => new Set(['TASK-AL-1']) }).answer({ questionId: 'ref:TASK-AL-1', answer: 'yes' });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results.map((r) => [r.taskId, r.outcome]), [['TASK-AL-1', 'busy'], ['TASK-AL-2', 'done']]);
  assert.equal(runs.bytes()['TASK-AL-1'], busyBefore);
  assert.equal(runs.read('TASK-AL-2').waits_on, undefined);
});

test('answering twice writes one history row', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const service = make(runs, homeView([general(['TASK-AL-1'])]));
  const first = await service.answer({ questionId: 'ref:TASK-AL-1', answer: 'yes' });
  const second = await service.answer({ questionId: 'ref:TASK-AL-1', answer: 'yes' });
  assert.ok(first.ok && second.ok);
  assert.equal(first.body.results[0].outcome, 'done');
  assert.equal(second.body.results[0].outcome, 'refused');
  assert.match(second.body.results[0].detail ?? '', /no operator wait/);
  assert.deepEqual(answerRows(runs.read('TASK-AL-1')), ['answer: yes']);

  runs.task('TASK-AL-2', { waits_on: [operatorWait()] });
  const race = make(runs, homeView([question('ref:TASK-AL-2', 'general', ['TASK-AL-2'])]));
  const both = await Promise.all([1, 2].map(() => race.answer({ questionId: 'ref:TASK-AL-2', answer: 'yes' })));
  const outcomes = both.map((o) => (o.ok ? o.body.results[0].outcome : 'error')).sort();
  assert.deepEqual(outcomes, ['done', 'refused']);
  assert.deepEqual(answerRows(runs.read('TASK-AL-2')), ['answer: yes']);
});

test('not_yet holds the task and sets the date when given', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const service = make(runs, homeView([question('ref:TASK-AL-1', 'general', ['TASK-AL-1']), question('t2', 'general', ['TASK-AL-2'])]));
  const dated = await service.answer({ questionId: 'ref:TASK-AL-1', answer: 'not_yet', reason: 'Waiting for Dana', until: '2027-01-15' });
  assert.ok(dated.ok && dated.body.results[0].outcome === 'done');
  const one = runs.read('TASK-AL-1');
  assert.equal(one.hold.reason, 'Waiting for Dana');
  assert.equal(one.hold.by, 'Dana');
  assert.deepEqual(one.check_after, { at: '2027-01-15', what: 'Waiting for Dana' });
  const undated = await service.answer({ questionId: 't2', answer: 'not_yet', reason: 'Not now' });
  assert.ok(undated.ok && undated.body.results[0].outcome === 'done');
  assert.equal(runs.read('TASK-AL-2').hold.reason, 'Not now');
  assert.equal(runs.read('TASK-AL-2').check_after, undefined);
});

test('later needs a date that is not in the past', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  const check = { at: '2026-12-20', what: 'Look again' };
  runs.task('TASK-AL-1', { hold: { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' }, check_after: check });
  const before = runs.bytes();
  const service = make(runs, homeView([question('q', 'check_due', ['TASK-AL-1'])]));
  for (const until of ['2026-12-25', '2027-02-30', 'tomorrow', undefined]) {
    const out = await service.answer({ questionId: 'q', answer: 'later', until });
    assert.deepEqual(out.ok ? null : [out.status, out.body.code], [400, 'bad_date'], String(until));
  }
  const hold = await make(runs, homeView([])).hold('TASK-AL-1', { reason: 'Parked', until: '2026-12-25' });
  assert.deepEqual(hold.ok ? null : hold.body.code, 'bad_date');
  assert.deepEqual(runs.bytes(), before);
  const ok = await service.answer({ questionId: 'q', answer: 'later', until: TODAY });
  assert.ok(ok.ok && ok.body.results[0].outcome === 'done');
  assert.deepEqual(runs.read('TASK-AL-1').check_after, { at: TODAY, what: 'Look again' });
});

test('later on a grant question writes only the tasks whose date has come', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  const hold = { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' };
  runs.task('TASK-AL-1', { hold, check_after: { at: '2026-12-20', what: 'Look' } });
  runs.task('TASK-AL-2', { hold, check_after: { at: '2027-03-01', what: 'Look' } });
  const home = homeView(
    [question('g', 'grant', ['TASK-AL-1', 'TASK-AL-2'], { due: { at: '2026-12-20', what: 'Look' } })],
    [{ taskId: 'TASK-AL-1', checkAfter: { at: '2026-12-20', what: 'Look', due: true } }, { taskId: 'TASK-AL-2', checkAfter: { at: '2027-03-01', what: 'Look', due: false } }],
  );
  const untouched = runs.bytes()['TASK-AL-2'];
  const out = await make(runs, home).answer({ questionId: 'g', answer: 'later', until: '2027-01-15' });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results.map((r) => r.taskId), ['TASK-AL-1']);
  assert.equal(runs.read('TASK-AL-1').check_after.at, '2027-01-15');
  assert.equal(runs.bytes()['TASK-AL-2'], untouched);
});

test('a hold reason must be one line of 1 to 200 characters', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const before = runs.bytes();
  const service = make(runs, homeView([]));
  for (const reason of ['', '   ', 'x'.repeat(201), 'two\nlines', undefined, 7]) {
    const out = await service.hold('TASK-AL-1', { reason: reason as string });
    assert.deepEqual(out.ok ? null : [out.status, out.body.code], [400, 'bad_reason'], String(reason));
  }
  assert.deepEqual(runs.bytes(), before);
  const thai = 'ก'.repeat(200);
  assert.equal(cleanReason(` ${thai} `), thai);
  const out = await service.hold('TASK-AL-1', { reason: thai });
  assert.ok(out.ok && out.body.results[0].outcome === 'done');
  assert.equal(runs.read('TASK-AL-1').hold.reason, thai);
});

test('hold then release leaves no hold and no check date', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const service = make(runs, homeView([]));
  const held = await service.hold('TASK-AL-1', { reason: 'Waiting for Dana', until: '2027-01-15' });
  assert.ok(held.ok && held.body.results[0].outcome === 'done');
  assert.ok(runs.read('TASK-AL-1').hold && runs.read('TASK-AL-1').check_after);
  const released = await service.release('TASK-AL-1');
  assert.ok(released.ok && released.body.results[0].outcome === 'done');
  const status = runs.read('TASK-AL-1');
  assert.equal(status.hold, undefined);
  assert.equal(status.check_after, undefined);
  assert.equal(status.updated_at, '2026-12-01');
  assert.match(status.history.map((r: { reason?: string }) => r.reason).join('\n'), /Hold released from the dashboard home/);
});

test('hold and release skip a busy task', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const before = runs.bytes();
  const service = make(runs, homeView([]), { busy: () => new Set(['TASK-AL-1']) });
  const a = await service.hold('TASK-AL-1', { reason: 'x' });
  const b = await service.release('TASK-AL-1');
  assert.deepEqual([a, b].map((o) => (o.ok ? o.body.results[0].outcome : 'error')), ['busy', 'busy']);
  assert.deepEqual(runs.bytes(), before);
});

test("the writer's name comes from the server", async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  runs.task('TASK-AL-2');
  const body = { reason: 'Waiting', by: 'Mallory', actor: 'Mallory' } as never;
  const named = await make(runs, homeView([])).hold('TASK-AL-1', body);
  assert.ok(named.ok && named.body.results[0].outcome === 'done');
  assert.equal(runs.read('TASK-AL-1').hold.by, 'Dana');
  const fallback = await make(runs, homeView([]), { by: async () => 'operator' }).hold('TASK-AL-2', body);
  assert.ok(fallback.ok && fallback.body.results[0].outcome === 'done');
  assert.equal(runs.read('TASK-AL-2').hold.by, 'operator');
});

test('the recorded question is part of the yes reason, one line, or says there is none', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  runs.task('TASK-AL-2', { waits_on: [operatorWait()] });
  const home = homeView([
    question('q1', 'general', ['TASK-AL-1'], { text: 'Ship\nthe  change?' }), question('q2', 'general', ['TASK-AL-2']),
  ]);
  const service = make(runs, home);
  await service.answer({ questionId: 'q1', answer: 'yes' });
  await service.answer({ questionId: 'q2', answer: 'yes' });
  const reason = (id: string) => runs.read(id).history.at(-1).reason;
  assert.equal(reason('TASK-AL-1'), 'Operator answered yes from the dashboard home: "Ship the change?"');
  assert.equal(reason('TASK-AL-2'), 'Operator answered yes from the dashboard home: "no recorded question"');
});
