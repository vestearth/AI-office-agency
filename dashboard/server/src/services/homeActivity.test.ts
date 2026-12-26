import test from 'node:test';
import assert from 'node:assert/strict';
import type { ReviewSummary } from '@shared/types';
import { agentAction, buildAgents, buildDays } from './homeActivity';
import type { ReviewScanRow } from './reviewModel';

const NOW = new Date('2026-12-26T05:00:00Z');
const DAY_MS = 86_400_000;
const ago = (days: number, extraMs = 0) => new Date(NOW.getTime() - days * DAY_MS + extraMs).toISOString();

/** A scan row with only the fields these summaries read; the rest is filled in. */
const scanRow = (taskId: string, phase: string | null, status: Record<string, any> = {}, title = `Title ${taskId}`): ReviewScanRow => ({
  summary: { taskId, title, phase } as ReviewSummary,
  status: { phase, ...status },
  statusProblem: null,
  gateView: null,
  hasReviewerOutput: false,
});
const hist = (operator: string, phase: string, at: unknown) => ({ agent: 'dev', operator, phase, at });

test('agentAction reads the phase field only', () => {
  const a = (p: string) => agentAction(p);
  assert.deepEqual(a('created -> assigned'), { action: 'opened' });
  assert.deepEqual(a('in_review -> done'), { action: 'closed' });
  assert.deepEqual(a('assigned -> aborted'), { action: 'aborted' });
  assert.deepEqual(a('assigned -> in_review'), { action: 'sent_to_review' });
  assert.deepEqual(a('in_review -> in_review'), { action: 'updated' });
  assert.deepEqual(a('review_observations_recorded'), { action: 'review_recorded' });
  assert.deepEqual(a('gate knowledge_closeout: pending -> pass'), { action: 'knowledge_recorded' });
  assert.deepEqual(a('gate deploy_staging: pending -> pass'), { action: 'gate_passed', detail: 'deploy_staging' });
  assert.deepEqual(a('gate deploy_staging: absent -> pending'), { action: 'gate_added', detail: 'deploy_staging' });
  assert.deepEqual(a('gate deploy_staging: pending -> na'), { action: 'gate_updated', detail: 'deploy_staging' });
  assert.deepEqual(a('check_after: 2026-10-29T01:00:00Z'), { action: 'check_scheduled' });
  assert.deepEqual(a('check_after: cleared'), { action: 'check_cleared' });
  assert.deepEqual(a('waits_on: +qa'), { action: 'wait_added' });
  assert.deepEqual(a('hold: on'), { action: 'held' });
  assert.deepEqual(a('question: cleared'), { action: 'question_cleared' });
  assert.deepEqual(a('pending -> assigned'), { action: 'moved', detail: 'assigned' });
  assert.deepEqual(a('promoted to production'), { action: 'updated' });
  assert.deepEqual(a('done -> done'), { action: 'updated' });
  // The rest of the table, and the resolved edge cases.
  assert.deepEqual(a('waits_on: -qa'), { action: 'wait_removed' });
  assert.deepEqual(a('waits_on: qa'), { action: 'updated' });
  assert.deepEqual(a('hold: off'), { action: 'released' });
  assert.deepEqual(a('question: set'), { action: 'question_set' });
  assert.deepEqual(a('assigned -> completed'), { action: 'closed' });
  assert.deepEqual(a('assigned -> cancelled'), { action: 'aborted' });
  assert.deepEqual(a('assigned -> review'), { action: 'sent_to_review' });
  assert.deepEqual(a('created -> done'), { action: 'opened' });
  assert.deepEqual(a('review -> in_review'), { action: 'moved', detail: 'in_review' });
  assert.deepEqual(a('  pending -> assigned  '), { action: 'moved', detail: 'assigned' });
  assert.deepEqual(a(''), { action: 'updated' });
  assert.deepEqual(a(undefined as unknown as string), { action: 'updated' });
  assert.equal('detail' in a('assigned -> done'), false);
});

test('each agent shows its latest row from three different tasks, and only agents with rows appear', () => {
  const rows = [
    scanRow('TASK-AL-1', 'assigned', { history: [hist('claude', 'created -> assigned', ago(5)), hist('claude', 'assigned -> in_review', ago(1))] }),
    scanRow('TASK-AL-2', 'assigned', { history: [hist('claude', 'pending -> assigned', ago(2))] }),
    scanRow('TASK-AL-3', 'done', { history: [hist('claude', 'in_review -> done', ago(3))] }),
    scanRow('TASK-AL-4', 'assigned', { history: [hist('claude', 'hold: on', ago(4))] }),
    scanRow('TASK-BE-1', 'assigned', { history: [hist('codex', 'waits_on: +qa', ago(0.5))] }),
    scanRow('TASK-BE-2', 'assigned', { history: [{ agent: 'dev', phase: 'x -> y', at: ago(1) }] }),
  ];
  const { agents } = buildAgents(rows, NOW);
  assert.deepEqual(agents.map((a) => a.operator), ['codex', 'claude']);
  assert.equal(agents.some((a) => a.operator === 'cursor'), false);
  const claude = agents[1];
  assert.deepEqual(claude.recent.map((m) => m.taskId), ['TASK-AL-1', 'TASK-AL-2', 'TASK-AL-3']);
  assert.deepEqual(claude.recent[0], {
    at: ago(1), taskId: 'TASK-AL-1', title: 'Title TASK-AL-1', open: true, action: 'sent_to_review',
  });
  assert.deepEqual(claude.recent[2], { at: ago(3), taskId: 'TASK-AL-3', title: 'Title TASK-AL-3', open: false, action: 'closed' });
  assert.deepEqual(agents[0].recent, [{ at: ago(0.5), taskId: 'TASK-BE-1', title: 'Title TASK-BE-1', open: true, action: 'wait_added' }]);
  assert.deepEqual(claude.last30, { rows: 5, tasks: 4 });
});

