import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs/promises';
import fsSync from 'fs';
import os from 'os';
import path from 'path';
import type { RunSummary } from '@shared/types';
import {
  AwsCall, ClusterConfig, ProdSignalsService, SignalsConfig, classifyCoverage, collapseFailures, corpusHas, createSignalsService, errorPhrase,
  deployOverlap, deployWindows, groupFailures, loadSignalsConfig, parseLine, pathTerm, readErrorEvents, redact,
} from './prodSignals';
import { RunScanner } from './runScanner';

// Real line shapes seen on 2026-10-15: slip-api (request_id, a "reports request failed"
// line plus its access line), api-gateway (x-correlation-id, query string in path), and a
// plain-text Go log with a leading timestamp (Missions).
const T = Date.parse('2026-10-15T03:43:00Z');
const slipReport = (rid: string, t = T) => [
  { message: JSON.stringify({ time: '…', level: 'ERROR', msg: 'reports request failed', method: 'GET', path: '/v1/admin/verifications/daily', request_id: rid, error: 'admin daily verifications: admin daily verifications: timeout: context deadline exceeded' }), timestamp: t },
  { message: JSON.stringify({ time: '…', level: 'ERROR', msg: 'http request completed', method: 'GET', path: '/v1/admin/verifications/daily', status: 500, request_id: rid, duration_ms: 10001 }), timestamp: t },
];
const gateway = (cid: string, t = T) => ({
  message: JSON.stringify({ level: 'error', method: 'GET', path: '/api/v1/admin/reports/game/019cad64-8110-77c0-ab03-b7b097bc7dcf/players?search&limit=10', status: 500, 'x-correlation-id': cid }),
  timestamp: t,
});
const cluster: ClusterConfig = { cluster: 'upslip-production-ecs', env: 'prod', product: 'VerifySlip', taskPrefix: 'VS' };
const parse = (events: { message: string; timestamp: number }[]) => events.map((e) => parseLine(e.message, e.timestamp));

test('parseLine reads JSON levels, strips the query string, and detects plain-text errors after a timestamp', () => {
  const g = parseLine(gateway('c1').message, T);
  assert.equal(g.isError, true);
  assert.equal(g.path, '/api/v1/admin/reports/game/019cad64-8110-77c0-ab03-b7b097bc7dcf/players');
  assert.equal(g.requestKey, 'c1');
  const plain = parseLine('2026/10/09 07:15:13 [schedule-worker] AcquireScheduleLock error: driver: bad connection', T);
  assert.equal(plain.isError, true);
  assert.equal(plain.msg, '[schedule-worker] AcquireScheduleLock error: driver: bad connection');
  // A 4xx warning carrying "outcome":"error" is not an error.
  assert.equal(parseLine(JSON.stringify({ level: 'WARN', outcome: 'error', status: 401 }), T).isError, false);
});

test('lines sharing a request id are one failure, explained by the line that carries the error', () => {
  const failures = collapseFailures(parse([...slipReport('r1'), ...slipReport('r2')]));
  assert.equal(failures.length, 2);
  assert.equal(failures[0]!.status, 500);
  assert.match(failures[0]!.error, /^admin daily verifications/);
  const [group] = groupFailures({ cluster, service: 'slip-api-production', logGroup: '/ecs/slip-api-production' }, failures);
  assert.equal(group!.failures, 2);
  assert.equal(group!.logLines, 4);
  assert.equal(group!.signature, 'GET /v1/admin/verifications/daily -> 500 admin daily verifications: admin daily verifications: timeout: context deadline exceeded');
  assert.deepEqual(group!.terms, ['/v1/admin/verifications/daily', 'admin daily verifications']);
  assert.equal(group!.searchPhrase, 'admin daily verifications');
  assert.equal(group!.recurring, false);
});

test('ids in paths collapse into one group; failures in two clock hours are recurring', () => {
  const failures = collapseFailures(parse([gateway('a', T), gateway('b', T + 2 * 3_600_000)]));
  const groups = groupFailures({ cluster, service: 'api-gateway-staging', logGroup: '/ecs/api-gateway-staging' }, failures);
  assert.equal(groups.length, 1);
  assert.equal(groups[0]!.signature, 'GET /api/v1/admin/reports/game/<id>/players -> 500');
  assert.equal(groups[0]!.recurring, true);
  assert.deepEqual(groups[0]!.terms, ['/api/v1/admin/reports/game/']);
});

