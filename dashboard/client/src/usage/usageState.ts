import type { HomeAgent } from '../../../shared/home';
import type { OfficeSettingsView } from '../../../shared/officeSettings';
import type { TokenCounts, ToolSummary, UsageDayRow, UsageScan, UsageTool } from '../../../shared/usage';
import { ZERO_TOKENS } from '../../../shared/usage';
import { shownToolName } from '../../../shared/toolNames';

const UNITS = ['', 'k', 'M', 'B'];

/** 999 -> "999", 12_300 -> "12.3k"; one decimal with a trailing ".0" dropped; a value that rounds up to 1000 moves to the next unit. */
export function formatTokens(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  let unit = 0;
  let value = n;
  while (unit < UNITS.length - 1 && (unit === 0 ? Math.round(value) : Math.round(value * 10) / 10) >= 1000) {
    value /= 1000;
    unit += 1;
  }
  const rounded = unit === 0 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${String(rounded)}${UNITS[unit]}`;
}

/** Everything but cache reads and reasoning (reasoning is already inside output). */
export function mainTokens(t: TokenCounts): number {
  return t.input + t.cacheWrite + t.cacheWrite1h + t.output;
}

export function barLevel(percent: number): 'ok' | 'warn' | 'full' {
  if (percent >= 100) return 'full';
  return percent >= 80 ? 'warn' : 'ok';
}

/** menu.usage stays on only when the office turned it on and the server did not answer hidden. */
export function withUsageMenu(view: OfficeSettingsView, status: 'loading' | 'ready' | 'hidden' | 'failed'): OfficeSettingsView {
  if (status !== 'hidden' || !view.menu.usage) return view;
  return { ...view, menu: { ...view.menu, usage: false } };
}

const STALE_AFTER_MS = 6 * 60 * 60 * 1000;

export function isStale(readAt: string | null, now: Date): boolean {
  if (readAt === null) return false;
  const at = Date.parse(readAt);
  return Number.isFinite(at) && now.getTime() - at > STALE_AFTER_MS;
}

/** True while there are records still to read: the first read, or changed files. A routine check that found nothing is not one. */
export function isBacklog(scan: UsageScan): boolean {
  return scan.state === 'reading' && (scan.finishedAt === null || scan.filesLeft > 0);
}

/** Whether the days on screen should be asked for again: they were answered in the middle of a backlog, or another read has finished since. */
export function daysBehind(summary: UsageScan | undefined, days: UsageScan | undefined): boolean {
  if (!summary || !days) return false;
  return isBacklog(days) || summary.finishedAt !== days.finishedAt;
}

/** name is what the lane is called on screen; key is unique in the strip. */
export interface Lane { key: string; name: string; agent: HomeAgent | null; usage: ToolSummary | null }

/**
 * Every agent in its order with the tool of the same shown name, then the tools no agent has.
 * Two recorded names of one tool stay two lanes: the first takes the name as its key and the usage card.
 */
export function stripLanes(agents: HomeAgent[], tools: ToolSummary[] | null): Lane[] {
  const list = tools ?? [];
  const lanes: Lane[] = [];
  for (const agent of agents) {
    const name = shownToolName(agent.operator);
    const first = !lanes.some((l) => l.name === name);
    lanes.push({ key: first ? name : `${name}:${agent.operator}`, name, agent, usage: first ? list.find((t) => t.tool === name) ?? null : null });
  }
  for (const usage of list) {
    if (!lanes.some((l) => l.name === usage.tool)) lanes.push({ key: usage.tool, name: usage.tool, agent: null, usage });
  }
  return lanes;
}

export interface DayBar { day: string; main: number; cache: number }

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** One bar per calendar day from `from`, zero where the tool has no rows. */
export function dayBars(rows: UsageDayRow[], tool: UsageTool, from: string, days: number): DayBar[] {
  const byDay = new Map<string, DayBar>();
  for (let i = 0; i < days; i += 1) {
    const day = addDays(from, i);
    byDay.set(day, { day, main: 0, cache: 0 });
  }
  for (const row of rows) {
    const bar = row.tool === tool ? byDay.get(row.day) : undefined;
    if (bar) {
      bar.main += mainTokens(row.tokens);
      bar.cache += row.tokens.cacheRead;
    }
  }
  return [...byDay.values()];
}

/** The shared axis top over every tool's bars; at least 1. */
export function chartMax(bars: DayBar[][], withCache: boolean): number {
  let max = 1;
  for (const series of bars) for (const bar of series) max = Math.max(max, withCache ? bar.main + bar.cache : bar.main);
  return max;
}

export interface ModelRow { model: string; tokens: TokenCounts; costUsd: number | null }

/** Summed per model, largest main tokens first (ties by name); costUsd is null when any of its days is null. */
export function modelRows(rows: UsageDayRow[], tool: UsageTool): ModelRow[] {
  const byModel = new Map<string, ModelRow>();
  for (const row of rows) {
    if (row.tool !== tool) continue;
    const sum = byModel.get(row.model) ?? { model: row.model, tokens: { ...ZERO_TOKENS }, costUsd: 0 };
    for (const key of Object.keys(ZERO_TOKENS) as (keyof TokenCounts)[]) sum.tokens[key] += row.tokens[key];
    sum.costUsd = sum.costUsd === null || row.costUsd === null ? null : sum.costUsd + row.costUsd;
    byModel.set(row.model, sum);
  }
  return [...byModel.values()].sort((a, b) => mainTokens(b.tokens) - mainTokens(a.tokens) || (a.model < b.model ? -1 : a.model > b.model ? 1 : 0));
}
