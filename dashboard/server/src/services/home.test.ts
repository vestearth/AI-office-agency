import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import type { TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
import type { GateView, RunPhase } from '@shared/types';
import { HOME_GROUPS } from '../../../shared/home';
import { APPENDIX_NOW, APPENDIX_PROJECTS, appendixFacts, appendixReach, appendixScanRows } from '../testing/homeAppendix';
import { makeOffice } from '../testing/officeFixture';
import { HomeService, REACH_TIME_LIMIT_MS, buildHome, type ReachLookup } from './home';
import { factsFromScan, isOpen } from './homeGroups';
import { officeTimeZone } from './officeTime';
import { ReviewModelService, type ReviewScanRow } from './reviewModel';

const ZONE = 'Asia/Bangkok';
const clock = () => APPENDIX_NOW;
/** A fixture row under another id, phase or attention flag. */
const rowLike = (taskId: string, phase: RunPhase = 'assigned', requiresAction = false): ReviewScanRow => {
  const [row] = appendixScanRows();
  return { ...row, summary: { ...row.summary, taskId, phase, requiresAction, waitsOn: [] }, status: { ...row.status, phase } };
};
const build = (rows: ReviewScanRow[], projects: ProjectSettings[] = APPENDIX_PROJECTS) =>
  buildHome(rows, projects, new Map(), APPENDIX_NOW, ZONE);

test('the counts add up to the open tasks and match the rows of each group', () => {
  const home = buildHome(appendixScanRows(), APPENDIX_PROJECTS, appendixReach(), APPENDIX_NOW, ZONE);
  assert.equal(home.generatedAt, '2026-12-26T05:00:00.000Z');
  assert.equal(home.timezone, ZONE);
  assert.equal(home.openTotal, 28);
  assert.equal(HOME_GROUPS.reduce((n, g) => n + home.counts[g].tasks, 0), 28);
  for (const g of HOME_GROUPS) assert.equal(home.counts[g].tasks, home.tasks.filter((t) => t.group === g).length);
  assert.deepEqual(HOME_GROUPS.map((g) => home.counts[g].tasks), [7, 0, 6, 11, 1, 3]);
  assert.equal(home.counts.you.oldestDays, 72);
  assert.equal(home.counts.work.oldestDays, null);
  assert.deepEqual(home.projects, [{ name: 'Alpha', prefixes: ['AL'], open: 13, listed: true }, { name: 'Beta', prefixes: ['BE'], open: 15, listed: true }]);
  assert.equal(home.questions.length, 3);
  assert.equal(home.closedIds.length, 2);
  assert.equal(home.coverage.tasksTotal, 30);
});

test('a group whose tasks record no time has no oldest day', () => {
  const row = rowLike('TASK-AL-1');
  const home = build([{ ...row, status: { phase: 'assigned' } }]);
  assert.deepEqual(home.counts.quiet, { tasks: 1, oldestDays: null });
});

test('a history row stamped on a later office day gives zero days, never a negative number', () => {
  const row = rowLike('TASK-AL-1');
  const home = build([{ ...row, status: { phase: 'assigned', history: [{ phase: 'pending -> assigned', at: '2026-12-27T05:00:00Z' }] } }]);
  assert.equal(home.tasks[0].idleDays, 0);
  assert.deepEqual(home.counts.work, { tasks: 1, oldestDays: 0 });
});

test('a prefix no project owns is listed under its own name, after the settings projects', () => {
  const home = build([rowLike('TASK-ZZ-1'), rowLike('TASK-MM-1', 'done'), rowLike('TASK-7'), rowLike('TASK-AL-1')]);
  assert.deepEqual(home.projects, [
    { name: 'Alpha', prefixes: ['AL'], open: 1, listed: true },
    { name: 'Beta', prefixes: ['BE'], open: 0, listed: true },
    { name: 'MM', prefixes: ['MM'], open: 0, listed: false },   // seen in a closed run only
    { name: 'TASK', prefixes: [], open: 1, listed: false },     // an id without a prefix
    { name: 'ZZ', prefixes: ['ZZ'], open: 1, listed: false },
  ]);
});

test('a settings project with no open task is still listed, with zero', () => {
  const gamma: ProjectSettings = { name: 'Gamma', prefixes: ['GA'], repos: [], readOnlyRepos: [], releaseBranches: [] };
  const home = build(appendixScanRows(), [APPENDIX_PROJECTS[0], gamma, APPENDIX_PROJECTS[1]]);
  assert.deepEqual(home.projects, [
    { name: 'Alpha', prefixes: ['AL'], open: 13, listed: true }, { name: 'Gamma', prefixes: ['GA'], open: 0, listed: true }, { name: 'Beta', prefixes: ['BE'], open: 15, listed: true },
  ]);
});

test('closed tasks are listed by id only, in numeric order', () => {
  const home = build([rowLike('TASK-AL-10', 'done'), rowLike('TASK-AL-9', 'aborted'), rowLike('TASK-AL-1')]);
  assert.deepEqual(home.closedIds, ['TASK-AL-9', 'TASK-AL-10']);
  assert.deepEqual(home.tasks.map((t) => t.taskId), ['TASK-AL-1']);
});

test('a task blocked on a closed task is not blocked', () => {
  const blocked = rowLike('TASK-AL-1');
  blocked.status = { ...blocked.status, blocked_on: ['TASK-AL-2'] };
  assert.equal(build([blocked, rowLike('TASK-AL-2', 'done')]).tasks[0].group, 'quiet');
  assert.deepEqual(build([blocked, rowLike('TASK-AL-2')]).tasks.find((t) => t.taskId === 'TASK-AL-1')!.reason, { code: 'blocked_on', ref: 'TASK-AL-2' });
});

test('the scan-row fixture and the facts fixture describe the same tasks', () => {
  assert.deepEqual(appendixScanRows().filter(isOpen).map((row) => factsFromScan(row, APPENDIX_PROJECTS)), appendixFacts());
});

test('building the view leaves the shared scan rows unchanged', () => {
  const rows = appendixScanRows();
  buildHome(rows, APPENDIX_PROJECTS, appendixReach(), APPENDIX_NOW, ZONE);
  assert.deepEqual(rows, appendixScanRows());
});

test('an office with no runs gives an empty view, never an error', () => {
  const home = buildHome([], [], new Map(), APPENDIX_NOW, ZONE);
  assert.equal(home.openTotal, 0);
  assert.deepEqual(home.tasks, []); assert.deepEqual(home.questions, []); assert.deepEqual(home.agents, []);
  assert.deepEqual(home.projects, []); assert.deepEqual(home.closedIds, []);
  for (const g of HOME_GROUPS) assert.deepEqual(home.counts[g], { tasks: 0, oldestDays: null });
  assert.equal(home.days.length, 83);
});

test('attentionElsewhere counts flagged tasks that are not in the you group', () => {
  const mine = rowLike('TASK-AL-1', 'assigned', true);
  mine.summary.waitsOn = [{ kind: 'operator_decision' }];
  const home = build([mine, rowLike('TASK-AL-2', 'done', true), rowLike('TASK-AL-3', 'assigned', true), rowLike('TASK-AL-4')]);
  assert.deepEqual(home.tasks.filter((t) => t.group === 'you').map((t) => t.taskId), ['TASK-AL-1']);
  assert.equal(home.attentionElsewhere, 2);   // the closed one and the quiet one
});

const NO_GATES: GateView = {
  readable: true, problem: null, finishedPhase: null, ledgerReadable: true,
  summary: { total: 0, resolved: 0, passable: 0, byStatus: {} }, gates: [],
};

test('HomeService reads the runs once for everything it returns', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  const completion_gates = '{ implementation_verification: { status: pending } }';
  office.task('TASK-BE-1', { completion_gates });
  office.task('TASK-BE-2', { completion_gates, phase: 'done', state: 'completed' });
  const gateReads: string[] = [];
  const asked: Parameters<ReachLookup>[0][] = [];
  const reached: TaskReach = { state: 'reached', destination: 'prod', repos: ['svc-beta'], detail: 'on prod', fetchedAt: null, sources: { recorded: 1, pulls: 0, named: 0 } };
  const service = new HomeService(new ReviewModelService(office.runs, undefined, clock), APPENDIX_PROJECTS, async (open) => {
    asked.push(open);
    return new Map([['TASK-BE-1', reached]]);
  }, clock);

  const home = await service.get(async (dir) => { gateReads.push(path.basename(dir)); return NO_GATES; });

  assert.deepEqual(gateReads.sort(), ['TASK-BE-1', 'TASK-BE-2']);
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].map((o) => [o.taskId, o.status.phase, o.project?.name]), [['TASK-BE-1', 'assigned', 'Beta']]);
  assert.deepEqual(home.tasks.map((x) => [x.taskId, x.group, x.reach]), [['TASK-BE-1', 'close', reached]]);
  assert.deepEqual(home.closedIds, ['TASK-BE-2']);
  assert.equal(home.generatedAt, APPENDIX_NOW.toISOString());
  assert.equal(home.timezone, officeTimeZone());
});

