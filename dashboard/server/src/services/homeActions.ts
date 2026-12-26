import fs from 'fs/promises';
import path from 'path';
import yaml from 'js-yaml';
import type {
  ApplyDecisionResponse, HomeActionError, HomeActionErrorCode, HomeActionResponse, HomeAnswer, HomeAnswerRequest, HomeHoldRequest,
  HomeQuestion, HomeResponse, TaskActionOutcome, TaskActionResult,
} from '@shared/home';
import { resolveRunDir } from '../pathSecurity';
import { ruby, type ScriptResult } from './officeScripts';

// The home screen's writes. Every one goes through an office script (record-answer.rb, update-hold.rb,
// update-check-after.rb, reconcile-decision.rb): this file never writes a run file itself and never
// starts an AI step. The writer's name is the server's, never the client's.

export interface HomeActionDeps {
  officeRoot: string;
  runsDir: string;
  /** Ids of the tasks with a step in flight. */
  busy: () => ReadonlySet<string>;
  /** The home view the question ids are looked up in. */
  home: () => Promise<HomeResponse>;
  /** Today in the office's time zone, YYYY-MM-DD. */
  today: () => string;
  /** Who answered: the office's grantor, else 'operator'. */
  by: () => string | Promise<string>;
  /** Replaces the script runner; tests only, for outcomes the real scripts cannot be made to give. */
  run?: (script: string, args: string[]) => Promise<ScriptResult>;
}

export type ActionOutcome<T> = { ok: true; body: T } | { ok: false; status: number; body: HomeActionError };

const REASON_MAX = 200;
const DETAIL_MAX = 300;
const ALLOWED: Record<string, readonly HomeAnswer[]> = { general: ['yes', 'not_yet'], check_due: ['continue', 'later'] };
const ANSWERS: readonly string[] = ['yes', 'not_yet', 'continue', 'later'];

const refuse = (status: number, code: HomeActionErrorCode, error: string): ActionOutcome<never> => ({ ok: false, status, body: { error, code } });