test('errorPhrase skips generic fragments; pathTerm needs two literal segments', () => {
  const f = collapseFailures(parse([{ message: JSON.stringify({ level: 'ERROR', msg: 'persist duplicate slip attempt failed', error: 'generate verification id: context canceled' }), timestamp: T }]))[0]!;
  assert.equal(errorPhrase(f), 'generate verification id');
  const t = collapseFailures(parse([{ message: JSON.stringify({ level: 'ERROR', msg: 'x', error: 'timeout: context deadline exceeded' }), timestamp: T }]))[0]!;
  assert.equal(errorPhrase(t), '');
  const d = collapseFailures(parse([{ message: JSON.stringify({ level: 'ERROR', msg: 'x', error: 'bank flow day 2026-10-10: summarize bank flows: timeout' }), timestamp: T }]))[0]!;
  assert.equal(errorPhrase(d), 'bank flow day');
  assert.equal(pathTerm('/healthz'), null);
  assert.equal(pathTerm('/v1/merchants/816d9bc9-76f1-4817-89ee-e86dbe5deb2c/branches'), null);
  assert.deepEqual(pathTerm('/v1/slips/verify'), { term: '/v1/slips/verify', exact: true });
});

test('corpusHas: exact path terms need a token boundary; prefixes and phrases are substrings', () => {
  const corpus = 'see `get /v1/admin/verifications?from=x` and /v1/admin/verifications/daily. count verifications timed out';
  assert.equal(corpusHas(corpus, '/v1/admin/verifications'), true);
  assert.equal(corpusHas('only /v1/admin/verifications/daily here', '/v1/admin/verifications'), false);
  assert.equal(corpusHas(corpus, '/v1/admin/'), true);
  assert.equal(corpusHas(corpus, 'Count Verifications'), true);
});

test('redact hides ids, IPs, emails and long numbers but keeps the text', () => {
  assert.equal(
    redact('failed for a@b.co at 10.80.167.237:5432 ref 016287195319DTF03835 id 816d9bc9-76f1-4817-89ee-e86dbe5deb2c: bad'),
    'failed for <email> at <ip> ref <n> id <id>: bad',
  );
});

const run = (id: string, over: Partial<RunSummary> = {}): RunSummary => ({ id, title: `${id} title`, status: 'running', runPath: `runs/${id}`, ...over });

test('coverage: an open run mentioning the signal owns it; a run closed in the window it recurs after; otherwise unowned', () => {
  const now = new Date('2026-10-15T05:00:00Z');
  const group = { terms: ['/v1/admin/verifications/daily', 'admin daily verifications'], taskPrefix: 'VS', lastAt: '2026-10-15T01:50:45Z' };
  const open = classifyCoverage(group, [
    { run: run('TASK-VS-026'), text: 'admin daily verifications: timeout' },
    { run: run('TASK-EAR-1'), text: 'admin daily verifications' }, // other product: ignored
  ], now, 14);
  assert.equal(open.coverage, 'mentioned');
  assert.deepEqual(open.mentionedBy.map((r) => [r.id, r.terms]), [['TASK-VS-026', ['admin daily verifications']]]);

  const closed = classifyCoverage(group, [
    { run: run('TASK-VS-014', { status: 'completed', completedAt: '2026-10-14T05:00:00Z' }), text: '/v1/admin/verifications/daily totals' },
    { run: run('TASK-VS-003', { status: 'completed', completedAt: '2026-09-01T00:00:00Z' }), text: 'admin daily verifications' }, // outside 14 days
    { run: run('TASK-VS-030', { status: 'completed', completedAt: '2026-10-15T04:00:00Z' }), text: 'admin daily verifications' }, // closed after the last failure
  ], now, 14);
  // Was 'recurs_after'. Operator decision 2026-10-17: a run closed at or after the last failure
  // (TASK-VS-030 here) saw it, so the group is closed_recently; recursAfter stays as detail.
  assert.equal(closed.coverage, 'closed_recently');
  // Was recursAfter ['TASK-VS-014']. Operator decision 2026-10-17: VS-014's files carry only the
  // path term while the group has an error phrase, so it is related, not an owner.
  assert.deepEqual(closed.recursAfter.map((r) => r.id), []);
  assert.deepEqual(closed.related.map((r) => r.id), ['TASK-VS-014']);
  assert.deepEqual(closed.closedRecently.map((r) => r.id), ['TASK-VS-030']);

  assert.equal(classifyCoverage(group, [{ run: run('TASK-VS-9'), text: 'unrelated' }], now, 14).coverage, 'unowned');

  // Date-only completedAt: a failure later that same Bangkok day is not "after" the close.
  const sameDay = classifyCoverage({ ...group, lastAt: '2026-10-14T06:00:00Z' },
    [{ run: run('TASK-VS-021', { status: 'completed', completedAt: '2026-10-14' }), text: 'admin daily verifications' }], now, 14);
  // Same Bangkok day as a date-only close: not "after" it, and no longer "unowned" either —
  // the owner just closed (closed_recently, operator decision 2026-10-16, Command review item 3).
  assert.equal(sameDay.coverage, 'closed_recently');
  assert.deepEqual(sameDay.closedRecently.map((r) => r.id), ['TASK-VS-021']);
  const nextDay = classifyCoverage(group,
    [{ run: run('TASK-VS-021', { status: 'completed', completedAt: '2026-10-14' }), text: 'admin daily verifications' }], now, 14);
  assert.equal(nextDay.coverage, 'recurs_after');
});

