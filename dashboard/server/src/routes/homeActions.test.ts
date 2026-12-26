import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'child_process';
import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import yaml from 'js-yaml';
import type { AddressInfo } from 'net';
import { config } from '../config';
import { localOnly } from '../middleware/localOnly';
import { globalReviewModel } from '../services/reviewModel';
import { homeActionRoutes } from './homeActions';
import { answerRows, homeView, OFFICE_ROOT, operatorWait, question, scratchRuns, type ScratchRuns } from '../testing/homeActionsFixture';
import type { HomeResponse } from '../../../shared/home';

const ORIGIN = config.allowedOrigins[0];

interface Reply { status: number; body: any }

async function serve(t: TestContext, runs: ScratchRuns, over: { home?: HomeResponse; busy?: string[]; by?: () => string } = {}) {
  const router = homeActionRoutes({
    officeRoot: OFFICE_ROOT, runsDir: runs.runsDir, busy: () => new Set(over.busy ?? []), home: async () => over.home ?? homeView([]),
    today: () => '2026-12-26', by: over.by ?? (() => 'Dana'),
  });
  const app = express();
  app.use(express.json());
  app.use('/api/home', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const { port } = server.address() as AddressInfo;
  const post = (url: string, body: unknown, origin: string = ORIGIN) => new Promise<Reply>((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { 'content-type': 'application/json', origin, 'content-length': Buffer.byteLength(data) } }, (res) => {
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(data);
  });
  return { post, router };
}

test('POST /answer records yes for every task of the question', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  const { post } = await serve(t, runs, { home: homeView([question('ref:TASK-AL-1', 'general', ['TASK-AL-1'])]) });
  const reply = await post('/api/home/answer', { questionId: 'ref:TASK-AL-1', answer: 'yes', taskIds: ['TASK-AL-1'], text: null });
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body, { results: [{ taskId: 'TASK-AL-1', outcome: 'done', detail: null }] });
  assert.deepEqual(answerRows(runs.read('TASK-AL-1')), ['answer: yes']);
  const gone = await post('/api/home/answer', { questionId: 'nope', answer: 'yes', taskIds: ['TASK-AL-1'], text: null });
  assert.equal(gone.status, 409);
  assert.equal(gone.body.code, 'gone');
});

test('hold and release go through the routes; an unknown task is a 404', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const { post } = await serve(t, runs);
  const held = await post('/api/home/tasks/TASK-AL-1/hold', { reason: 'Waiting for Dana', until: '2027-01-15' });
  assert.deepEqual([held.status, held.body.results[0].outcome], [200, 'done']);
  const released = await post('/api/home/tasks/TASK-AL-1/release', {});
  assert.deepEqual([released.status, released.body.results[0].outcome], [200, 'done']);
  const status = runs.read('TASK-AL-1');
  assert.deepEqual([status.hold, status.check_after], [undefined, undefined]);
  for (const url of ['hold', 'release', 'apply-decision']) {
    assert.equal((await post(`/api/home/tasks/TASK-AL-77/${url}`, { reason: 'x' })).status, 404, url);
    assert.equal((await post(`/api/home/tasks/..%2Fx/${url}`, { reason: 'x' })).status, 404, url);
  }
  const bad = await post('/api/home/tasks/TASK-AL-1/hold', { reason: '' });
  assert.deepEqual([bad.status, bad.body.code], [400, 'bad_reason']);
});

test("the writer's name comes from the server", async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  runs.task('TASK-AL-2');
  const named = await serve(t, runs);
  await named.post('/api/home/tasks/TASK-AL-1/hold', { reason: 'Waiting', by: 'Mallory', actor: 'Mallory' });
  assert.equal(runs.read('TASK-AL-1').hold.by, 'Dana');
  const anonymous = await serve(t, runs, { by: () => 'operator' });
  const reply = await anonymous.post('/api/home/tasks/TASK-AL-2/hold', { reason: 'Waiting', by: 'Mallory' });
  assert.equal(reply.body.results[0].outcome, 'done');
  assert.equal(runs.read('TASK-AL-2').hold.by, 'operator');
});

function decisionTask(runs: ScratchRuns, id: string, extra: Record<string, unknown> = {}, decision = 'approve') {
  runs.task(id, extra);
  fs.writeFileSync(path.join(runs.runsDir, id, 'decision.yaml'), yaml.dump({
    decisions: [{ decision, actor: 'Dana', decided_at: '2026-12-26T01:00:00Z' }],
  }));
}

