import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REAL_FILES, UsageService, type UsageDeps, type UsageFiles } from './service';
import { readNewLines } from './lines';
import { UsageStore } from './store';
import type { TokenCounts } from '@shared/usage';

const DAY = '2026-01-05';
const AT = `${DAY}T10:00:00.000Z`;
const GROK_TEXT = 'Plan: Test Plan\nWeekly limit: 40%\n';

const tokens = (over: Partial<TokenCounts> = {}): TokenCounts => ({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0, ...over });
const claudeLine = (id: string, output: number, over: { at?: string; model?: string } = {}) =>
  `${JSON.stringify({ timestamp: over.at ?? AT, message: { id, model: over.model ?? 'model-a', content: 'made-up words', usage: { output_tokens: output } } })}\n`;
const codexLine = (id: string, output: number) =>
  `${JSON.stringify({ timestamp: AT, type: 'token_usage_record', payload: { response_id: id, model: 'model-b', usage: { output_tokens: output } } })}\n`;
const codexQuotaText = (used: number, resetsAt: number) =>
  `${JSON.stringify({ timestamp: AT, type: 'event_msg', payload: { type: 'token_count', rate_limits: { plan_type: 'test', primary: { used_percent: used, window_minutes: 300, resets_at: resetsAt } } } })}\n`;
const grokDoc = (output: number) =>
  JSON.stringify({ sessionId: 'sess-test', turns: [{ turnNumber: 1, endedAt: AT, modelUsage: { 'model-g': { outputTokens: output } } }] });

/** Records what the service touches; `opened` holds files whose content was read, `listed` folders. */
function watched(over: Partial<UsageFiles> = {}) {
  const opened: string[] = [];
  const listed: string[] = [];
  const base: UsageFiles = { ...REAL_FILES, ...over };
  const files: UsageFiles = {
    lstat: (p) => base.lstat(p),
    readdir: (p) => { listed.push(p); return base.readdir(p); },
    readText: (p) => { opened.push(p); return base.readText(p); },
    readLines: (p, from) => { opened.push(p); return base.readLines(p, from); },
  };
  return { files, opened, listed };
}

function setup(t: TestContext, over: Partial<UsageDeps> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-service-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const clock = { ms: Date.parse(`${DAY}T12:00:00.000Z`) };
  const warn = t.mock.method(console, 'warn', () => undefined);
  const store = new UsageStore(path.join(root, 'store'), 'UTC', (iso) => {
    const at = Date.parse(iso);
    return Number.isNaN(at) ? undefined : new Date(at).toISOString().slice(0, 10);
  });
  const service = new UsageService({
    home, store, tools: ['claude', 'codex', 'grok'], prices: {}, zone: 'Asia/Bangkok',
    now: () => new Date(clock.ms), today: () => DAY,
    runGrok: async () => ({ ok: true, text: GROK_TEXT }), grokInstalled: () => true,
    ...over,
  });
  const write = (rel: string, text: string): string => {
    const file = path.join(home, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  /** One whole round, started after the 60 second pause has passed. */
  const round = async () => { clock.ms += 61_000; service.refresh(); await service.idle(); };
  const today = async () => Object.fromEntries((await service.summary()).tools.map((s) => [s.tool, s.today.output]));
  const warnings = () => warn.mock.calls.map((c) => c.arguments.join(' '));
  return { root, home, store, service, clock, write, round, today, warnings };
}

const A = '.claude/projects/p/a.jsonl';
const B = '.claude/projects/p/b.jsonl';
const C = '.codex/sessions/2026/01/05/c.jsonl';
const G = '.grok/agent-host/sessions/s1/usage.json';

test('reads the three tools and sums today', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test2', 2) + claudeLine('msg_old', 50, { at: '2026-01-04T10:00:00Z' }));
  s.write('.claude/projects/p/sess/subagents/deep.jsonl', claudeLine('msg_test3', 4));
  s.write(C, codexLine('resp_test1', 10));
  s.write('.codex/archived_sessions/old.jsonl', codexLine('resp_test2', 20));
  s.write(G, grokDoc(100));
  await s.round();
  const r = await s.service.summary();
  assert.deepEqual(r.tools.map((x) => x.tool), ['claude', 'codex', 'grok']);
  assert.deepEqual(r.tools.map((x) => x.today), [tokens({ output: 7 }), tokens({ output: 30 }), tokens({ output: 100 })]);
  assert.equal(r.today, DAY);
  assert.equal(r.generatedAt, new Date(s.clock.ms).toISOString());
  assert.deepEqual(r.scan, { state: 'idle', filesLeft: 0, finishedAt: new Date(s.clock.ms).toISOString() });
  assert.deepEqual(s.warnings(), []);
});

test('a second read picks up only what was appended', async (t) => {
  const w = watched();
  const s = setup(t, { files: w.files });
  const a = s.write(A, claudeLine('msg_test1', 1));
  s.write(B, claudeLine('msg_test2', 2));
  s.write(G, grokDoc(100));
  await s.round();
  assert.equal(w.opened.length, 3);
  w.opened.length = 0;
  fs.appendFileSync(a, claudeLine('msg_test3', 4));
  await s.round();
  assert.deepEqual(w.opened, [a]);
  w.opened.length = 0;
  await s.round();
  assert.deepEqual(w.opened, []);
  assert.deepEqual(await s.today(), { claude: 7, codex: 0, grok: 100 });
});

test('what was read is saved, and a new service continues from it', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 1));
  await s.round();
  const store = new UsageStore(path.join(s.root, 'store'), 'UTC', () => DAY);
  store.load();
  assert.equal(store.today('claude', DAY).output, 1);
  const w = watched();
  const again = new UsageService({
    home: s.home, store, tools: ['claude'], prices: {}, zone: 'Asia/Bangkok', now: () => new Date(s.clock.ms), today: () => DAY,
    runGrok: async () => ({ ok: true, text: '' }), grokInstalled: () => false, files: w.files,
  });
  again.refresh();
  await again.idle();
  assert.deepEqual(w.opened, []);
});

