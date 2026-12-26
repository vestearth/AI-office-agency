import { test } from 'node:test';
import assert from 'node:assert/strict';
import { costUsd } from './prices';
import type { ModelPrice, TokenCounts } from '@shared/usage';

const tokens = (over: Partial<TokenCounts>): TokenCounts => ({ input: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, output: 0, reasoning: 0, ...over });
const FULL: ModelPrice = { input: 2, cacheRead: 0.5, cacheWrite: 4, cacheWrite1h: 8, output: 16 };

test('sums each kind at its price per million', () => {
  const one = (over: Partial<TokenCounts>) => costUsd(tokens(over), FULL);
  assert.equal(one({ input: 1_000_000 }), 2);
  assert.equal(one({ cacheRead: 1_000_000 }), 0.5);
  assert.equal(one({ cacheWrite: 1_000_000 }), 4);
  assert.equal(one({ cacheWrite1h: 1_000_000 }), 8);
  assert.equal(one({ output: 1_000_000 }), 16);
  assert.equal(one({ input: 500_000, cacheRead: 2_000_000, cacheWrite: 250_000, cacheWrite1h: 125_000, output: 62_500 }), 5);
});

test('no price means no cost', () => {
  assert.equal(costUsd(tokens({ input: 1 }), undefined), null);
});

test('a kind that has tokens but no price means no cost', () => {
  assert.equal(costUsd(tokens({ input: 10, cacheRead: 1 }), { input: 2, output: 3 }), null);
});

test('a kind with zero tokens needs no price', () => {
  assert.equal(costUsd(tokens({ input: 1_000_000 }), { input: 2 }), 2);
  assert.equal(costUsd(tokens({ input: 1_000_000 }), { input: 0 }), 0);
});

test('reasoning is never added', () => {
  assert.equal(costUsd(tokens({ output: 1_000_000, reasoning: 900_000 }), { output: 16 }), 16);
});
