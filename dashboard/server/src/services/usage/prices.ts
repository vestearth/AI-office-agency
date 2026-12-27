import type { ModelPrice, TokenCounts } from '@shared/usage';

/** Reasoning is left out: it is already inside output. */
const PRICED = ['input', 'cacheRead', 'cacheWrite', 'cacheWrite1h', 'output'] as const;

/** Dollars, not rounded; null when there is no price, or when a kind that has tokens has none. */
export function costUsd(tokens: TokenCounts, price: ModelPrice | undefined): number | null {
  if (!price) return null;
  let sum = 0;
  for (const kind of PRICED) {
    if (tokens[kind] === 0) continue;
    const perMillion = price[kind];
    if (perMillion === undefined) return null;
    sum += tokens[kind] * perMillion;
  }
  return sum / 1_000_000;
}