test('the same message in two session files is counted once', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 5));
  s.write(B, claudeLine('msg_test1', 5) + claudeLine('msg_test2', 1));
  await s.round();
  assert.equal((await s.today()).claude, 6);
});

test('a message written twice in one file counts its later numbers', async (t) => {
  const s = setup(t);
  const a = s.write(A, claudeLine('msg_test1', 5) + claudeLine('msg_test1', 9));
  await s.round();
  assert.equal((await s.today()).claude, 9);
  fs.appendFileSync(a, claudeLine('msg_test1', 12));
  await s.round();
  assert.equal((await s.today()).claude, 12);
});

test('a rewritten grok usage file replaces its earlier numbers', async (t) => {
  const s = setup(t);
  s.write(G, grokDoc(5));
  await s.round();
  s.write(G, grokDoc(1234));
  await s.round();
  assert.equal((await s.today()).grok, 1234);
});

test('a file that shrank is read again without double counting', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test2', 2) + claudeLine('msg_test3', 4));
  await s.round();
  s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test9', 8));
  await s.round();
  assert.equal((await s.today()).claude, 15);
});

test('a deleted file keeps the totals it already gave', async (t) => {
  const s = setup(t);
  const a = s.write(A, claudeLine('msg_test1', 3));
  await s.round();
  fs.rmSync(a);
  await s.round();
  assert.equal((await s.today()).claude, 3);
});

test('an unfinished last line is counted once it is finished', async (t) => {
  const s = setup(t);
  const line = claudeLine('msg_test2', 2);
  const a = s.write(A, claudeLine('msg_test1', 1) + line.slice(0, 30));
  await s.round();
  assert.equal((await s.today()).claude, 1);
  fs.appendFileSync(a, line.slice(30));
  await s.round();
  assert.equal((await s.today()).claude, 3);
  assert.deepEqual(s.warnings(), []);
});

test('a file that grows while it is read is picked up again in the next round', async (t) => {
  let grow = true;
  const w = watched({
    readLines: async (file, from) => {
      const r = await REAL_FILES.readLines(file, from);
      if (grow) { grow = false; fs.appendFileSync(file, claudeLine('msg_test2', 2)); }
      return r;
    },
  });
  const s = setup(t, { files: w.files });
  s.write(A, claudeLine('msg_test1', 1));
  await s.round();
  assert.equal((await s.today()).claude, 1);
  await s.round();
  assert.equal((await s.today()).claude, 3);
});

