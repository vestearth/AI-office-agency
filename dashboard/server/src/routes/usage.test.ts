import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'net';
import type { AiUsageSettings } from '@shared/officeSettings';
import http from 'node:http';
import { hostIsLocal, isLoopback, requestIsLocal, usageRoutes } from './usage';
import { createUsageService } from '../services/usage/runtime';
import type { UsageService } from '../services/usage/service';
import { UsageStore } from '../services/usage/store';

const settings = (over: Partial<AiUsageSettings> = {}): AiUsageSettings => ({ tools: ['claude'], share: false, prices: {}, ...over });

const SUMMARY = { marker: 'summary', timezone: 'Asia/Bangkok' };
const DAYS = (n: number) => ({ marker: 'days', n, timezone: 'Asia/Bangkok' });

function fakeService(over: Partial<Record<'summary' | 'days', () => Promise<unknown>>> = {}): UsageService {
  return {
    summary: over.summary ?? (async () => SUMMARY),
    days: over.days ?? (async (n: number) => DAYS(n)),
  } as unknown as UsageService;
}

async function serve(t: TestContext, router: express.Router): Promise<string> {
  const app = express();
  app.use('/api/usage', router);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/usage`;
}

const req = (remoteAddress: string | undefined, headers: Record<string, unknown> = {}) => ({ socket: { remoteAddress }, headers });

test('isLoopback accepts the three loopback forms and nothing else', () => {
  for (const ok of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(isLoopback(ok), true, ok);
  for (const bad of ['192.168.1.20', '::ffff:192.168.1.20', undefined, '', 'localhost', '127.0.0.2', ' 127.0.0.1']) {
    assert.equal(isLoopback(bad), false, String(bad));
  }
});

test('no ai_usage section answers 404 and never builds the service', async (t) => {
  let built = 0;
  const service = () => { built += 1; return fakeService(); };
  for (const s of [null, settings({ tools: [] })]) {
    const base = await serve(t, usageRoutes({ settings: s, service, local: () => true }));
    for (const path of ['/summary', '/', '/?days=7']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 404, path);
      assert.deepEqual(await res.json(), { error: 'not_set_up' });
    }
  }
  assert.equal(built, 0);
});

test('summary and days answer from the service', async (t) => {
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => fakeService(), local: () => true }));
  const summary = await fetch(`${base}/summary`);
  assert.equal(summary.status, 200);
  assert.deepEqual(await summary.json(), SUMMARY);
  const days = await fetch(`${base}/?days=7`);
  assert.equal(days.status, 200);
  assert.deepEqual(await days.json(), DAYS(7));
});

test('days defaults to 30 and refuses other values', async (t) => {
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => fakeService(), local: () => true }));
  assert.deepEqual(await (await fetch(`${base}/`)).json(), DAYS(30));
  assert.deepEqual(await (await fetch(`${base}/?days=90`)).json(), DAYS(90));
  for (const q of ['?days=31', '?days=abc', '?days=7&days=30', '?days=', '?days=07']) {
    const res = await fetch(`${base}/${q}`);
    assert.equal(res.status, 400, q);
    assert.deepEqual(await res.json(), { error: 'bad_days' });
  }
});

test('a request that is not local gets 403 unless share is on', async (t) => {
  let built = 0;
  const service = () => { built += 1; return fakeService(); };
  const closed = await serve(t, usageRoutes({ settings: settings(), service, local: () => false }));
  for (const path of ['/summary', '/', '/?days=7', '/?days=bad']) {
    const res = await fetch(closed + path);
    assert.equal(res.status, 403, path);
    assert.deepEqual(await res.json(), { error: 'local_only' });
  }
  assert.equal(built, 0);

  const open = await serve(t, usageRoutes({ settings: settings({ share: true }), service, local: () => false }));
  assert.equal((await fetch(`${open}/summary`)).status, 200);
});

test('requestIsLocal: a remote socket is never local, whatever X-Forwarded-For says', () => {
  assert.equal(requestIsLocal(req('192.168.1.20', { 'x-forwarded-for': '127.0.0.1' })), false);
  assert.equal(requestIsLocal(req('192.168.1.20', { 'x-forwarded-for': ['127.0.0.1', '::1'] })), false);
  assert.equal(requestIsLocal(req(undefined, { 'x-forwarded-for': '127.0.0.1' })), false);
  assert.equal(requestIsLocal(req('192.168.1.20')), false);
});

test('requestIsLocal: a loopback socket that forwards for another machine is not local', () => {
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': '192.168.1.20' })), false);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 192.168.1.20' })), false);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': '127.0.0.1,' })), false);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': ['127.0.0.1', '10.0.0.5'] })), false);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': '' })), false);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': '127.0.0.1, ::1' })), true);
  assert.equal(requestIsLocal(req('127.0.0.1', { 'x-forwarded-for': ' ::ffff:127.0.0.1 ' })), true);
  assert.equal(requestIsLocal(req('::1')), true);
  assert.equal(requestIsLocal(req('127.0.0.1')), true);
});

test('a service failure answers 500 and logs once', async (t) => {
  const logged = t.mock.method(console, 'error', () => {});
  const failing = fakeService({ summary: async () => { throw new Error('secret detail'); }, days: async () => { throw new Error('secret detail'); } });
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => failing, local: () => true }));
  const res = await fetch(`${base}/summary`);
  assert.equal(res.status, 500);
  assert.equal(await res.text(), JSON.stringify({ error: 'failed' }));
  assert.equal(logged.mock.callCount(), 1);
  const days = await fetch(`${base}/?days=7`);
  assert.equal(days.status, 500);
  assert.deepEqual(await days.json(), { error: 'failed' });
});

test('totals that cannot be read answer 500 and are left alone; once readable the next request works', {
  skip: process.getuid?.() === 0 ? 'root reads every file' : false,
}, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-route-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cacheDir = path.join(root, 'cache');
  const dayOf = (iso: string) => iso.slice(0, 10);
  const kept = new UsageStore(cacheDir, 'UTC', dayOf);
  kept.add('claude', '/f/a', { id: 'msg_test1', at: '2026-01-05T10:00:00Z', model: 'model-a', tokens: { input: 3, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0 } });
  kept.save();
  const totals = path.join(cacheDir, 'ai-usage-v1.json');
  const before = fs.readFileSync(totals, 'utf8');
  const files = fs.readdirSync(cacheDir);
  fs.chmodSync(totals, 0);

  // Built and kept as index.ts does it.
  let service: UsageService | undefined;
  const build = () => createUsageService({ home: root, cacheDir, zone: 'UTC', dayOf, tools: ['claude'], prices: {}, today: () => '2026-01-05' });
  const logged = t.mock.method(console, 'error', () => {});
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => (service ??= build()), local: () => true }));
  const failed = await fetch(`${base}/summary`);
  assert.equal(failed.status, 500);
  assert.deepEqual(await failed.json(), { error: 'failed' });
  assert.equal(logged.mock.callCount(), 1);
  assert.match(String(logged.mock.calls[0].arguments[1]), /ai-usage-v1\.json.*EACCES/);
  assert.deepEqual(fs.readdirSync(cacheDir), files);

  fs.chmodSync(totals, 0o600);
  assert.equal(fs.readFileSync(totals, 'utf8'), before);
  const answer = await fetch(`${base}/summary`);
  assert.equal(answer.status, 200);
  assert.equal(((await answer.json()) as { tools: { today: { input: number } }[] }).tools[0].today.input, 3);
  await (service as UsageService | undefined)?.idle();
});

test('the default local check reads the socket of a real request', async (t) => {
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => fakeService() }));
  assert.equal((await fetch(`${base}/summary`)).status, 200);
  assert.equal((await fetch(`${base}/summary`, { headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 403);
});


test('hostIsLocal accepts the three local names with or without a port and nothing else', () => {
  for (const ok of ['localhost', 'localhost:4310', 'LocalHost:3000', '127.0.0.1', '127.0.0.1:4310', '[::1]', '[::1]:4310']) {
    assert.equal(hostIsLocal(ok), true, ok);
  }
  for (const bad of [undefined, '', 'localhost.example.com', '127.0.0.1.example.com', 'example.com:4310', 'localhost.', 'localhost.:4310',
    '192.168.1.20:4310', '::1', '[::1', 'localhost:', 'localhost:abc', ' localhost', 'localhost, evil.example']) {
    assert.equal(hostIsLocal(bad), false, String(bad));
  }
});

test('a loopback request whose Host names another site gets 403', async (t) => {
  let built = 0;
  const base = await serve(t, usageRoutes({ settings: settings(), service: () => { built += 1; return fakeService(); } }));
  const url = new URL(base);
  const status = await new Promise<{ code: number; body: string }>((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: url.port, path: '/api/usage/summary', headers: { host: 'evil.example' } }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ code: res.statusCode ?? 0, body }));
    });
    request.on('error', reject);
    request.end();
  });
  assert.equal(status.code, 403);
  assert.deepEqual(JSON.parse(status.body), { error: 'local_only' });
  assert.equal(built, 0);
});
