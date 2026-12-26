import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import http from 'http';
import express from 'express';
import type { AddressInfo } from 'net';
import { config } from '../config';
import { authorizationRoutes } from './authorizations';
import { HomeService } from '../services/home';
import { ReviewModelService } from '../services/reviewModel';
import { answerRows, OFFICE_ROOT, operatorWait, scratchRuns, type ScratchRuns } from '../testing/homeActionsFixture';

const ORIGIN = config.allowedOrigins[0];
const GRANTED = { ok: true as const, id: 'authz-1', action: 'deploy_staging', actor: 'Dana', expiresAt: null };

async function grant(t: TestContext, runs: ScratchRuns, officeRoot = OFFICE_ROOT): Promise<number> {
  const app = express();
  app.use(express.json());
  app.use('/api/authorizations', authorizationRoutes({
    grants: { view: async () => { throw new Error('not used'); }, record: async () => GRANTED }, runsDir: runs.runsDir, officeRoot,
  }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const { port } = server.address() as AddressInfo;
  return new Promise<number>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/api/authorizations/TASK-AL-1/grant', method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'content-length': 2 } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode ?? 0));
    });
    req.on('error', reject);
    req.end('{}');
  });
}

test('granting clears the question, the hold and the check date', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', {
    waits_on: [operatorWait()], question: { text: 'Deploy to staging?' },
    hold: { reason: 'Parked', by: 'Dana', at: '2026-12-01T00:00:00Z' }, check_after: { at: '2026-12-20', what: 'Look' },
  });
  assert.equal(await grant(t, runs), 201);
  const status = runs.read('TASK-AL-1');
  assert.deepEqual([status.question, status.hold, status.check_after], [undefined, undefined, undefined]);
  assert.deepEqual(answerRows(status), ['answer: granted']);
  assert.equal(status.history.at(-1).agent, 'Dana');
  assert.equal(status.history.at(-1).reason, 'Grant authz-1 recorded from the dashboard');
});

test('a task with no question, hold or check date waits under other as answered right after its grant, not under quiet', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { updated_at: '2026-01-01' });
  const placed = async () => {
    const [task] = (await new HomeService(new ReviewModelService(runs.runsDir), []).get()).tasks;
    return { group: task.group, reason: task.reason, answered: task.answered && [task.answered.answer, task.answered.by] };
  };
  assert.deepEqual(await placed(), { group: 'quiet', reason: { code: 'quiet' }, answered: null });
  assert.equal(await grant(t, runs), 201);
  assert.deepEqual(answerRows(runs.read('TASK-AL-1')), ['answer: granted']);
  assert.deepEqual(await placed(), { group: 'other', reason: { code: 'answered' }, answered: ['granted', 'Dana'] });
});

test('a grant still answers 201 when record-answer.rb fails', async (t) => {
  const runs = scratchRuns(); t.after(runs.cleanup);
  runs.task('TASK-AL-1', { question: { text: 'Deploy to staging?' } });
  const logged = t.mock.method(console, 'error', () => {});
  assert.equal(await grant(t, runs, '/nonexistent/office'), 201);
  assert.equal(logged.mock.callCount(), 1);
  assert.deepEqual(runs.read('TASK-AL-1').question, { text: 'Deploy to staging?' });
});
