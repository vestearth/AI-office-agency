import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UsageStore } from './store';
import type { UsageRow } from './rows';
import type { TokenCounts, ToolQuota } from '@shared/usage';

const TOTALS = 'ai-usage-v1.json';
const IDS = 'ai-usage-ids-v1.txt';

const dayIn = (timeZone: string) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (iso: string): string | undefined => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : f.format(d);
  };
};
const utcDay = dayIn('UTC');

function tmp(t: TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const tokens = (over: Partial<TokenCounts> = {}): TokenCounts => ({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0, ...over });
const row = (id: string, at: string, model: string, over: Partial<TokenCounts> = {}): UsageRow => ({ id, at, model, tokens: tokens(over) });
const make = (dir: string, zone = 'UTC', dayOf = utcDay) => new UsageStore(dir, zone, dayOf);
const quota = (plan: string): ToolQuota => ({ state: 'ok', plan, readAt: null, windows: [], detail: null });

test('rows are summed by office day, tool and model', (t) => {
  const s = make(tmp(t));
  assert.equal(s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 1, output: 2 })), true);
  assert.equal(s.add('claude', '/f/a', row('m2', '2026-01-05T11:00:00Z', 'model-a', { input: 10, output: 20 })), true);
  assert.equal(s.add('claude', '/f/a', row('m3', '2026-01-05T11:30:00Z', 'model-b', { input: 100 })), true);
  assert.equal(s.add('codex', '/f/b', row('r1', '2026-01-05T12:00:00Z', 'model-a', { input: 1000 })), true);
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens({ input: 111, output: 22 }));
  assert.deepEqual(s.today('codex', '2026-01-05'), tokens({ input: 1000 }));
  assert.deepEqual(s.today('grok', '2026-01-05'), tokens());
  assert.deepEqual(s.today('claude', '2026-01-06'), tokens());
});

test('the same id is counted once, also after save and load', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  assert.equal(s.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { input: 5 })), true);
  s.save();
  const again = make(dir);
  again.load();
  assert.equal(again.add('claude', '/f/other', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { input: 5 })), false);
  assert.equal(again.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { input: 5 })), true);
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 5 }));
});

test('a later line of the same message replaces the earlier one, also across save and load', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { output: 10 }));
  assert.equal(s.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:01Z', 'model-a', { output: 25 })), true);
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens({ output: 25 }));
  s.save();
  const again = make(dir);
  again.load();
  assert.equal(again.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:02Z', 'model-a', { output: 40 })), true);
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ output: 40 }));
});

test('a replacing line may move the message to another day and model', (t) => {
  const s = make(tmp(t));
  s.add('claude', '/f/a', row('msg_test1', '2026-01-05T23:59:00Z', 'model-a', { output: 10 }));
  s.add('claude', '/f/a', row('msg_test1', '2026-01-06T00:00:01Z', 'model-b', { output: 12 }));
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens());
  assert.deepEqual(s.today('claude', '2026-01-06'), tokens({ output: 12 }));
  assert.deepEqual(s.rows('2026-01-01', '2026-01-31').map((r) => r.model), ['model-b']);
});

test('the same id from another file does not replace or add', (t) => {
  const s = make(tmp(t));
  s.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { output: 10 }));
  assert.equal(s.add('claude', '/f/b', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { output: 99 })), false);
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens({ output: 10 }));
});

test('an id with a line break cannot be stored and is not counted', (t) => {
  const s = make(tmp(t));
  assert.equal(s.add('claude', '/f/a', row('a\nb', '2026-01-05T10:00:00Z', 'model-a', { output: 10 })), false);
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens());
});

test('a row at 23:30 UTC lands on the next day in Asia/Bangkok and on the same day in UTC', (t) => {
  const bkk = make(tmp(t), 'Asia/Bangkok', dayIn('Asia/Bangkok'));
  const utc = make(tmp(t), 'UTC', utcDay);
  for (const s of [bkk, utc]) s.add('claude', '/f/a', row('m1', '2026-01-05T23:30:00Z', 'model-a', { input: 7 }));
  assert.deepEqual(bkk.today('claude', '2026-01-06'), tokens({ input: 7 }));
  assert.deepEqual(bkk.today('claude', '2026-01-05'), tokens());
  assert.deepEqual(utc.today('claude', '2026-01-05'), tokens({ input: 7 }));
});

