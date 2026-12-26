import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'net';
import homeRoutes, { freshHomeView, homeBusy, homeReach } from './home';
import { globalReviewModel } from '../services/reviewModel';
import { appendixScanRows } from '../testing/homeAppendix';

async function getHome(t: TestContext): Promise<Response> {
  const app = express();
  app.use('/api/home', homeRoutes);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  );
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/home`);
}

test('GET /api/home answers with the home view', async (t) => {
  const scan = t.mock.method(globalReviewModel, 'getScan', async () => appendixScanRows());
  t.mock.method(homeReach, 'lookup', async () => new Map());

  const res = await getHome(t);

  assert.equal(res.status, 200);
  const body = await res.json() as Record<string, unknown>;
  assert.deepEqual(Object.keys(body).sort(), [
    'agents', 'attentionElsewhere', 'closedIds', 'counts', 'coverage', 'days', 'generatedAt', 'openTotal',
    'projects', 'questions', 'reachProblem', 'tasks', 'timezone',
  ]);
  assert.equal(body.openTotal, 28);
  assert.equal(scan.mock.callCount(), 1);
});

test('GET /api/home marks tasks that have a step in flight', async (t) => {
  t.mock.method(globalReviewModel, 'getScan', async () => appendixScanRows());
  t.mock.method(homeReach, 'lookup', async () => new Map());
  t.mock.method(homeBusy, 'taskIds', () => ['TASK-AL-102']);

  const res = await getHome(t);

  const body = await res.json() as { tasks: { taskId: string; busy: boolean }[] };
  assert.equal(body.tasks.length, 28);
  assert.deepEqual(body.tasks.filter((task) => task.busy).map((task) => task.taskId), ['TASK-AL-102']);
});

test('GET /api/home logs the caught exception and keeps the generic 500 body', async (t) => {
  const failure = new Error('home scan exploded');
  t.mock.method(globalReviewModel, 'getScan', async () => {
    throw failure;
  });
  t.mock.method(homeReach, 'lookup', async () => new Map());
  const logged = t.mock.method(console, 'error', () => {});

  const res = await getHome(t);

  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'Failed to build the home view' });
  assert.equal(logged.mock.callCount(), 1);
  assert.deepEqual(logged.mock.calls[0].arguments, ['Failed to build the home view:', failure]);
});

test('GET /api/home still answers, with nothing to close, when the reach lookup fails', async (t) => {
  t.mock.method(globalReviewModel, 'getScan', async () => appendixScanRows());
  const lookup = t.mock.method(homeReach, 'lookup', async () => { throw new Error('clones are gone'); });
  t.mock.method(console, 'error', () => {});

  const res = await getHome(t);

  assert.equal(res.status, 200);
  const body = await res.json() as { openTotal: number; tasks: { group: string }[] };
  assert.equal(body.openTotal, 28);
  assert.deepEqual(body.tasks.filter((task) => task.group === 'close'), []);
  assert.equal(lookup.mock.callCount(), 1);
});

test('the home router has no route that writes', () => {
  const methods = (homeRoutes as any).stack.flatMap((layer: any) => Object.keys(layer.route?.methods ?? {}));
  assert.deepEqual([...new Set(methods)], ['get']);
});

test('freshHomeView drops the review model cache before it builds the view', async (t) => {
  const order: string[] = [];
  t.mock.method(globalReviewModel, 'invalidate', () => { order.push('invalidate'); });
  t.mock.method(globalReviewModel, 'getScan', async () => { order.push('scan'); return appendixScanRows(); });
  t.mock.method(homeReach, 'lookup', async () => new Map());
  await freshHomeView();
  assert.deepEqual(order, ['invalidate', 'scan']);
});