test('readErrorEvents reads every page of a window; a deadline mid-window drops that window', async () => {
  const calls: string[][] = [];
  const aws: AwsCall = async (args) => {
    calls.push(args);
    const token = args[args.indexOf('--next-token') + 1];
    if (!args.includes('--next-token')) return { events: [{ message: 'a', timestamp: 1 }], nextToken: 'p2' };
    if (token === 'p2') return { events: [{ message: 'b', timestamp: 2 }], nextToken: 'p3' };
    return { events: [{ message: 'c', timestamp: 3 }] };
  };
  const src = { service: 's', container: 'c', logGroup: '/ecs/s', streamPrefix: 'ecs' };
  const all = await readErrorEvents(aws, src, 0, 10, Date.now() + 60_000);
  assert.deepEqual(all.events.map((e) => e.message), ['a', 'b', 'c']);
  assert.equal(all.truncated, false);
  assert.ok(calls[0]!.includes('--no-paginate'));
  assert.deepEqual(calls[0]!.slice(calls[0]!.indexOf('--log-stream-name-prefix'), calls[0]!.indexOf('--log-stream-name-prefix') + 2), ['--log-stream-name-prefix', 'ecs/c/']);
  const cut = await readErrorEvents(aws, src, 0, 10, Date.now() - 1);
  assert.equal(cut.truncated, true);
  assert.equal(cut.stop, 'deadline');
  // A window the deadline cut is dropped whole (its rows would be the oldest part only).
  assert.equal(cut.events.length, 0);
  assert.equal(cut.coveredFrom, 10);
});