test('apply-decision reports what the reconcile script printed', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  decisionTask(runs, 'TASK-AL-1');
  decisionTask(runs, 'TASK-AL-2');
  execFileSync('ruby', [path.join(OFFICE_ROOT, 'scripts', 'update-completion-gate.rb'), 'TASK-AL-2', 'declare', 'stg', '--actor', 'pm', '--reason', 'staging first'],
    { env: { ...process.env, AI_OFFICE_RUNS_DIR: runs.runsDir }, stdio: 'pipe' });
  runs.task('TASK-AL-3');
  decisionTask(runs, 'TASK-AL-4');
  const { post } = await serve(t, runs, { busy: ['TASK-AL-4'] });

  const applied = await post('/api/home/tasks/TASK-AL-1/apply-decision', {});
  assert.deepEqual(applied.body, { outcome: 'applied', decision: 'approve', phase: 'done', gates: [], detail: null });
  const again = await post('/api/home/tasks/TASK-AL-1/apply-decision', {});
  assert.equal(again.body.outcome, 'noop');

  const blocked = await post('/api/home/tasks/TASK-AL-2/apply-decision', {});
  assert.equal(blocked.body.outcome, 'blocked');
  assert.equal(blocked.body.decision, 'approve');
  assert.deepEqual(blocked.body.gates, ['stg']);
  assert.equal(runs.read('TASK-AL-2').phase, 'assigned');

  assert.equal((await post('/api/home/tasks/TASK-AL-3/apply-decision', {})).body.outcome, 'noop');

  const before = runs.bytes()['TASK-AL-4'];
  const busy = await post('/api/home/tasks/TASK-AL-4/apply-decision', {});
  assert.equal(busy.body.outcome, 'busy');
  assert.equal(runs.bytes()['TASK-AL-4'], before);
});

test('every home write route is local-only and refuses a wrong Origin', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1');
  const { post, router } = await serve(t, runs);
  assert.ok(router.stack.length > 0 && router.stack[0].handle === localOnly, 'localOnly is the first layer of the router');
  const before = runs.bytes();
  for (const url of ['/api/home/answer', '/api/home/tasks/TASK-AL-1/hold', '/api/home/tasks/TASK-AL-1/release', '/api/home/tasks/TASK-AL-1/apply-decision']) {
    const reply = await post(url, { questionId: 'x', answer: 'yes', reason: 'x' }, 'http://evil.example.test');
    assert.equal(reply.status, 403, url);
  }
  assert.deepEqual(runs.bytes(), before);
});

test('no home write route can start a run', () => {
  for (const file of ['routes/homeActions.ts', 'services/homeActions.ts']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const word of ['officeLauncher', 'enqueue', 'chains.', '/api/launch']) {
      assert.ok(!source.includes(word), `${file} mentions ${word}`);
    }
  }
});

test('the review model is invalidated once after a route that ran a script, and not when nothing ran', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { waits_on: [operatorWait()] });
  runs.task('TASK-AL-2');
  const invalidate = t.mock.method(globalReviewModel, 'invalidate', () => {});
  const { post } = await serve(t, runs, { home: homeView([question('q', 'general', ['TASK-AL-1'])]), busy: ['TASK-AL-2'] });
  const count = () => invalidate.mock.callCount();

  await post('/api/home/answer', { questionId: 'gone', answer: 'yes', taskIds: ['TASK-AL-1'], text: null });
  await post('/api/home/answer', { answer: 'yes' });
  await post('/api/home/answer', { questionId: 'q', answer: 'later', taskIds: ['TASK-AL-1'], text: null });
  await post('/api/home/tasks/TASK-AL-1/hold', { reason: '' });
  await post('/api/home/tasks/TASK-AL-9/release', {});
  await post('/api/home/tasks/TASK-AL-2/hold', { reason: 'x' });
  await post('/api/home/tasks/TASK-AL-2/release', {});
  await post('/api/home/tasks/TASK-AL-2/apply-decision', {});
  assert.equal(count(), 0);

  await post('/api/home/answer', { questionId: 'q', answer: 'yes', taskIds: ['TASK-AL-1'], text: null });
  assert.equal(count(), 1);
  await post('/api/home/tasks/TASK-AL-1/hold', { reason: 'Waiting', until: '2027-01-15' });
  assert.equal(count(), 2);
  await post('/api/home/tasks/TASK-AL-1/release', {});
  assert.equal(count(), 3);
  await post('/api/home/tasks/TASK-AL-1/apply-decision', {});
  assert.equal(count(), 4);
});
