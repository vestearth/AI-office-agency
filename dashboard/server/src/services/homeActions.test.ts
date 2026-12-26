import test from 'node:test';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import assert from 'node:assert/strict';
import { HomeActions, cleanReason, type HomeActionDeps } from './homeActions';
import { answerRows, homeView, OFFICE_ROOT, operatorWait, question, scratchRuns, type ScratchRuns } from '../testing/homeActionsFixture';
import type { HomeResponse } from '../../../shared/home';
import { ruby, type ScriptResult } from './officeScripts';

// The home write service against the real office scripts and a temporary runs/ folder.

const TODAY = '2026-12-26';

function make(runs: ScratchRuns, home: HomeResponse, over: Partial<HomeActionDeps> = {}) {
  const deps: HomeActionDeps = {
    officeRoot: OFFICE_ROOT, runsDir: runs.runsDir, busy: () => new Set(), home: async () => home, today: () => TODAY, by: () => 'Dana', ...over,
  };
  return new HomeActions(deps);
}

const general = (home = ['TASK-AL-1', 'TASK-AL-2']) => question('ref:TASK-AL-1', 'general', home, { text: 'Ship the Alpha change?' });
/** What a dialog opened on `general()` sends besides the answer. */
const SHOWN = { questionId: 'ref:TASK-AL-1', taskIds: ['TASK-AL-1', 'TASK-AL-2'], text: 'Ship the Alpha change?' };

test('yes on a general question removes the operator waits of every task in it', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()], question: { text: 'Ship the Alpha change?' } });
  const out = await make(runs, homeView([general()])).answer({ ...SHOWN, answer: 'yes' });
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
  const out = await make(runs, homeView([general(['TASK-AL-1'])])).answer({ ...SHOWN, taskIds: ['TASK-AL-1'], questionId: 'ref:TASK-AL-9', answer: 'yes' });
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

/** Runs one answer against the view the server has now and proves that it was refused as gone with no script run and no byte written. */
async function assertGone(runs: ScratchRuns, home: HomeResponse, input: Parameters<HomeActions['answer']>[0], label?: string) {
  const before = runs.bytes();
  const calls: string[] = [];
  const run = async (script: string): Promise<ScriptResult> => { calls.push(script); return { code: 0, stdout: '', stderr: '' }; };
  for (const over of [{}, { run }]) {
    const out = await make(runs, home, over).answer(input);
    assert.deepEqual(out.ok ? out.body : [out.status, out.body.code], [409, 'gone'], label);
  }
  assert.deepEqual(calls, [], label);
  assert.deepEqual(runs.bytes(), before, label);
}

test('an answer is refused as gone when the tasks of the question are not the ones the dialog named', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2', 'TASK-AL-3']) runs.task(id, { waits_on: [operatorWait()] });
  // One joined, one left, one was swapped for another.
  for (const now of [['TASK-AL-1', 'TASK-AL-2', 'TASK-AL-3'], ['TASK-AL-1'], ['TASK-AL-1', 'TASK-AL-3']]) {
    await assertGone(runs, homeView([general(now)]), { ...SHOWN, answer: 'yes' }, now.join());
  }
  // The order does not matter and a repeated id does not count, either as a difference or to hide one.
  await assertGone(runs, homeView([general()]), { ...SHOWN, taskIds: ['TASK-AL-1', 'TASK-AL-1'], answer: 'yes' });
  const out = await make(runs, homeView([general()])).answer({ ...SHOWN, taskIds: ['TASK-AL-2', 'TASK-AL-1', 'TASK-AL-2'], answer: 'yes' });
  assert.deepEqual(out.ok && out.body.results.map((r) => r.outcome), ['done', 'done']);
});

test('later on a grant question is refused as gone when another of its tasks came due after the dialog opened', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  const hold = { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' };
  const check = { at: '2026-12-20', what: 'Look' };
  const ids = ['TASK-AL-1', 'TASK-AL-2'];
  for (const id of ids) runs.task(id, { hold, check_after: check });
  const home = homeView([question('g', 'grant', ids, { due: check })], ids.map((taskId) => ({ taskId, checkAfter: { ...check, due: true } })));
  await assertGone(runs, home, { questionId: 'g', answer: 'later', until: '2027-01-15', taskIds: ['TASK-AL-1'], text: null });
});