test('service: a cluster with no running service reports not_running instead of "no errors"; groups get coverage from run files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'signals-'));
  await fs.mkdir(path.join(dir, 'TASK-VS-026'));
  await fs.writeFile(path.join(dir, 'TASK-VS-026', 'task.md'), 'Admin daily verifications timeouts');
  await fs.writeFile(path.join(dir, 'TASK-VS-026', 'evidence.yaml'), 'not read: not in the corpus allowlist');
  const cfg: SignalsConfig = {
    awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15,
    clusters: [cluster, { cluster: 'sparqlab-production-ecs', env: 'prod', product: 'Games Labs', taskPrefix: 'EAR' }],
  };
  let calls = 0;
  const aws: AwsCall = async (args) => {
    calls++;
    const clusterName = args[args.indexOf('--cluster') + 1];
    if (args[1] === 'list-services') return { serviceArns: clusterName === 'upslip-production-ecs' ? ['arn/slip-api-production'] : ['arn/games-labs-game-prod'] };
    if (args[1] === 'describe-services') {
      return clusterName === 'upslip-production-ecs'
        ? { services: [{ serviceName: 'slip-api-production', desiredCount: 3, taskDefinition: 'td:87' }] }
        : { services: [{ serviceName: 'games-labs-game-prod', desiredCount: 0, taskDefinition: 'td:1' }] };
    }
    if (args[1] === 'describe-task-definition') {
      return { taskDefinition: { containerDefinitions: [{ name: 'slip-api', logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': '/ecs/slip-api-production', 'awslogs-stream-prefix': 'ecs' } } }] } };
    }
    if (args[1] === 'filter-log-events') return { events: [...slipReport('r1'), ...slipReport('r2')] };
    throw new Error(`unexpected ${args.join(' ')}`);
  };
  const scanner = { listRuns: async () => [run('TASK-VS-026')] } as unknown as RunScanner;
  const service = new ProdSignalsService(scanner, async () => cfg, () => aws, () => new Date('2026-10-15T05:00:00Z'), dir);
  const res = await service.get('prod');
  assert.deepEqual(res.clusters.map((c) => [c.cluster, c.status, c.servicesRunning, c.sourcesRead]), [
    ['upslip-production-ecs', 'ok', 1, 1],
    ['sparqlab-production-ecs', 'not_running', 0, 0],
  ]);
  assert.equal(res.groups.length, 1);
  assert.equal(res.groups[0]!.failures, 2);
  assert.equal(res.groups[0]!.coverage, 'mentioned');
  assert.deepEqual(res.groups[0]!.mentionedBy.map((r) => r.id), ['TASK-VS-026']);
  assert.deepEqual(res.counts, { unowned: 0, recurs_after: 0, closed_recently: 0, mentioned: 1 });
  // Cached within cache_minutes: a second call makes no AWS calls; refresh does.
  const before = calls;
  await service.get('prod');
  assert.equal(calls, before);
  await service.get('prod', true);
  assert.ok(calls > before);
  await fs.rm(dir, { recursive: true, force: true });
});

test('service: an AWS failure marks the cluster as error and keeps the response', async () => {
  const cfg: SignalsConfig = { awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15, clusters: [cluster] };
  const scanner = { listRuns: async () => [] } as unknown as RunScanner;
  const service = new ProdSignalsService(scanner, async () => cfg, () => async () => { throw new Error('Unable to locate credentials'); });
  const res = await service.get('prod');
  assert.equal(res.clusters[0]!.status, 'error');
  assert.equal(res.clusters[0]!.error, 'Unable to locate credentials');
  assert.deepEqual(res.groups, []);
});

test('service: the last good result survives a restart within cache_minutes; a failed read is not kept', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'signals-cache-'));
  const cfg: SignalsConfig = { awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15, clusters: [cluster] };
  const scanner = { listRuns: async () => [] } as unknown as RunScanner;
  let calls = 0;
  const aws: AwsCall = async (args) => {
    calls++;
    if (args[1] === 'list-services') return { serviceArns: [] };
    if (args[1] === 'describe-services') return { services: [] };
    return {};
  };
  const t0 = new Date('2026-10-15T05:00:00Z');
  await new ProdSignalsService(scanner, async () => cfg, () => aws, () => t0, dir, dir).get('prod');
  const before = calls;
  // "Restart": a new instance 10 minutes later reuses the file; 20 minutes later it reads again.
  const reused = await new ProdSignalsService(scanner, async () => cfg, () => aws, () => new Date(t0.getTime() + 10 * 60_000), dir, dir).get('prod');
  assert.equal(calls, before);
  assert.equal(reused.clusters[0]!.status, 'not_running');
  await new ProdSignalsService(scanner, async () => cfg, () => aws, () => new Date(t0.getTime() + 20 * 60_000), dir, dir).get('prod');
  assert.ok(calls > before);

  const failing = await fs.mkdtemp(path.join(os.tmpdir(), 'signals-cache-fail-'));
  await new ProdSignalsService(scanner, async () => cfg, () => async () => { throw new Error('no creds'); }, () => t0, failing, failing).get('prod');
  assert.deepEqual(await fs.readdir(failing), [], 'an error result is not written');
  await fs.rm(dir, { recursive: true, force: true });
  await fs.rm(failing, { recursive: true, force: true });
});