test('rows out of order, with a Date-typed at or no at, never throw and sort by time', () => {
  const when = new Date(NOW.getTime() - 2 * DAY_MS);
  const rows = [
    scanRow('TASK-AL-10', 'assigned', { history: [
      hist('claude', 'assigned -> in_review', ago(1)),
      hist('claude', 'created -> assigned', ago(6)),
      { agent: 'dev', operator: 'claude', phase: 'hold: on' },
      hist('claude', 'hold: off', '2026-12-20'),
      hist('claude', 'hold: off', 'not a time'),
      hist('claude', 'hold: off', 12345),
      null,
      'text',
    ] }),
    scanRow('TASK-AL-9', 'assigned', { history: [hist('claude', 'hold: on', when)] }),
    scanRow('TASK-AL-8', 'assigned', { history: [hist('claude', 'hold: on', when)] }),
    scanRow('TASK-AL-7', 'assigned', { history: 'oops' }),
    scanRow('TASK-AL-6', 'assigned', {}),
    scanRow('TASK-AL-5', null, { history: [{ operator: 'claude', at: ago(0.2) }] }),
  ];
  const { agents, coverage } = buildAgents(rows, NOW);
  assert.equal(agents.length, 1);
  assert.deepEqual(agents[0].recent.map((m) => m.taskId), ['TASK-AL-5', 'TASK-AL-10', 'TASK-AL-8']);
  assert.equal(agents[0].recent[0].action, 'updated');
  assert.equal(agents[0].recent[0].open, true);
  assert.equal(agents[0].recent[1].at, ago(1));
  assert.deepEqual(coverage, { tasksWithOperator: 4, tasksTotal: 6 });
  // Ties on time go by task id compared as numbers: 8 before 9.
  const tied = buildAgents(rows.slice(1, 3), NOW).agents[0];
  assert.deepEqual(tied.recent.map((m) => m.taskId), ['TASK-AL-8', 'TASK-AL-9']);
});

test('the 30-day summary counts rows and distinct tasks inside the window only', () => {
  const rows = [
    scanRow('TASK-AL-1', 'assigned', { history: [
      hist('claude', 'created -> assigned', ago(31)),
      hist('claude', 'hold: on', ago(30, 1000)),
      hist('claude', 'hold: off', ago(30)),
      hist('claude', 'hold: on', ago(2)),
    ] }),
    scanRow('TASK-AL-2', 'assigned', { history: [hist('claude', 'hold: on', ago(31)), hist('codex', 'hold: on', ago(1))] }),
  ];
  const { agents } = buildAgents(rows, NOW);
  const claude = agents.find((a) => a.operator === 'claude')!;
  const codex = agents.find((a) => a.operator === 'codex')!;
  assert.deepEqual(claude.last30, { rows: 3, tasks: 1 });
  assert.deepEqual(codex.last30, { rows: 1, tasks: 1 });
});

test('coverage counts tasks with at least one agent row', () => {
  const rows = [
    scanRow('TASK-AL-1', 'assigned', { history: [hist('claude', 'hold: on', ago(1))] }),
    scanRow('TASK-AL-2', 'assigned', { history: [hist('codex', 'hold: on', ago(2)), hist('claude', 'hold: off', ago(1))] }),
    scanRow('TASK-AL-3', 'assigned', { history: [{ agent: 'dev', phase: 'hold: on', at: ago(1) }] }),
    scanRow('TASK-AL-4', 'assigned', { history: [hist('claude', 'hold: on', '2026-12-20')] }),
    scanRow('TASK-AL-5', null, {}),
  ];
  assert.deepEqual(buildAgents(rows, NOW).coverage, { tasksWithOperator: 2, tasksTotal: 5 });
  assert.deepEqual(buildAgents([], NOW), { agents: [], coverage: { tasksWithOperator: 0, tasksTotal: 0 } });
});