test('an id without a prefix has no project for the reach lookup either, even when a project declares TASK', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  office.task('TASK-123');
  office.task('TASK-AL-1');
  const projects: ProjectSettings[] = [{ ...APPENDIX_PROJECTS[0], prefixes: ['AL', 'TASK'] }];
  const asked = new Map<string, string | undefined>();
  const home = await new HomeService(new ReviewModelService(office.runs, undefined, clock), projects, async (open) => {
    for (const task of open) asked.set(task.taskId, task.project?.name);
    return new Map();
  }, clock).get();
  assert.deepEqual(home.tasks.map((task) => [task.taskId, task.project]).sort(), [['TASK-123', 'TASK'], ['TASK-AL-1', 'Alpha']]);
  assert.deepEqual([...asked].sort(), [['TASK-123', undefined], ['TASK-AL-1', 'Alpha']]);
});

test('a failing reach lookup is logged and the view is built without it', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  office.task('TASK-ZZ-1');
  const failure = new Error('lookup exploded');
  const logged = t.mock.method(console, 'error', () => {});
  const service = new HomeService(new ReviewModelService(office.runs), APPENDIX_PROJECTS, async (open) => {
    assert.equal(open[0].project, undefined);
    throw failure;
  }, clock);
  const home = await service.get();
  assert.equal(home.openTotal, 1);
  assert.equal('reach' in home.tasks[0], false);
  assert.equal(logged.mock.callCount(), 1);
  assert.equal(logged.mock.calls[0].arguments[1], failure);
});