test('an answer is refused as gone when the text of the question is not the one the dialog showed', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const long = 'Ship the Alpha change? '.repeat(30);
  const cases: Array<[string | null, string | null]> = [
    ['Ship the Alpha change?', 'Delete the Alpha data?'], [null, 'Ship the Alpha change?'], ['Ship the Alpha change?', null], [`${long}today?`, `${long}tomorrow?`],
  ];
  for (const [shown, now] of cases) {
    await assertGone(runs, homeView([{ ...general(), text: now }]), { ...SHOWN, text: shown, answer: 'yes' }, `${shown} -> ${now}`);
  }
  // Only the white space differs: it is the same question.
  const out = await make(runs, homeView([{ ...general(), text: ' Ship\nthe  Alpha change?' }])).answer({ ...SHOWN, answer: 'yes' });
  assert.deepEqual(out.ok && out.body.results.map((r) => r.outcome), ['done', 'done']);
});

test('an answer is refused as gone when the question is now of a kind that does not take it', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const home = homeView([
    question('a', 'general', ['TASK-AL-1']), question('b', 'check_due', ['TASK-AL-1']), question('c', 'grant', ['TASK-AL-1']),
    question('d', 'review', ['TASK-AL-1']), question('e', 'prod_round_no_train', ['TASK-AL-1']),
  ]);
  const cases: Array<[string, 'yes' | 'not_yet' | 'continue' | 'later']> = [
    ['b', 'yes'], ['a', 'continue'], ['a', 'later'], ['c', 'later'], ['c', 'yes'], ['d', 'yes'], ['d', 'continue'], ['e', 'not_yet'],
  ];
  for (const [id, answer] of cases) {
    await assertGone(runs, home, { questionId: id, answer, until: '2027-01-15', reason: 'Waiting', taskIds: ['TASK-AL-1'], text: null }, `${id} ${answer}`);
  }
});

test('a body without a proper taskIds or text, or with an answer no question takes, is a bad request', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const before = runs.bytes();
  const service = make(runs, homeView([general()]));
  const good = { ...SHOWN, answer: 'yes' };
  const bad: Array<Record<string, unknown>> = [
    { ...good, taskIds: undefined }, { ...good, taskIds: null }, { ...good, taskIds: 'TASK-AL-1' }, { ...good, taskIds: ['TASK-AL-1', 2] },
    { ...good, text: undefined }, { ...good, text: 7 }, { ...good, answer: 'maybe' },
  ];
  for (const body of bad) {
    const out = await service.answer(body as never);
    assert.deepEqual(out.ok ? out.body : [out.status, out.body.code], [400, 'not_allowed'], JSON.stringify(body));
  }
  assert.deepEqual(runs.bytes(), before);
});

test('a busy task is skipped and the others are written', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const busyBefore = runs.bytes()['TASK-AL-1'];
  const out = await make(runs, homeView([general()]), { busy: () => new Set(['TASK-AL-1']) }).answer({ ...SHOWN, answer: 'yes' });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results.map((r) => [r.taskId, r.outcome]), [['TASK-AL-1', 'busy'], ['TASK-AL-2', 'done']]);
  assert.equal(runs.bytes()['TASK-AL-1'], busyBefore);
  assert.equal(runs.read('TASK-AL-2').waits_on, undefined);
});

test('answering twice writes one history row', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const service = make(runs, homeView([general(['TASK-AL-1'])]));
  const first = await service.answer({ ...SHOWN, taskIds: ['TASK-AL-1'], answer: 'yes' });
  const second = await service.answer({ ...SHOWN, taskIds: ['TASK-AL-1'], answer: 'yes' });
  assert.ok(first.ok && second.ok);
  assert.equal(first.body.results[0].outcome, 'done');
  assert.equal(second.body.results[0].outcome, 'refused');
  assert.match(second.body.results[0].detail ?? '', /no operator wait/);
  assert.deepEqual(answerRows(runs.read('TASK-AL-1')), ['answer: yes']);

  runs.task('TASK-AL-2', { waits_on: [operatorWait()] });
  const race = make(runs, homeView([question('ref:TASK-AL-2', 'general', ['TASK-AL-2'])]));
  const both = await Promise.all([1, 2].map(() => race.answer({ questionId: 'ref:TASK-AL-2', answer: 'yes', taskIds: ['TASK-AL-2'], text: null })));
  const outcomes = both.map((o) => (o.ok ? o.body.results[0].outcome : 'error')).sort();
  assert.deepEqual(outcomes, ['done', 'refused']);
  assert.deepEqual(answerRows(runs.read('TASK-AL-2')), ['answer: yes']);
});