/** A real calendar day, written YYYY-MM-DD. */
function isCalendarDay(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** One line of 1 to 200 characters once trimmed, or null. */
export function cleanReason(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  // eslint-disable-next-line no-control-regex
  if (!text || Array.from(text).length > REASON_MAX || /[\u0000-\u001f\u007f\u2028\u2029]/.test(text)) return null;
  return text;
}

function outcomeOf(code: number): TaskActionOutcome {
  return code === 0 ? 'done' : code === 9 ? 'busy' : code === 2 ? 'refused' : 'failed';
}

function firstLine(text: string): string {
  return (text.split('\n').find((line) => line.trim()) ?? '').trim().slice(0, DETAIL_MAX);
}

function detailOf(result: ScriptResult): string | null {
  if (result.code === 0) return null;
  return firstLine(result.stderr) || firstLine(result.stdout) || `exit ${result.code}`;
}

function resultOf(taskId: string, script: ScriptResult): TaskActionResult {
  return { taskId, outcome: outcomeOf(script.code), detail: detailOf(script) };
}

export class HomeActions {
  constructor(private readonly deps: HomeActionDeps) {}

  private run(script: string, args: string[]): Promise<ScriptResult> {
    if (this.deps.run) return this.deps.run(script, args);
    return ruby(this.deps.officeRoot, script, args, { env: { AI_OFFICE_RUNS_DIR: this.deps.runsDir } });
  }

  private isBusy(taskId: string): boolean {
    return this.deps.busy().has(taskId);
  }

  private checkDate(value: unknown, required: boolean): string | undefined | ActionOutcome<never> {
    if (value === undefined || value === null || value === '') {
      return required ? refuse(400, 'bad_date', 'until is required') : undefined;
    }
    if (typeof value !== 'string' || !isCalendarDay(value)) return refuse(400, 'bad_date', 'until must be a real date like 2027-01-15');
    if (value < this.deps.today()) return refuse(400, 'bad_date', 'until is before today');
    return value;
  }

  async answer(input: Partial<HomeAnswerRequest>): Promise<ActionOutcome<HomeActionResponse>> {
    const { questionId, answer } = input;
    if (typeof questionId !== 'string' || !questionId || typeof answer !== 'string' || !ANSWERS.includes(answer)) {
      return refuse(400, 'not_allowed', 'questionId and an answer (yes, not_yet, continue or later) are required');
    }
    const shown = shownIn(input);
    if (!shown) return refuse(400, 'not_allowed', 'taskIds (a list of task ids) and text (a string or null) are required');
    const home = await this.deps.home();
    const question = home.questions.find((q) => q.id === questionId);
    if (!question) return refuse(409, 'gone', 'This question is no longer open');

    const dueGrant = question.kind === 'grant' && question.due !== null;
    const allowed = dueGrant ? ['later'] : ALLOWED[question.kind] ?? [];
    const due = new Set(home.tasks.filter((t) => t.checkAfter?.due).map((t) => t.taskId));
    const taskIds = dueGrant ? question.taskIds.filter((id) => due.has(id)) : question.taskIds;
    // The id outlives what it names: tasks join and leave, the text is replaced, the kind changes. The answer is only for what the dialog showed.
    if (!allowed.includes(answer) || !sameTasks(taskIds, shown.taskIds) || !sameText(question.text, shown.text)) {
      return refuse(409, 'gone', 'This question is not what the dialog showed');
    }

    let until: string | undefined;
    let reason: string;
    if (answer === 'not_yet') {
      const clean = cleanReason(input.reason);
      if (clean === null) return refuse(400, 'bad_reason', `reason must be one line of 1 to ${REASON_MAX} characters`);
      reason = clean;
      const date = this.checkDate(input.until, false);
      if (typeof date === 'object') return date;
      until = date;
    } else if (answer === 'later') {
      const date = this.checkDate(input.until, true);
      if (typeof date === 'object') return date;
      until = date;
      reason = 'Operator moved the check date from the dashboard home';
    } else if (answer === 'continue') {
      reason = 'Operator chose to continue from the dashboard home';
    } else {
      reason = `Operator answered yes from the dashboard home: "${questionLine(question)}"`;
    }

    const by = await this.deps.by();
    const results: TaskActionResult[] = [];
    for (const taskId of taskIds) {
      const dir = resolveRunDir(this.deps.runsDir, taskId);
      if (!dir.ok) { results.push({ taskId, outcome: 'refused', detail: dir.error }); continue; }
      if (this.isBusy(taskId)) { results.push({ taskId, outcome: 'busy', detail: null }); continue; }
      const args = [taskId, answer, '--by', by, '--reason', reason, ...(until ? ['--until', until] : [])];
      results.push(resultOf(taskId, await this.run('scripts/record-answer.rb', args)));
    }
    return { ok: true, body: { results } };
  }

  async hold(taskId: string, input: Partial<HomeHoldRequest>): Promise<ActionOutcome<HomeActionResponse>> {
    const reason = cleanReason(input.reason);
    if (reason === null) return refuse(400, 'bad_reason', `reason must be one line of 1 to ${REASON_MAX} characters`);
    const until = this.checkDate(input.until, false);
    if (typeof until === 'object') return until;
    if (this.isBusy(taskId)) return { ok: true, body: { results: [{ taskId, outcome: 'busy', detail: null }] } };
    // update-hold.rb replaces a hold that is there: the first one's reason, name and time would be lost.
    if (await this.hasField(taskId, 'hold')) return { ok: true, body: { results: [{ taskId, outcome: 'refused', detail: `${taskId} is already on hold` }] } };

    const by = await this.deps.by();
    const held = await this.run('scripts/update-hold.rb', [taskId, 'set', '--reason', reason, '--actor', by, '--by', by]);
    let result = resultOf(taskId, held);
    if (held.code === 0 && until) {
      const check = await this.run('scripts/update-check-after.rb', [
        taskId, 'set', '--at', until, '--what', reason, '--actor', by, '--reason', 'Check date set with a hold from the dashboard home',
      ]);
      if (check.code !== 0) result = { taskId, outcome: 'failed', detail: `hold set; check date not set: ${detailOf(check)}` };
    }
    return { ok: true, body: { results: [result] } };
  }

  async release(taskId: string): Promise<ActionOutcome<HomeActionResponse>> {
    if (this.isBusy(taskId)) return { ok: true, body: { results: [{ taskId, outcome: 'busy', detail: null }] } };
    const by = await this.deps.by();
    const cleared = await this.run('scripts/update-hold.rb', [taskId, 'clear', '--actor', by, '--reason', 'Hold released from the dashboard home']);
    let result = resultOf(taskId, cleared);
    if (cleared.code === 0 && await this.hasField(taskId, 'check_after')) {
      const check = await this.run('scripts/update-check-after.rb', [
        taskId, 'clear', '--actor', by, '--reason', 'Check date cleared with the hold from the dashboard home',
      ]);
      if (check.code !== 0) result = { taskId, outcome: 'failed', detail: `hold cleared; check date not cleared: ${detailOf(check)}` };
    }
    return { ok: true, body: { results: [result] } };
  }

  async applyDecision(taskId: string): Promise<ApplyDecisionResponse> {
    const empty = { decision: null, phase: null, gates: [] as string[] };
    if (this.isBusy(taskId)) return { outcome: 'busy', ...empty, detail: null };
    const result = await this.run('scripts/reconcile-decision.rb', [taskId]);
    if (result.code === 9) return { outcome: 'busy', ...empty, detail: detailOf(result) };
    if (result.code !== 0) return { outcome: 'failed', ...empty, detail: detailOf(result) };
    const line = result.stdout.split('\n').map((l) => l.trim()).find((l) => /^(applied|noop|blocked|stale)(:|$)/.test(l));
    // The blockers may hold colons themselves (branch:<name>): split on the first two only.
    const [kind, decision, ...restParts] = (line ?? '').split(':');
    const rest = restParts.join(':');
    if (kind === 'applied') return { outcome: 'applied', decision: decision ?? null, phase: rest || null, gates: [], detail: null };
    if (kind === 'noop') return { outcome: 'noop', ...empty, detail: null };
    if (kind === 'blocked') return { outcome: 'blocked', decision: decision ?? null, phase: null, gates: rest ? rest.split(',') : [], detail: null };
    if (kind === 'stale') return { outcome: 'stale', decision: decision ?? null, phase: null, gates: [], detail: line ?? null };
    return { outcome: 'failed', ...empty, detail: firstLine(result.stdout) || 'reconcile-decision.rb printed nothing' };
  }

  private async hasField(taskId: string, field: 'hold' | 'check_after'): Promise<boolean> {
    try {
      const status = yaml.load(await fs.readFile(path.join(this.deps.runsDir, taskId, 'status.yaml'), 'utf8'));
      return !!status && typeof status === 'object' && field in status;
    } catch {
      return false;
    }
  }
}

/** What the request says the dialog showed; null when either field is missing or malformed. */
function shownIn(input: Partial<HomeAnswerRequest>): { taskIds: string[]; text: string | null } | null {
  const { taskIds, text } = input as { taskIds?: unknown; text?: unknown };
  if (!Array.isArray(taskIds) || !taskIds.every((id) => typeof id === 'string')) return null;
  return text === null || typeof text === 'string' ? { taskIds, text } : null;
}

/** The same set of ids: order and repeats do not count. */
function sameTasks(a: string[], b: string[]): boolean {
  const [x, y] = [new Set(a), new Set(b)];
  return x.size === y.size && [...x].every((id) => y.has(id));
}

function sameText(a: string | null, b: string | null): boolean {
  return a === null || b === null ? a === b : oneLine(a) === oneLine(b);
}

/** Control characters that are not white space are dropped (a NUL cannot be passed to a script at all), then white space collapses to one space. */
function oneLine(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/(?!\s)[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

function questionLine(question: HomeQuestion): string {
  // One line, and short enough for record-answer.rb's 500 character reason.
  const text = oneLine(question.text ?? '');
  return text ? Array.from(text).slice(0, 400).join('') : 'no recorded question';
}
