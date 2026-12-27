import { test } from 'node:test';
import assert from 'node:assert/strict';
import { count, claudeRow, codexRow, grokRows } from './rows';

const claudeLine = (over: Record<string, unknown> = {}, usage: Record<string, unknown> | undefined = undefined) => JSON.stringify({
  timestamp: '2026-01-05T10:00:00.000Z',
  message: {
    id: 'msg_test1', model: 'model-a',
    usage: usage ?? {
      input_tokens: 10, cache_read_input_tokens: 200, cache_creation_input_tokens: 30,
      cache_creation: { ephemeral_5m_input_tokens: 20, ephemeral_1h_input_tokens: 10 },
      output_tokens: 40, output_tokens_details: { thinking_tokens: 5 },
    },
    ...over,
  },
});

test('count turns bad numbers into zero', () => {
  assert.deepEqual([undefined, -5, '7', NaN, Infinity, 1.9].map(count), [0, 0, 0, 0, 0, 1]);
  assert.deepEqual([1e300, 1e12 + 1, Number.MAX_VALUE, 1e12].map(count), [0, 0, 0, 1e12]);
});

test('claude: an oversized count still yields finite numbers', () => {
  const r = claudeRow(claudeLine(undefined, { input_tokens: 1e308, output_tokens: 4 }));
  assert.equal(r?.tokens.input, 0);
  assert.equal(r?.tokens.output, 4);
  assert.ok(Object.values(r!.tokens).every(Number.isFinite));
});

test('claude: reads the five kinds and the model', () => {
  const row = claudeLine(undefined, { input_tokens: 10, cache_read_input_tokens: 200, cache_creation_input_tokens: 30, output_tokens: 40, output_tokens_details: { thinking_tokens: 5 } });
  assert.deepEqual(claudeRow(row), {
    id: 'msg_test1', at: '2026-01-05T10:00:00.000Z', model: 'model-a',
    tokens: { input: 10, cacheRead: 200, cacheWrite: 30, cacheWrite1h: 0, output: 40, reasoning: 5 },
  });
});

test('claude: splits 5-minute and 1-hour cache writes', () => {
  const r = claudeRow(claudeLine());
  assert.equal(r?.tokens.cacheWrite, 20);
  assert.equal(r?.tokens.cacheWrite1h, 10);
});

test('claude: falls back to cache_creation_input_tokens', () => {
  const r = claudeRow(claudeLine(undefined, { input_tokens: 1, cache_creation_input_tokens: 30, output_tokens: 2 }));
  assert.equal(r?.tokens.cacheWrite, 30);
  assert.equal(r?.tokens.cacheWrite1h, 0);
  assert.equal(r?.tokens.reasoning, 0);
});

test('claude: skips synthetic rows, zero rows, and lines with no usage', () => {
  assert.equal(claudeRow(claudeLine({ model: '<synthetic>' })), null);
  assert.equal(claudeRow(claudeLine(undefined, { input_tokens: 0, output_tokens: 0 })), null);
  assert.equal(claudeRow(JSON.stringify({ timestamp: 't', message: { id: 'x', model: 'm' } })), null);
  assert.equal(claudeRow(claudeLine({ id: '' })), null);
  assert.equal(claudeRow(JSON.stringify({ message: { id: 'x', model: 'm', usage: { input_tokens: 1 } } })), null);
});

test('claude: a line that is not JSON is skipped', () => {
  assert.equal(claudeRow('{"usage": not json'), null);
  assert.equal(claudeRow('"usage"'), null);
  assert.equal(claudeRow('null "usage"'), null);
  assert.equal(claudeRow('[1,"usage"]'), null);
  assert.equal(claudeRow(''), null);
});

test('codex: input excludes what was read from and written to cache', () => {
  const line = JSON.stringify({
    timestamp: '2026-01-05T10:00:00.000Z', type: 'token_usage_record',
    payload: { response_id: 'resp_test1', model: 'model-b', usage: { input_tokens: 1000, cached_input_tokens: 700, cache_write_input_tokens: 100, output_tokens: 50, reasoning_output_tokens: 20 } },
  });
  assert.deepEqual(codexRow(line), {
    id: 'resp_test1', at: '2026-01-05T10:00:00.000Z', model: 'model-b',
    tokens: { input: 200, cacheRead: 700, cacheWrite: 100, cacheWrite1h: 0, output: 50, reasoning: 20 },
  });
  const over = JSON.stringify({ timestamp: 't', type: 'token_usage_record', payload: { response_id: 'r', model: 'm', usage: { input_tokens: 5, cached_input_tokens: 700 } } });
  assert.equal(codexRow(over)?.tokens.input, 0);
});

test('codex: other line types are skipped', () => {
  const other = JSON.stringify({ timestamp: 't', type: 'message', payload: { response_id: 'r', model: 'm', usage: { input_tokens: 5 } } });
  assert.equal(codexRow(other), null);
  assert.equal(codexRow('not json'), null);
  assert.equal(codexRow('null'), null);
});

test('grok: one row per model per turn with a stable id', () => {
  const usage = (n: number) => ({ inputTokens: n, cachedReadTokens: 300, cacheCreationTokens: 50, outputTokens: 40, reasoningTokens: 10 });
  const doc = {
    sessionId: 'sess-test',
    turns: [
      { turnNumber: 1, endedAt: '2026-01-05T10:00:00.000Z', modelUsage: { 'model-a': usage(500), 'model-b': usage(400) } },
      { turnNumber: 2, endedAt: '2026-01-05T10:05:00.000Z', modelUsage: { 'model-a': usage(600) } },
    ],
  };
  const rows = grokRows(doc);
  assert.deepEqual(rows.map((r) => r.id), ['sess-test:1:model-a', 'sess-test:1:model-b', 'sess-test:2:model-a']);
  assert.deepEqual(rows[0], {
    id: 'sess-test:1:model-a', at: '2026-01-05T10:00:00.000Z', model: 'model-a',
    tokens: { input: 150, cacheRead: 300, cacheWrite: 50, cacheWrite1h: 0, output: 40, reasoning: 10 },
  });
  assert.deepEqual(grokRows(doc).map((r) => r.id), rows.map((r) => r.id));
});

test('grok: a document of the wrong shape gives no rows', () => {
  for (const bad of [null, undefined, 5, 'x', [], {}, { turns: [] }, { sessionId: 'sess-test' }, { sessionId: 'sess-test', turns: 'x' },
    { turns: [{ turnNumber: 1, endedAt: 't', modelUsage: { m: { inputTokens: 1 } } }] },
    { sessionId: 'sess-test', turns: [null, 3, { turnNumber: 1, endedAt: 't', modelUsage: null }, { turnNumber: 2, modelUsage: { m: { inputTokens: 1 } } }] }]) {
    assert.deepEqual(grokRows(bad), []);
  }
});

test('grok: a turn without a usable number is skipped, the rest still give rows', () => {
  const m = { m: { inputTokens: 5 } };
  const doc = {
    sessionId: 's',
    turns: [
      { endedAt: 't', modelUsage: m },
      { turnNumber: null, endedAt: 't', modelUsage: m },
      { turnNumber: { toString: null, valueOf: null }, endedAt: 't', modelUsage: m },
      { turnNumber: NaN, endedAt: 't', modelUsage: m },
      { turnNumber: '', endedAt: 't', modelUsage: m },
      { turnNumber: 3, endedAt: 't', modelUsage: m },
      { turnNumber: 'x', endedAt: 't', modelUsage: m },
    ],
  };
  assert.deepEqual(grokRows(doc).map((r) => r.id), ['s:3:m', 's:x:m']);
});