test('not_yet holds the task and sets the date when given', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const id of ['TASK-AL-1', 'TASK-AL-2']) runs.task(id, { waits_on: [operatorWait()] });
  const service = make(runs, homeView([question('ref:TASK-AL-1', 'general', ['TASK-AL-1']), question('t2', 'general', ['TASK-AL-2'])]));
  const dated = await service.answer({ questionId: 'ref:TASK-AL-1', answer: 'not_yet', reason: 'Waiting for Dana', until: '2027-01-15', taskIds: ['TASK-AL-1'], text: null });
  assert.ok(dated.ok && dated.body.results[0].outcome === 'done');
  const one = runs.read('TASK-AL-1');
  assert.equal(one.hold.reason, 'Waiting for Dana');
  assert.equal(one.hold.by, 'Dana');
  assert.deepEqual(one.check_after, { at: '2027-01-15', what: 'Waiting for Dana' });
  const undated = await service.answer({ questionId: 't2', answer: 'not_yet', reason: 'Not now', taskIds: ['TASK-AL-2'], text: null });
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
    const out = await service.answer({ questionId: 'q', answer: 'later', until, taskIds: ['TASK-AL-1'], text: null });
    assert.deepEqual(out.ok ? null : [out.status, out.body.code], [400, 'bad_date'], String(until));
  }
  const hold = await make(runs, homeView([])).hold('TASK-AL-1', { reason: 'Parked', until: '2026-12-25' });
  assert.deepEqual(hold.ok ? null : hold.body.code, 'bad_date');
  assert.deepEqual(runs.bytes(), before);
  const ok = await service.answer({ questionId: 'q', answer: 'later', until: TODAY, taskIds: ['TASK-AL-1'], text: null });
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
  const out = await make(runs, home).answer({ questionId: 'g', answer: 'later', until: '2027-01-15', taskIds: ['TASK-AL-1'], text: null });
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

test('a task that is already on hold refuses a second hold and keeps the first one', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { hold: { reason: 'Parked', by: 'Lee', at: '2026-12-01T00:00:00Z' } });
  const before = runs.bytes();
  for (const until of [undefined, '2027-01-15']) {
    const out = await make(runs, homeView([])).hold('TASK-AL-1', { reason: 'Waiting for Dana', until });
    assert.deepEqual(out, { ok: true, body: { results: [{ taskId: 'TASK-AL-1', outcome: 'refused', detail: 'TASK-AL-1 is already on hold' }] } });
  }
  assert.deepEqual(runs.bytes(), before);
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
  await service.answer({ questionId: 'q1', answer: 'yes', taskIds: ['TASK-AL-1'], text: 'Ship\nthe  change?' });
  await service.answer({ questionId: 'q2', answer: 'yes', taskIds: ['TASK-AL-2'], text: null });
  const reason = (id: string) => runs.read(id).history.at(-1).reason;
  assert.equal(reason('TASK-AL-1'), 'Operator answered yes from the dashboard home: "Ship the change?"');
  assert.equal(reason('TASK-AL-2'), 'Operator answered yes from the dashboard home: "no recorded question"');
});

test('control characters in the recorded question are left out of the yes reason', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const text = '\u0000Ship\tthe \u0007 cha\u001bnge\u007f?\u0000';
  const out = await make(runs, homeView([question('q', 'general', ['TASK-AL-1'], { text })])).answer({ questionId: 'q', answer: 'yes', taskIds: ['TASK-AL-1'], text });
  assert.deepEqual(out.ok && out.body.results, [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }]);
  assert.equal(runs.read('TASK-AL-1').history.at(-1).reason, 'Operator answered yes from the dashboard home: "Ship the change?"');
});

/** Runs the real script unless `fake` answers for it: a stand-in only for the outcome under test. */
const standIn = (runsDir: string, fake: (script: string) => ScriptResult | null) => async (script: string, args: string[]) =>
  fake(script) ?? ruby(OFFICE_ROOT, script, args, { env: { AI_OFFICE_RUNS_DIR: runsDir } });
const exit = (code: number, stderr = '', stdout = ''): ScriptResult => ({ code, stdout, stderr });

test('continue on a check_due question clears the hold and the check date and records why (real scripts)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { hold: { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' }, check_after: { at: '2026-12-20', what: 'Look' } });
  const out = await make(runs, homeView([question('q', 'check_due', ['TASK-AL-1'])])).answer({ questionId: 'q', answer: 'continue', taskIds: ['TASK-AL-1'], text: null });
  assert.ok(out.ok && out.body.results[0].outcome === 'done');
  const status = runs.read('TASK-AL-1');
  assert.deepEqual([status.hold, status.check_after], [undefined, undefined]);
  assert.deepEqual(answerRows(status), ['answer: continue']);
  assert.equal(status.history.at(-1).reason, 'Operator chose to continue from the dashboard home');
});