test('two requests inside 60 seconds start one read', async (t) => {
  const w = watched();
  const s = setup(t, { files: w.files });
  const a = s.write(A, claudeLine('msg_test1', 1));
  await s.service.summary();
  await s.service.idle();
  const listed = w.listed.length;
  assert.ok(listed > 0);
  fs.appendFileSync(a, claudeLine('msg_test2', 2));
  s.clock.ms += 59_999;
  await s.service.days(7);
  await s.service.idle();
  assert.equal(w.listed.length, listed);
  s.clock.ms += 1;
  await s.service.summary();
  await s.service.idle();
  assert.equal(w.listed.length, listed * 2);
  assert.equal((await s.today()).claude, 3);
});

test('a request during a read answers at once with scan.state reading', async (t) => {
  let release = () => {};
  let started = () => {};
  const held = new Promise<void>((r) => { release = r; });
  const reached = new Promise<void>((r) => { started = r; });
  let calls = 0;
  const w = watched({
    readLines: async (file, from) => {
      if (++calls === 2) { started(); await held; }
      return REAL_FILES.readLines(file, from);
    },
  });
  const s = setup(t, { files: w.files });
  for (const [rel, id] of [[A, 'msg_test1'], [B, 'msg_test2'], ['.claude/projects/p/c.jsonl', 'msg_test3']]) s.write(rel, claudeLine(id, 1));
  s.service.refresh();
  await reached;
  const during = await s.service.summary();
  assert.deepEqual(during.scan, { state: 'reading', filesLeft: 2, finishedAt: null });
  assert.equal(during.tools[0].today.output, 1);
  release();
  await s.service.idle();
  const after = await s.service.summary();
  assert.equal(after.scan.state, 'idle');
  assert.equal(after.tools[0].today.output, 3);
  assert.equal(calls, 3);
});

test('only tools in the settings are read and listed', async (t) => {
  const w = watched();
  let ran = 0;
  const s = setup(t, { files: w.files, tools: ['codex', 'claude'], runGrok: async () => { ran++; return { ok: true, text: GROK_TEXT }; } });
  s.write(A, claudeLine('msg_test1', 1));
  s.write(C, codexLine('resp_test1', 10));
  s.write(G, grokDoc(100));
  s.store.add('grok', '/earlier', { id: 'x', at: AT, model: 'model-g', tokens: tokens({ output: 9 }) });
  await s.round();
  const r = await s.service.days(7);
  assert.deepEqual(r.tools.map((x) => x.tool), ['codex', 'claude']);
  assert.deepEqual(r.rows.map((x) => x.tool), ['claude', 'codex']);
  assert.deepEqual(r.unpricedModels, ['model-a', 'model-b']);
  assert.equal(ran, 0);
  assert.ok([...w.opened, ...w.listed].every((p) => !p.includes('.grok')));
});

test('quota states: claude not set up, codex not installed, grok unreadable', async (t) => {
  const s = setup(t, { runGrok: async () => ({ ok: false, text: 'please sign in' }) });
  fs.mkdirSync(path.join(s.home, '.claude'));
  const none = { plan: null, readAt: null, windows: [], detail: null };
  const [claude, codex, grok] = (await s.service.summary()).tools.map((x) => x.quota);
  assert.deepEqual(claude, { state: 'not_set_up', ...none });
  assert.deepEqual(codex, { state: 'not_installed', ...none });
  assert.deepEqual(grok, { state: 'unreadable', ...none, detail: 'please sign in' });
  await s.service.idle();
});

test('quota states: claude and grok not installed, codex not set up', async (t) => {
  let ran = 0;
  const s = setup(t, { grokInstalled: () => false, runGrok: async () => { ran++; return { ok: true, text: GROK_TEXT }; } });
  fs.mkdirSync(path.join(s.home, '.codex'));
  assert.deepEqual((await s.service.summary()).tools.map((x) => x.quota.state), ['not_installed', 'not_set_up', 'not_installed']);
  assert.equal(ran, 0);
  await s.service.idle();
});

test('the claude snapshot is read at every answer and a bad one is unreadable', async (t) => {
  const s = setup(t, { tools: ['claude'] });
  const rel = '.claude/usage-snapshot.json';
  const state = async () => (await s.service.summary()).tools[0].quota;
  const snap = (used: number, pad = '') => JSON.stringify({ version: 1, at: AT, five_hour: { used_percentage: used }, pad });
  s.write(rel, snap(10));
  assert.equal((await state()).windows[0].usedPercent, 10);
  s.write(rel, snap(20));
  assert.equal((await state()).windows[0].usedPercent, 20);
  s.write(rel, '{ not json');
  assert.equal((await state()).state, 'unreadable');
  s.write(rel, snap(30, 'x'.repeat(64 * 1024)));
  assert.equal((await state()).state, 'unreadable');
  await s.service.idle();
});