test('the same id under another tool is a different row', (t) => {
  const s = make(tmp(t));
  assert.equal(s.add('claude', '/f/a', row('shared', '2026-01-05T10:00:00Z', 'model-a', { input: 1 })), true);
  assert.equal(s.add('codex', '/f/b', row('shared', '2026-01-05T10:00:00Z', 'model-a', { input: 2 })), true);
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens({ input: 1 }));
  assert.deepEqual(s.today('codex', '2026-01-05'), tokens({ input: 2 }));
});

test('replaceFile swaps a file\'s earlier rows for its new ones', (t) => {
  const s = make(tmp(t));
  s.add('grok', '/f/g', row('s:1:model-a', '2026-01-05T10:00:00Z', 'model-a', { input: 5 }));
  s.add('grok', '/f/g', row('s:2:model-a', '2026-01-06T10:00:00Z', 'model-a', { input: 6 }));
  s.add('grok', '/f/h', row('t:1:model-a', '2026-01-05T10:00:00Z', 'model-a', { input: 100 }));
  s.replaceFile('grok', '/f/g', [
    row('s:1:model-a', '2026-01-05T10:00:00Z', 'model-a', { input: 8 }),
    row('s:1:model-b', '2026-01-05T10:00:00Z', 'model-b', { input: 1 }),
    row('s:bad', 'not a date', 'model-a', { input: 1000 }),
  ]);
  assert.deepEqual(s.today('grok', '2026-01-05'), tokens({ input: 109 }));
  assert.deepEqual(s.today('grok', '2026-01-06'), tokens());
  assert.deepEqual(s.rows('2026-01-01', '2026-01-31').map((r) => `${r.day}|${r.model}`), ['2026-01-05|model-a', '2026-01-05|model-b']);
  s.replaceFile('grok', '/f/g', []);
  assert.deepEqual(s.today('grok', '2026-01-05'), tokens({ input: 100 }));
});

test('marks survive save and load', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  assert.equal(s.mark('/f/a'), undefined);
  s.setMark('/f/a', { size: 10, mtimeMs: 123.5, offset: 8 });
  s.save();
  const again = make(dir);
  again.load();
  assert.deepEqual(again.mark('/f/a'), { size: 10, mtimeMs: 123.5, offset: 8 });
  assert.equal(again.mark('/f/none'), undefined);
});

test('a corrupt totals file starts empty and does not throw', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, TOTALS), '{ not json');
  fs.writeFileSync(path.join(dir, IDS), 'claude:msg_test1\n');
  const s = make(dir);
  assert.doesNotThrow(() => s.load());
  assert.deepEqual(s.today('claude', '2026-01-05'), tokens());
  assert.equal(fs.existsSync(path.join(dir, IDS)), false);
  assert.equal(s.add('claude', '/f/a', row('msg_test1', '2026-01-05T10:00:00Z', 'model-a', { input: 1 })), true);
});

test('a readable totals file with a value of the wrong type is treated as corrupt', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  const doc = JSON.parse(fs.readFileSync(path.join(dir, TOTALS), 'utf8'));
  doc.days['2026-01-05'].claude['model-a'].input = 'three';
  fs.writeFileSync(path.join(dir, TOTALS), JSON.stringify(doc));
  const again = make(dir);
  assert.doesNotThrow(() => again.load());
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens());
  assert.equal(fs.existsSync(path.join(dir, IDS)), false);
});

test('a missing ids file keeps the totals and starts with no ids', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  fs.rmSync(path.join(dir, IDS));
  const again = make(dir);
  again.load();
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 3 }));
  assert.equal(again.add('claude', '/f/z', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 })), true);
});

