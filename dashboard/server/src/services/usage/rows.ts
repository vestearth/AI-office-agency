import type { TokenCounts } from '@shared/usage';
import { ZERO_TOKENS } from '../../../../shared/usage';

export interface UsageRow { id: string; at: string; model: string; tokens: TokenCounts }

type Obj = Record<string, unknown>;

/** Counts above this are treated as garbage (0), so no sum can reach Infinity. */
const MAX_COUNT = 1e12;

/** A finite number from 0 to MAX_COUNT, floored; anything else is 0. */
export function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_COUNT ? Math.floor(value) : 0;
}

function obj(value: unknown): Obj | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Obj) : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function parseObject(line: string): Obj | null {
  try { return obj(JSON.parse(line)); } catch { return null; }
}

function build(id: unknown, at: unknown, model: unknown, tokens: TokenCounts): UsageRow | null {
  const i = text(id), a = text(at), m = text(model);
  if (!i || !a || !m) return null;
  if (Object.values(tokens).every((n) => n === 0)) return null;
  return { id: i, at: a, model: m, tokens };
}

export function claudeRow(line: string): UsageRow | null {
  if (!line.includes('"usage"')) return null;
  const doc = parseObject(line);
  const message = obj(doc?.message);
  const usage = obj(message?.usage);
  if (!doc || !message || !usage || message.model === '<synthetic>') return null;
  const split = obj(usage.cache_creation);
  const tokens: TokenCounts = {
    ...ZERO_TOKENS,
    input: count(usage.input_tokens),
    cacheRead: count(usage.cache_read_input_tokens),
    cacheWrite: split ? count(split.ephemeral_5m_input_tokens) : count(usage.cache_creation_input_tokens),
    cacheWrite1h: split ? count(split.ephemeral_1h_input_tokens) : 0,
    output: count(usage.output_tokens),
    reasoning: count(obj(usage.output_tokens_details)?.thinking_tokens),
  };
  return build(message.id, doc.timestamp, message.model, tokens);
}

export function codexRow(line: string): UsageRow | null {
  if (!line.includes('token_usage_record')) return null;
  const doc = parseObject(line);
  if (!doc || doc.type !== 'token_usage_record') return null;
  const payload = obj(doc.payload);
  const usage = obj(payload?.usage);
  if (!payload || !usage) return null;
  const cacheRead = count(usage.cached_input_tokens);
  const cacheWrite = count(usage.cache_write_input_tokens);
  const tokens: TokenCounts = {
    ...ZERO_TOKENS,
    input: Math.max(0, count(usage.input_tokens) - cacheRead - cacheWrite),
    cacheRead,
    cacheWrite,
    output: count(usage.output_tokens),
    reasoning: count(usage.reasoning_output_tokens),
  };
  return build(payload.response_id, doc.timestamp, payload.model, tokens);
}

export function grokRows(doc: unknown): UsageRow[] {
  const root = obj(doc);
  const sessionId = text(root?.sessionId);
  if (!root || !sessionId || !Array.isArray(root.turns)) return [];
  const rows: UsageRow[] = [];
  for (const entry of root.turns) {
    const turn = obj(entry);
    const perModel = obj(turn?.modelUsage);
    if (!turn || !perModel) continue;
    const number = turn.turnNumber;
    if (!(typeof number === 'number' && Number.isFinite(number)) && !text(number)) continue;
    for (const [model, raw] of Object.entries(perModel)) {
      const usage = obj(raw);
      if (!usage) continue;
      const cacheRead = count(usage.cachedReadTokens);
      const cacheWrite = count(usage.cacheCreationTokens);
      const tokens: TokenCounts = {
        ...ZERO_TOKENS,
        input: Math.max(0, count(usage.inputTokens) - cacheRead - cacheWrite),
        cacheRead,
        cacheWrite,
        output: count(usage.outputTokens),
        reasoning: count(usage.reasoningTokens),
      };
      const row = build(`${sessionId}:${String(number)}:${model}`, turn.endedAt, model, tokens);
      if (row) rows.push(row);
    }
  }
  return rows;
}
