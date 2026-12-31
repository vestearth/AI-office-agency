import type { HomeReason, HomeTask, TaskReach } from '@shared/home';
import type { ProjectSettings } from '@shared/officeSettings';
import type { GateView, RunPhase, WaitsOnEntry } from '@shared/types';
// Runtime value: relative import (the @shared alias is type-only under ts-node).
import { HOME_GROUPS } from '../../../shared/home';
import { timestamp } from './flowInsights';
import { projectForPrefix } from './officeSettings';
import { daysBetween, officeMs } from './officeTime';
import { taskPrefix } from './releaseLadder';
import { TERMINAL_PHASES, gatesAwaitingGrant, type ReviewScanRow } from './reviewModel';
import { asObject, rowOperator } from './runScanner';

// Home: every open task in exactly one of six groups, with the reason. Pure functions
// over the review model's scan: no file is read here and `now` always comes in.

/** A task with a history row this recent (office calendar days) is being worked on; idle days count real activity only, never bookkeeping rows. */
const ACTIVE_DAYS = 3;

/** What the rules read about one task. */
export interface HomeFacts {
  taskId: string; title: string; project: string; phase: RunPhase | null; unreadable: boolean;
  waits: WaitsOnEntry[]; isTrain: boolean; blockedOn: string[];
  hold: { reason: string; by: string; at: string } | null;
  checkAfter: { at: string; what: string } | null;
  hasReviewerOutput: boolean; decisionPending: boolean;
  awaitingGrant: { gate: string; action: string; pendingReason: string | null }[];
  /** A release train's deploy_production grant: none = it has no gate bound to that action. */
  prodGrant: 'granted' | 'missing' | 'none';
  /** The latest history row that is not bookkeeping (see BOOKKEEPING), else updated_at, else created_at. */
  lastHistoryAt: string | null;
  /** The latest answer row (yes, continue, granted) with no real activity after it. */
  answered: HomeTask['answered'];
  lastMove: HomeTask['lastMove'];
  question: { text: string; detail: string | null } | null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** The project that owns a prefix; none for 'TASK', which stands for the ids without one, even when a project declares it. */
export function projectOwning(projects: ProjectSettings[], prefix: string): ProjectSettings | undefined {
  return prefix === 'TASK' ? undefined : projectForPrefix(projects, prefix);
}

/** The project that owns the task's prefix, else the prefix itself; 'TASK' for an id without one. */
export function projectNameFor(taskId: string, projects: ProjectSettings[]): string {
  const prefix = taskPrefix(taskId);
  return projectOwning(projects, prefix)?.name ?? prefix;
}

export function isOpen(row: ReviewScanRow): boolean {
  return row.summary.phase === null || !TERMINAL_PHASES.includes(row.summary.phase);
}

function readHold(value: unknown): HomeFacts['hold'] {
  const raw = asObject(value);
  const [reason, by, at] = [text(raw.reason), text(raw.by), text(raw.at)];
  return reason && by && at ? { reason, by, at } : null;
}

function readCheckAfter(value: unknown): HomeFacts['checkAfter'] {
  const raw = asObject(value);
  const [at, what] = [text(raw.at), text(raw.what)];
  return at && what ? { at, what } : null;
}

/** text and at are the fields the schema requires; the screen shows no `at`. */
function readQuestion(value: unknown): HomeFacts['question'] {
  const raw = asObject(value);
  const question = text(raw.text);
  return question && text(raw.at) ? { text: question, detail: text(raw.detail) } : null;
}

function prodGrantOf(gateView: GateView | null): HomeFacts['prodGrant'] {
  const gates = (gateView?.gates ?? []).filter((gate) => gate.requiresAuthorization === 'deploy_production');
  if (gates.length === 0) return 'none';
  return gates.every((gate) => gate.resolved || gate.grant === 'available') ? 'granted' : 'missing';
}

/**
 * Rows the office's scripts add when they only record a field or an answer: hold, question, check_after, waits_on,
 * carries, answer, and the gate rows that add a prerequisite or a record requirement. A gate row that moves a
 * status (`gate x: pending -> pass`) is real activity.
 */
export const BOOKKEEPING = /^(?:(?:hold|question|check_after|waits_on|carries|answer):|gate\s+\S+?:\s*(?:after\s*\+=|requires_record\b))/;
export const isActivity = (row: Record<string, any>) => !(typeof row.phase === 'string' && BOOKKEEPING.test(row.phase));

/** What the AI strip does not show or count. Narrower than BOOKKEEPING: a hold, question, check or wait row is still something the AI did, though it does not make a task less idle. */
export const STRIP_SKIPPED = /^(?:(?:carries|answer):|gate\s+\S+?:\s*(?:after\s*\+=|requires_record\b))/;
export const isStripActivity = (row: Record<string, any>) => !(typeof row.phase === 'string' && STRIP_SKIPPED.test(row.phase));

/** The latest history row the agent strip counts (a named tool, a real time, not skipped); a later row in the file wins a tie. */
export function lastMoveOf(history: unknown): { operator: string; at: string } | null {
  let latest: { operator: string; ms: number } | null = null;
  for (const entry of Array.isArray(history) ? history : []) {
    const operator = rowOperator(entry);
    const item = asObject(entry);
    const ms = timestamp(item.at);
    if (!operator || !Number.isFinite(ms) || !isStripActivity(item)) continue;
    if (!latest || ms >= latest.ms) latest = { operator, ms };
  }
  return latest && { operator: latest.operator, at: new Date(latest.ms).toISOString() };
}

/** A status.yaml date field as epoch ms. A Date at exactly UTC midnight is how js-yaml reads a bare date, which means that day in the office's zone, as the same text does. */
function dateMs(value: unknown): number {
  if (!(value instanceof Date)) return officeMs(text(value));
  const ms = value.getTime();
  return Number.isFinite(ms) && ms % 86_400_000 === 0 ? officeMs(value.toISOString().slice(0, 10)) : ms;
}

/** The latest time of a history row that is not bookkeeping, wherever it sits in the file, else updated_at, else created_at. */
function lastHistoryAt(status: Record<string, any>): string | null {
  const rows: unknown[] = Array.isArray(status.history) ? status.history : [];
  const times = rows.map(asObject).filter(isActivity).map((row) => timestamp(row.at)).filter(Number.isFinite);
  const latest = times.length > 0
    ? times.reduce((a, b) => Math.max(a, b))
    : [status.updated_at, status.created_at].map(dateMs).find(Number.isFinite);
  return latest === undefined ? null : new Date(latest).toISOString();
}

const ANSWER_ROW = /^answer:\s*(yes|continue|granted)\s*$/;

/** The latest yes/continue/granted answer row, unless a real activity row is newer. not_yet and later never count. */
function answeredOf(status: Record<string, any>): HomeTask['answered'] {
  const rows: unknown[] = Array.isArray(status.history) ? status.history : [];
  let latest: { ms: number; answer: 'yes' | 'continue' | 'granted'; by: string } | null = null;
  let activityMs = -Infinity;
  for (const entry of rows) {
    const row = asObject(entry);
    const ms = timestamp(row.at);
    if (!Number.isFinite(ms)) continue;
    const match = typeof row.phase === 'string' ? ANSWER_ROW.exec(row.phase.trim()) : null;
    if (match) {
      if (!latest || ms >= latest.ms) latest = { ms, answer: match[1] as 'yes' | 'continue' | 'granted', by: text(row.agent) ?? '' };
    } else if (isActivity(row)) {
      activityMs = Math.max(activityMs, ms);
    }
  }
  return latest && latest.ms >= activityMs ? { answer: latest.answer, by: latest.by, at: new Date(latest.ms).toISOString() } : null;
}

/** Copies what the rules need out of a scan row, which other readers share: the row is never changed. */
export function factsFromScan(row: ReviewScanRow, projects: ProjectSettings[]): HomeFacts {
  const { summary, status, gateView } = row;
  const { taskId, title } = summary;
  const project = projectNameFor(taskId, projects);
  if (row.statusProblem !== null) {
    // Nothing the task's other files say can be placed without its status.yaml.
    return {
      taskId, title, project, phase: null, unreadable: true, waits: [], isTrain: false, blockedOn: [], hold: null, checkAfter: null,
      hasReviewerOutput: false, decisionPending: false, awaitingGrant: [], prodGrant: 'none', lastHistoryAt: null, answered: null, lastMove: null, question: null,
    };
  }
  return {
    taskId, title, project,
    phase: summary.phase,
    unreadable: false,
    waits: summary.waitsOn,
    isTrain: summary.isReleaseTrain,
    blockedOn: (Array.isArray(status.blocked_on) ? status.blocked_on : []).map(text).filter((id): id is string => id !== null),
    hold: readHold(status.hold),
    checkAfter: readCheckAfter(status.check_after),
    hasReviewerOutput: row.hasReviewerOutput,
    decisionPending: summary.decisionPending,
    awaitingGrant: gatesAwaitingGrant(gateView).flatMap((gate) => (gate.requiresAuthorization === null ? [] : [{
      gate: gate.name, action: gate.requiresAuthorization, pendingReason: gate.pendingReason ?? null,
    }])),
    prodGrant: prodGrantOf(gateView),
    lastHistoryAt: lastHistoryAt(status),
    answered: answeredOf(status),
    lastMove: lastMoveOf(status.history),
    question: readQuestion(status.question),
  };
}

const waitsFor = (facts: HomeFacts, kind: WaitsOnEntry['kind']) => facts.waits.some((wait) => wait.kind === kind);
const isCheckDue = (facts: HomeFacts, now: Date) => facts.checkAfter !== null && officeMs(facts.checkAfter.at) <= now.getTime();
/** Rule 1: set aside, and no check has come due to bring it back. */
const isHeld = (facts: HomeFacts, now: Date) => facts.hold !== null && !isCheckDue(facts, now);

/**
 * Projects whose prod round may run: among the open tasks that wait on prod_run and are not
 * held, at least one is a release train and every train has its deploy_production grant.
 */
function grantedRounds(facts: HomeFacts[], now: Date): Set<string> {
  const trains = facts.filter((f) => f.isTrain && waitsFor(f, 'prod_run') && !isHeld(f, now));
  const ungranted = new Set(trains.filter((f) => f.prodGrant !== 'granted').map((f) => f.project));
  return new Set(trains.map((f) => f.project).filter((project) => !ungranted.has(project)));
}

interface Context { now: Date; idleDays: number | null; reached: boolean; roundGranted: boolean; openIds: ReadonlySet<string> }

/** The seven rules in order; the first that fits decides. */
function placeTask(facts: HomeFacts, ctx: Context): Pick<HomeTask, 'group' | 'rule' | 'reason'> {
  const place = (rule: HomeTask['rule'], group: HomeTask['group'], reason: HomeReason) => ({ rule, group, reason });
  if (facts.unreadable) return place(7, 'quiet', { code: 'quiet' });

  if (isHeld(facts, ctx.now)) return place(1, 'hold', { code: 'hold' });

  const waitsOnRound = waitsFor(facts, 'prod_run');
  if (waitsOnRound && !ctx.roundGranted) return place(2, 'you', { code: 'prod_round' });
  const operator = facts.waits.find((wait) => wait.kind === 'operator_decision' || wait.kind === 'operator_approval');
  if (operator) return place(2, 'you', { code: 'operator', waitKind: operator.kind, ...(operator.ref ? { ref: operator.ref } : {}) });
  if (isCheckDue(facts, ctx.now)) return place(2, 'you', { code: 'check_due' });

  if (ctx.reached) return place(3, 'close', { code: 'reached' });

  const inReview = facts.phase === 'review' || facts.phase === 'in_review';
  const otherWait = (['aws_permission', 'qa', 'external'] as const).find((kind) => waitsFor(facts, kind));
  if (otherWait) return place(4, 'other', { code: 'wait', waitKind: otherWait });
  const blocker = facts.blockedOn.find((id) => id !== facts.taskId && ctx.openIds.has(id));
  if (blocker) return place(4, 'other', { code: 'blocked_on', ref: blocker });
  if (inReview && !facts.hasReviewerOutput) return place(4, 'other', { code: 'review_wait' });
  if (waitsOnRound) return place(4, 'other', { code: 'prod_round_granted' });
  if (facts.decisionPending) return place(4, 'other', { code: 'answer_recorded' });
  // The operator answered and nothing real happened since: it waits on someone else, unless rule 5 has a new question for the operator.
  if (facts.answered !== null && !inReview && facts.awaitingGrant.length === 0) return place(4, 'other', { code: 'answered' });

  if (inReview) return place(5, 'you', { code: 'review_ready' });
  if (facts.awaitingGrant.length > 0) return place(5, 'you', { code: 'grant', gate: facts.awaitingGrant[0].gate });

  if (ctx.idleDays !== null && ctx.idleDays <= ACTIVE_DAYS) return place(6, 'work', { code: 'active' });
  return place(7, 'quiet', { code: 'quiet' });
}

/** The one way task ids are compared where the home view sorts: numbers by value, whatever the machine's locale. */
export const TASK_ORDER = new Intl.Collator('en', { numeric: true });

/** Group order, then the longest idle first (no time recorded last), then the task id. */
function compareTasks(a: HomeTask, b: HomeTask): number {
  return HOME_GROUPS.indexOf(a.group) - HOME_GROUPS.indexOf(b.group)
    || (b.idleDays ?? -Infinity) - (a.idleDays ?? -Infinity)
    || TASK_ORDER.compare(a.taskId, b.taskId);
}

/** `facts` holds the open tasks only: a blocked_on id outside it counts as finished. */
export function classifyOpenTasks(facts: HomeFacts[], reach: ReadonlyMap<string, TaskReach>, now: Date, busy: ReadonlySet<string> = new Set()): HomeTask[] {
  const openIds = new Set(facts.map((f) => f.taskId));
  const granted = grantedRounds(facts, now);
  return facts.map((f): HomeTask => {
    // A row can be stamped ahead of `now`: that is no idle day, not minus one.
    const idleDays = f.lastHistoryAt === null ? null : Math.max(0, daysBetween(Date.parse(f.lastHistoryAt), now.getTime()));
    const taskReach = reach.get(f.taskId);
    return {
      taskId: f.taskId,
      shortId: f.taskId.replace(/^TASK-/, ''),
      title: f.title,
      project: f.project,
      ...placeTask(f, { now, idleDays, reached: taskReach?.state === 'reached', roundGranted: granted.has(f.project), openIds }),
      idleDays,
      unreadable: f.unreadable,
      busy: busy.has(f.taskId),
      answered: f.answered,
      lastMove: f.lastMove,
      ...(f.hold ? { hold: f.hold } : {}),
      ...(f.checkAfter ? { checkAfter: { ...f.checkAfter, due: isCheckDue(f, now) } } : {}),
      ...(taskReach ? { reach: taskReach } : {}),
    };
  }).sort(compareTasks);
}
