import { describe, expect, it } from 'vitest';
import type { OfficeSettingsView } from '../../../shared/officeSettings';
import type { HomeAgent } from '../../../shared/home';
import type { TokenCounts, ToolSummary, UsageDayRow, UsageScan } from '../../../shared/usage';
import { ZERO_TOKENS } from '../../../shared/usage';
import { barLevel, chartMax, dayBars, daysBehind, formatTokens, isBacklog, isStale, mainTokens, modelRows, stripLanes, withUsageMenu } from './usageState';

const tokens = (p: Partial<TokenCounts>): TokenCounts => ({ ...ZERO_TOKENS, ...p });
const row = (day: string, model: string, t: Partial<TokenCounts>, costUsd: number | null, tool: UsageDayRow['tool'] = 'claude'): UsageDayRow => ({ day, tool, model, tokens: tokens(t), costUsd });
const agent = (operator: string): HomeAgent => ({ operator, recent: [], last30: { rows: 0, tasks: 0 } });
const summary = (tool: ToolSummary['tool']): ToolSummary => ({ tool, quota: { state: 'ok', plan: null, readAt: null, windows: [], detail: null }, today: ZERO_TOKENS });
const view = (usage: boolean): OfficeSettingsView => ({ name: 'AI Dev Office', projects: [], menu: { release: true, knowledge: false, signals: true, usage }, links: [], problems: [] });