test('hold reports a hold that was set when the check date was not (check-after script stood in)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const run = standIn(runs.runsDir, (script) => (script.endsWith('update-check-after.rb') ? exit(2, 'update-check-after: refused for the test\nsecond line') : null));
  const out = await make(runs, homeView([]), { run }).hold('TASK-AL-1', { reason: 'Waiting', until: '2027-01-15' });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results[0], { taskId: 'TASK-AL-1', outcome: 'failed', detail: 'hold set; check date not set: update-check-after: refused for the test' });
  assert.equal(runs.read('TASK-AL-1').hold.reason, 'Waiting');
});

test('release reports a hold that was cleared when the check date was not (check-after script stood in)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { hold: { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' }, check_after: { at: '2027-01-15', what: 'Look' } });
  const run = standIn(runs.runsDir, (script) => (script.endsWith('update-check-after.rb') ? exit(3, 'cannot save status.yaml') : null));
  const out = await make(runs, homeView([]), { run }).release('TASK-AL-1');
  assert.ok(out.ok);
  assert.deepEqual(out.body.results[0], { taskId: 'TASK-AL-1', outcome: 'failed', detail: 'hold cleared; check date not cleared: cannot save status.yaml' });
  assert.equal(runs.read('TASK-AL-1').hold, undefined);
});

test('script exits map to outcomes: 9 busy, 2 refused, anything else failed with the first stderr line (stood in)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  for (const [code, outcome] of [[9, 'busy'], [2, 'refused'], [3, 'failed'], [1, 'failed'], [127, 'failed']] as const) {
    const run = async () => exit(code, `\nfirst line ${code}\nsecond line`);
    const out = await make(runs, homeView([]), { run }).hold('TASK-AL-1', { reason: 'x' });
    assert.ok(out.ok);
    assert.deepEqual(out.body.results[0], { taskId: 'TASK-AL-1', outcome, detail: `first line ${code}` });
  }
  const long = await make(runs, homeView([]), { run: async () => exit(1, 'y'.repeat(500)) }).release('TASK-AL-1');
  assert.ok(long.ok && long.body.results[0].detail?.length === 300);
});

test('apply-decision maps a stale line to stale, exit 9 to busy and another exit to failed (stood in)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  const apply = (result: ScriptResult) => make(runs, homeView([]), { run: async () => result }).applyDecision('TASK-AL-1');
  assert.deepEqual(await apply(exit(0, '', 'stale:approve:review->debugging\n')),
    { outcome: 'stale', decision: 'approve', phase: null, gates: [], detail: 'stale:approve:review->debugging' });
  assert.equal((await apply(exit(9, 'owned by another run'))).outcome, 'busy');
  assert.deepEqual(await apply(exit(3, 'decision.yaml is malformed\nmore')), { outcome: 'failed', decision: null, phase: null, gates: [], detail: 'decision.yaml is malformed' });
});

test('apply-decision keeps an unresolved branch in the blocking list (real script)', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { branches: { api: { state: 'open' } } });
  fs.writeFileSync(path.join(runs.runsDir, 'TASK-AL-1', 'decision.yaml'), yaml.dump({ decisions: [{ decision: 'approve', actor: 'Dana', decided_at: '2026-12-26T01:00:00Z' }] }));
  execFileSync('ruby', [path.join(OFFICE_ROOT, 'scripts', 'update-completion-gate.rb'), 'TASK-AL-1', 'declare', 'stg', '--actor', 'pm', '--reason', 'staging first'],
    { env: { ...process.env, AI_OFFICE_RUNS_DIR: runs.runsDir }, stdio: 'pipe' });
  const out = await make(runs, homeView([])).applyDecision('TASK-AL-1');
  assert.equal(out.outcome, 'blocked');
  assert.deepEqual(out.gates, ['branch:api', 'stg']);
});

test('the answer skips a task id that resolveRunDir refuses and runs no script for it', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const calls: string[][] = [];
  const run = async (script: string, args: string[]) => { calls.push([script, ...args]); return exit(0); };
  const out = await make(runs, homeView([question('q', 'general', ['../evil', 'TASK-AL-1'])]), { run }).answer({ questionId: 'q', answer: 'yes', taskIds: ['../evil', 'TASK-AL-1'], text: null });
  assert.ok(out.ok);
  assert.deepEqual(out.body.results.map((r) => [r.taskId, r.outcome]), [['../evil', 'refused'], ['TASK-AL-1', 'done']]);
  assert.equal(out.body.results[0].detail, 'Invalid taskId');
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1], 'TASK-AL-1');
});