test('the codex quota comes from the logs and is reset once its time has passed', async (t) => {
  const s = setup(t, { tools: ['codex'] });
  const resets = s.clock.ms + 3_600_000;
  s.write(C, codexLine('resp_test1', 10) + codexQuotaText(35, resets / 1000));
  await s.round();
  const before = (await s.service.summary()).tools[0].quota;
  assert.equal(before.state, 'ok');
  assert.equal(before.windows[0].usedPercent, 35);
  s.clock.ms = resets;
  const after = (await s.service.summary()).tools[0].quota;
  assert.equal(after.windows[0].usedPercent, null);
  assert.equal(after.windows[0].reset, true);
  await s.service.idle();
});

test('grok usage runs at most once in five minutes', async (t) => {
  let ran = 0;
  let finish = () => {};
  const gate = new Promise<void>((r) => { finish = r; });
  const s = setup(t, { tools: ['grok'], runGrok: async () => { ran++; await gate; return { ok: true, text: GROK_TEXT }; } });
  const both = Promise.all([s.service.summary(), s.service.days(7)]);
  await s.service.idle();
  finish();
  const [one, two] = await both;
  assert.equal(ran, 1);
  assert.equal(one.tools[0].quota.windows[0].usedPercent, 40);
  assert.deepEqual(two.tools[0].quota, one.tools[0].quota);
  const readAt = new Date(s.clock.ms).toISOString();
  s.clock.ms += 5 * 60_000 - 1;
  assert.equal((await s.service.summary()).tools[0].quota.readAt, readAt);
  assert.equal(ran, 1);
  s.clock.ms += 1;
  await s.service.summary();
  assert.equal(ran, 2);
  await s.service.idle();
});

test('a grok command that throws is unreadable, not a crash', async (t) => {
  for (const runGrok of [
    async () => { throw new Error('spawn failed'); },
    (): Promise<{ ok: boolean; text: string }> => { throw new Error('spawn failed'); },
  ]) {
    const s = setup(t, { tools: ['grok'], runGrok });
    const q = (await s.service.summary()).tools[0].quota;
    assert.equal(q.state, 'unreadable');
    assert.equal(q.detail, 'spawn failed');
    await s.service.idle();
    t.mock.restoreAll();
  }
});

test('days lists models with no price and gives them no cost', async (t) => {
  const s = setup(t, { tools: ['claude'], prices: { 'model-a': { output: 10 } } });
  s.write(A, [
    claudeLine('m1', 1_000_000, { at: '2025-12-30T10:00:00Z' }),
    claudeLine('m2', 500_000, { at: '2025-12-29T10:00:00Z' }),
    claudeLine('m3', 3, { model: 'model-z' }),
    claudeLine('m4', 3, { model: 'model-b' }),
    claudeLine('m5', 3, { model: 'model-b', at: '2026-01-04T10:00:00Z' }),
  ].join(''));
  await s.round();
  const r = await s.service.days(7);
  assert.equal(r.days, 7);
  assert.equal(r.from, '2025-12-30');
  assert.deepEqual(r.rows.map((x) => [x.day, x.model, x.costUsd]), [
    ['2025-12-30', 'model-a', 10], ['2026-01-04', 'model-b', null], [DAY, 'model-b', null], [DAY, 'model-z', null],
  ]);
  assert.deepEqual(r.unpricedModels, ['model-b', 'model-z']);
  assert.equal((await s.service.days(30)).rows[0].day, '2025-12-29');
  assert.equal((await s.service.days(90)).from, '2025-10-08');
});

test('a file that cannot be read is skipped and the others still count', async (t) => {
  // The file disappears between the look and the read, so the real reader meets the error.
  const w = watched({
    lstat: async (p) => {
      const stat = await REAL_FILES.lstat(p);
      if (p.endsWith('a.jsonl')) fs.rmSync(p);
      return stat;
    },
  });
  const s = setup(t, { files: w.files });
  const a = s.write(A, claudeLine('msg_test1', 1));
  s.write(B, claudeLine('msg_test2', 2));
  const g = s.write(G, 'secret words, not json');
  await s.round();
  assert.deepEqual(await s.today(), { claude: 2, codex: 0, grok: 0 });
  const lines = s.warnings();
  assert.equal(lines.length, 2);
  assert.ok(lines[0].includes(a) && lines[0].includes('ENOENT'));
  assert.ok(lines[1].includes(g));
  assert.ok(lines.every((l) => !l.includes('secret') && !l.includes('\n')));
});