test('a totals file from another time zone is discarded together with its ids', (t) => {
  const dir = tmp(t);
  const s = make(dir, 'UTC');
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  const other = make(dir, 'Asia/Bangkok', dayIn('Asia/Bangkok'));
  other.load();
  assert.deepEqual(other.today('claude', '2026-01-05'), tokens());
  assert.equal(fs.existsSync(path.join(dir, TOTALS)), false);
  assert.equal(fs.existsSync(path.join(dir, IDS)), false);
});

test('an older version number is discarded', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  const doc = JSON.parse(fs.readFileSync(path.join(dir, TOTALS), 'utf8'));
  doc.v = 0;
  fs.writeFileSync(path.join(dir, TOTALS), JSON.stringify(doc));
  const again = make(dir);
  again.load();
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens());
  assert.equal(fs.existsSync(path.join(dir, IDS)), false);
});

test('save leaves no temporary file and keeps the files private', (t) => {
  const dir = path.join(tmp(t), 'nested', 'usage');
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  s.add('claude', '/f/a', row('m2', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  assert.deepEqual(fs.readdirSync(dir).sort(), [IDS, TOTALS]);
  assert.equal(fs.readFileSync(path.join(dir, IDS), 'utf8'), 'claude:m1\nclaude:m2\n');
  assert.equal(fs.statSync(path.join(dir, TOTALS)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.join(dir, IDS)).mode & 0o777, 0o600);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
});

test('a failed save throws and leaves no temporary file', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  fs.mkdirSync(path.join(dir, TOTALS));
  assert.throws(() => s.save());
  assert.deepEqual(fs.readdirSync(dir), [TOTALS]);
});

test('the newest codex quota wins whatever the order it arrives in', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  assert.equal(s.codexQuota(), null);
  s.setCodexQuota('2026-01-05T10:00:00Z', quota('new'));
  s.setCodexQuota('2026-01-05T09:00:00Z', quota('old'));
  s.setCodexQuota('garbage', quota('ignored'));
  assert.equal(s.codexQuota()?.plan, 'new');
  s.save();
  const again = make(dir);
  again.load();
  assert.equal(again.codexQuota()?.plan, 'new');
  again.setCodexQuota('2026-01-05T11:00:00Z', quota('newer'));
  assert.equal(again.codexQuota()?.plan, 'newer');
});

test('rows are limited to the asked days and sorted', (t) => {
  const s = make(tmp(t));
  s.add('grok', '/f/a', row('g1', '2026-01-06T10:00:00Z', 'model-b', { input: 1 }));
  s.add('codex', '/f/b', row('c1', '2026-01-06T10:00:00Z', 'model-a', { input: 2 }));
  s.add('claude', '/f/c', row('m1', '2026-01-06T10:00:00Z', 'model-b', { input: 3 }));
  s.add('claude', '/f/c', row('m2', '2026-01-06T10:00:00Z', 'model-a', { input: 4 }));
  s.add('claude', '/f/c', row('m3', '2026-01-04T10:00:00Z', 'model-a', { input: 5 }));
  s.add('claude', '/f/c', row('m4', '2026-01-08T10:00:00Z', 'model-a', { input: 6 }));
  s.add('claude', '/f/c', row('m5', '2026-01-09T10:00:00Z', 'model-a', { input: 7 }));
  const got = s.rows('2026-01-04', '2026-01-08');
  assert.deepEqual(got.map((r) => `${r.day}|${r.tool}|${r.model}`), [
    '2026-01-04|claude|model-a',
    '2026-01-06|claude|model-a',
    '2026-01-06|claude|model-b',
    '2026-01-06|codex|model-a',
    '2026-01-06|grok|model-b',
    '2026-01-08|claude|model-a',
  ]);
  assert.deepEqual(got[1].tokens, tokens({ input: 4 }));
});

test('a row whose time cannot be read is not counted', (t) => {
  const s = make(tmp(t));
  assert.equal(s.add('claude', '/f/a', row('m1', 'yesterday-ish', 'model-a', { input: 3 })), false);
  assert.deepEqual(s.rows('0000-00-00', '9999-99-99'), []);
  assert.equal(s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 })), true);
});

