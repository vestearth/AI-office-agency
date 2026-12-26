import type { AgentAction, HomeAgent, HomeAgentMove, HomeDay } from '@shared/home';
import { closedAtMs, timestamp, type HistoryEntry } from './flowInsights';
import { TASK_ORDER, isOpen, isStripActivity } from './homeGroups';
import { addDays, dayOf, localDay, mondayOf } from './officeTime';
import type { ReviewScanRow } from './reviewModel';
import { asObject, rowOperator } from './runScanner';

// Home: what each AI tool last recorded and the twelve-week daily grid. Pure functions over the
// review model's scan: no file is read here and `now` always comes in.

const DAY_MS = 86_400_000;
const RECENT_TASKS = 3;
const GRID_DAYS_BEFORE_MONDAY = 77;
const REVIEW_PHASES = ['review', 'in_review'];

/** Reads the `phase` field of a history row (never its free text) as an action, first matching row of the table wins. */
export function agentAction(phase: string): { action: AgentAction; detail?: string } {
  const p = typeof phase === 'string' ? phase.trim() : '';
  const arrow = /^(\S+)\s*->\s*(\S+)$/.exec(p);
  if (arrow) {
    const [, from, to] = arrow;
    if (from === 'created') return { action: 'opened' };
    if ((to === 'done' || to === 'completed') && from !== to) return { action: 'closed' };
    if (to === 'aborted' || to === 'cancelled') return { action: 'aborted' };
    if ((to === 'review' || to === 'in_review') && !REVIEW_PHASES.includes(from)) return { action: 'sent_to_review' };
  }
  if (p === 'review_observations_recorded') return { action: 'review_recorded' };
  const gate = /^gate\s+([^\s:]+):\s*(.*)$/.exec(p);
  if (gate) {
    const [, name, rest] = gate;
    if (/->\s*pass$/.test(rest)) return name === 'knowledge_closeout' ? { action: 'knowledge_recorded' } : { action: 'gate_passed', detail: name };
    if (/^absent\s*->/.test(rest)) return { action: 'gate_added', detail: name };
    return { action: 'gate_updated', detail: name };
  }
  const check = /^check_after:\s*(.*)$/.exec(p);
  if (check) return { action: check[1].trim() === 'cleared' ? 'check_cleared' : 'check_scheduled' };
  const wait = /^waits_on:\s*([+-])/.exec(p);
  if (wait) return { action: wait[1] === '+' ? 'wait_added' : 'wait_removed' };
  if (p === 'hold: on') return { action: 'held' };
  if (p === 'hold: off') return { action: 'released' };
  if (p === 'question: set') return { action: 'question_set' };
  if (p === 'question: cleared') return { action: 'question_cleared' };
  if (arrow && arrow[1] !== arrow[2]) return { action: 'moved', detail: arrow[2] };
  return { action: 'updated' };
}

interface CountedRow { ms: number; taskId: string; row: ReviewScanRow; phase: unknown }


function historyOf(row: ReviewScanRow): unknown[] {
  return Array.isArray(row.status.history) ? row.status.history : [];
}

function moveOf(c: CountedRow): HomeAgentMove {
  const { action, detail } = agentAction(typeof c.phase === 'string' ? c.phase : '');
  return {
    at: new Date(c.ms).toISOString(), taskId: c.taskId, title: c.row.summary.title, open: isOpen(c.row), action,
    ...(detail === undefined ? {} : { detail }),
  };
}

export function buildAgents(rows: ReviewScanRow[], now: Date): { agents: HomeAgent[]; coverage: { tasksWithOperator: number; tasksTotal: number } } {
  const byOperator = new Map<string, CountedRow[]>();
  let tasksWithOperator = 0;
  for (const row of rows) {
    let counted = false;
    for (const entry of historyOf(row)) {
      const operator = rowOperator(entry);
      const item = asObject(entry);
      const ms = timestamp(item.at);
      if (!operator || !Number.isFinite(ms)) continue;
      counted = true;
      // Bookkeeping rows (carries, an answer, a gate prerequisite or record requirement) say nothing about what the tool did.
      if (!isStripActivity(item)) continue;
      const list = byOperator.get(operator) ?? [];
      list.push({ ms, taskId: row.summary.taskId, row, phase: item.phase });
      byOperator.set(operator, list);
    }
    if (counted) tasksWithOperator++;
  }

  const since = now.getTime() - 30 * DAY_MS;
  const agents = [...byOperator.entries()].map(([operator, list]) => {
    // The latest row of each task; a later row of the same time wins.
    const latest = new Map<string, CountedRow>();
    for (const c of list) {
      const have = latest.get(c.taskId);
      if (!have || c.ms >= have.ms) latest.set(c.taskId, c);
    }
    const recent = [...latest.values()]
      .sort((a, b) => b.ms - a.ms || TASK_ORDER.compare(a.taskId, b.taskId))
      .slice(0, RECENT_TASKS);
    const inWindow = list.filter((c) => c.ms >= since);
    return {
      operator, newest: list.reduce((newest, c) => Math.max(newest, c.ms), -Infinity), recent: recent.map(moveOf),
      last30: { rows: inWindow.length, tasks: new Set(inWindow.map((c) => c.taskId)).size },
    };
  });
  agents.sort((a, b) => b.newest - a.newest || a.operator.localeCompare(b.operator));
  return {
    agents: agents.map(({ operator, recent, last30 }) => ({ operator, recent, last30 })),
    coverage: { tasksWithOperator, tasksTotal: rows.length },
  };
}

/** A status.yaml date field: js-yaml reads an unquoted date as a Date, which means its UTC calendar date. */
function dateString(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : undefined;
  return typeof value === 'string' ? value : undefined;
}

export function buildDays(rows: ReviewScanRow[], now: Date): HomeDay[] {
  const last = localDay(now.getTime());
  const days: HomeDay[] = [];
  for (let day = addDays(mondayOf(last), -GRID_DAYS_BEFORE_MONDAY); day <= last; day = addDays(day, 1)) {
    days.push({ date: day, opened: 0, closed: 0 });
  }
  const byDate = new Map(days.map((d) => [d.date, d]));

  for (const row of rows) {
    const opened = dayOf(dateString(row.status.created_at));
    if (opened) { const d = byDate.get(opened); if (d) d.opened++; }
    if (row.summary.phase !== 'done') continue;
    const history: HistoryEntry[] = historyOf(row).map(asObject);
    const ms = closedAtMs(history, dateString(row.status.completed_at));
    if (!Number.isFinite(ms)) continue;
    const d = byDate.get(localDay(ms));
    if (d) d.closed++;
  }
  return days;
}