test('readErrorEvents reads newest first in doubling windows, so a cut keeps the latest failures and says how far back it got', async () => {
  const H = 3_600_000;
  const to = 24 * H;
  const windows: [number, number][] = [];
  const aws: AwsCall = async (args) => {
    const start = Number(args[args.indexOf('--start-time') + 1]);
    const end = Number(args[args.indexOf('--end-time') + 1]) + 1;
    windows.push([start / H, end / H]);
    return { events: [{ message: `w${end / H}`, timestamp: end - 1 }] };
  };
  const src = { service: 's', container: 'c', logGroup: '/ecs/s', streamPrefix: '' };
  const all = await readErrorEvents(aws, src, 0, to, Date.now() + 60_000);
  assert.deepEqual(windows, [[23, 24], [21, 23], [17, 21], [9, 17], [0, 9]]);
  assert.equal(all.truncated, false);
  assert.equal(all.coveredFrom, 0);
  assert.deepEqual(all.events.map((e) => e.message), ['w24', 'w23', 'w21', 'w17', 'w9']);
});

test('service: groups from a source read only partly carry partialSince (counts are minimums)', async () => {
  const cfg: SignalsConfig = { awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15, clusters: [cluster] };
  const scanner = { listRuns: async () => [] } as unknown as RunScanner;
  let page = 0;
  const aws: AwsCall = async (args) => {
    if (args[1] === 'list-services') return { serviceArns: ['arn/slip-api-production'] };
    if (args[1] === 'describe-services') return { services: [{ serviceName: 'slip-api-production', desiredCount: 3, taskDefinition: 'td:1' }] };
    if (args[1] === 'describe-task-definition') return { taskDefinition: { containerDefinitions: [{ name: 'slip-api', logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': '/ecs/slip-api-production' } } }] } };
    // First window returns one failure and a next page; the deadline then cuts the second window.
    page++;
    if (page === 1) return { events: slipReport('r1', Date.parse('2026-10-15T04:30:00Z')) };
    return { events: [], nextToken: 'more' };
  };
  const res = await new ProdSignalsService(scanner, async () => cfg, () => aws, () => new Date('2026-10-15T05:00:00Z'), '/nonexistent', undefined, 50).get('prod');
  const g = res.groups[0]!;
  assert.equal(g.failures, 1);
  assert.equal(res.clusters[0]!.truncated, true);
  assert.equal(g.partialSince, '2026-10-15T04:00:00.000Z', 'read back to the start of the last complete window');
  assert.match(res.clusters[0]!.warnings[0]!, /counts are minimums/);
});

test('service: an expired result is served at once with refreshing, and the background read replaces it', async () => {
  const cfg: SignalsConfig = { awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15, clusters: [cluster] };
  const scanner = { listRuns: async () => [] } as unknown as RunScanner;
  let services = 0;
  const aws: AwsCall = async (args) => {
    if (args[1] === 'list-services') return { serviceArns: services ? ['arn/a'] : [] };
    if (args[1] === 'describe-services') return { services: [{ serviceName: 'a', desiredCount: 1, taskDefinition: 'td:1' }] };
    if (args[1] === 'describe-task-definition') return { taskDefinition: { containerDefinitions: [] } };
    return { events: [] };
  };
  let clock = new Date('2026-10-16T00:00:00Z');
  const service = new ProdSignalsService(scanner, async () => cfg, () => aws, () => clock, '/nonexistent');
  const first = await service.get('prod');
  assert.equal(first.clusters[0]!.status, 'not_running');
  assert.equal(first.refreshing, undefined);

  services = 1;
  clock = new Date('2026-10-16T00:20:00Z'); // past cache_minutes
  const stale = await service.get('prod');
  assert.equal(stale.refreshing, true, 'served at once');
  assert.equal(stale.clusters[0]!.status, 'not_running', 'still the old result');
  await new Promise((r) => setTimeout(r, 20));
  const fresh = await service.get('prod');
  assert.equal(fresh.refreshing, undefined);
  assert.equal(fresh.clusters[0]!.status, 'ok', 'the background read landed');
});

test('deploy windows come from ECS service events: first task start after a steady state, to deployment completed (+60s)', () => {
  // slip-system-production on 2026-10-16 (events are newest first, as describe-services returns them).
  const events = [
    { createdAt: '2026-10-16T15:01:24.575+07:00', message: '(service slip-system-production) has reached a steady state.' },
    { createdAt: '2026-10-16T15:01:24.574+07:00', message: '(service slip-system-production) (deployment ecs-svc/4628) deployment completed.' },
    { createdAt: '2026-10-16T14:59:22.717+07:00', message: '(service slip-system-production) has stopped 1 running tasks: (task 463a).' },
    { createdAt: '2026-10-16T14:58:13.147+07:00', message: '(service slip-system-production) has started 2 tasks: (task bacf) (task dced).' },
    { createdAt: '2026-10-16T14:57:53.006+07:00', message: '(service slip-system-production) has started 1 tasks: (task 1631).' },
    { createdAt: '2026-10-16T07:45:23.370+07:00', message: '(service slip-system-production) has reached a steady state.' },
  ];
  assert.deepEqual(deployWindows('slip-system-production', events), [
    { service: 'slip-system-production', from: '2026-10-16T07:57:53.006Z', to: '2026-10-16T08:02:24.574Z' },
  ]);
});

test('failures are counted against every deploy window they fall in, across deployments', () => {
  // 2026-10-16: upstream connect errors at 14:59 and 21:19 ICT, during two slip-system deploys.
  const a = { service: 'slip-system-production', from: '2026-10-16T07:57:53.006Z', to: '2026-10-16T08:02:24.574Z' };
  const b = { service: 'slip-system-production', from: '2026-10-16T14:17:18.492Z', to: '2026-10-16T14:21:52.882Z' };
  const t = (iso: string) => Date.parse(iso);
  assert.deepEqual(deployOverlap([t('2026-10-16T14:19:00Z'), t('2026-10-16T07:59:01Z'), t('2026-10-16T07:59:20Z')], [b, a]), { during: 3, windows: [a, b] });
  assert.deepEqual(deployOverlap([t('2026-10-16T07:59:01Z'), t('2026-10-16T09:00:00Z')], [a]), { during: 1, windows: [a] });
  assert.equal(deployOverlap([t('2026-10-16T06:00:00Z')], [a]), undefined);
  // A few failures that happen to land in a deploy window do not mark the signal.
  assert.equal(deployOverlap([t('2026-10-16T07:59:01Z'), t('2026-10-16T09:00:00Z'), t('2026-10-16T10:00:00Z')], [a]), undefined);
});

test('a scale-out or task replacement is not a deployment: a steady state with no completion closes nothing', () => {
  // 2026-10-16: "has started" from a scale-out opened a window that the next deployment closed
  // hours later, so 8,225 bank-unavailable failures read as "during deploys".
  const ev = (at: string, message: string) => ({ createdAt: at, message: `(service slip-api-production) ${message}` });
  const events = [
    ev('2026-10-15T16:00:00Z', 'has started 1 tasks: (task a).'),
    ev('2026-10-15T16:02:00Z', 'has reached a steady state.'),
    ev('2026-10-15T20:00:00Z', 'has started 1 tasks: (task b).'),
    ev('2026-10-16T07:40:00Z', 'has started 2 tasks: (task c).'),
    ev('2026-10-16T07:47:00Z', '(deployment ecs-svc/1) deployment completed.'),
  ];
  // The 20:00 start never completed within 30 minutes, so only the 07:40 deployment counts.
  assert.deepEqual(deployWindows('slip-api-production', events), [
    { service: 'slip-api-production', from: '2026-10-16T07:40:00.000Z', to: '2026-10-16T07:48:00.000Z' },
  ]);
});

test('service: ownership is read at request time, so a run opened after the CloudWatch read owns its group without a new read', async () => {
  // 2026-10-17: TASK-VS-040 was opened for the admin count timeouts minutes after a read;
  // the cached result kept showing "recurs after a closed run" until the next read.
  const runsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'signals-runs-'));
  const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(), 'signals-cache-own-'));
  const cfg: SignalsConfig = { awsProfile: 'vestearth', region: 'ap-southeast-1', windowHours: 24, closedWindowDays: 14, cacheMinutes: 15, clusters: [cluster] };
  let calls = 0;
  const aws: AwsCall = async (args) => {
    calls++;
    if (args[1] === 'list-services') return { serviceArns: ['arn/slip-api-production'] };
    if (args[1] === 'describe-services') return { services: [{ serviceName: 'slip-api-production', desiredCount: 3, taskDefinition: 'td:87' }] };
    if (args[1] === 'describe-task-definition') {
      return { taskDefinition: { containerDefinitions: [{ name: 'slip-api', logConfiguration: { logDriver: 'awslogs', options: { 'awslogs-group': '/ecs/slip-api-production' } } }] } };
    }
    if (args[1] === 'filter-log-events') return { events: [...slipReport('r1'), ...slipReport('r2')] };
    return {};
  };
  let runs: RunSummary[] = [];
  const scanner = { listRuns: async () => runs } as unknown as RunScanner;
  const t0 = new Date('2026-10-15T05:00:00Z');
  const first = await new ProdSignalsService(scanner, async () => cfg, () => aws, () => t0, runsDir, cacheDir).get('prod');
  assert.equal(first.groups[0]!.coverage, 'unowned');
  const before = calls;

  await fs.mkdir(path.join(runsDir, 'TASK-VS-040'));
  await fs.writeFile(path.join(runsDir, 'TASK-VS-040', 'task.md'), 'Admin daily verifications time out');
  runs = [run('TASK-VS-040')];
  const later = new Date(t0.getTime() + 5 * 60_000);
  const service = new ProdSignalsService(scanner, async () => cfg, () => aws, () => later, runsDir, cacheDir);
  const restarted = await service.get('prod');
  assert.equal(calls, before, 'served from the cache');
  assert.equal(restarted.groups[0]!.coverage, 'mentioned');
  assert.deepEqual(restarted.groups[0]!.mentionedBy.map((r) => r.id), ['TASK-VS-040']);
  assert.deepEqual(restarted.counts, { unowned: 0, recurs_after: 0, closed_recently: 0, mentioned: 1 });

  runs = [];
  const again = await service.get('prod');
  assert.equal(again.groups[0]!.coverage, 'unowned', 'a removed run stops owning it too');
  await fs.rm(runsDir, { recursive: true, force: true });
  await fs.rm(cacheDir, { recursive: true, force: true });
});