test('a task whose status.yaml cannot be read is listed as open and unreadable', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  fs.writeFileSync(path.join(office.task('TASK-AL-1'), 'status.yaml'), 'phase: [assigned\n');
  const home = await new HomeService(new ReviewModelService(office.runs), APPENDIX_PROJECTS).get();
  assert.equal(home.openTotal, 1);
  assert.deepEqual(home.tasks.map((x) => [x.taskId, x.unreadable, x.group]), [['TASK-AL-1', true, 'quiet']]);
  assert.equal(home.tasks[0].lastMove, null);
});

test('the home view answers without reach when the lookup is slower than the limit', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  for (const id of ['TASK-BE-1', 'TASK-BE-2', 'TASK-AL-1']) office.task(id, { completion_gates: '{ implementation_verification: { status: pending } }' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let asked = 0;
  const service = new HomeService(new ReviewModelService(office.runs, undefined, clock), APPENDIX_PROJECTS, () => { asked++; return new Promise(() => {}); }, clock);

  const pending = service.get(async () => NO_GATES);
  while (asked === 0) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(REACH_TIME_LIMIT_MS);
  const home = await pending;

  assert.equal(home.reachProblem, 'timeout');
  assert.equal(home.openTotal, 3);
  assert.deepEqual(home.tasks.filter((x) => 'reach' in x), []);
  assert.equal(home.counts.close.tasks, 0);
  assert.equal(HOME_GROUPS.reduce((sum, group) => sum + home.counts[group].tasks, 0), home.openTotal);
});

test('a lookup that runs past the limit keeps going and its answer is there for the next request', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  office.task('TASK-BE-1', { completion_gates: '{ implementation_verification: { status: pending } }' });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const reached: TaskReach = { state: 'reached', destination: 'prod', repos: ['svc-beta'], detail: 'on prod', fetchedAt: null, sources: { recorded: 1, pulls: 0, named: 0 } };
  let finish!: (found: Map<string, TaskReach>) => void;
  let asked = 0;
  const slow = new Promise<Map<string, TaskReach>>((resolve) => { finish = resolve; });
  const service = new HomeService(new ReviewModelService(office.runs, undefined, clock), APPENDIX_PROJECTS, () => { asked++; return slow; }, clock);

  const pending = service.get(async () => NO_GATES);
  while (asked === 0) await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(REACH_TIME_LIMIT_MS);
  assert.equal((await pending).reachProblem, 'timeout');

  finish(new Map([['TASK-BE-1', reached]]));
  const next = await service.get(async () => NO_GATES);
  assert.equal(next.reachProblem, null);
  assert.deepEqual(next.tasks.map((x) => x.reach), [reached]);
});