test('a model named like an object property is stored as plain data', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', '__proto__', { input: 3 }));
  s.save();
  const again = make(dir);
  again.load();
  assert.deepEqual(again.rows('2026-01-05', '2026-01-05').map((r) => r.model), ['__proto__']);
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 3 }));
});

test('nothing but numbers, names, ids and days is written', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('m1', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.save();
  const doc = JSON.parse(fs.readFileSync(path.join(dir, TOTALS), 'utf8'));
  assert.deepEqual(Object.keys(doc).sort(), ['codexQuota', 'days', 'files', 'own', 'v', 'zone']);
});

test('a row whose day is not a calendar day is not counted and does not endanger what is saved', (t) => {
  const dir = tmp(t);
  // Behaves like the office day function: it does not pad a year below 1000 or above 9999.
  const loose = (iso: string): string | undefined => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return undefined;
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  };
  assert.equal(loose('0001-01-01T00:00:00Z'), '1-01-01');
  const s = make(dir, 'UTC', loose);
  assert.equal(s.add('claude', '/f/a', row('good', '2026-01-05T10:00:00Z', 'model-a', { input: 3 })), true);
  assert.equal(s.add('claude', '/f/a', row('zero', '0001-01-01T00:00:00Z', 'model-a', { input: 9 })), false);
  assert.equal(s.add('claude', '/f/a', row('far', '+010000-01-01T00:00:00Z', 'model-a', { input: 9 })), false);
  s.replaceFile('grok', '/f/g', [row('g1', '0001-01-01T00:00:00Z', 'model-a', { input: 9 }), row('g2', '2026-01-05T10:00:00Z', 'model-a', { input: 1 })]);
  s.save();
  const again = make(dir, 'UTC', loose);
  again.load();
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 3 }));
  assert.deepEqual(again.today('grok', '2026-01-05'), tokens({ input: 1 }));
  assert.equal(fs.existsSync(path.join(dir, TOTALS)), true);
  assert.equal(fs.existsSync(path.join(dir, IDS)), true);
});

test('a mark load would refuse is never saved', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('good', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.setMark('/f/a', { size: 10, mtimeMs: 5, offset: 4 });
  s.setMark('/f/a', { size: 10, mtimeMs: 5, offset: -1 });
  s.setMark('/f/a', { size: 1.5, mtimeMs: 5, offset: 1 });
  s.setMark('/f/a', { size: 1, mtimeMs: Number.NaN, offset: 1 });
  s.setMark('/f/b', { size: 10, mtimeMs: -86400000, offset: 4 });
  s.setMark('/f/c', { size: -1, mtimeMs: 5, offset: 4 });
  assert.deepEqual(s.mark('/f/a'), { size: 10, mtimeMs: 5, offset: 4 });
  assert.deepEqual(s.mark('/f/b'), { size: 10, mtimeMs: -86400000, offset: 4 });
  assert.equal(s.mark('/f/c'), undefined);
  s.save();
  const again = make(dir);
  again.load();
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 3 }));
  assert.deepEqual(again.mark('/f/b'), { size: 10, mtimeMs: -86400000, offset: 4 });
});

test('a codex quota reading or token counts load would refuse are not stored', (t) => {
  const dir = tmp(t);
  const s = make(dir);
  s.add('claude', '/f/a', row('good', '2026-01-05T10:00:00Z', 'model-a', { input: 3 }));
  s.setCodexQuota('2026-01-05T10:00:00Z', { state: 'bogus' } as unknown as ToolQuota);
  assert.equal(s.codexQuota(), null);
  assert.equal(s.add('claude', '/f/a', row('bad', '2026-01-05T10:00:00Z', 'model-a', { input: -1 })), false);
  assert.equal(s.add('claude', '/f/a', row('bad2', '2026-01-05T10:00:00Z', 'model-a', { input: Number.NaN })), false);
  s.save();
  const again = make(dir);
  again.load();
  assert.deepEqual(again.today('claude', '2026-01-05'), tokens({ input: 3 }));
});