test('coverage: a timed close (the last hand-off) decides "after", not the date-only completed_at', () => {
  // 2026-10-17: the admin count timeouts last failed at 19:14:23Z, during TASK-VS-031's production
  // acceptance; VS-031 went to done at 19:19:49Z but its completed_at reads '2026-10-16' (the UTC date),
  // read as the end of that Bangkok day (16:59Z), so the group showed "still failing after TASK-VS-031".
  const now = new Date('2026-10-16T22:00:00Z');
  const group = { terms: ['/v1/admin/verifications', 'count verifications'], taskPrefix: 'VS', lastAt: '2026-10-16T19:14:23Z' };
  const vs031 = run('TASK-VS-031', { status: 'completed', completedAt: '2026-10-16', lastHandoffAt: '2026-10-16T19:19:49Z' });
  const during = classifyCoverage(group, [{ run: vs031, text: 'count verifications: timeout' }], now, 14);
  assert.equal(during.coverage, 'closed_recently');
  const later = classifyCoverage({ ...group, lastAt: '2026-10-16T20:00:00Z' }, [{ run: vs031, text: 'count verifications: timeout' }], now, 14);
  assert.equal(later.coverage, 'recurs_after');
});

test('coverage: an owner that closed after the last failure outranks one it recurs after (operator decision 2026-10-17)', () => {
  // 2026-10-17: the 20:31Z timeout failed after TASK-VS-031 closed (19:19:49Z), but TASK-VS-040 closed
  // at 21:24Z having recorded that timeout, yet Attention showed "still failing after a run closed".
  const now = new Date('2026-10-17T22:00:00Z');
  const group = { terms: ['/v1/admin/verifications', 'count verifications'], taskPrefix: 'VS', lastAt: '2026-10-16T20:31:00Z' };
  const vs031 = run('TASK-VS-031', { status: 'completed', completedAt: '2026-10-16', lastHandoffAt: '2026-10-16T19:19:49Z' });
  const vs040 = run('TASK-VS-040', { status: 'completed', completedAt: '2026-10-17', lastHandoffAt: '2026-10-16T21:24:15Z' });
  const both = classifyCoverage(group, [
    { run: vs031, text: 'count verifications: timeout' },
    { run: vs040, text: 'count verifications: timeout at 20:31z, unexplained' },
  ], now, 14);
  assert.equal(both.coverage, 'closed_recently');
  assert.deepEqual(both.closedRecently.map((r) => r.id), ['TASK-VS-040']);
  assert.deepEqual(both.recursAfter.map((r) => r.id), ['TASK-VS-031'], 'kept for the card detail');
  // Only when every in-window closed owner closed before the last failure does it recur after.
  const onlyEarlier = classifyCoverage(group, [{ run: vs031, text: 'count verifications: timeout' }], now, 14);
  assert.equal(onlyEarlier.coverage, 'recurs_after');
});