describe('usage state', () => {
  it('formats tokens at each size', () => {
    expect(formatTokens(0)).toBe('0');
    expect(formatTokens(999)).toBe('999');
    expect(formatTokens(1000)).toBe('1k');
    expect(formatTokens(12_300)).toBe('12.3k');
    expect(formatTokens(999_950)).toBe('1M');
    expect(formatTokens(1_600_000)).toBe('1.6M');
    expect(formatTokens(2_400_000_000)).toBe('2.4B');
    expect(formatTokens(-5)).toBe('0');
    expect(formatTokens(Number.NaN)).toBe('0');
  });

  it('main tokens leave out cache reads and reasoning', () => {
    expect(mainTokens(tokens({ input: 1, cacheRead: 100, cacheWrite: 2, cacheWrite1h: 4, output: 8, reasoning: 50 }))).toBe(15);
  });

  it('bar level turns at 80 and 100', () => {
    expect([79.9, 80, 99.9, 100, 140].map(barLevel)).toEqual(['ok', 'warn', 'warn', 'full', 'full']);
  });

  it('the menu entry goes away when the server hides usage from this machine', () => {
    expect(withUsageMenu(view(true), 'hidden')).toEqual(view(false));
    for (const s of ['loading', 'ready', 'failed'] as const) {
      expect(withUsageMenu(view(true), s)).toEqual(view(true));
      expect(withUsageMenu(view(false), s)).toEqual(view(false));
    }
  });

  const scan = (state: UsageScan['state'], filesLeft: number, finishedAt: string | null): UsageScan => ({ state, filesLeft, finishedAt });
  const T1 = '2026-12-26T10:00:00Z';
  const T2 = '2026-12-26T10:01:05Z';

  it('only a first read or changed files still to read are a backlog; a routine check is not', () => {
    expect(isBacklog(scan('reading', 0, null))).toBe(true);
    expect(isBacklog(scan('reading', 3, T1))).toBe(true);
    expect(isBacklog(scan('reading', 0, T1))).toBe(false);
    expect(isBacklog(scan('idle', 0, T1))).toBe(false);
    expect(isBacklog(scan('idle', 0, null))).toBe(false);
  });

  it('the days are behind when another round has finished, or when they were answered during a backlog', () => {
    expect(daysBehind(scan('idle', 0, T2), scan('idle', 0, T1))).toBe(true);
    expect(daysBehind(scan('idle', 0, T1), scan('reading', 0, null))).toBe(true);
    expect(daysBehind(scan('reading', 5, null), scan('reading', 9, null))).toBe(true);
    expect(daysBehind(scan('reading', 0, T1), scan('idle', 0, T1))).toBe(false);
    expect(daysBehind(scan('idle', 0, T1), scan('reading', 0, T1))).toBe(false);
    expect(daysBehind(undefined, scan('idle', 0, T1))).toBe(false);
    expect(daysBehind(scan('idle', 0, T1), undefined)).toBe(false);
  });

  it('a reading older than six hours is stale; none is stale', () => {
    const now = new Date('2026-12-26T12:00:00Z');
    expect(isStale(null, now)).toBe(false);
    expect(isStale('not a time', now)).toBe(false);
    expect(isStale('2026-12-26T06:00:01Z', now)).toBe(false);
    expect(isStale('2026-12-26T05:59:59Z', now)).toBe(true);
  });

  it('lanes: agents first, then tools with no agent', () => {
    const lanes = stripLanes([agent('claude'), agent('antigravity')], [summary('claude'), summary('codex'), summary('grok')]);
    expect(lanes.map((l) => [l.key, l.agent?.operator ?? null, l.usage?.tool ?? null])).toEqual([
      ['claude', 'claude', 'claude'], ['antigravity', 'antigravity', null], ['codex', null, 'codex'], ['grok', null, 'grok'],
    ]);
  });

  it('lanes: rows recorded as cursor and the grok usage are one lane, named grok', () => {
    const lanes = stripLanes([agent('claude'), agent('cursor')], [summary('claude'), summary('codex'), summary('grok')]);
    expect(lanes.map((l) => [l.key, l.agent?.operator ?? null, l.usage?.tool ?? null])).toEqual([
      ['claude', 'claude', 'claude'], ['grok', 'cursor', 'grok'], ['codex', null, 'codex'],
    ]);
  });

  it('lanes: two recorded names of one tool keep separate keys, share the name, and the usage card shows once', () => {
    const lanes = stripLanes([agent('cursor'), agent('grok')], [summary('grok'), summary('codex')]);
    expect(lanes.map((l) => [l.name, l.agent?.operator ?? null, l.usage?.tool ?? null])).toEqual([
      ['grok', 'cursor', 'grok'], ['grok', 'grok', null], ['codex', null, 'codex'],
    ]);
    expect(new Set(lanes.map((l) => l.key)).size).toBe(lanes.length);
  });

  it('lanes: no usage data leaves the agents as they are', () => {
    const lanes = stripLanes([agent('claude'), agent('cursor')], null);
    expect(lanes.map((l) => [l.key, l.agent?.operator ?? null, l.usage])).toEqual([['claude', 'claude', null], ['grok', 'cursor', null]]);
  });

  it('day bars fill missing days with zero', () => {
    const rows = [row('2026-12-30', 'model-a', { input: 5, output: 5, cacheRead: 7 }, 1), row('2026-12-30', 'model-b', { input: 1 }, 1), row('2027-01-01', 'model-a', { output: 3 }, 1), row('2026-12-30', 'model-a', { input: 99 }, 1, 'codex')];
    expect(dayBars(rows, 'claude', '2026-12-30', 4)).toEqual([
      { day: '2026-12-30', main: 11, cache: 7 },
      { day: '2026-12-31', main: 0, cache: 0 },
      { day: '2027-01-01', main: 3, cache: 0 },
      { day: '2027-01-02', main: 0, cache: 0 },
    ]);
  });

  it('the axis is shared and never zero', () => {
    const a = [{ day: 'd1', main: 10, cache: 30 }];
    const b = [{ day: 'd1', main: 20, cache: 0 }];
    expect(chartMax([a, b], false)).toBe(20);
    expect(chartMax([a, b], true)).toBe(40);
    expect(chartMax([], true)).toBe(1);
    expect(chartMax([[{ day: 'd1', main: 0, cache: 0 }]], true)).toBe(1);
  });

  it('model rows sum days and lose the cost when one day has none', () => {
    const rows = [
      row('2026-12-01', 'model-a', { input: 10, cacheRead: 5, reasoning: 2, output: 1 }, 1.5),
      row('2026-12-02', 'model-a', { input: 10, output: 1 }, null),
      row('2026-12-01', 'model-b', { input: 50, cacheRead: 1 }, 2),
      row('2026-12-02', 'model-b', { input: 50 }, 3),
      row('2026-12-02', 'model-c', { input: 100 }, 0),
      row('2026-12-02', 'model-z', { input: 1 }, 0, 'grok'),
    ];
    expect(modelRows(rows, 'claude')).toEqual([
      { model: 'model-b', tokens: tokens({ input: 100, cacheRead: 1 }), costUsd: 5 },
      { model: 'model-c', tokens: tokens({ input: 100 }), costUsd: 0 },
      { model: 'model-a', tokens: tokens({ input: 20, cacheRead: 5, reasoning: 2, output: 2 }), costUsd: null },
    ]);
  });
});