test('a file whose read fails half way is finished in the next round', async (t) => {
  let calls = 0;
  const w = watched({
    readLines: async (file, from) => {
      if (++calls === 2) throw new Error('read error');
      return readNewLines(file, from, 16);
    },
  });
  const s = setup(t, { files: w.files });
  s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test2', 2) + claudeLine('msg_test3', 4));
  await s.round();
  assert.equal((await s.today()).claude, 1);
  assert.equal(s.warnings().length, 1);
  await s.round();
  assert.equal((await s.today()).claude, 7);
});

test('a read that fails once is tried again in the next round and counted once', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test2', 2));
  const open = t.mock.method(fs.promises, 'open', async () => { throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' }); }, { times: 1 });
  await s.round();
  assert.equal(open.mock.callCount(), 1);
  assert.equal((await s.today()).claude, 0);
  assert.equal(s.warnings().length, 1);
  await s.round();
  assert.equal((await s.today()).claude, 3);
  await s.round();
  assert.equal((await s.today()).claude, 3);
  assert.equal(s.warnings().length, 1);
});

test('a line that cannot be handled is skipped with one log line and the rest of the file is read', async (t) => {
  const s = setup(t);
  const a = s.write(A, claudeLine('msg_test1', 1) + claudeLine('msg_test2', 2) + claudeLine('msg_test3', 4));
  const add = s.store.add.bind(s.store);
  t.mock.method(s.store, 'add', (...args: Parameters<UsageStore['add']>) => {
    if (args[2].id === 'msg_test2') throw new TypeError('secret words of the line');
    return add(...args);
  });
  await s.round();
  assert.equal((await s.today()).claude, 5);
  assert.equal(s.warnings().length, 1);
  assert.ok(s.warnings()[0].includes(a) && s.warnings()[0].includes('TypeError'));
  assert.ok(!s.warnings()[0].includes('secret'));
});

test('a round that changed nothing does not write the totals again', async (t) => {
  const s = setup(t);
  const a = s.write(A, claudeLine('msg_test1', 1));
  await s.round();
  const totals = path.join(s.root, 'store', 'ai-usage-v1.json');
  const inode = () => fs.statSync(totals).ino;
  const first = inode();
  await s.round();
  assert.equal(inode(), first);
  fs.appendFileSync(a, claudeLine('msg_test2', 2));
  await s.round();
  assert.notEqual(inode(), first);
});

test('a tool folder that is a link is not read, and says so once a round', async (t) => {
  const s = setup(t, { tools: ['codex'] });
  s.write('elsewhere/sessions/c.jsonl', codexLine('resp_test1', 10));
  const link = path.join(s.home, '.codex');
  fs.symlinkSync(path.join(s.home, 'elsewhere'), link);
  await s.round();
  assert.equal((await s.today()).codex, 0);
  assert.equal(s.warnings().length, 1);
  assert.ok(s.warnings()[0].includes(`${link}:`) && s.warnings()[0].includes('symbolic link'));
  await s.round();
  assert.equal(s.warnings().length, 2);
});

test('an answer that waited for grok gives the codex quota, the totals and the scan of the same moment', async (t) => {
  let finish = () => {};
  const gate = new Promise<void>((r) => { finish = r; });
  const s = setup(t, { tools: ['codex', 'grok'], runGrok: async () => { await gate; return { ok: true, text: GROK_TEXT }; } });
  s.write(C, codexLine('resp_test1', 10) + codexQuotaText(35, s.clock.ms / 1000 + 3600));
  const both = Promise.all([s.service.summary(), s.service.days(7)]);
  await s.service.idle();
  finish();
  for (const answer of await both) {
    assert.equal(answer.scan.state, 'idle');
    assert.notEqual(answer.scan.finishedAt, null);
    assert.equal(answer.tools[0].quota.state, 'ok');
    assert.equal(answer.tools[0].today.output, 10);
  }
  assert.equal((await both)[1].rows.length, 1);
});

test('a grok usage file over 16 MiB is skipped with one log line', async (t) => {
  const w = watched();
  const s = setup(t, { files: w.files });
  const g = s.write(G, grokDoc(5));
  fs.truncateSync(g, 16 * 1024 * 1024 + 1);
  await s.round();
  assert.deepEqual(w.opened, []);
  assert.equal(s.warnings().length, 1);
  assert.ok(s.warnings()[0].includes(g));
});

test('a save that fails is logged once a round and the answers go on', async (t) => {
  const s = setup(t);
  fs.writeFileSync(path.join(s.root, 'store'), 'a file where the folder should be');
  for (let i = 0; i < 51; i++) s.write(`.claude/projects/p/f${i}.jsonl`, claudeLine(`msg_${i}`, 1));
  await s.round();
  assert.equal(s.warnings().length, 1);
  assert.equal((await s.today()).claude, 51);
});

test('totals are saved after every 50 files and at the end of a round', async (t) => {
  const s = setup(t);
  for (let i = 0; i < 51; i++) s.write(`.claude/projects/p/f${i}.jsonl`, claudeLine(`msg_${i}`, 1));
  const save = t.mock.method(s.store, 'save');
  await s.round();
  assert.equal(save.mock.callCount(), 2);
});

test('an unexpected error ends the round and a later one may start', async (t) => {
  const s = setup(t);
  s.write(A, claudeLine('msg_test1', 1));
  const mark = t.mock.method(s.store, 'mark', () => { throw new Error('broken'); });
  await s.round();
  assert.equal(s.warnings().length, 1);
  mark.mock.restore();
  await s.round();
  const r = await s.service.summary();
  assert.equal(r.scan.state, 'idle');
  assert.equal(r.tools[0].today.output, 1);
});

test('nothing outside the listed folders is opened', async (t) => {
  const w = watched();
  const s = setup(t, { files: w.files });
  const good = [
    s.write('.claude/projects/p/s/x/four.jsonl', claudeLine('msg_test1', 1)),
    s.write('.codex/sessions/1/2/3/4/5/six.jsonl', codexLine('resp_test1', 1)),
    s.write(G, grokDoc(1)),
    s.write('.claude/usage-snapshot.json', '{}'),
  ];
  for (const rel of [
    '.claude/auth.json', '.claude/history.jsonl', '.claude/projects/auth.json', '.claude/projects/p/notes.txt',
    '.claude/projects/p/s/x/y/five.jsonl', '.claude/other/a.jsonl',
    '.codex/auth.json', '.codex/history.jsonl', '.codex/sessions/auth.json', '.codex/sessions/1/2/3/4/5/6/seven.jsonl',
    '.grok/auth.json', '.grok/agent-host/auth.json', '.grok/agent-host/sessions/usage.json',
    '.grok/agent-host/sessions/s1/auth.json', '.grok/agent-host/sessions/s1/log.jsonl', '.grok/agent-host/sessions/s1/deep/usage.json',
    'outside/linked.jsonl', 'outside/usage.json',
  ]) s.write(rel, claudeLine('msg_bad', 1000) + codexLine('resp_bad', 1000));
  const link = (to: string, rel: string) => fs.symlinkSync(path.join(s.home, to), path.join(s.home, rel));
  link('outside', '.claude/projects/linked-folder');
  link('outside/linked.jsonl', '.claude/projects/p/linked.jsonl');
  link('outside', '.codex/archived_sessions');
  link('outside', '.grok/agent-host/sessions/linked');
  fs.mkdirSync(path.join(s.home, '.grok/agent-host/sessions/s2'));
  link('outside/usage.json', '.grok/agent-host/sessions/s2/usage.json');
  await s.round();
  assert.deepEqual(await s.today(), { claude: 1, codex: 1, grok: 1 });
  assert.deepEqual([...w.opened].sort(), [...good].sort());
  const roots = ['.claude/projects', '.codex/sessions', '.grok/agent-host/sessions'].map((r) => path.join(s.home, r));
  assert.ok(w.listed.every((d) => roots.some((r) => d === r || d.startsWith(r + path.sep))));
  assert.ok(!w.listed.some((d) => d.includes('linked')));
  assert.ok(!w.listed.includes(path.join(s.home, '.grok/agent-host/sessions/s1')));
  // The one root folder that is a link says so; links below the roots are passed over in silence.
  assert.equal(s.warnings().length, 1);
  assert.ok(s.warnings()[0].includes(path.join(s.home, '.codex/archived_sessions')));
});

test('answers carry the office time zone', async (t) => {
  const s = setup(t);
  assert.equal((await s.service.summary()).timezone, 'Asia/Bangkok');
  assert.equal((await s.service.days(7)).timezone, 'Asia/Bangkok');
});