test('coverage: a run matching only the path term is related, not an owner, when the group has an error phrase (operator decision 2026-10-17)', () => {
  // 2026-10-17: "POST /v1/slips/verify -> 502 bank verifier unavailable" listed TASK-VS-039 (deploy 502s,
  // matches only /v1/slips/verify) next to TASK-VS-028 (matches "bank verifier unavailable").
  const now = new Date('2026-10-17T05:00:00Z');
  const group = { terms: ['/v1/slips/verify', 'bank verifier unavailable'], taskPrefix: 'VS', lastAt: '2026-10-17T03:00:00Z' };
  const vs028 = { run: run('TASK-VS-028', { status: 'waiting_review' }), text: 'post /v1/slips/verify returns 502 bank verifier unavailable during the kbank outage' };
  const vs039 = { run: run('TASK-VS-039', { status: 'waiting_review' }), text: 'rolling deploy cuts connections: post /v1/slips/verify 502 at drain' };
  const both = classifyCoverage(group, [vs028, vs039], now, 14);
  assert.equal(both.coverage, 'mentioned');
  assert.deepEqual(both.mentionedBy.map((r) => [r.id, r.terms]), [['TASK-VS-028', ['/v1/slips/verify', 'bank verifier unavailable']]]);
  assert.deepEqual(both.related.map((r) => [r.id, r.terms]), [['TASK-VS-039', ['/v1/slips/verify']]]);

  const pathOnly = classifyCoverage(group, [vs039], now, 14);
  assert.equal(pathOnly.coverage, 'unowned', 'a related run does not affect coverage');
  assert.deepEqual(pathOnly.mentionedBy, []);
  assert.deepEqual(pathOnly.related.map((r) => r.id), ['TASK-VS-039']);

  // Closed path-only runs are related too, in neither closed list.
  const closedPathOnly = classifyCoverage(group, [
    { run: run('TASK-VS-037', { status: 'completed', completedAt: '2026-10-16', lastHandoffAt: '2026-10-16T10:00:00Z' }), text: 'post /v1/slips/verify 502 during deploy' },
    { run: run('TASK-VS-038', { status: 'completed', completedAt: '2026-10-17', lastHandoffAt: '2026-10-17T04:00:00Z' }), text: 'post /v1/slips/verify 502 during deploy' },
  ], now, 14);
  assert.equal(closedPathOnly.coverage, 'unowned');
  assert.deepEqual([closedPathOnly.recursAfter, closedPathOnly.closedRecently], [[], []]);
  assert.deepEqual(closedPathOnly.related.map((r) => [r.id, r.completedAt]), [['TASK-VS-038', '2026-10-17'], ['TASK-VS-037', '2026-10-16']]);
});