test('the home view says the reach lookup failed', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  office.task('TASK-BE-1');
  const logged = t.mock.method(console, 'error', () => {});
  const service = new HomeService(new ReviewModelService(office.runs, undefined, clock), APPENDIX_PROJECTS, async () => { throw new Error('lookup exploded'); }, clock);

  const home = await service.get();

  assert.equal(home.reachProblem, 'failed');
  assert.deepEqual(home.tasks.filter((x) => 'reach' in x), []);
  assert.equal(logged.mock.callCount(), 1);
});

test('the home view has no reach problem when the lookup answers in time', async (t) => {
  const office = makeOffice();
  t.after(() => office.cleanup());
  office.task('TASK-BE-1');
  const home = await new HomeService(new ReviewModelService(office.runs, undefined, clock), APPENDIX_PROJECTS, async () => new Map(), clock).get();
  assert.equal(home.reachProblem, null);
});

test("projects[].open counts by the entry's prefixes", () => {
  const twin: ProjectSettings[] = [
    { name: 'Alpha', prefixes: ['AL'], repos: [], readOnlyRepos: [], releaseBranches: [] },
    { name: 'Alpha', prefixes: ['AX'], repos: [], readOnlyRepos: [], releaseBranches: [] },
  ];
  const home = build([rowLike('TASK-AL-1'), rowLike('TASK-AX-1'), rowLike('TASK-AX-2'), rowLike('TASK-ZZ-1'), rowLike('TASK-7')], twin);
  assert.deepEqual(home.projects.map((p) => [p.name, p.prefixes, p.open]), [
    ['Alpha', ['AL'], 1], ['Alpha', ['AX'], 2], ['TASK', [], 1], ['ZZ', ['ZZ'], 1],
  ]);
});

test('the agent strip skips bookkeeping rows', () => {
  const at = (days: number) => new Date(APPENDIX_NOW.getTime() - days * 86_400_000).toISOString();
  const row = rowLike('TASK-AL-1');
  row.status = { phase: 'assigned', history: [
    { agent: 'dev', operator: 'claude', phase: 'pending -> assigned', at: at(5) },
    { agent: 'dev', operator: 'claude', phase: 'carries: +TASK-AL-9', at: at(0) },
    { agent: 'dev', operator: 'claude', phase: 'gate review: after += qa', at: at(0) },
  ] };
  const [claude] = buildHome([row], APPENDIX_PROJECTS, new Map(), APPENDIX_NOW, ZONE).agents;
  assert.deepEqual([claude.recent.map((m) => [m.action, m.at]), claude.last30.rows], [[['moved', at(5)]], 1]);
});

test('busy task ids reach the tasks, and a missing set means none are busy', () => {
  const rows = [rowLike('TASK-AL-1'), rowLike('TASK-AL-2')];
  const busy = (set?: ReadonlySet<string>) => buildHome(rows, APPENDIX_PROJECTS, new Map(), APPENDIX_NOW, ZONE, null, set).tasks.map((t) => [t.taskId, t.busy]);
  assert.deepEqual(busy(new Set(['TASK-AL-2'])), [['TASK-AL-1', false], ['TASK-AL-2', true]]);
  assert.deepEqual(busy(), [['TASK-AL-1', false], ['TASK-AL-2', false]]);
});

const at = (days: number) => new Date(APPENDIX_NOW.getTime() - days * 86_400_000).toISOString();

test('a task carries the last move the agent strip would count', () => {
  const row = rowLike('TASK-AL-1');
  row.status = { phase: 'assigned', history: [
    { agent: 'Codex (devops lane)', phase: 'pending -> assigned', at: at(9) },
    { agent: 'dev', operator: 'claude', phase: 'assigned -> assigned', at: at(5) },
    { agent: 'dev', operator: 'cursor', phase: 'carries: +TASK-AL-9', at: at(1) },
    { agent: 'pm', phase: 'assigned -> assigned', at: at(0) },
  ] };
  assert.deepEqual(build([row]).tasks[0].lastMove, { operator: 'claude', at: at(5) });
});