test('twelve Monday-first weeks ending today', () => {
  const days = buildDays([], new Date('2026-12-26T05:00:00Z'));           // Saturday in Bangkok
  assert.equal(days[0].date, '2026-10-05');
  assert.equal(days[days.length - 1].date, '2026-12-26');
  assert.equal(days.length, 83);
  assert.equal(buildDays([], new Date('2026-12-21T05:00:00Z')).length, 78);  // Monday
  assert.equal(buildDays([], new Date('2026-12-27T05:00:00Z')).length, 84);  // Sunday
});

test('a task closed at 00:30 office time counts on the new day; gate rows never count as closing', () => {
  const count = (rows: ReviewScanRow[]) => {
    const days = buildDays(rows, NOW);
    return {
      opened: Object.fromEntries(days.filter((d) => d.opened).map((d) => [d.date, d.opened])),
      closed: Object.fromEntries(days.filter((d) => d.closed).map((d) => [d.date, d.closed])),
    };
  };
  // 00:30 on 2026-12-26 in Bangkok; a gate row at a later instant never closes anything.
  const midnight = scanRow('TASK-AL-1', 'done', {
    created_at: '2026-12-24',
    history: [
      { phase: 'assigned -> done', at: '2026-12-25T17:30:00Z' },
      { phase: 'gate x: pending -> pass', at: '2026-12-27T01:00:00Z' },
    ],
  });
  assert.deepEqual(count([midnight]), { opened: { '2026-12-24': 1 }, closed: { '2026-12-26': 1 } });
  // Closed twice (done, reopened, done again): once, on the day of the later one.
  const twice = scanRow('TASK-AL-2', 'done', { history: [
    { phase: 'in_review -> done', at: '2026-11-03T05:00:00Z' },
    { phase: 'done -> assigned', at: '2026-11-04T05:00:00Z' },
    { phase: 'in_review -> done', at: '2026-11-10T05:00:00Z' },
  ] });
  assert.deepEqual(count([twice]).closed, { '2026-11-10': 1 });
  // No row into done but a completed_at date.
  const dated = scanRow('TASK-AL-3', 'done', { completed_at: '2026-12-23', history: [{ phase: 'gate x: pending -> pass', at: '2026-12-22T05:00:00Z' }] });
  assert.deepEqual(count([dated]).closed, { '2026-12-23': 1 });
  // Not done now, although history once held a row into done.
  const reopened = scanRow('TASK-AL-4', 'assigned', { history: [{ phase: 'in_review -> done', at: '2026-12-20T05:00:00Z' }] });
  assert.deepEqual(count([reopened]).closed, {});
  // Aborted tasks and done tasks with no readable close time do not count.
  const aborted = scanRow('TASK-AL-5', 'aborted', { completed_at: '2026-12-20', history: [{ phase: 'assigned -> aborted', at: '2026-12-20T05:00:00Z' }] });
  const unknown = scanRow('TASK-AL-6', 'done', { history: 'oops' });
  assert.deepEqual(count([aborted, unknown]).closed, {});
  // created_at written unquoted arrives as a Date: its UTC calendar date.
  const asDate = scanRow('TASK-AL-7', 'assigned', { created_at: new Date('2026-12-24T00:00:00Z') });
  assert.deepEqual(count([asDate]).opened, { '2026-12-24': 1 });
  // A completed_at Date counts the same way; dates outside the grid are ignored.
  const dateClosed = scanRow('TASK-AL-8', 'done', { created_at: '2026-01-01', completed_at: new Date('2026-12-22T00:00:00Z') });
  assert.deepEqual(count([dateClosed]), { opened: {}, closed: { '2026-12-22': 1 } });
  assert.deepEqual(count([scanRow('TASK-AL-9', 'assigned', { created_at: new Date('nope') })]), { opened: {}, closed: {} });
  const input = JSON.stringify([midnight, twice]);
  buildDays([midnight, twice], NOW);
  assert.equal(JSON.stringify([midnight, twice]), input);
});

test('the strip skips carries, answer and gate bookkeeping rows only', () => {
  const rows = [scanRow('TASK-AL-1', 'assigned', { history: [
    hist('claude', 'pending -> assigned', ago(5)),
    hist('claude', 'carries: +TASK-AL-9', ago(1)),
    hist('claude', 'answer: yes', ago(1)),
    hist('claude', 'gate review: after += qa', ago(1)),
    hist('claude', 'gate review: requires_record', ago(1)),
    hist('claude', 'hold: on', ago(3)),
    hist('claude', 'gate review: pending -> passed', ago(2)),
  ] })];
  const { agents, coverage } = buildAgents(rows, NOW);
  assert.deepEqual(agents[0].recent.map((m) => [m.action, m.at]), [['gate_updated', ago(2)]]);
  assert.deepEqual(agents[0].last30, { rows: 3, tasks: 1 });
  const held = buildAgents([scanRow('TASK-AL-2', 'assigned', { history: [hist('claude', 'hold: on', ago(1))] })], NOW).agents[0];
  assert.deepEqual(held.recent.map((m) => m.action), ['held']);
  assert.deepEqual(coverage, { tasksWithOperator: 1, tasksTotal: 1 });
});