test('coverage: with no usable error phrase, a path match still owns the group', () => {
  const now = new Date('2026-10-17T05:00:00Z');
  const group = { terms: ['/api/v1/admin/reports/game/'], taskPrefix: 'EAR', lastAt: '2026-10-17T03:00:00Z' };
  const res = classifyCoverage(group, [{ run: run('TASK-EAR-400'), text: 'get /api/v1/admin/reports/game/<id>/players 500' }], now, 14);
  assert.equal(res.coverage, 'mentioned');
  assert.deepEqual(res.mentionedBy.map((r) => r.id), ['TASK-EAR-400']);
  assert.deepEqual(res.related, []);
});

test('loadSignalsConfig has no built-in AWS profile or region: a file without them is refused', async () => {
  delete process.env.PROD_SIGNALS_AWS_PROFILE;
  const file = path.join(fsSync.mkdtempSync(path.join(os.tmpdir(), 'signals-')), 'signals.yaml');
  fsSync.writeFileSync(file, 'clusters:\n  - cluster: c1\n    task_prefix: AL\n');
  await assert.rejects(loadSignalsConfig(file), /needs aws_profile and region/);
  fsSync.writeFileSync(file, 'aws_profile: p1\nregion: r1\nclusters:\n  - cluster: c1\n    task_prefix: AL\n');
  const cfg = await loadSignalsConfig(file);
  assert.deepEqual([cfg.awsProfile, cfg.region, cfg.clusters.length], ['p1', 'r1', 1]);
});

test('with no prod_signals file in the office settings there is no signals service', () => {
  assert.equal(createSignalsService(null), null);
});