test('the last move reads a tool named in free-text agent, and is null when no row names one', () => {
  const named = rowLike('TASK-AL-1');
  named.status = { phase: 'assigned', history: [{ agent: 'Codex (devops lane)', phase: 'pending -> assigned', at: at(9) }] };
  const none = rowLike('TASK-AL-2');
  none.status = { phase: 'assigned', history: [{ agent: 'pm', phase: 'pending -> assigned', at: at(2) }, { agent: 'dev', operator: 'claude', phase: 'assigned -> assigned', at: 'not a time' }] };
  const tasks = build([named, none]).tasks;
  assert.deepEqual(tasks.find((t) => t.taskId === 'TASK-AL-1')?.lastMove, { operator: 'codex', at: at(9) });
  assert.equal(tasks.find((t) => t.taskId === 'TASK-AL-2')?.lastMove, null);
});

test('two rows at the same time: the later row in the file is the last move', () => {
  const row = rowLike('TASK-AL-1');
  row.status = { phase: 'assigned', history: [
    { agent: 'dev', operator: 'claude', phase: 'assigned -> assigned', at: at(3) },
    { agent: 'dev', operator: 'codex', phase: 'assigned -> assigned', at: at(3) },
  ] };
  assert.equal(build([row]).tasks[0].lastMove?.operator, 'codex');
});

test('a bare date js-yaml read as a Date counts as a last move; the same day as text has no time and does not', () => {
  const asDate = rowLike('TASK-AL-1');
  asDate.status = { phase: 'assigned', history: [
    { agent: 'dev', operator: 'codex', phase: 'pending -> assigned', at: '2026-10-10T05:00:00Z' },
    { agent: 'dev', operator: 'claude', phase: 'assigned -> assigned', at: new Date('2026-10-12T00:00:00.000Z') },
  ] };
  const asText = rowLike('TASK-AL-2');
  asText.status = { phase: 'assigned', history: [
    { agent: 'dev', operator: 'codex', phase: 'pending -> assigned', at: '2026-10-10T05:00:00Z' },
    { agent: 'dev', operator: 'claude', phase: 'assigned -> assigned', at: '2026-10-12' },
  ] };
  const { tasks } = build([asDate, asText]);
  assert.deepEqual(tasks.find((t) => t.taskId === 'TASK-AL-1')?.lastMove, { operator: 'claude', at: '2026-10-12T00:00:00.000Z' });
  assert.deepEqual(tasks.find((t) => t.taskId === 'TASK-AL-2')?.lastMove, { operator: 'codex', at: '2026-10-10T05:00:00.000Z' });
});

test('the last move of a task is the newest row the agent strip shows for it', () => {
  const row = rowLike('TASK-AL-1');
  row.status = { phase: 'assigned', history: [
    { agent: 'dev', operator: 'claude', phase: 'pending -> assigned', at: '2026-12-01T05:00:00Z' },
    { agent: 'dev', operator: 'codex', phase: 'hold: on', at: new Date('2026-12-10T00:00:00.000Z') },
    { agent: 'dev', operator: 'grok', phase: 'assigned -> assigned', at: '2026-12-20' },            // no time
    { agent: 'dev', operator: 'claude', phase: 'carries: +TASK-AL-9', at: '2026-12-21T05:00:00Z' }, // bookkeeping
    { agent: 'pm', phase: 'assigned -> assigned', at: '2026-12-22T05:00:00Z' },                     // no tool named
  ] };
  const other = rowLike('TASK-AL-2');
  other.status = { phase: 'assigned', history: [{ agent: 'dev', operator: 'claude', phase: 'pending -> assigned', at: '2026-12-15T05:00:00Z' }] };
  const home = build([row, other]);
  const strip = home.agents.flatMap((a) => a.recent.filter((m) => m.taskId === 'TASK-AL-1').map((m) => ({ operator: a.operator, at: m.at })))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  assert.deepEqual(strip, [{ operator: 'codex', at: '2026-12-10T00:00:00.000Z' }, { operator: 'claude', at: '2026-12-01T05:00:00.000Z' }]);
  assert.deepEqual(home.tasks.find((t) => t.taskId === 'TASK-AL-1')?.lastMove, strip[0]);
});

test('projects say whether the settings file lists them', () => {
  const view = build([rowLike('TASK-AL-1'), rowLike('TASK-ZZ-1'), rowLike('TASK-7')]);
  assert.deepEqual(view.projects.map((p) => [p.name, p.listed]), [
    ...APPENDIX_PROJECTS.map((p) => [p.name, true]), ['TASK', false], ['ZZ', false],
  ]);
});
